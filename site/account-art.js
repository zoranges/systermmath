// A family of streamlines wraps around a rotating guilloché rosette.
const tau = Math.PI * 2;

function paint(ctx, w, h, t) {
  const cx = w * .742;
  const cy = h * .515;
  const radius = Math.min(h * .44, w * .18);
  ctx.clearRect(0, 0, w, h);

  // Each streamline is labelled by v. As the current approaches the
  // rosette it splits and accelerates around the outer petals.
  function stream(u, v) {
    const bend = Math.exp(-(((u * w - cx) / (radius * 1.16)) ** 2));
    const ripple = Math.sin(9 * u - t * .72 + v * 1.8);
    const base = h * (.855 + .145 * v + .082 * ripple);
    const side = Math.tanh(v * 3.5);
    const orbit = cy + radius * (side + .27 * v + .065 * ripple);
    return base + bend * (orbit - base);
  }

  const current = ctx.createLinearGradient(0, 0, w, 0);
  current.addColorStop(0, "#6baaff");
  current.addColorStop(.54, "#6deadd");
  current.addColorStop(1, "#c0ffe5");
  ctx.strokeStyle = current;
  ctx.lineWidth = .7;
  for (let i = 0; i <= 30; i++) {
    const v = i / 15 - 1;
    ctx.globalAlpha = .11 + .32 * Math.abs(v);
    ctx.beginPath();
    for (let x = 0; x <= w + 2; x += 2) ctx.lineTo(x, stream(x / w, v));
    ctx.stroke();
  }
  ctx.lineCap = "round";
  ctx.fillStyle = "#e2fff5";
  for (let i = 0; i < 80; i++) {
    const v = (i * .618034 % 1) * 2 - 1;
    const speed = .086 + .04 * Math.cos(4 * v);
    const u = (i * .414214 + t * speed) % 1;
    const light = .55 + .38 * Math.sin(12 * u + 7 * v - t);
    ctx.globalAlpha = light;
    ctx.lineWidth = .55 + light;
    ctx.beginPath();
    for (let k = 4; k >= 0; k--) {
      const a = u - k * speed * .055;
      ctx.lineTo(a * w, stream(a, v));
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(u * w, stream(u, v), .55 + light, 0, tau);
    ctx.fill();
  }

  // Keep the moving stream quiet behind the title on narrow screens.
  ctx.save();
  ctx.scale(w, h);
  const shade = ctx.createRadialGradient(.23, .35, .24, .23, .35, .38);
  shade.addColorStop(0, "white");
  shade.addColorStop(1, "transparent");
  ctx.globalCompositeOperation = "destination-out";
  ctx.globalAlpha = 1;
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 1, 1);
  ctx.restore();

  // Opposing harmonics produce closed, interlaced loops without a seam.
  const threads = ctx.createLinearGradient(-radius, radius, radius, -radius);
  threads.addColorStop(0, "#8dc9ff");
  threads.addColorStop(.55, "#90fff0");
  threads.addColorStop(1, "#ffffdb");
  ctx.strokeStyle = threads;
  ctx.globalAlpha = .72;
  ctx.lineWidth = .72;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(.18 * t);
  for (let i = 0; i < 22; i++) {
    const offset = i * tau / 22;
    ctx.beginPath();
    for (let step = 0; step <= 360; step++) {
      const a = step * tau / 360;
      const r = radius * (.66 + .22 * Math.cos(10 * a + offset)
        + .12 * Math.sin(5 * a - offset - t * .58));
      ctx.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.rotate(-.32 * t);
  ctx.globalAlpha = .55;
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
    const scale = Math.min(devicePixelRatio, 2);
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
