// A rectangular tray covers the screen when it lies flat. As it stands up,
// its free surface becomes a line perpendicular to the projected gravity.
const SVG = 'http://www.w3.org/2000/svg';
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function advanceSpring(state, target, dt, damping, frequency) {
  const offset = state.value - target;
  const decay = Math.exp(-damping * dt);
  const sine = Math.sin(frequency * dt), cosine = Math.cos(frequency * dt);
  const velocity = state.velocity;
  state.value = target + decay * (offset * cosine + (velocity + damping * offset) * sine / frequency);
  state.velocity = decay * (velocity * cosine -
    (damping * velocity + (damping ** 2 + frequency ** 2) * offset) * sine / frequency);
}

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
  path.setAttribute('stroke', 'rgba(230,255,250,.8)');
  path.setAttribute('stroke-width', '4');
  path.setAttribute('stroke-linejoin', 'round');
  edge.append(path);
  stage.append(edge);
  let width = 1, height = 1;
  const tilt = {value: 0, velocity: 0};
  const angle = {value: 0, velocity: 0};
  let targetTilt = 0, targetAngle = 0, clipped = false;
  let lastClip = '';

  function setGravity(pose, instant) {
    const bearing = Math.atan2(pose.x, pose.y);
    // Near horizontal, tiny sensor fluctuations can point in any direction.
    // Keep the previous bearing until there is a meaningful downhill component.
    const difference = bearing - angle.value;
    const nextAngle = pose.tilt > .075
      ? angle.value + Math.atan2(Math.sin(difference), Math.cos(difference))
      : targetAngle;
    if (Math.abs(pose.tilt - targetTilt) < .003 && Math.abs(nextAngle - targetAngle) < .006) return false;
    if (instant || tilt.value < .04) {
      angle.value = nextAngle;
      angle.velocity = 0;
    }
    targetTilt = pose.tilt;
    targetAngle = nextAngle;
    return true;
  }

  function render(dt, clock, drag, still) {
    // Move the bearing and water level independently. A rebound through zero
    // tilt cannot reverse gravity and send the entire pool to the opposite edge.
    if (still) {
      tilt.value = targetTilt;
      angle.value = targetAngle;
      tilt.velocity = angle.velocity = 0;
    } else if (dt > 0) {
      advanceSpring(tilt, targetTilt, dt, 3.6, 5.7);
      advanceSpring(angle, targetAngle, dt, 4.6, 6.2);
    }
    const downX = Math.sin(angle.value), downY = Math.cos(angle.value);
    const level = Math.max(0, tilt.value);
    const travel = clamp(tilt.velocity * 12, -32, 32);
    const turn = clamp(angle.velocity * level * 10, -32, 32);
    const flowX = downX * travel + downY * turn;
    const flowY = downY * travel - downX * turn;
    const layout = poolLayout(width, height, downX * level, downY * level);
    if (!layout) {
      if (clipped) { stage.style.clipPath = ''; edge.style.display = 'none'; clipped = false; lastClip = ''; }
      return {sx: 1, sy: 1, x: 0, y: 0, flowX, flowY};
    }
    clipped = true;
    const { nx, ny, cut } = layout, tx = ny, ty = -nx;
    const energy = Math.min(1, layout.dry * 16);
    const wave = still ? 0 : energy * Math.min(19, Math.hypot(flowX, flowY) * .53 + Math.hypot(drag.x, drag.y) * .17);
    const amplitude = energy * Math.min(width, height) * .006;
    const tangentHalf = (Math.abs(tx) * width + Math.abs(ty) * height) / 2 + 5;
    const far = Math.hypot(width, height) * 1.1;
    const points = [];
    // An even sampling of the same free surface drives the visible meniscus
    // and the clipping polygon for the photo, shader, fish and drop canvases.
    const segments = Math.max(32, Math.min(84, Math.ceil(tangentHalf / 9)));
    for (let i = 0; i <= segments; i++) {
      const u = i / segments, along = (2 * u - 1) * tangentHalf;
      const d = cut + amplitude * (Math.sin(u * 11.7 - clock * 2.4) +
        .31 * Math.sin(u * 23.2 + clock * 2.1 + .8)) +
        wave * Math.sin(u * Math.PI * 2 - clock * 5);
      points.push([(width / 2 + tx * along + nx * d).toFixed(2),
                   (height / 2 + ty * along + ny * d).toFixed(2)]);
    }
    const contour = 'M' + points.map(p => p.join(' ')).join('L');
    edge.style.display = 'block';
    for (const along of [tangentHalf, -tangentHalf]) {
      points.push([(width / 2 + tx * along + nx * far).toFixed(2),
                   (height / 2 + ty * along + ny * far).toFixed(2)]);
    }
    const clip = 'polygon(' + points.map(([x,y]) => x + 'px ' + y + 'px').join(',') + ')';
    if (clip !== lastClip) {
      path.setAttribute('d', contour);
      stage.style.clipPath = clip;
      lastClip = clip;
    }
    return {...layout.fish, flowX, flowY};
  }
  function resize() {
    width = Math.max(1, stage.clientWidth);
    height = Math.max(1, stage.clientHeight);
  }
  resize();
  return { resize, setGravity, render };
}
