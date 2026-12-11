import { drawingSync } from "./drawing-sync.js";
"use strict";

// 压感手写叠加层：使用 Pointer Events 采集真实笔压，
// 对鼠标/触摸则用速度模拟压感，绘制可变宽度笔触。

// 笔型：minW/maxW 是压力映射到宽度的区间（0..1 压力 → minW..maxW 倍 baseWidth），
// widthFactor 为基础缩放，taper 为起收笔渐尖比例，texture 为颗粒感强度。
const PENS = {
  pencil: {
    label: "铅笔", widthFactor: 1.0, minW: 0.42, maxW: 1.0,
    alpha: 0.82, texture: 0.55, taper: 0.2, blend: "source-over",
  },
  pen: {
    label: "中性笔", widthFactor: 1.0, minW: 0.34, maxW: 1.0,
    alpha: 1, texture: 0, taper: 0.08, blend: "source-over",
  },
  brush: {
    label: "毛笔", widthFactor: 1.5, minW: 0.1, maxW: 1.0,
    alpha: 0.95, texture: 0.4, taper: 0.3, blend: "source-over",
  },
  marker: {
    label: "马克笔", widthFactor: 2.3, minW: 0.8, maxW: 1.0,
    alpha: 0.55, texture: 0.12, taper: 0, blend: "source-over",
  },
  highlighter: {
    label: "荧光笔", widthFactor: 3.6, minW: 0.9, maxW: 1.0,
    alpha: 0.3, texture: 0, taper: 0, blend: "source-over",
  },
  eraser: {
    label: "橡皮", widthFactor: 7, minW: 0.5, maxW: 1.0,
    alpha: 1, texture: 0, taper: 0, blend: "destination-out",
  },
};

const PEN_ICONS = {
  pencil: '<svg viewBox="0 0 24 24"><path d="M3 21l1.5-4.5L17 4l3 3L7.5 19.5 3 21Z"/><path d="M15 6l3 3"/></svg>',
  pen: '<svg viewBox="0 0 24 24"><path d="M4 20l2.5-7.5L18 4l2 2-8.5 11.5L4 20Z"/><path d="M16 6l2 2"/></svg>',
  brush: '<svg viewBox="0 0 24 24"><path d="M14 4l6 6-3 3-6-6 3-3Z"/><path d="M11 9l-7 7c-1 2 0 4 2 4s3-1 3-2l6-6"/><path d="M9 13c-1 1-2 2-3 2"/></svg>',
  marker: '<svg viewBox="0 0 24 24"><path d="M4 20h12l4-4-4-8H8l-4 8v4Z"/><path d="M8 8l4-4"/></svg>',
  highlighter: '<svg viewBox="0 0 24 24"><path d="M4 20h16M6 16l10-10 3 3-10 10-4 1 1-4Z"/></svg>',
  eraser: '<svg viewBox="0 0 24 24"><path d="m4 14 8-8 6 6-8 8H6l-2-4v-2Zm10-6 4 4"/></svg>',
};

const COLORS = ["#1d1d1f", "#0071e3", "#cc0b1e", "#1d7a37", "#b86b00", "#ffffff"];

