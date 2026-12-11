import { drawingSync } from "./drawing-sync.js";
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
let sheets = [];
let index = 0;
let erasing = false;
let pointer = null;
let stroke;

function newSheet() {
  return { height: matchMedia("(max-width: 42rem)").matches ? 910 : 625, strokes: [] };
}

const sync = drawingSync({
  status, finish,
  decode(saved) {
    if (saved === null) return [newSheet()];
    if (!Array.isArray(saved) || !saved.length || !saved.every(sheet =>
      [625, 910].includes(sheet?.height) && Array.isArray(sheet.strokes) &&
      sheet.strokes.every(line => line?.width > 0 && Array.isArray(line.points) &&
        line.points.length && line.points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))))) {
      throw new Error("草稿数据无法读取");
    }
    return saved;
  },
  activate(value) {
    sheets = value || [];
    index = 0;
    paper.style.pointerEvents = value ? "" : "none";
    for (const button of [pen, rubber, undo, clear, earlier, later, append]) button.disabled = !value;
    pageNumber.textContent = "";
    ctx.clearRect(0, 0, paper.width, paper.height);
    setEraser(false);
    if (value) redraw();
  },
});

export function openDraft(id) {
  // The workbook can render while the cloud request is pending.
  sync.open("draft:" + id);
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
  sync.changed();
}

for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) paper.addEventListener(type, finish);
pen.onclick = () => setEraser(false);
rubber.onclick = () => setEraser(true);
undo.onclick = () => {
  finish();
  sheets[index].strokes.pop();
  redraw();
  sync.changed();
};
clear.onclick = () => {
  finish();
  if (!confirm("清空当前这张草稿纸？")) return;
  sheets[index].strokes = [];
  redraw();
  sync.changed();
};
earlier.onclick = () => { finish(); index--; redraw(); };
later.onclick = () => { finish(); index++; redraw(); };
append.onclick = () => {
  finish();
  index = sheets.push(newSheet()) - 1;
  setEraser(false);
  redraw();
  sync.changed();
};
