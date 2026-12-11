import { signedIn, readCloud, writeCloud, archiveCloud, setDirty, onFlush } from "./cloud.js";

// Keep only guest drawings and unacknowledged changes in page memory. A fresh
// read on each reopen picks up work done on another device.
export function drawingSync({status, decode, encode = value => value, activate, finish, visible = () => true}) {
  const pending = new Map();
  let active;
  let request = 0;
  let archived = false;
  status.setAttribute("role", "status");

  function report(text, label, action) {
    status.hidden = !visible() && !action;
    status.textContent = text;
    if (!action) return;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = action;
    status.append(button);
  }

  function info() {
    // Keep the current load/retry message while a previous save settles.
    if (!active) return;
    const failed = [...pending.values()].find(doc => doc.error);
    if (failed) {
      const prefix = failed === active ? "" : failed.key.replace("draft:", "草稿 ") + " ";
      report(prefix + "未同步。" + failed.error.message, "重试", () => save(failed));
    } else if (archived) {
      report("版本冲突，已保留云端副本，可从账号页恢复", "知道了", () => {
        archived = false;
        info();
      });
    } else {
      report(!signedIn ? "访客仅本页可用，登录后云端保存"
        : pending.size ? "正在同步…" : active.version ? "已同步到云端" : "自动保存到云端");
    }
  }

  async function write(doc) {
    // Serialise writes per document. Changes made while a save is in flight
    // are sent with its returned version, never as a second stale write.
    while (true) {
      const revision = doc.revision;
      const value = encode(doc.value);
      try {
        const result = await writeCloud(doc.key, value, doc.version);
        doc.version = result.version;
      } catch (error) {
        if (error.status !== 409) throw error;
        const remote = await readCloud(doc.key);
        if (remote.version === doc.version) throw error;
        // A lost response may mean the same snapshot is already committed.
        if (JSON.stringify(remote.value) === JSON.stringify(value)) {
          doc.version = remote.version;
        } else {
          if (active === doc) finish();
          const last = doc.revision;
          // Hash and upload the same revision even if drawing continues.
          await archiveCloud(doc.key, structuredClone(encode(doc.value)));
          archived = true;
          if (active === doc) finish();
          if (last !== doc.revision) continue;
          // The cloud version is authoritative. Keep the saved copy separate.
          if (active === doc) {
            doc.value = decode(remote.value);
            doc.version = remote.version;
            activate(doc.value);
          }
          break;
        }
      }
      if (revision === doc.revision) break;
    }
    clearTimeout(doc.timer);
    pending.delete(doc.key);
    setDirty(doc.key, false);
  }

  function flush(doc) {
    clearTimeout(doc.timer);
    if (!signedIn || pending.get(doc.key) !== doc) return Promise.resolve();
    if (!doc.saving) {
      doc.error = null;
      doc.saving = write(doc).catch(error => {
        doc.error = error;
        throw error;
      }).finally(() => {
        doc.saving = null;
        info();
      });
      info();
    }
    return doc.saving;
  }

  function save(doc) {
    flush(doc).catch(() => {}); // The visible status offers a retry.
  }

  function changed() {
    if (!active || !signedIn) return;
    const doc = active;
    doc.revision++;
    pending.set(doc.key, doc);
    setDirty(doc.key, true);
    clearTimeout(doc.timer);
    doc.timer = setTimeout(() => save(doc), 450);
    info();
  }

  async function open(key) {
    finish();
    if (active) save(active);
    const current = ++request;
    active = null;
    activate(null);
    report("读取中…");
    let doc = pending.get(key);
    if (!doc) {
      try {
        const {value, version} = signedIn ? await readCloud(key) : {value: null, version: 0};
        if (current !== request) return;
        doc = {key, value: decode(value), version, revision: 0};
        if (!signedIn) pending.set(key, doc);
      } catch (error) {
        if (current === request) report("未载入。" + error.message, "重试", () => open(key));
        return;
      }
    }
    active = doc;
    activate(doc.value);
    info();
  }

  function flushAll() {
    finish();
    return Promise.all([...pending.values()].map(flush));
  }
  if (signedIn) {
    onFlush(flushAll);
    window.addEventListener("online", () => { for (const doc of pending.values()) save(doc); });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) flushAll().catch(() => {});
    });
    window.addEventListener("pagehide", () => flushAll().catch(() => {}));
  }
  return {open, changed, flushAll};
}
