import { learning, recordAnswer, signedIn, subscribe } from "./learning.js";
import { scoped } from "./account.js";
// Completion is permanent for a question, independently of the current quiz attempt.
export const ATTEMPTS_KEY = scoped("math-i-practice-v1");
const attemptPrefix = scoped("math-i-practice-v2:");
const prefix = scoped("math-i-completed-v1:");
const questionId = /^20(?:0\d|1\d|2[0-5])-(?:0[1-9]|[1-9]\d)$/u;
// Resetting a question hides the previous answer in this practice tab only.
const retrying = new Set();
const unsaved = new Set();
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
  if (signedIn) {
    for (const [id, q] of Object.entries(learning.questions)) {
      const last = q.history.at(-1);
      if (last?.option) result.set(id, {option: last.option, correct: last.correct});
    }
  }
  for (const id of retrying) result.delete(id);
  return result;
}

export function writeAttempt(id, attempt) {
  if (!questionId.test(id) || (attempt !== null && !validAttempt(attempt))) return;
  if (attempt) {
    retrying.delete(id);
    recordAnswer(id, attempt);
  } else retrying.add(id);
  try {
    // A retry overrides the legacy answer without rewriting other tabs' records.
    localStorage.setItem(attemptPrefix + id, JSON.stringify(attempt));
  } catch { /* Grading still works in memory. */ }
}

export function onAttemptChange(listener) {
  if (signedIn) subscribe(qid => { if (!qid) listener(readAttempts()); });
  window.addEventListener("storage", event => {
    if (event.key === null || event.key === ATTEMPTS_KEY || event.key.startsWith(attemptPrefix)) {
      listener(readAttempts());
    }
  });
}

function persist(id) {
  try {
    localStorage.setItem(prefix + id, "1");
    unsaved.delete(id);
  } catch {
    unsaved.add(id);
  }
}

export const isCompleted = id => completed.has(id);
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
  completed = restored;
}

export function completeQuestion(id) {
  if (!questionId.test(id) || completed.has(id)) return false;
  let alreadySaved = false;
  try { alreadySaved = localStorage.getItem(prefix + id) === "1"; } catch { /* Use memory. */ }
  if (!alreadySaved) persist(id);
  completed.add(id);
  return !alreadySaved;
}

refresh();
window.addEventListener("pageshow", refresh);
window.addEventListener("storage", event => {
  if (event.key === null || event.key === ATTEMPTS_KEY || event.key.startsWith(prefix)) refresh();
});
