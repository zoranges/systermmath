// Small schooling fish seen from above. Cache a cycle of tail strokes for each
// coat so a full question bank can swim without rebuilding paths every frame.
const TAU = 2 * Math.PI;
const FRAMES = 16;
const CELL_W = 96;
const CELL_H = 48;
const COATS = [
  { back: '#204f59', flank: '#769ca1', silver: '#f2f5e1', fin: '#467779', width: 1.0 },
  { back: '#193e51', flank: '#7d9fa8', silver: '#dfeff0', fin: '#547f88', width: 0.86 },
  { back: '#335655', flank: '#81aa9e', silver: '#e6efe1', fin: '#5b8683', width: 1.13 },
];

function paintFish(ctx, coat, phase) {
  const bend = x => {
    const distance = Math.max(0, (9 - x) / 26);
    return distance * distance * 5.35 * Math.sin(phase + x * 0.061);
  };
  const move = (x, y) => ctx.moveTo(x, bend(x) + y * coat.width);
  const line = (x, y) => ctx.lineTo(x, bend(x) + y * coat.width);
  const curve = (x1, y1, x2, y2, x, y) =>
    ctx.bezierCurveTo(x1, bend(x1) + y1 * coat.width, x2, bend(x2) + y2 * coat.width,
                      x, bend(x) + y * coat.width);
  const tail = -17 + 1.4 * (1 - Math.cos(phase * 2));
  ctx.fillStyle = coat.fin;
  ctx.globalAlpha = 0.81;
  ctx.beginPath();
  move(-8.6, -0.72); curve(-12, -1.15, tail + 2, -3.6, tail, -4.05);
  curve(tail + 0.4, -2.6, -13.9, -0.6, -13.5, 0);
  curve(-14.0, 0.9, tail + 0.6, 2.65, tail + 0.2, 3.8);
  curve(tail + 3.6, 3.25, -11.9, 0.85, -8.6, 0.72);
  ctx.closePath(); ctx.fill();
  // Paired translucent pectorals spread obliquely behind the gills.
  for (const side of [-1, 1]) {
    const spread = .88 + .12 * Math.sin(phase + side * .35);
    ctx.globalAlpha = 0.60;
    ctx.beginPath();
    move(5.3, 1.9 * side); curve(3.5, 3.3 * side, 0.2, 5.55 * side * spread, -1.4, 5.4 * side * spread);
    curve(-1, 4.0 * side, 1.2, 2.3 * side, 2.8, 1.65 * side); ctx.fill();
  }
  ctx.globalAlpha = 1;
  const skin = ctx.createLinearGradient(0, -3.5 * coat.width, 0, 3.7 * coat.width);
  skin.addColorStop(0, coat.silver); skin.addColorStop(0.22, coat.flank);
  skin.addColorStop(0.52, coat.back); skin.addColorStop(0.77, coat.flank);
  skin.addColorStop(1, coat.fin);
  ctx.fillStyle = skin;
  ctx.beginPath();
  move(15.2, 0);
  curve(15.1, -1.25, 12.25, -2.55, 8.2, -3.08);
  curve(2.8, -3.92, -2, -3.12, -5.9, -1.88);
  curve(-8.6, -0.97, -10.2, -0.62, -11.25, -0.64);
  line(-11.25, 0.64);
  curve(-8.2, 0.84, -6.9, 1.42, -4.4, 2.21);
  curve(0.15, 3.67, 5.0, 3.48, 8.85, 2.99);
  curve(12.2, 2.44, 15.0, 1.28, 15.2, 0);
  ctx.fill();
  // A narrow reflection follows the flank rather than filling the whole body.
  ctx.lineCap = 'round';
  ctx.strokeStyle = coat.silver;
  ctx.lineWidth = 0.48;
  ctx.globalAlpha = 0.88;
  ctx.beginPath(); move(-6.4, -1.02); curve(-0.5, -2.1, 4.8, -2.8, 8.8, -2.08); ctx.stroke();
  ctx.globalAlpha = 0.57; ctx.strokeStyle = coat.back; ctx.lineWidth = 0.54;
  ctx.beginPath(); move(8.6, -2.39); curve(7.0, -1.7, 6.95, 1.3, 8.4, 2.4); ctx.stroke();
  ctx.globalAlpha = 0.85; ctx.fillStyle = coat.back;
  ctx.beginPath(); move(3.2, -0.45); curve(1.95, -1.28, -0.5, -1.15, -3.9, -0.28);
  curve(-1.4, 0.25, 0.65, 0.13, 3.2, -0.45); ctx.fill();
  ctx.globalAlpha = 1;
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#263b37';
    ctx.beginPath(); ctx.ellipse(11.45, 1.76 * side * coat.width, 0.86, 0.57, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = coat.silver;
    ctx.beginPath(); ctx.arc(11.68, 1.60 * side * coat.width, 0.24, 0, TAU); ctx.fill();
  }
}

