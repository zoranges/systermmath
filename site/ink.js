"use strict";

// 压感手写叠加层：使用 Pointer Events 采集真实笔压，
// 对鼠标/触摸则用速度模拟压感，绘制可变宽度笔触。

const STORAGE_KEY = "math-i-ink-v1";
const MAX_STORED_STROKES = 600;

const TOOLS = {
  pen: { label: "笔", alpha: 1, widthFactor: 1 },
  highlighter: { label: "荧光笔", alpha: 0.32, widthFactor: 3.2 },
  eraser: { label: "橡皮", alpha: 1, widthFactor: 1 },
};

const COLORS = ["#1d1d1f", "#0071e3", "#cc0b1e", "#1d7a37", "#b86b00"];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function createInkOverlay() {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  let tool = "pen";
  let color = COLORS[0];
  let baseWidth = 3;
  let strokes = [];
  let current = null;
  let pointerType = "mouse";

  // ---- DOM ----
  const host = document.createElement("div");
  host.className = "ink-overlay";
  host.setAttribute("aria-hidden", "true");
  host.hidden = true;

  const canvas = document.createElement("canvas");
  canvas.className = "ink-canvas";
  canvas.style.touchAction = "none";
  host.append(canvas);

  const committed = document.createElement("canvas");
  const vctx = canvas.getContext("2d");
  const cctx = committed.getContext("2d");

  // ---- 工具栏 ----
  const bar = document.createElement("div");
  bar.className = "ink-bar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "手写工具");

  const makeBtn = (icon, label, onClick, active) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ink-btn" + (active ? " is-active" : "");
    b.title = label;
    b.setAttribute("aria-label", label);
    b.innerHTML = icon;
    b.addEventListener("click", (e) => {
      e.preventDefault();
      onClick(b);
    });
    return b;
  };

  const toolButtons = new Map();
  for (const key of Object.keys(TOOLS)) {
    const icons = {
      pen: '<svg viewBox="0 0 24 24"><path d="m4 20 1.5-4.5L18 3l3 3L8.5 18.5 4 20Z"/></svg>',
      highlighter: '<svg viewBox="0 0 24 24"><path d="M4 20h16M6 16l10-10 3 3-10 10-4 1 1-4Z"/></svg>',
      eraser: '<svg viewBox="0 0 24 24"><path d="m4 14 8-8 6 6-8 8H6l-2-4v-2Zm10-6 4 4"/></svg>',
    };
    const btn = makeBtn(icons[key], TOOLS[key].label, () => setTool(key), key === tool);
    toolButtons.set(key, btn);
    bar.append(btn);
  }

  const sep = document.createElement("span");
  sep.className = "ink-sep";
  bar.append(sep);

  const swatches = document.createElement("span");
  swatches.className = "ink-swatches";
  for (const c of COLORS) {
    const s = document.createElement("button");
    s.type = "button";
    s.className = "ink-swatch" + (c === color ? " is-active" : "");
    s.title = c;
    s.style.background = c;
    s.setAttribute("aria-label", "颜色 " + c);
    s.addEventListener("click", (e) => {
      e.preventDefault();
      color = c;
      swatches.querySelectorAll(".ink-swatch").forEach((el) => el.classList.remove("is-active"));
      s.classList.add("is-active");
    });
    swatches.append(s);
  }
  bar.append(swatches);

  const sep2 = document.createElement("span");
  sep2.className = "ink-sep";
  bar.append(sep2);

  const widthWrap = document.createElement("label");
  widthWrap.className = "ink-width";
  widthWrap.innerHTML =
    '<span class="ink-width-label" aria-hidden="true">粗细</span>' +
    '<input type="range" min="1" max="9" step="1" value="3" aria-label="笔触粗细">';
  const widthInput = widthWrap.querySelector("input");
  widthInput.addEventListener("input", () => {
    baseWidth = Number(widthInput.value);
  });
  bar.append(widthWrap);

  const sep3 = document.createElement("span");
  sep3.className = "ink-sep";
  bar.append(sep3);

  const undoBtn = makeBtn(
    '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-4"/></svg>',
    "撤销",
    () => undo(),
  );
  const clearBtn = makeBtn(
    '<svg viewBox="0 0 24 24"><path d="M6 7h12M9 7V5h6v2M7 7l1 13h8l1-13"/></svg>',
    "清空",
    () => clearAll(),
  );
  const closeBtn = makeBtn(
    '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    "关闭手写",
    () => hide(),
  );
  bar.append(undoBtn, clearBtn, closeBtn);

  host.append(bar);

  // 浮动开关按钮
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "ink-toggle";
  toggle.title = "打开手写草稿";
  toggle.setAttribute("aria-label", "打开手写草稿");
  toggle.innerHTML =
    '<svg viewBox="0 0 24 24"><path d="m4 20 1.5-4.5L18 3l3 3L8.5 18.5 4 20Z"/></svg>';
  toggle.addEventListener("click", () => {
    if (host.hidden) show();
    else hide();
  });

  document.body.append(toggle, host);

  // ---- 尺寸 ----
  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    committed.width = canvas.width;
    committed.height = canvas.height;
    vctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redrawAll();
  }

  function redrawAll() {
    cctx.clearRect(0, 0, canvas.width, canvas.height);
    vctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of strokes) drawStroke(cctx, s);
    vctx.drawImage(committed, 0, 0, canvas.width, canvas.height, 0, 0, window.innerWidth, window.innerHeight);
  }

  // ---- 工具 ----
  function setTool(next) {
    tool = next;
    for (const [key, btn] of toolButtons) btn.classList.toggle("is-active", key === tool);
  }

  function pointWidth(stroke, pressure, velocity) {
    let p;
    if (stroke.pressureActive) {
      // 真实笔压：按本笔内观测到的压力范围归一化到 0..1
      const span = Math.max(0.08, stroke.maxP - stroke.minP);
      p = clamp((pressure - stroke.minP) / span, 0, 1);
    } else {
      // 无有效压感：用平滑后的速度模拟（慢粗快细）
      const v = clamp(velocity, 0.4, 4.0);
      p = clamp(1 - (v - 0.4) / 3.6, 0.1, 1);
    }
    // 宽度映射到 0.25x ~ 1.0x，让粗细差异明显可见
    const w = baseWidth * (0.25 + 0.75 * p) * TOOLS[stroke.tool].widthFactor;
    return Math.max(0.5, w);
  }

  function drawStroke(ctx, stroke) {
    const pts = stroke.points;
    if (!pts.length) return;
    const alpha = TOOLS[stroke.tool].alpha;
    ctx.save();
    if (stroke.tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
    } else {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = stroke.color;
      ctx.strokeStyle = stroke.color;
    }
    if (pts.length === 1) {
      const p = pts[0];
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    const left = [];
    const right = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let dx = next.x - prev.x;
      let dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const hw = pts[i].w / 2;
      left.push([pts[i].x + nx * hw, pts[i].y + ny * hw]);
      right.push([pts[i].x - nx * hw, pts[i].y - ny * hw]);
    }
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i < left.length; i++) ctx.lineTo(left[i][0], left[i][1]);
    ctx.lineTo(right[right.length - 1][0], right[right.length - 1][1]);
    for (let i = right.length - 2; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
    ctx.fill();
    // 圆头端点
    const a = pts[0];
    const b = pts[pts.length - 1];
    ctx.beginPath();
    ctx.arc(a.x, a.y, a.w / 2, 0, Math.PI * 2);
    ctx.arc(b.x, b.y, b.w / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function renderCurrent() {
    vctx.clearRect(0, 0, canvas.width, canvas.height);
    vctx.drawImage(committed, 0, 0, canvas.width, canvas.height, 0, 0, window.innerWidth, window.innerHeight);
    if (current) drawStroke(vctx, current);
  }

  // ---- 输入 ----
  function localPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    pointerType = e.pointerType || "mouse";
    canvas.setPointerCapture?.(e.pointerId);
    const p = localPoint(e);
    const pr = e.pressure ?? 0.5;
    current = {
      tool,
      color,
      baseWidth,
      minP: pr,
      maxP: pr,
      vel: undefined,
      pressureActive: false,
      _t: e.timeStamp,
      points: [{
        x: p.x,
        y: p.y,
        pr,
        w: Math.max(0.5, baseWidth * 0.6 * TOOLS[tool].widthFactor),
      }],
    };
    renderCurrent();
  }

  function onMove(e) {
    if (!current) return;
    if (!(e.buttons & 1) && pointerType === "mouse") return;
    const p = localPoint(e);
    const last = current.points[current.points.length - 1];
    const dist = Math.hypot(p.x - last.x, p.y - last.y);
    if (dist < 0.6) return;

    // 速度：dt 过小时复用上次速度，避免时间戳异常导致跳变
    const dt = e.timeStamp - current._t;
    current._t = e.timeStamp;
    const rawVel = dt < 4 ? (current.vel ?? 1.0) : (dist / dt) * 16;
    current.vel = current.vel === undefined ? rawVel : current.vel * 0.65 + rawVel * 0.35;

    const pr = e.pressure ?? 0.5;
    current.minP = Math.min(current.minP, pr);
    current.maxP = Math.max(current.maxP, pr);
    const range = current.maxP - current.minP;
    const wasActive = current.pressureActive;
    current.pressureActive = current.points.length >= 5 && range > 0.06;

    // 首次检测到有效压感时，按归一化压力重算已有各点宽度，保证过渡连续
    if (current.pressureActive && !wasActive) {
      const span = Math.max(0.08, range);
      for (const pt of current.points) {
        const pn = clamp((pt.pr - current.minP) / span, 0, 1);
        pt.w = Math.max(0.5, baseWidth * (0.25 + 0.75 * pn) * TOOLS[current.tool].widthFactor);
      }
    }

    const w = pointWidth(current, pr, current.vel);
    const mid = {
      x: (last.x + p.x) / 2,
      y: (last.y + p.y) / 2,
      pr: (last.pr + pr) / 2,
      w: (last.w + w) / 2,
    };
    current.points.push(mid, { x: p.x, y: p.y, w, pr });
    renderCurrent();
  }

  function onUp() {
    if (!current) return;
    if (current.points.length > 0) {
      drawStroke(cctx, current);
      strokes.push(current);
      persist();
    }
    current = null;
    renderCurrent();
  }

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerleave", onUp);

  // 阻止页面滚动
  canvas.addEventListener("wheel", (e) => e.preventDefault(), { passive: false });

  // ---- 操作 ----
  function undo() {
    strokes.pop();
    redrawAll();
    persist();
  }

  function clearAll() {
    strokes = [];
    redrawAll();
    persist();
  }

  // ---- 持久化 ----
  function persist() {
    try {
      const data = strokes.slice(-MAX_STORED_STROKES).map((s) => ({
        tool: s.tool,
        color: s.color,
        baseWidth: s.baseWidth,
        points: s.points.map((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.w * 10) / 10]),
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      /* storage unavailable */
    }
  }

  function restore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (Array.isArray(data)) {
        strokes = data
          .filter((s) => s && Array.isArray(s.points))
          .map((s) => ({
            tool: TOOLS[s.tool] ? s.tool : "pen",
            color: s.color || COLORS[0],
            baseWidth: s.baseWidth || 3,
            points: s.points.map((p) => ({ x: p[0], y: p[1], w: p[2] })),
          }));
      }
    } catch {
      strokes = [];
    }
  }

  // ---- 显隐 ----
  function show() {
    host.hidden = false;
    host.setAttribute("aria-hidden", "false");
    toggle.classList.add("is-active");
    toggle.setAttribute("aria-pressed", "true");
    document.body.style.overflow = "hidden";
    resize();
  }

  function hide() {
    host.hidden = true;
    host.setAttribute("aria-hidden", "true");
    toggle.classList.remove("is-active");
    toggle.setAttribute("aria-pressed", "false");
    document.body.style.overflow = "";
  }

  window.addEventListener("resize", () => {
    if (!host.hidden) resize();
  });

  restore();

  return { show, hide, toggle: () => (host.hidden ? show() : hide()) };
}

// 页面加载后自动挂载
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => createInkOverlay());
} else {
  createInkOverlay();
}
