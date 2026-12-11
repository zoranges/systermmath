// Heights, velocities and acceleration are measured in CSS pixels and seconds.
// Each droplet falls towards a point on the surface. At impact, its fragments
// follow their own ballistic arcs while wave fronts travel out across the water.
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const tau = Math.PI * 2;

function bead(ctx, x, y, radius, stretch) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(radius, radius * stretch);
  const body = ctx.createRadialGradient(-.38, -.46, .10, .04, .12, 1.04);
  body.addColorStop(0, 'rgba(240,255,255,.9)');
  body.addColorStop(.24, 'rgba(166,227,226,.76)');
  body.addColorStop(.48, 'rgba(28,102,111,.68)');
  body.addColorStop(.77, 'rgba(15,67,76,.76)');
  body.addColorStop(1, 'rgba(223,255,248,.85)');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, tau);
  ctx.fill();
  ctx.restore();
}

function drawFall(ctx, x, y, drop) {
  const t = Math.min(drop.age, drop.fallTime);
  const height = Math.max(0, drop.height - .5 * drop.gravity * t * t);
  const altitude = height / drop.height;
  const size = drop.radius * (.75 + .30 * altitude);
  const shadowRadius = size * (1.1 + altitude * 1.5);
  ctx.beginPath();
  ctx.ellipse(x + 8 * altitude, y + 5 * altitude, shadowRadius, shadowRadius * .58, 0, 0, tau);
  ctx.fillStyle = 'rgba(3,47,55,' + (.19 * (1 - altitude) ** 2) + ')';
  ctx.fill();
  bead(ctx, x + drop.drift * altitude, y - height, size, 1 + .53 * (t / drop.fallTime) ** 2);
}

function drawStrike(ctx, x, y, drop, t) {
  // Refracted shadow and sunlit crest occupy opposite edges of each wave.
  for (let i = 0; i < 3; i++) {
    const time = t - i * .105;
    if (time <= 0 || time >= .94) continue;
    const progress = time / .94;
    const radius = 2.5 + drop.radius * 11 * (1 - (1 - progress) ** 1.65);
    const alpha = Math.min(time * 26, 1) * (1 - progress) ** 1.55 / (1 + i * .56);
    ctx.lineWidth = .65 + .65 * (1 - progress);
    ctx.strokeStyle = 'rgba(3,65,78,' + (.51 * alpha) + ')';
    ctx.beginPath();
    ctx.ellipse(x, y + 1.15, radius, radius * .62, -.10, 0, tau);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(218,255,246,' + (.83 * alpha) + ')';
    ctx.beginPath();
    ctx.ellipse(x, y, radius, radius * .62, -.10, -.31, 3.87);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(182,238,230,' + (.43 * alpha) + ')';
    ctx.beginPath();
    ctx.ellipse(x, y - .35, radius, radius * .62, -.10, 4.18, 5.75);
    ctx.stroke();
  }
  for (const spray of drop.spray) {
    const height = spray.rise * t - .5 * drop.gravity * t * t;
    if (height <= 0) continue;
    // Project both radial velocity across the surface and height above it.
    const sx = x + spray.vx * t;
    const sy = y + spray.vy * t * .62 - height;
    bead(ctx, sx, sy, spray.radius, 1 + .2 * Math.abs(spray.rise - drop.gravity * t) / spray.rise);
  }
}

