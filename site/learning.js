import { user } from "./account.js";
import { signedIn, onFlush, setDirty } from "./cloud.js";

export { signedIn };
export const learning = {questions: {}, notes: []};
export const statuses = {known: "熟悉", unknown: "不会", memory: "有待记忆"};
export const books = {wrong: "错题本", research: "有待研究本"};
const channel = signedIn && "BroadcastChannel" in window
  ? new BroadcastChannel("math-learning:" + user.id) : null;
const roundLength = 12 * 3600 * 1000;
const listeners = new Set();
const errors = new Map();
let clockOffset = 0;
let loadError;
let queue = Promise.resolve();

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(qid) {
  for (const listener of listeners) listener(qid);
}

export function now() {
  return Date.now() + clockOffset;
}

export function statusOf(q) {
  if (q?.pendingUntil && now() >= q.pendingUntil) return q.history.at(-1).correct ? "known" : "unknown";
  return q?.status || null;
}

// Each round counts once. Round i has weight i, starting at one.
export function mastery(q) {
  const n = q?.history.length;
  if (!n) return null;
  const points = q.history.reduce((sum, row, i) => sum + (row.correct ? i + 1 : 0), 0);
  return Math.round(200 * points / (n * (n + 1)));
}

export function failure(qid) {
  return loadError || errors.get(qid)?.message || "";
}

async function request(action, payload) {
  const body = action ? JSON.stringify({...payload, userId: user.id, action}) : undefined;
  const view = action || document.getElementById("library") ? "" : "?view=questions";
  const response = await fetch("./api/learning" + view, {
    method: action ? "POST" : "GET", cache: "no-store", body,
    headers: action ? {"Content-Type": "application/json"} : {},
    keepalive: !!body && body.length < 8000, signal: AbortSignal.timeout(15000),
  }).catch(() => { throw new Error("无法连接服务器，请检查网络后重试"); });
  const result = await response.json().catch(() => { throw new Error("学习记录服务暂不可用"); });
  if (!response.ok) throw new Error(result.error || "请重新登录后再试");
  if (!action && result.userId !== user.id) throw new Error("登录账号已切换，请刷新");
  clockOffset = result.now - Date.now();
  return result;
}

async function reload() {
  try {
    if (user === undefined) throw new Error("账号服务连接失败，请刷新后重试");
    const data = signedIn ? await request() : learning;
    learning.questions = data.questions;
    if (data.notes) learning.notes = data.notes;
    loadError = "";
  } catch (error) {
    loadError = error.message;
  }
  notify();
}

await reload();

function updateText(items, {id, text, title, updated}, remove) {
  const index = items.findIndex(item => item.id === id);
  if ((id || remove) && index < 0) throw new Error("内容已删除，请刷新");
  if (updated != null && items[index]?.updated !== updated) throw new Error("内容已在别处修改，请刷新");
  if (index >= 0) items.splice(index, 1);
  if (remove) return id;
  const key = id || Array.from(crypto.getRandomValues(new Uint8Array(16)),
    b => b.toString(16).padStart(2, "0")).join("");
  const item = {id: key, text, title, updated: Math.max(now(), (updated || 0) + 1)};
  items.unshift(item);
  return item.id;
}

function changeGuest(action, data) {
  const state = learning;
  const {qid, correct, option, book, value} = data;
  const stamp = now();
  let result;
  if (action === "note" || action === "deleteNote") {
    const id = updateText(state.notes, data, action === "deleteNote");
    result = {notes: state.notes, id};
  } else {
    const q = state.questions[qid] ??= {history: [], comments: [], wrong: false, research: false};
    q.status = statusOf(q);
    if (action === "answer") {
      const last = q.history.at(-1);
      const round = last && stamp - last.start < roundLength ? last : {start: stamp};
      if (round !== last) q.history.push(round);
      Object.assign(round, {correct, option, updated: stamp});
      q.pendingUntil = stamp + 5000;
    } else if (action === "status") {
      q.status = data.status;
      q.pendingUntil = 0;
    } else if (action === "collect") {
      q[book] = value;
    } else if (action === "comment" || action === "deleteComment") {
      updateText(q.comments, data, action === "deleteComment");
    }
    result = {question: q};
  }
  return result;
}

// Preserve the order of fast option changes and manual overrides.
function enqueue(work) {
  const next = queue.then(work);
  queue = next.catch(() => {});
  return next;
}

let saving = 0;
export function mutate(action, payload) {
  saving++;
  setDirty("learning", true);
  return enqueue(async () => {
    if (loadError) await reload();
    if (loadError) throw new Error(loadError);
    const result = signedIn ? await request(action, payload) : changeGuest(action, payload);
    if (result.notes) learning.notes = result.notes;
    if (result.question) learning.questions[payload.qid] = result.question;
    if (action === "answer") {
      errors.delete(payload.qid);
      setDirty("answer:" + payload.qid, false);
    }
    notify(payload.qid);
    channel?.postMessage("changed");
    return result;
  }).finally(() => {
    saving--;
    setDirty("learning", saving > 0);
  });
}

onFlush(async () => {
  await queue;
  if (errors.size) throw new Error("有练习记录未同步，请先重试");
});

export function recordAnswer(qid, {correct, option = null}) {
  return mutate("answer", {qid, correct, option}).catch(error => {
    setDirty("answer:" + qid, true);
    errors.set(qid, {message: error.message, correct, option});
    notify(qid);
  });
}

export function retryRecord(qid) {
  if (errors.has(qid)) return recordAnswer(qid, errors.get(qid));
  return enqueue(reload);
}

channel?.addEventListener("message", () => enqueue(reload));
window.addEventListener("pageshow", e => { if (e.persisted) enqueue(reload); });
document.addEventListener("visibilitychange", () => {
  if (signedIn && !document.hidden) enqueue(reload);
});
