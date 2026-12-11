// A rectangular tray covers the screen when it lies flat. As it stands up,
// its free surface becomes a line perpendicular to the projected gravity.
const SVG = 'http://www.w3.org/2000/svg';
const flat = Object.freeze({ sx: 1, sy: 1, x: 0, y: 0 });
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// Distance from the highest corner to the line which exposes a given area.
// Projecting a rectangle onto a normal gives the sum of two uniform intervals.
export function depthAtArea(a, b, dry) {
  if (dry > .5) return a + b - depthAtArea(a, b, 1 - dry);
  const [small, large] = a < b ? [a, b] : [b, a];
  if (small === 0) return dry * large;
  return dry < small / (2 * large) ? Math.sqrt(2 * small * large * dry) : large * dry + small / 2;
}

export function poolLayout(width, height, gx, gy) {
  const magnitude = Math.hypot(gx, gy);
  if (magnitude <= .035) return null;
  const nx = gx / magnitude, ny = gy / magnitude;
  const t = clamp((magnitude - .035) / .965, 0, 1);
  const dry = .55 * t * t * (3 - 2 * t);
  const xSpan = Math.abs(nx) * width, ySpan = Math.abs(ny) * height;
  const depth = depthAtArea(xSpan, ySpan, dry);
  // Map the original fish tracks into a rectangle inscribed in the pool.
  // Axes tangent to the waterline keep their full span. This also transforms
  // swimming velocities, so the fish still face the direction of travel.
  const factor = depth / (Math.abs(nx) * xSpan + Math.abs(ny) * ySpan);
  let shrinkX = factor * Math.abs(nx), shrinkY = factor * Math.abs(ny);
  if (shrinkX > .85) {
    shrinkX = .85;
    shrinkY = (depth - shrinkX * xSpan) / ySpan;
  } else if (shrinkY > .85) {
    shrinkY = .85;
    shrinkX = (depth - shrinkY * ySpan) / xSpan;
  }
  return { nx, ny, dry, cut: depth - (xSpan + ySpan) / 2,
    fish: { sx: 1 - shrinkX, sy: 1 - shrinkY,
      x: nx > 0 ? width * shrinkX : 0, y: ny > 0 ? height * shrinkY : 0 } };
}

export function createWaterline(stage) {
  const edge = document.createElementNS(SVG, 'svg');
  edge.setAttribute('aria-hidden', 'true');
  edge.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;display:none';
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'rgba(236,255,249,.9)');
  path.setAttribute('stroke-width', '3.5');
  path.setAttribute('stroke-linejoin', 'round');
  edge.append(path);
  stage.append(edge);
  let width = 1, height = 1;
  const aim = { x: 0, y: 0 }, position = { x: 0, y: 0 }, speed = { x: 0, y: 0 };
  let sampled = false, clipped = false;

  function setGravity({x, y, tilt}, instant) {
    if (sampled && Math.hypot(aim.x - x * tilt, aim.y - y * tilt) < .001) return false;
    aim.x = x * tilt;
    aim.y = y * tilt;
    if (instant || !sampled) {
      position.x = aim.x; position.y = aim.y;
      speed.x = speed.y = 0;
    }
    sampled = true;
    return true;
  }

  function render(dt, clock, drag, still) {
    // Exact underdamped oscillator. The line leans, rebounds, and settles
    // as the tablet changes direction. A paused scene tracks posture directly.
    if (still) {
      position.x = aim.x; position.y = aim.y;
      speed.x = speed.y = 0;
    } else if (dt > 0 && sampled) {
      const decay = Math.exp(-6 * dt), sine = Math.sin(7 * dt), cosine = Math.cos(7 * dt);
      for (const key of ['x', 'y']) {
        const delta = position[key] - aim[key], v = speed[key];
        position[key] = aim[key] + decay * (delta * cosine + (v + 6 * delta) * sine / 7);
        speed[key] = decay * (v * cosine - (6 * v + 85 * delta) * sine / 7);
      }
    }
    const layout = poolLayout(width, height, position.x, position.y);
    if (!layout) {
      if (clipped) { stage.style.clipPath = ''; edge.style.display = 'none'; clipped = false; }
      return flat;
    }
    clipped = true;
    const { nx, ny, cut } = layout, tx = ny, ty = -nx;
    const wave = still ? 0 : Math.min(13, Math.hypot(speed.x, speed.y) * 4 + Math.hypot(drag.x, drag.y) * .13);
    const amplitude = Math.min(1, layout.dry * 16) * (Math.min(width, height) * .004 + wave);
    const tangentHalf = (Math.abs(tx) * width + Math.abs(ty) * height) / 2 + 5;
    const far = Math.hypot(width, height) * 1.1;
    const points = [];
    // An even sampling of the same free surface drives the visible meniscus
    // and the clipping polygon for the photo, shader, fish and drop canvases.
    const segments = Math.max(32, Math.min(84, Math.ceil(tangentHalf / 9)));
    for (let i = 0; i <= segments; i++) {
      const u = i / segments, along = (2 * u - 1) * tangentHalf;
      const d = cut + amplitude * (Math.sin(u * 11.7 - clock * 1.5) +
        .34 * Math.sin(u * 23.2 + clock * 1.1 + .8));
      points.push([(width / 2 + tx * along + nx * d).toFixed(2),
                   (height / 2 + ty * along + ny * d).toFixed(2)]);
    }
    path.setAttribute('d', 'M' + points.map(p => p.join(' ')).join('L'));
    edge.style.display = 'block';
    for (const along of [tangentHalf, -tangentHalf]) {
      points.push([(width / 2 + tx * along + nx * far).toFixed(2),
                   (height / 2 + ty * along + ny * far).toFixed(2)]);
    }
    stage.style.clipPath = 'polygon(' + points.map(([x,y]) => x + 'px ' + y + 'px').join(',') + ')';
    return layout.fish;
  }
  function resize() {
    width = Math.max(1, stage.clientWidth);
    height = Math.max(1, stage.clientHeight);
  }
  resize();
  return { resize, setGravity, render };
}