export function createWaterPhysics(host, onImpact) {
  const layer = document.createElement('canvas');
  layer.className = 'water-gravity';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  (host.querySelector('.water-stage') || host).append(layer);
  const ctx = layer.getContext('2d');
  const events = new AbortController();
  const listener = { signal: events.signal };
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let frame = 0, lastTime, gesture;
  let drops = [], intro;
  const displacement = { x: 0, y: 0 }, tilt = { x: 0, y: 0 };
  const target = { x: 0, y: 0 }, velocity = { x: 0, y: 0 };
  let limit = 25, moving = false;

  function slosh(dt) {
    if (!moving || dt === 0) return;
    // Exact damped spring over one frame. With the hand released, gravity
    // pulls the displaced surface through equilibrium and back to level.
    const held = gesture?.dragging;
    const omega = held ? 17 : 8.6, damping = held ? .82 : .34;
    const decay = omega * damping;
    const freq = omega * Math.sqrt(1 - damping * damping);
    const attenuation = Math.exp(-decay * dt);
    const sine = Math.sin(freq * dt), cosine = Math.cos(freq * dt);
    moving = false;
    for (const axis of ['x', 'y']) {
      const offset = displacement[axis] - target[axis];
      const speed = velocity[axis];
      displacement[axis] = target[axis] + attenuation *
        (offset * cosine + (speed + decay * offset) * sine / freq);
      velocity[axis] = attenuation * (speed * cosine - (decay * speed + omega * omega * offset) * sine / freq);
      if (Math.abs(displacement[axis] - target[axis]) < .045 && Math.abs(velocity[axis]) < .18) {
        displacement[axis] = target[axis];
        velocity[axis] = 0;
      } else moving = true;
      tilt[axis] = clamp(displacement[axis] / limit, -1, 1);
    }
  }

  function wake() {
    if (!frame && !paused && !document.hidden && (drops.length || moving)) frame = requestAnimationFrame(tick);
  }

  function tick(now) {
    frame = 0;
    const dt = lastTime === undefined ? 0 : Math.min((now - lastTime) / 1000, .07);
    lastTime = now;
    slosh(dt);
    if (!drops.length) {
      if (!moving) lastTime = undefined;
      wake();
      return;
    }
    const w = layer.clientWidth, h = layer.clientHeight;
    if (w < 1 || h < 1) { drops = []; lastTime = undefined; return; }
    const ratio = Math.min(devicePixelRatio || 1, 1.5);
    const bw = Math.ceil(w * ratio), bh = Math.ceil(h * ratio);
    if (layer.width !== bw || layer.height !== bh) {
      layer.width = bw;
      layer.height = bh;
    }
    if (ctx) {
      ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
      ctx.clearRect(0, 0, w, h);
    }
    for (const d of drops) {
      d.age += dt;
      const x = d.x * w, y = d.y * h;
      if (d.age < d.fallTime) {
        if (ctx) drawFall(ctx, x, y, d);
      } else {
        if (!d.hit) { d.hit = true; onImpact?.(d.x, d.y, d.strength); }
        if (ctx) drawStrike(ctx, x, y, d, d.age - d.fallTime);
      }
    }
    drops = drops.filter(d => d.age < d.fallTime + 1.17);
    if (!drops.length && !moving) lastTime = undefined;
    wake();
  }

  function drop(x, y, strength = 1) {
    if (paused || document.hidden || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const h = layer.clientHeight;
    if (h < 1) return;
    strength = clamp(strength, .55, 1.45);
    const gravity = clamp(h * 1.8, 880, 1700);
    const height = Math.min(clamp(h * .17, 65, 165), Math.max(12, y * h + 4));
    const radius = clamp(h * .0074, 4, 7) * Math.sqrt(strength);
    const spray = [];
    const phase = Math.random() * tau;
    for (let i = 0; i < 8; i++) {
      const a = phase + i * tau / 8 + Math.random() * .22;
      const speed = (43 + Math.random() * 75) * strength;
      spray.push({ vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        rise: Math.sqrt(2 * gravity * (9 + Math.random() * 18)) * strength,
        radius: radius * (.16 + .19 * Math.random()) });
    }
    if (drops.length >= 12) drops.shift();
    drops.push({ x: clamp(x, 0, 1), y: clamp(y, 0, 1), strength, height, gravity, radius, spray,
      drift: (Math.random() - .5) * radius * 2, age: 0, fallTime: Math.sqrt(2 * height / gravity), hit: false });
    wake();
  }

  function suspend() {
    release();
    cancelAnimationFrame(frame);
    frame = 0;
    lastTime = undefined;
  }

  function release() {
    if (!gesture) return;
    if (gesture.dragging) {
      // Preserve a short flick even if down/move/up occur between two frames.
      const factor = Math.min(4, 1000 / Math.max(1, performance.now() - gesture.startTime));
      velocity.x += (target.x - displacement.x) * factor;
      velocity.y += (target.y - displacement.y) * factor;
      target.x = target.y = 0;
      moving = true;
    }
    const id = gesture.id;
    gesture = undefined;
    if (host.hasPointerCapture(id)) host.releasePointerCapture(id);
    wake();
  }

  host.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary) { release(); return; }
    if (paused || e.target.closest('a,button,input,select,textarea,[contenteditable="true"]')) return;
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, startTime: performance.now(), dragging: false };
  }, listener);
  host.addEventListener('pointermove', e => {
    if (!gesture || gesture.id !== e.pointerId) return;
    const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
    if (!gesture.dragging) {
      if (Math.hypot(dx, dy) < 8) return;
      gesture.dragging = true;
      clearTimeout(intro);
      host.setPointerCapture(e.pointerId);
    }
    const span = Math.min(layer.clientWidth, layer.clientHeight);
    limit = clamp(span * .05, 18, 30);
    target.x = limit * Math.tanh(dx / Math.max(55, span * .20));
    target.y = limit * Math.tanh(dy / Math.max(55, span * .20));
    moving = true;
    wake();
  }, listener);
  host.addEventListener('pointerup', e => {
    if (!gesture || gesture.id !== e.pointerId) return;
    const isTap = !gesture.dragging && Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) < 8;
    release();
    if (!isTap) return;
    const b = layer.getBoundingClientRect();
    const x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
      clearTimeout(intro);
      drop(x, y);
    }
  }, listener);
  const cancel = e => { if (gesture?.id === e.pointerId) release(); };
  host.addEventListener('pointercancel', cancel, listener);
  host.addEventListener('lostpointercapture', e => { if (e.target === host) cancel(e); }, listener);
  host.addEventListener('pointerleave', e => { if (!gesture?.dragging) cancel(e); }, listener);
  document.addEventListener('visibilitychange', () => document.hidden ? suspend() : wake(), listener);
  window.addEventListener('pagehide', suspend, listener);
  window.addEventListener('pageshow', wake, listener);
  if (!paused) intro = setTimeout(() => drop(.69, .73, .90), 650);

  return {
    drop,
    displacement,
    tilt,
    setPaused(value) {
      paused = Boolean(value);
      if (paused) { clearTimeout(intro); suspend(); }
      else wake();
    },
    dispose() {
      clearTimeout(intro);
      paused = true;
      suspend();
      events.abort();
      drops = [];
      layer.remove();
    },
  };
}
