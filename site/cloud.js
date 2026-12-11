import {user} from "./account.js";
import {archive, migrate, offerGuestImport, showArchives} from "./migration.js";

export const signedIn = Boolean(user);
const dirty = new Set();
const flushers = new Set();
let flushing;

export function onFlush(fn) {
  flushers.add(fn);
  return () => flushers.delete(fn);
}
function warn(event) {
  event.preventDefault();
  event.returnValue = true;
}
export function setDirty(key, value) {
  if (!signedIn) return;
  if (value) dirty.add(key);
  else dirty.delete(key);
  if (dirty.size) window.addEventListener("beforeunload", warn);
  else window.removeEventListener("beforeunload", warn);
}
export function flushCloud() {
  if (!flushing) {
    flushing = Promise.all([...flushers].map(fn => Promise.resolve().then(fn)))
      .then(() => {
        if (dirty.size) throw new Error("仍有修改未同步，请保存后再离开");
      }).finally(() => { flushing = undefined; });
  }
  return flushing;
}

function notice(text) {
  let box = document.querySelector("#cloud-notice");
  if (!box) {
    box = document.createElement("div");
    box.id = "cloud-notice";
    box.setAttribute("role", "status");
    document.body.append(box);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "知道了";
  close.onclick = () => box.remove();
  box.replaceChildren(text, close);
}

// A signed-in request always carries the user bound to this page. A cookie
// change in another tab must not move an in-flight edit to a new account.
async function call(action, payload) {
  if (!signedIn) throw new Error("请先登录");
  const body = JSON.stringify({...payload, userId: user.id, action});
  const response = await fetch("./api/cloud", {
    method: "POST", cache: "no-store", headers: {"Content-Type": "application/json"},
    body, keepalive: action === "write" && body.length < 12000,
    signal: AbortSignal.timeout(30000),
  }).catch(() => { throw new Error("未能连接云端，请检查网络并重试"); });
  const result = await response.json().catch(() => { throw new Error("云端服务暂不可用"); });
  if (!response.ok) throw Object.assign(new Error(result.error || "同步失败"), {status: response.status});
  return result;
}

const api = {
  read: key => call("read", {key}),
  write: (key, value, version) => call("write", {key, value, version}),
  list: prefix => call("list", {prefix}),
};

if (signedIn) {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && dirty.size) flushCloud().catch(error => notice(error.message));
  });
  document.addEventListener("click", async event => {
    const link = event.target.closest("a[href]");
    if (!dirty.size || !link || link.target || event.defaultPrevented || event.button
        || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    try {
      await flushCloud();
      location.assign(link.href);
    } catch (error) { notice(error.message); }
  });
  try {
    await migrate(api, user);
  } catch (error) {
    notice("旧数据迁移未完成。未确认的记录仍在原设备，下次访问会重试。" + error.message);
  }
  const panel = document.getElementById("account-panel");
  if (panel) {
    // Load copies on demand so even a conflict from this page is visible.
    let loading = false;
    async function refreshTools() {
      if (loading) return;
      loading = true;
      const box = document.getElementById("cloud-tools");
      box.hidden = true;
      box.replaceChildren();
      const results = await Promise.allSettled([
        offerGuestImport(api, user, flushCloud), showArchives(api, flushCloud)
      ]);
      const failed = results.find(result => result.status === "rejected");
      if (failed) document.getElementById("account-error").textContent = failed.reason.message;
      loading = false;
    }
    document.getElementById("account-entry").addEventListener("click", refreshTools);
    if (panel.open) refreshTools();
  }
}

export const readCloud = api.read;
export const writeCloud = api.write;
export const archiveCloud = (key, value) => archive(api, key, value);
