// Completion is permanent for a question, independently of the current quiz attempt.
export const ATTEMPTS_KEY = "math-i-practice-v1";
const attemptPrefix = "math-i-practice-v2:";
export const INITIAL_FISH = 10;
const prefix = "math-i-completed-v1:";
const questionId = /^20(?:0\d|1\d|2[0-5])-(?:0[1-9]|[1-9]\d)$/u;
const unsaved = new Set();
const subscribers = new Set();
let completed = new Set();

function validAttempt(value) {
  return ["A", "B", "C", "D"].includes(value?.option) && typeof value.correct === "boolean";
}

export function readAttempts() {
  const result = new Map();
  try {
    const legacy = JSON.parse(localStorage.getItem(ATTEMPTS_KEY));
    for (const [id, attempt] of Object.entries(legacy ?? {})) {
      if (questionId.test(id) && validAttempt(attempt)) result.set(id, attempt);
    }
  } catch { /* A damaged legacy record must not hide newer answers. */ }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(attemptPrefix)) continue;
      const id = key.slice(attemptPrefix.length);
      if (!questionId.test(id)) continue;
      try {
        const attempt = JSON.parse(localStorage.getItem(key));
        if (attempt === null) result.delete(id);
        else if (validAttempt(attempt)) result.set(id, attempt);
      } catch { /* Skip just the malformed answer. */ }
    }
  } catch { /* Local storage may be disabled. */ }
  return result;
}

export function writeAttempt(id, attempt) {
  if (!questionId.test(id) || (attempt !== null && !validAttempt(attempt))) return;
  try {
    // A retry overrides the legacy answer without rewriting other tabs' records.
    localStorage.setItem(attemptPrefix + id, JSON.stringify(attempt));
  } catch { /* Grading still works in memory. */ }
}

export function onAttemptChange(listener) {
  window.addEventListener("storage", event => {
    if (event.key === null || event.key === ATTEMPTS_KEY || event.key.startsWith(attemptPrefix)) {
      listener(readAttempts());
    }
  });
}

function persist(id) {
  try {
    // Different questions have different keys, so two study tabs can earn fish concurrently.
    localStorage.setItem(prefix + id, "1");
    unsaved.delete(id);
  } catch {
    unsaved.add(id);
  }
}

export const fishCount = () => INITIAL_FISH + completed.size;
export const isCompleted = id => completed.has(id);
export function onProgressChange(listener) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}
function notify() {
  for (const listener of subscribers) listener(fishCount());
}

function refresh() {
  const restored = new Set(unsaved);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      if (questionId.test(id) && localStorage.getItem(key) === "1") restored.add(id);
    }
  } catch { /* Storage may be unavailable in a private browsing context. */ }
  for (const id of readAttempts().keys()) {
    if (!restored.has(id)) persist(id);
    restored.add(id);
  }
  const changed = restored.size !== completed.size || [...restored].some(id => !completed.has(id));
  completed = restored;
  if (changed) notify();
}

export function completeQuestion(id) {
  if (!questionId.test(id) || completed.has(id)) return false;
  let alreadySaved = false;
  try { alreadySaved = localStorage.getItem(prefix + id) === "1"; } catch { /* Use memory. */ }
  if (!alreadySaved) persist(id);
  completed.add(id);
  notify();
  return !alreadySaved;
}

refresh();
window.addEventListener("pageshow", refresh);
window.addEventListener("storage", event => {
  if (event.key === null || event.key === ATTEMPTS_KEY || event.key.startsWith(prefix)) refresh();
});
