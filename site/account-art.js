// A family of streamlines wraps around a rotating guilloché rosette.
const tau = Math.PI * 2;

function paint(ctx, w, h, t) {
  ctx.clearRect(0, 0, w, h);
  const portrait = h > w;
  const radius = portrait ? Math.min(.42 * w, .23 * h) : Math.min(.25 * w, .385 * h);
  const cx = w * (portrait ? .78 : .835);
  const cy = h * (portrait ? .135 : .39);
  const strands = Math.min(78, Math.max(44, Math.ceil(w / 14)));
  const particles = Math.min(360, Math.ceil((w + h) / 6));
  // Soft pools of light move underneath the frosted surface.
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  glow.addColorStop(0, "#4ef6da38");
  glow.addColorStop(1, "#4ef6da00");
  const size = Math.min(w, h) * .39;
  ctx.save();
  ctx.translate(w * (.52 + .14 * Math.sin(.46 * t)), h * (.55 + .21 * Math.cos(.37 * t)));
  ctx.scale(size, size);
  ctx.fillStyle = glow;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();

  const current = ctx.createLinearGradient(0, h, w, 0);
  current.addColorStop(0, "#74b9ff");
  current.addColorStop(.52, "#62eddb");
  current.addColorStop(1, "#d7ffea");
  ctx.strokeStyle = current;
  ctx.lineCap = "round";
  ctx.fillStyle = "#e2fff5";

  // Warp a sheet of streamlines around the wheel, extending the current
  // diagonally across the taller mobile viewport.
  function stream(u, v) {
    const bend = Math.exp(-(((u * w - cx) / (radius * 1.19)) ** 2));
    const tide = Math.sin(7 * u - t * .45 + v * 2.5);
    // Carry the upper strands above the form in portrait orientation.
    const lift = portrait ? .32 * (1 - Math.tanh(6 * (v + .43))) : 0;
    const base = portrait ? 1.04 - .65 * u - lift * (1 - .84 * u) : .54 + .21 * u;
    const wave = h * (base + .235 * v + .132 * tide);
    const orbit = cy + radius * (.94 * Math.tanh(v * 4) + .42 * v + .08 * tide);
    return wave + bend * (orbit - wave);
  }

  ctx.lineWidth = .88;
  for (let i = 0; i <= strands; i++) {
    const v = 2 * i / strands - 1;
    ctx.globalAlpha = .15 + .35 * Math.abs(v);
    ctx.beginPath();
    for (let x = 0; x <= w + 3; x += 3) ctx.lineTo(x, stream(x / w, v));
    ctx.stroke();
  }
  for (let i = 0; i < particles; i++) {
    const v = (i * .618034 % 1) * 2 - 1;
    const speed = .052 + .025 * Math.cos(4 * v);
    const u = (i * .414214 + t * speed) % 1;
    const light = .56 + .4 * Math.sin(12 * u + 7 * v - t);
    ctx.globalAlpha = light;
    ctx.lineWidth = .6 + light;
    ctx.beginPath();
    for (let k = 4; k >= 0; k--) {
      const a = u - k * speed * .048;
      ctx.lineTo(a * w, stream(a, v));
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(u * w, stream(u, v), .7 + light * 1.25, 0, tau);
    ctx.fill();
  }
  rosette(ctx, cx, cy, radius, t, .78);
  rosette(ctx, w * .04, h * (portrait ? .97 : .93), radius * .88, -t, .38);
}

function rosette(ctx, cx, cy, radius, t, opacity) {
  // Opposing harmonics produce closed, interlaced loops without a seam.
  const threads = ctx.createLinearGradient(-radius, radius, radius, -radius);
  threads.addColorStop(0, "#8dc9ff");
  threads.addColorStop(.55, "#90fff0");
  threads.addColorStop(1, "#ffffdb");
  ctx.strokeStyle = threads;
  ctx.globalAlpha = opacity;
  ctx.lineWidth = .9;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(.064 * t);
  const steps = radius < 200 ? 360 : 640;
  for (let i = 0; i < 32; i++) {
    const offset = i * tau / 32;
    ctx.beginPath();
    for (let step = 0; step <= steps; step++) {
      const a = step * tau / steps;
      const r = radius * (.66 + .22 * Math.cos(10 * a + offset)
        + .12 * Math.sin(5 * a - offset - t * .36));
      ctx.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.rotate(-.15 * t);
  ctx.globalAlpha = opacity * .82;
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    for (let step = 0; step <= 180; step++) {
      const a = step * tau / 180;
      const r = radius * (.228 + .074 * Math.cos(8 * a + i * tau / 9) + .037 * Math.sin(7 * a - t));
      ctx.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function mount(canvas, ctx) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let frame, width, height;
  let last = 0;
  let elapsed = 0;
  function draw(now) {
    if (now - last >= 32) {
      elapsed += Math.min(now - last, 80) / 1000;
      last = now;
      paint(ctx, width, height, elapsed);
    }
    frame = requestAnimationFrame(draw);
  }
  function resize() {
    cancelAnimationFrame(frame);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height || document.hidden) return;
    // Keep the full-screen backing store bounded on high-density displays.
    const scale = Math.min(devicePixelRatio, 2, Math.sqrt(3000000 / (width * height)));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    paint(ctx, width, height, elapsed);
    if (!reduced.matches) frame = requestAnimationFrame(draw);
  }
  new ResizeObserver(resize).observe(canvas);
  reduced.addEventListener("change", resize);
  document.addEventListener("visibilitychange", resize);
}

const canvas = document.getElementById("account-art");
const ctx = canvas.getContext("2d");
if (ctx) mount(canvas, ctx);
