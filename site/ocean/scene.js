import { fishCount, onProgressChange } from '../progress.js';
import { createSchool } from './shore-fish.js';
import { createWaterPhysics } from './water-physics.js';
import { createWaterline } from './waterline.js';
import { createDeviceGravity } from './device-gravity.js';
import { connectGravityControls } from './sensor-controls.js';

const get = id => document.getElementById(id);
const canvas = get('ocean');
const expedition = get('expedition');
const image = get('water-surface');
const motion = get('motion');
const preference = matchMedia('(prefers-reduced-motion: reduce)');
const school = createSchool(canvas);
const pauseKey = 'math-i-shore-paused-v1';
let choice = null;
try { choice = localStorage.getItem(pauseKey); } catch { /* Session-only setting. */ }
let paused = choice === null ? preference.matches : choice === '1';
let count = fishCount(), elapsed = 0, lastFrame = null, frame = 0;
let tide = null;
const physics = createWaterPhysics(expedition, (x, y, strength) => tide?.disturb(x,y,strength,elapsed));
const waterline = createWaterline(expedition.querySelector('.water-stage'));
const gravityControls = connectGravityControls();
const deviceGravity = createDeviceGravity({
  onChange(pose) {
    if (waterline.setGravity(pose, paused)) requestFrame();
  },
  onStatus: gravityControls.update,
});
gravityControls.bind(deviceGravity);

function requestFrame() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
}
function draw(now) {
  frame = 0;
  const dt = !paused && lastFrame !== null ? Math.min(.09, (now-lastFrame) / 1000) : 0;
  elapsed += dt;
  lastFrame = now;
  const {x,y} = physics.displacement;
  const habitat = waterline.render(dt, elapsed, physics.displacement, paused);
  school.render(elapsed, count, x + habitat.flowX * .35, y + habitat.flowY * .35, habitat);
  if (tide) {
    try { tide.render(elapsed, x + habitat.flowX, y + habitat.flowY); }
    catch { tide = null; get('tide').hidden = true; }
  }
  if (!paused) requestFrame();
}
function resize() {
  tide?.resize();
  waterline.resize();
  school.resize();
  requestFrame();
}
function updateCount(next) {
  count = next;
  canvas.dataset.fishCount = String(count);
  canvas.setAttribute('aria-label', '海水中有 ' + count + ' 条小鱼。');
  requestFrame();
}
function setPaused(value) {
  paused = value;
  physics.setPaused(value);
  lastFrame = null;
  const action = paused ? '继续海水和鱼群动画' : '暂停海水和鱼群动画';
  motion.setAttribute('aria-pressed', String(paused));
  motion.setAttribute('aria-label', action);
  motion.title = action;
  requestFrame();
}
motion.addEventListener('click', () => {
  choice = paused ? '0' : '1';
  setPaused(!paused);
  try { localStorage.setItem(pauseKey, choice); } catch { /* The control still works without storage. */ }
});
preference.addEventListener('change', () => { if (choice === null) setPaused(preference.matches); });
setPaused(paused);
updateCount(count);
onProgressChange(updateCount);
new ResizeObserver(resize).observe(expedition);
function resetFrameClock() {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  lastFrame = null;
}
document.addEventListener('visibilitychange', () => { resetFrameClock(); requestFrame(); });
window.addEventListener('pagehide', resetFrameClock);
window.addEventListener('pageshow', () => { resetFrameClock(); requestFrame(); });
resize();
// The fish and gravity remain available while Three.js initializes the water surface.
import('./tide.js').then(({createTide}) => {
  tide = createTide(get('tide'), image, requestFrame);
  resize();
}).catch(() => { /* The full water photograph remains visible. */ });

const fullscreen = get('fullscreen');
fullscreen.disabled = !document.fullscreenEnabled;
fullscreen.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await expedition.requestFullscreen();
  } catch { get('status').textContent = '当前窗口无法切换全屏。'; }
});
document.addEventListener('fullscreenchange', () => {
  fullscreen.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
});

// Modulated surf noise plays only after the listener turns it on.
let audio;
const sound = get('sound');
sound.addEventListener('click', async () => {
  try {
    if (!audio) {
      audio = new AudioContext();
      const buffer = audio.createBuffer(1, audio.sampleRate * 10, audio.sampleRate);
      const wave = buffer.getChannelData(0);
      let brown = 0;
      for (let i = 0; i < wave.length; i++) {
        const white = Math.random() * 2 - 1;
        const phase = 2 * Math.PI * i / wave.length;
        const wash = .5 + .42 * Math.sin(phase - .4 * Math.sin(phase));
        brown = .953 * brown + .047 * white;
        wave[i] = (.42 * brown + .035 * white) * wash;
      }
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const surf = audio.createBiquadFilter();
      surf.type = 'lowpass';
      surf.frequency.value = 1600;
      source.connect(surf).connect(audio.destination);
      source.start();
      await audio.resume();
    } else if (audio.state === 'running') await audio.suspend();
    else await audio.resume();
    sound.setAttribute('aria-pressed', String(audio.state === 'running'));
  } catch { get('status').textContent = '当前浏览器无法播放海浪声。'; }
});
window.addEventListener('pagehide', () => {
  if (audio?.state === 'running') {
    audio.suspend().then(() => sound.setAttribute('aria-pressed', 'false')).catch(() => {});
  }
});
