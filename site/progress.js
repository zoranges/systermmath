import { learning, recordAnswer, subscribe } from "./learning.js";
import { readCloud, signedIn } from "./cloud.js";

// Answer history is authoritative. Older answers without a timestamp remain
// visible without manufacturing practice rounds or mastery scores.
const retrying = new Set();
const previous = new Map();
if (signedIn) {
  try {
    const {value} = await readCloud("legacy");
    for (const [id, attempt] of Object.entries(value?.attempts ?? {})) {
      if (attempt && /^[A-D]$/.test(attempt.option) && typeof attempt.correct === "boolean") {
        previous.set(id, attempt);
      }
    }
  } catch {
    console.warn("无法载入旧版作答记录");
  }
}

export function readAttempts() {
  const result = new Map(previous);
  for (const [id, q] of Object.entries(learning.questions)) {
    const last = q.history.at(-1);
    if (last?.option) result.set(id, {option: last.option, correct: last.correct});
  }
  for (const id of retrying) result.delete(id);
  return result;
}

export function writeAttempt(id, attempt) {
  if (!attempt) return retrying.add(id);
  retrying.delete(id);
  return recordAnswer(id, attempt);
}

export function onAttemptChange(listener) {
  subscribe(qid => { if (!qid) listener(readAttempts()); });
}