function atlasPair() {
  const makeCanvas = () => {
    const canvas = document.createElement('canvas');
    canvas.width = CELL_W * FRAMES;
    canvas.height = CELL_H * COATS.length;
    return canvas;
  };
  const fish = makeCanvas(), shadows = makeCanvas();
  const ctx = fish.getContext('2d');
  for (let row = 0; row < COATS.length; row++) {
    for (let frame = 0; frame < FRAMES; frame++) {
      ctx.setTransform(2.4, 0, 0, 2.4, (frame + 0.5) * CELL_W, (row + 0.5) * CELL_H);
      paintFish(ctx, COATS[row], TAU * frame / FRAMES);
    }
  }
  const shadow = shadows.getContext('2d');
  shadow.filter = 'blur(2px)';
  shadow.drawImage(fish, 0, 0);
  shadow.filter = 'none';
  shadow.globalCompositeOperation = 'source-in';
  shadow.fillStyle = '#294c43';
  shadow.fillRect(0, 0, shadows.width, shadows.height);
  return { fish, shadows };
}

// The first ten fish occupy three groups. Adding a fish leaves existing
// positions untouched. Each group shares a course and individuals keep station.
function random(id) {
  let hash = Math.imul(id + 1, 0x21f0aaad);
  hash = Math.imul(hash ^ (hash >>> 15), 0x735a2d97);
  return ((hash ^ (hash >>> 15)) >>> 0) / 4294967296;
}

export function createSchool(canvas) {
  const ctx = canvas.getContext('2d', {alpha: true});
  if (!ctx) return {render() {}, resize() {}, dispose() {}};
  const sprites = atlasPair();
  const groups = [], fish = [];
  let width = 0, height = 0, scale = 1, lengthScale = 1;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    scale = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * scale), h = Math.round(height * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    lengthScale = Math.max(.85, Math.min(1.42, Math.sqrt(width / 920)));
  }

  function addMember(index) {
    const groupId = Math.floor(index / 4);
    if (!groups[groupId]) {
      groups[groupId] = {
        phase: groupId * 2.21 - .73,
        pace: .092 + .024 * random(groupId + 32),
        radius: .25 + .11 * random(groupId + 66),
        lane: [.23, .71, .53][groupId % 3] + (random(groupId + 56) - .5) * .07,
        depth: .2 + .78 * random(groupId + 71),
        coat: groupId % COATS.length,
      };
    }
    const group = groups[groupId];
    const slot = index % 4;
    fish.push({
      group,
      spacing: (slot - 1.5) * .20 + .055 * random(index + 5),
      offsetX: (random(index + 41) - 0.5) * .055,
      offsetY: [-.022,.028,-.04,.009][slot] + (random(index + 7) - .5) * .019,
      length: (33 + 8 * random(index + 11)) * (1 - .19 * group.depth),
      phase: random(index + 24) * TAU,
      beat: TAU * (1.7 + random(index + 19) * 0.8),
      opacity: .90 - .13 * group.depth + .06 * random(index + 9),
    });
  }

  function render(timeSeconds, count, driftX, driftY, habitat) {
    const total = Math.max(0, Math.floor(count));
    while (fish.length < total) addMember(fish.length);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const clock = timeSeconds * Math.min(2, Math.max(.62, Math.sqrt(1040 / width)));
    for (let i = 0; i < total; i++) {
      const f = fish[i], g = f.group;
      // Each group alternates a brief surge and a longer glide. The derivative
      // of the path gives every fish its heading through the banking turns.
      const surge = g.phase + .83 * clock;
      const angle = g.phase + g.pace * clock + .035 * Math.sin(surge) + f.spacing;
      const rate = g.pace + .035 * .83 * Math.cos(surge);
      const bend = 2 * angle + g.phase;
      const drift = f.phase + clock * .51;
      const parallax = .59 - .24 * g.depth;
      const x = habitat.x + habitat.sx * (width * (.5 + g.radius * Math.sin(angle) + f.offsetX)
        + 2 * Math.sin(drift) + driftX * parallax);
      const y = habitat.y + habitat.sy * (height * (g.lane + .112 * Math.cos(angle) + .03 * Math.sin(bend) + f.offsetY)
        + 2 * Math.cos(drift) + driftY * parallax);
      const dx = habitat.sx * (width * g.radius * Math.cos(angle) * rate + 1.02 * Math.cos(drift));
      const dy = habitat.sy * (height * (-.112 * Math.sin(angle) + .06 * Math.cos(bend)) * rate - 1.02 * Math.sin(drift));
      const speed = Math.hypot(dx, dy) || 1;
      const c = scale * dx / speed, s = scale * dy / speed;
      const frame = Math.floor((timeSeconds * f.beat + f.phase) * FRAMES / TAU) % FRAMES;
      const length = lengthScale * f.length;
      const w = length * 1.24, h = w * CELL_H / CELL_W;
      const sx = frame * CELL_W, sy = g.coat * CELL_H;
      ctx.setTransform(c, s, -s, c, (x + length * 0.12) * scale, (y + length * 0.17) * scale);
      ctx.globalAlpha = .12 + .09 * g.depth;
      ctx.drawImage(sprites.shadows, sx, sy, CELL_W, CELL_H, -w / 2, -h / 2, w, h);
      ctx.setTransform(c, s, -s, c, x * scale, y * scale);
      ctx.globalAlpha = f.opacity;
      ctx.drawImage(sprites.fish, sx, sy, CELL_W, CELL_H, -w / 2, -h / 2, w, h);
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  resize();
  return {
    render, resize,
    dispose() {
      sprites.fish.width = sprites.shadows.width = 1;
      fish.length = groups.length = 0;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}
