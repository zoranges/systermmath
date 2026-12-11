import { scoped } from "./account.js";
// Geometry is stored in paper coordinates, independent of tablet orientation.
const paper = document.getElementById("paper");
const ctx = paper.getContext("2d");
const status = document.getElementById("saved");
const pen = document.getElementById("pen");
const rubber = document.getElementById("rubber");
const undo = document.getElementById("undo");
const clear = document.getElementById("clear");
const earlier = document.getElementById("earlier");
const later = document.getElementById("later");
const append = document.getElementById("append");
const pageNumber = document.getElementById("sheet-number");
const fallback = new Map();
let currentId;
let sheets = [];
let index = 0;
let erasing = false;
let pointer = null;
let stroke;
let revision = 0;

const database = new Promise((resolve, reject) => {
  const request = indexedDB.open(scoped("math-i-drafts"), 1);
  request.onupgradeneeded = () => request.result.createObjectStore("pages");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
}).catch(() => null);

function newSheet() {
  return { height: matchMedia("(max-width: 42rem)").matches ? 910 : 625, strokes: [] };
}

function store() {
  const id = currentId;
  const version = ++revision;
  const snapshot = sheets;
  status.textContent = "保存中…";
  const record = { sheets: snapshot };
  fallback.set(id, record);
  database.then(db => {
    const failed = () => {
      if (version === revision) status.textContent = "仅暂存在本页，请勿刷新";
    };
    if (!db) return failed();
    try {
      const transaction = db.transaction("pages", "readwrite");
      transaction.onabort = failed;
      transaction.oncomplete = () => {
        if (version === revision) status.textContent = "已保存到本机";
        if (fallback.get(id) === record) fallback.delete(id);
      };
      transaction.objectStore("pages").put(snapshot, id);
    } catch {
      failed();
    }
  });
}

export async function openDraft(id) {
  finish();
  currentId = id;
  const version = ++revision;
  paper.style.pointerEvents = "none";
  status.textContent = "读取中…";
  const db = await database;
  let saved = fallback.get(id)?.sheets;
  let available = Boolean(db) && !saved;
  if (!saved && db) {
    try {
      saved = await new Promise((resolve, reject) => {
        const request = db.transaction("pages").objectStore("pages").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } catch {
      throw new Error("Could not load the saved draft");
    }
  }
  if (version !== revision) return;
  sheets = saved ?? [newSheet()];
  index = 0;
  status.textContent = available ? (saved ? "已载入草稿" : "自动保存在本机") : "仅暂存在本页，请勿刷新";
  paper.style.pointerEvents = "";
  setEraser(false);
  redraw();
}

function draw(line, start = 0) {
  ctx.globalCompositeOperation = line.erase ? "destination-out" : "source-over";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#142f53";
  ctx.lineWidth = line.width;
  ctx.beginPath();
  const [x, y] = line.points[start];
  ctx.moveTo(x, y);
  if (line.points.length === 1) ctx.lineTo(x + .01, y);
  for (let i = start + 1; i < line.points.length; i++) ctx.lineTo(...line.points[i]);
  ctx.stroke();
}

function controls() {
  const empty = !sheets[index].strokes.length;
  undo.disabled = clear.disabled = empty;
  earlier.disabled = index === 0;
  later.disabled = index === sheets.length - 1;
  pageNumber.textContent = "第 " + (index + 1) + " / " + sheets.length + " 张";
}

function redraw() {
  const sheet = sheets[index];
  if (!sheet) return;
  paper.style.aspectRatio = "1000 / " + sheet.height;
  paper.width = 2000;
  paper.height = 2 * sheet.height;
  ctx.scale(2, 2);
  for (const line of sheet.strokes) draw(line);
  controls();
}

function setEraser(value) {
  erasing = value;
  pen.setAttribute("aria-pressed", String(!value));
  rubber.setAttribute("aria-pressed", String(value));
}

function point(event, bounds) {
  const unit = 1000 / bounds.width;
  return [Math.round((event.clientX - bounds.left) * unit), Math.round((event.clientY - bounds.top) * unit)];
}

paper.addEventListener("pointerdown", event => {
  if (pointer !== null || !sheets[index] || event.button !== 0 || !event.isPrimary) return;
  event.preventDefault();
  pointer = event.pointerId;
  paper.setPointerCapture(pointer);
  const bounds = paper.getBoundingClientRect();
  stroke = { erase: erasing, width: (erasing ? 22 : 2) * 1000 / bounds.width, points: [point(event, bounds)] };
  draw(stroke);
});

paper.addEventListener("pointermove", event => {
  if (pointer !== event.pointerId) return;
  const bounds = paper.getBoundingClientRect();
  const first = stroke.points.length - 1;
  const samples = event.getCoalescedEvents?.();
  for (const sample of samples?.length ? samples : [event]) stroke.points.push(point(sample, bounds));
  draw(stroke, first);
});

function finish(event) {
  if (pointer === null || (event && event.pointerId !== pointer)) return;
  if (event?.type === "pointerup") {
    const last = stroke.points.length - 1;
    stroke.points.push(point(event, paper.getBoundingClientRect()));
    draw(stroke, last);
  }
  pointer = null;
  sheets[index].strokes.push(stroke);
  controls();
  store();
}

for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) paper.addEventListener(type, finish);
window.addEventListener("pagehide", () => finish());
pen.onclick = () => setEraser(false);
rubber.onclick = () => setEraser(true);
undo.onclick = () => {
  sheets[index].strokes.pop();
  redraw();
  store();
};
clear.onclick = () => {
  if (!confirm("清空当前这张草稿纸？")) return;
  sheets[index].strokes = [];
  redraw();
  store();
};
earlier.onclick = () => { index--; redraw(); };
later.onclick = () => { index++; redraw(); };
append.onclick = () => {
  index = sheets.push(newSheet()) - 1;
  setEraser(false);
  redraw();
  store();
};
