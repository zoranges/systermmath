const tau = 2 * Math.PI;

function surface(u, depth, phase) {
  return .24 * Math.sin(7 * u + depth * 2.7 + phase)
    + .16 * Math.sin(10 * u - depth * 2 - phase) + depth * .55;
}

function drawBanner(ctx, width, height, rise) {
  const card = height - rise;
  const lines = width < 320 ? 31 : 46;
  const steps = Math.ceil(width);
  const fade = ctx.createLinearGradient(0, 0, width, 0);
  fade.addColorStop(0, "transparent");
  fade.addColorStop(width < 450 ? .3 : .12, "transparent");
  fade.addColorStop(.52, "#fffb");
  fade.addColorStop(.72, "white");
  fade.addColorStop(1, "#fff9");

  // Contrast the exposed crest against the page and light the fold inside the card.
  const color = ctx.createLinearGradient(0, 0, 0, height);
  color.addColorStop(0, "#027780");
  color.addColorStop(rise / height, "#26bdb9");
  color.addColorStop(.43, "#a5ffe4");
  color.addColorStop(1, "#72b5fc");
  ctx.strokeStyle = color;
  for (let line = 0; line <= lines; line++) {
    const depth = line / lines;
    const highlight = Math.exp(-(((depth - .76) / .16) ** 2));
    ctx.lineWidth = line === 0 ? 1.6 : .88;
    ctx.globalAlpha = .86 - .56 * depth + .42 * highlight;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const crest = Math.exp(-(((u - .69 - .15 * depth) / .165) ** 2));
      const swell = .13 * Math.sin(tau * (1.55 * u + .32 * depth - .32));
      const base = rise + card * (.41 + .37 * depth + swell);
      const y = base * (1 - crest) + (4 + depth * card * .77) * crest;
      ctx.lineTo(u * width, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = "source-over";
}

function createTide(ctx, width, height, seed) {
  const narrow = width < 650;
  const rows = narrow ? 56 : 76;
  const columns = Math.ceil(Math.min(width / 3, 540));
  const grid = Array.from({ length: rows + 1 }, () => new Float32Array(columns + 1));
  const fade = ctx.createLinearGradient(0, 0, width, 0);
  fade.addColorStop(0, "#68cbe695");
  fade.addColorStop(.42, "#99cfff89");
  fade.addColorStop(.82, "#7cf7d6bb");
  fade.addColorStop(1, "#b4fff3a0");

  function drawMesh(phase) {
    ctx.strokeStyle = fade;
    ctx.lineWidth = narrow ? .87 : 1;
    for (let row = 0; row <= rows; row++) {
      const depth = row / rows;
      ctx.beginPath();
      for (let col = 0; col <= columns; col++) {
        const u = col / columns;
        const edge = (2 * u - 1) ** 2;
        const swell = .022 * Math.sin(15 * u + 4 * depth + seed - phase);
        const wave = surface(u, depth, phase) + swell;
        const y = height * (.72 - .13 * edge + (wave - .275) * (.49 + .18 * edge));
        grid[row][col] = y;
        ctx.lineTo(u * width, y);
      }
      ctx.stroke();
    }

    // Bend the cross threads in the current, sampling the same surface.
    ctx.strokeStyle = "#a7ebe943";
    ctx.lineWidth = .7;
    ctx.beginPath();
    const spacing = narrow ? 16 : 22;
    for (let x = -spacing; x <= width + spacing; x += spacing) {
      let connected = false;
      for (let row = 0; row <= rows; row++) {
        const offset = spacing * .82 * Math.sin(5 * row / rows + 6 * x / width + phase);
        const u = (x + offset) / width;
        if (u < 0 || u > 1) {
          connected = false;
          continue;
        }
        const y = sample(row, u);
        if (connected) ctx.lineTo(x + offset, y);
        else ctx.moveTo(x + offset, y);
        connected = true;
      }
    }
    ctx.stroke();
  }

  function sample(row, u) {
    const col = u * columns;
    const left = Math.min(columns - 1, Math.floor(col));
    return grid[row][left] + (grid[row][left + 1] - grid[row][left]) * (col - left);
  }

  // Two counter-rotating harmonics braid a fine guilloché edge along the crest.
  function drawBraid(phase) {
    const turns = Math.max(5, Math.round(width / 108));
    const radius = Math.min(height * .042, width * .048, 44);
    const steps = turns * 52;
    ctx.strokeStyle = "#b1f5e67a";
    ctx.lineWidth = .82;
    for (let strand = 0; strand < 12; strand++) {
      const offset = strand * tau / 12;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const angle = tau * turns * u - phase + seed;
        const loop = angle + offset;
        const amplitude = radius * (.72 + .28 * Math.cos(9 * u - phase));
        const x = u * width + amplitude * .6 * Math.sin(loop);
        const y = sample(3, u) + amplitude * (.8 * Math.cos(loop) + .4 * Math.sin(2 * angle - offset));
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  function flowHeight(depth, u) {
    const position = depth * rows;
    const row = Math.min(rows - 1, Math.floor(position));
    const y = sample(row, u);
    return y + (sample(row + 1, u) - y) * (position - row);
  }

  // Move tracers through a time-varying velocity field in surface coordinates.
  const tracers = Array.from({ length: Math.min(330, Math.ceil(width * .28)) }, () => ({
    u: Math.random(), depth: Math.random(), light: Math.random(),
  }));
  let previous = 0;
  function drawFlow(time, phase) {
    const dt = Math.max(0, Math.min(.05, (time - previous) / 1000));
    previous = time;
    ctx.lineCap = "round";
    for (const point of tracers) {
      const speed = .11 + .07 * Math.sin(point.depth * tau + phase - 4 * point.u);
      point.u = (point.u + speed * dt) % 1;
      point.depth += .12 * Math.sin(9 * point.u + seed - phase) * Math.sin(Math.PI * point.depth) * dt;
      const x = point.u * width;
      const y = flowHeight(point.depth, point.u);
      const start = Math.max(0, point.u - speed * .075);
      ctx.globalAlpha = .3 + .7 * point.light;
      ctx.strokeStyle = "#b6fff89c";
      ctx.lineWidth = .7 + point.light;
      ctx.beginPath();
      ctx.moveTo(start * width, flowHeight(point.depth, start));
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = "#ecfffa";
      ctx.beginPath();
      ctx.arc(x, y, .65 + 1.25 * point.light, 0, tau);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  return time => {
    const phase = time * .00165;
    ctx.clearRect(0, 0, width, height);
    drawMesh(phase);
    drawBraid(phase);
    drawFlow(time, phase);
  };
}

for (const canvas of document.querySelectorAll(".tides")) {
  const ctx = canvas.getContext("2d");
  if (!ctx) continue;
  const cover = canvas.hasAttribute("data-cover");
  const animate = cover && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const seed = animate ? Math.random() * tau : 0;
  const start = performance.now();
  let draw;
  new ResizeObserver(() => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * scale;
    canvas.height = height * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (cover) {
      draw = createTide(ctx, width, height, seed);
      draw(animate ? performance.now() - start : 0);
    } else {
      drawBanner(ctx, width, height, height - canvas.parentElement.clientHeight);
    }
  }).observe(canvas);
  if (animate) {
    requestAnimationFrame(function frame(time) {
      draw?.(time - start);
      requestAnimationFrame(frame);
    });
  }
}
