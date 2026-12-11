// A family of phase-shifted curves, scaled to the banner or the launch screen.
for (const canvas of document.querySelectorAll(".tides")) {
  const context = canvas.getContext("2d");
  if (!context) continue;
  const cover = canvas.hasAttribute("data-cover");
  const animate = cover && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  let width = canvas.clientWidth;
  let height = canvas.clientHeight;
  const draw = time => {
    context.clearRect(0, 0, width, height);
    const drift = time * .00048;
    const fade = context.createLinearGradient(0, 0, width, 0);
    fade.addColorStop(0, cover ? "#68c7d380" : "#68c7d300");
    fade.addColorStop(.46, "#8abfee65");
    fade.addColorStop(.82, "#78f2d89c");
    fade.addColorStop(1, "#96efe97a");
    context.lineWidth = .9;
    context.strokeStyle = fade;
    const count = cover ? 64 : 38;
    for (let line = 0; line < count; line++) {
      const t = line / count;
      context.beginPath();
      for (let x = 0; x <= width + 3; x += 3) {
        const u = x / width;
        const wave = .24 * Math.sin(7 * u + t * 2.7 + drift)
          + .16 * Math.sin(10 * u - t * 2 - drift) + t * .55;
        const y = cover ? height * (.65 + wave * .34) : height * (.28 + wave);
        context.lineTo(x, y);
      }
      context.stroke();
    }
  };
  new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * scale;
    canvas.height = height * scale;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    draw(0);
  }).observe(canvas);
  if (animate) {
    const start = performance.now();
    requestAnimationFrame(function frame(time) {
      if (time - start > 3400) return;
      draw(time - start);
      requestAnimationFrame(frame);
    });
  }
}
