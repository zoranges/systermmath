// This is the only module that reads old browser records. It never writes them.
// Delete a source only after reading the same content back from this account.
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const available = storage => Array.from({length: storage.length}, (_, i) => storage.key(i)).filter(Boolean);

async function putVerified(api, key, value, version) {
  await api.write(key, value, version);
  const saved = await api.read(key);
  if (!same(saved.value, value)) throw new Error("云端校验未通过");
}

export async function archive(api, key, value, source = "conflict") {
  const record = {source, key, value};
  const bytes = new TextEncoder().encode(JSON.stringify(record));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const id = "archive:" + Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
  const previous = await api.read(id);
  if (!same(record, previous.value)) await putVerified(api, id, record, previous.version);
  return id;
}

async function transfer(api, key, value, guest) {
  const current = await api.read(key);
  if (same(current.value, value)) return;
  if (current.version === 0) return putVerified(api, key, value, 0);
  // Never replace a newer drawing or resurrect a cleared draft on another device.
  await archive(api, key, value, guest ? "guest" : "device");
  if (key === "legacy") {
    const merged = {
      attempts: {...value.attempts, ...current.value?.attempts},
      completed: [...new Set([...value.completed, ...current.value?.completed ?? []])],
    };
    await putVerified(api, key, merged, current.version);
  }
}

function openOld(name) {
  if (!window.indexedDB) return null;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    let absent = false;
    request.onupgradeneeded = () => {
      absent = true;
      request.transaction.abort();
    };
    request.onerror = () => absent ? resolve(null) : reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}
function dbRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function oldPages(name, visit) {
  if (!window.indexedDB) return;
  if (indexedDB.databases && !(await indexedDB.databases()).some(info => info.name === name)) return;
  const db = await openOld(name);
  if (!db) return;
  try {
    if (!db.objectStoreNames.contains("pages")) return;
    const pages = () => db.transaction("pages").objectStore("pages");
    const ids = await dbRequest(pages().getAllKeys());
    if (!visit) return ids.length > 0;
    for (const id of ids) {
      const sheets = await dbRequest(pages().get(id));
      if (!sheets) continue;
      await visit("draft:" + id, sheets);
      // Recheck under a write lock in case an older tab has added strokes.
      await new Promise((resolve, reject) => {
        const tx = db.transaction("pages", "readwrite");
        const store = tx.objectStore("pages");
        const read = store.get(id);
        read.onsuccess = () => {
          if (same(read.result, sheets)) store.delete(id);
        };
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    }
  } finally {
    db.close();
  }
}

function cleanup(storage, keys) {
  for (const [key, raw] of keys) {
    if (raw !== null && storage.getItem(key) === raw) storage.removeItem(key);
  }
}
const legacyKey = /^math-i-(?:practice-v1$|(?:practice-v2|completed-v1):20\d\d-\d\d$)/;
function collectKeys(prefix) {
  return available(localStorage).filter(key => key.startsWith(prefix) && legacyKey.test(key.slice(prefix.length)));
}
async function importLearning(api, user, value) {
  const id = await archive(api, "learning", value, "guest");
  const response = await fetch("./api/learning", {
    method: "POST", cache: "no-store", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({action:"importGuest", userId:user.id, archive:id}),
  });
  const result = await response.json();
  if (!response.ok || result.imported !== id) throw new Error(result.error || "导入未完成");
}

export async function migrate(api, user, guest = false) {
  const prefix = guest ? "" : "account:" + user.id + ":";
  const move = (key, value) => transfer(api, key, value, guest);
  const removeOld = async (storage, key, destination) => {
    const name = prefix + key;
    const raw = storage.getItem(name);
    if (raw === null) return;
    const value = JSON.parse(raw);
    if (destination === "learning") await importLearning(api, user, value);
    else await move(destination, value);
    cleanup(storage, [[name, raw]]);
  };

  if (guest) await removeOld(localStorage, "math-i-learning-v1", "learning");
  const old = collectKeys(prefix).map(key => [key, localStorage.getItem(key)]);
  if (old.length) {
    const attempts = JSON.parse(localStorage.getItem(prefix + "math-i-practice-v1") || "{}") || {};
    const completed = [];
    for (const [key, raw] of old) {
      const [type, id] = key.slice(prefix.length).split(":");
      if (type === "math-i-practice-v2") attempts[id] = JSON.parse(raw);
      if (type === "math-i-completed-v1" && raw === "1") completed.push(id);
    }
    await move("legacy", {attempts, completed});
    cleanup(localStorage, old);
  }
  const review = ["math-review-list", "math-review-url"].map(key => [prefix + key, sessionStorage.getItem(prefix + key)]);
  if (review.some(([, raw]) => raw !== null)) {
    await move("review", {ids: JSON.parse(review[0][1] || "[]"), filter: review[1][1] || ""});
    cleanup(sessionStorage, review);
  }
  await removeOld(sessionStorage, "notebook-draft", "notebook");
  await removeOld(localStorage, "math-i-ink-v1", "ink");
  await oldPages(prefix + "math-i-drafts", move);
  // Obsolete invalidation signals have no user content.
  localStorage.removeItem(prefix + "math-learning-change");
  localStorage.removeItem("math-session-change");
  localStorage.removeItem("math-i-shore-paused-v1");
  sessionStorage.removeItem("math-ocean-sensor-grants");
}

function addTool(label, action) {
  const box = document.getElementById("cloud-tools");
  if (!box) return;
  box.hidden = false;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.onclick = async () => {
    button.disabled = true;
    try { await action(); }
    catch (error) { document.querySelector("#account-error").textContent = error.message; }
    finally { button.disabled = false; }
  };
  box.append(button);
}

export async function offerGuestImport(api, user, flush) {
  const found = collectKeys("").length || localStorage.getItem("math-i-learning-v1")
    || localStorage.getItem("math-i-ink-v1") || sessionStorage.getItem("notebook-draft")
    || sessionStorage.getItem("math-review-list") || await oldPages("math-i-drafts");
  if (!found) return;
  addTool("导入这台设备的旧访客记录", async () => {
    if (!confirm("请确认这些访客记录属于你。将它们导入「" + user.name + "」的云端，校验后移除本机副本。")) return;
    await flush();
    await migrate(api, user, true);
    location.reload();
  });
}

export async function showArchives(api, flush) {
  const {items} = await api.list("archive:");
  if (!items.length) return;
  addTool("查看云端副本", async () => {
    const box = document.querySelector("#cloud-tools");
    const details = document.createElement("div");
    if (box.querySelector("div")) return box.querySelector("div").remove();
    box.append(details);
    for (const item of items.sort((a,b) => b.updated - a.updated)) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = new Date(item.updated).toLocaleString("zh-CN") + " · " + Math.ceil(item.size / 1024) + " KB";
      button.onclick = async () => {
        try {
          const {value: copy} = await api.read(item.key);
          const names = {ink:"批注", notebook:"笔记草稿", review:"复习题单", legacy:"旧版作答", learning:"访客学习记录"};
          const label = names[copy.key] || copy.key.replace("draft:", "草稿纸 ");
          if (copy.key === "learning") {
            alert("这是导入访客学习记录时保留的原始备份。");
            return;
          }
          if (!confirm("恢复云端副本「" + label + "」？当前版本会先备份。")) return;
          await flush();
          const current = await api.read(copy.key);
          if (current.value !== null) await archive(api, copy.key, current.value);
          await putVerified(api, copy.key, copy.value, current.version);
          location.reload();
        } catch (error) {
          document.getElementById("account-error").textContent = error.message;
        }
      };
      details.append(button);
    }
  });
}