// 颗粒纹理（铅笔/毛笔用）
const NOISE = (() => {
  const size = 96;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d");
  const img = x.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
    img.data[i + 3] = Math.random() * 140;
  }
  x.putImageData(img, 0, 0);
  return c;
})();

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function createInkOverlay() {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  let pen = "pen";
  let color = COLORS[0];
  let baseWidth = 3;
  let strokes = [];
  let ready = false;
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

  // 笔型选择器（下拉面板）
  const penBtn = document.createElement("button");
  penBtn.type = "button";
  penBtn.className = "ink-pen";
  penBtn.setAttribute("aria-haspopup", "listbox");
  penBtn.setAttribute("aria-expanded", "false");
  penBtn.innerHTML = '<span class="ink-pen-icon"></span><span class="ink-pen-label"></span><svg class="ink-pen-caret" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>';
  const penIconEl = penBtn.querySelector(".ink-pen-icon");
  const penLabelEl = penBtn.querySelector(".ink-pen-label");

  const penMenu = document.createElement("div");
  penMenu.className = "ink-pen-menu";
  penMenu.setAttribute("role", "listbox");
  penMenu.hidden = true;
  for (const key of Object.keys(PENS)) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "ink-pen-item" + (key === pen ? " is-active" : "");
    item.setAttribute("role", "option");
    item.dataset.pen = key;
    item.innerHTML = PEN_ICONS[key] + "<span>" + PENS[key].label + "</span>";
    item.addEventListener("click", (e) => {
      e.preventDefault();
      setPen(key);
      closePenMenu();
    });
    penMenu.append(item);
  }

  function renderPenButton() {
    penIconEl.innerHTML = PEN_ICONS[pen];
    penLabelEl.textContent = PENS[pen].label;
    penMenu.querySelectorAll(".ink-pen-item").forEach((el) => {
      el.classList.toggle("is-active", el.dataset.pen === pen);
    });
  }

  function openPenMenu() {
    penMenu.hidden = false;
    penBtn.setAttribute("aria-expanded", "true");
  }
  function closePenMenu() {
    penMenu.hidden = true;
    penBtn.setAttribute("aria-expanded", "false");
  }
  penBtn.addEventListener("click", (e) => {
    e.preventDefault();
    if (penMenu.hidden) openPenMenu(); else closePenMenu();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!penMenu.hidden && !penMenu.contains(e.target) && e.target !== penBtn && !penBtn.contains(e.target)) {
      closePenMenu();
    }
  });

  bar.append(penBtn, penMenu);
  renderPenButton();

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

  const status = document.createElement("div");
  status.id = "ink-sync";
  status.hidden = true;
  document.body.append(toggle, host, status);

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
  function setPen(next) {
    pen = next;
    renderPenButton();
  }

  function pointWidth(stroke, pressure, velocity) {
    const pcfg = PENS[stroke.pen];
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
    const w = baseWidth * (pcfg.minW + (pcfg.maxW - pcfg.minW) * p) * pcfg.widthFactor;
    return Math.max(0.3, w);
  }

  function drawStroke(ctx, stroke) {
    const pts = stroke.points;
    if (!pts.length) return;
    const pcfg = PENS[stroke.pen] || PENS.pen;
    const n = pts.length;
    const taper = pcfg.taper;

    // 起收笔渐尖系数
    const effW = (i, w) => {
      if (n === 1 || taper <= 0) return w;
      const t = i / (n - 1);
      let f = 1;
      if (t < taper) f = t / taper;
      else if (t > 1 - taper) f = (1 - t) / taper;
      return Math.max(0.2, w * f);
    };

    ctx.save();
    ctx.globalCompositeOperation = pcfg.blend;
    if (pcfg.blend === "source-over") {
      ctx.globalAlpha = pcfg.alpha;
      ctx.fillStyle = stroke.color;
    }

    if (n === 1) {
      const p = pts[0];
      ctx.beginPath();
      ctx.arc(p.x, p.y, effW(0, p.w) / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    const left = [];
    const right = [];
    for (let i = 0; i < n; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(n - 1, i + 1)];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const hw = effW(i, pts[i].w) / 2;
      left.push([pts[i].x + nx * hw, pts[i].y + ny * hw]);
      right.push([pts[i].x - nx * hw, pts[i].y - ny * hw]);
    }

    // 一笔路径：带状多边形 + 两端圆头
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i < left.length; i++) ctx.lineTo(left[i][0], left[i][1]);
    ctx.lineTo(right[right.length - 1][0], right[right.length - 1][1]);
    for (let i = right.length - 2; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
    const a = pts[0];
    const b = pts[n - 1];
    const ra = effW(0, a.w) / 2;
    const rb = effW(n - 1, b.w) / 2;
    ctx.moveTo(a.x + ra, a.y);
    ctx.arc(a.x, a.y, ra, 0, Math.PI * 2);
    ctx.moveTo(b.x + rb, b.y);
    ctx.arc(b.x, b.y, rb, 0, Math.PI * 2);
    ctx.fill();

    // 颗粒质感（仅彩色笔）
    if (pcfg.texture > 0 && pcfg.blend === "source-over") {
      ctx.save();
      ctx.clip();
      ctx.globalAlpha = pcfg.texture * 0.5;
      ctx.globalCompositeOperation = "source-over";
      const pat = ctx.createPattern(NOISE, "repeat");
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function renderCurrent() {
    vctx.clearRect(0, 0, canvas.width, canvas.height);
    vctx.drawImage(committed, 0, 0, canvas.width, canvas.height, 0, 0, window.innerWidth, window.innerHeight);
    if (current) drawStroke(vctx, current);
  }

  // ---- 输入 ----
  const activePointers = new Set();
  const pointerPos = new Map();
  let activePointerId = null;
  let gestureMode = false;
  let gestureLast = null;
  let lastPenUpTime = 0;

  function localPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function midpointOfActivePointers() {
    let sx = 0, sy = 0, n = 0;
    for (const id of activePointers) {
      const pos = pointerPos.get(id);
      if (pos) { sx += pos.x; sy += pos.y; n++; }
    }
    return n ? { x: sx / n, y: sy / n } : null;
  }

  function startStroke(e, pt) {
    pointerType = pt;
    activePointerId = e.pointerId;
    try { canvas.setPointerCapture?.(e.pointerId); } catch { /* capture not available */ }
    const p = localPoint(e);
    const pr = e.pressure ?? 0.5;
    current = {
      pen,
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
        w: Math.max(0.3, baseWidth * 0.6 * PENS[pen].widthFactor),
      }],
    };
    renderCurrent();
  }

  function onDown(e) {
    if (!ready) return;
    if (e.button !== undefined && e.button !== 0) return;
    const pt = e.pointerType || "mouse";
    activePointers.add(e.pointerId);
    pointerPos.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 笔优先：任何时候笔按下都接管绘制（取消未完成的触摸笔画）
    if (pt === "pen") {
      if (current && pointerType !== "pen") {
        current = null;
        activePointerId = null;
      }
      gestureMode = false;
      gestureLast = null;
      startStroke(e, "pen");
      return;
    }

    // 触摸：手掌防误触 —— 笔正在使用或刚抬起 800ms 内，忽略触摸
    if (pt === "touch") {
      if (current && pointerType === "pen") return;
      if (performance.now() - lastPenUpTime < 800) return;

      // 已有另一根手指在画 → 进入手势模式（双指滚动），丢弃当前笔画
      if (activePointerId !== null && activePointerId !== e.pointerId) {
        gestureMode = true;
        current = null;
        activePointerId = null;
        gestureLast = midpointOfActivePointers();
        renderCurrent();
        return;
      }
      if (gestureMode) return;
    }

    // 鼠标或第一根手指：开始绘制
    if (activePointerId === null) {
      startStroke(e, pt);
    }
  }

  function onMove(e) {
    pointerPos.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 双指手势：滚动页面，不绘制
    if (gestureMode) {
      if (activePointers.size >= 2) {
        const mid = midpointOfActivePointers();
        if (mid && gestureLast) {
          window.scrollBy(gestureLast.x - mid.x, gestureLast.y - mid.y);
        }
        gestureLast = mid;
      }
      return;
    }

    if (!current || e.pointerId !== activePointerId) return;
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
        pt.w = Math.max(0.3, baseWidth * (PENS[current.pen].minW + (PENS[current.pen].maxW - PENS[current.pen].minW) * pn) * PENS[current.pen].widthFactor);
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

  function onUp(e) {
    activePointers.delete(e.pointerId);
    pointerPos.delete(e.pointerId);

    if (pointerType === "pen" && e.pointerId === activePointerId) {
      lastPenUpTime = performance.now();
    }

    if (e.pointerId !== activePointerId) {
      // 所有指针抬起后退出手势模式
      if (activePointers.size === 0) {
        gestureMode = false;
        gestureLast = null;
      }
      return;
    }

    if (current && current.points.length > 0) {
      drawStroke(cctx, current);
      strokes.push(current);
      sync.changed();
    }
    current = null;
    activePointerId = null;
    renderCurrent();

    if (activePointers.size === 0) {
      gestureMode = false;
      gestureLast = null;
    }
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
    finish();
    strokes.pop();
    redrawAll();
    sync.changed();
  }

  function clearAll() {
    finish();
    strokes.length = 0;
    redrawAll();
    sync.changed();
  }

  function finish() {
    if (activePointerId !== null) onUp({pointerId: activePointerId});
  }

  const sync = drawingSync({
    status, finish, visible: () => !host.hidden,
    encode(lines) {
      return lines.map(s => ({
        pen: s.pen, color: s.color, baseWidth: s.baseWidth,
        points: s.points.map(p => [Math.round(p.x), Math.round(p.y), Math.round(p.w * 10) / 10]),
      }));
    },
    decode(data) {
      if (data === null) return [];
      if (!Array.isArray(data)) throw new Error("批注数据无法读取");
      return data.map(s => ({
        pen: Object.hasOwn(PENS, s.pen) ? s.pen : "pen",
        color: s.color || COLORS[0],
        baseWidth: s.baseWidth || 3,
        points: s.points.map(p => {
          if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite) || p[2] < 0) {
            throw new Error("批注数据无法读取");
          }
          return {x: p[0], y: p[1], w: p[2]};
        }),
      }));
    },
    activate(value) {
      ready = Boolean(value);
      undoBtn.disabled = clearBtn.disabled = !ready;
      strokes = value || [];
      if (!host.hidden) redrawAll();
    },
  });

  // ---- 显隐 ----
  function show() {
    status.hidden = false;
    host.hidden = false;
    host.setAttribute("aria-hidden", "false");
    toggle.classList.add("is-active");
    toggle.setAttribute("aria-pressed", "true");
    document.body.style.overflow = "hidden";
    resize();
    sync.open("ink");
  }

  function hide() {
    sync.flushAll().then(() => {
      if (host.hidden && !status.querySelector("button")) status.hidden = true;
    }).catch(() => { status.hidden = false; });
    host.hidden = true;
    host.setAttribute("aria-hidden", "true");
    toggle.classList.remove("is-active");
    toggle.setAttribute("aria-pressed", "false");
    document.body.style.overflow = "";
  }

  window.addEventListener("resize", () => {
    if (!host.hidden) resize();
  });

  return { show, hide, toggle: () => (host.hidden ? show() : hide()) };
}

// 页面加载后自动挂载
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => createInkOverlay());
} else {
  createInkOverlay();
}
