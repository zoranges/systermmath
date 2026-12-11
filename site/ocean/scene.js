import { fishCount, onProgressChange } from '../progress.js';
import { createShoreFish } from './shore-fish.js';

const get = id => document.getElementById(id);
const canvas = get('ocean');
const expedition = get('expedition');
const image = document.querySelector('.shore-view img');
const motion = get('motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const fish = createShoreFish(canvas);
const pauseKey = 'math-i-shore-paused-v1';
let count = fishCount(), paused = false;
try { paused = localStorage.getItem(pauseKey) === '1'; } catch { /* Session-only setting. */ }
let elapsed = 0, lastFrame = null, frame = 0;
let pointerX = 0, pointerY = 0;
let tide = null;

function requestFrame() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
}
function draw(now) {
  frame = 0;
  if (!paused && lastFrame !== null) {
    elapsed += (now - lastFrame) / 1000 * (reduced.matches ? .65 : 1);
  }
  lastFrame = now;
  fish.render(elapsed, count, pointerX, pointerY);
  if (!paused) requestFrame();
  if (tide) {
    try { tide.render(elapsed); }
    catch {
      tide = null;
      get('tide').hidden = true;
    }
  }
}
function resize() {
  if (image.clientWidth) tide?.resize();
  fish.resize();
  requestFrame();
}
function updateCount(next) {
  count = next;
  canvas.dataset.fishCount = String(count);
  canvas.setAttribute('aria-label', '沙滩旁的浅海中有 ' + count + ' 条小鱼。');
  requestFrame();
}
function setPaused(value) {
  paused = value;
  lastFrame = null;
  motion.setAttribute('aria-pressed', String(paused));
  motion.title = paused ? '继续播放海滩动画' : '暂停海滩动画';
  requestFrame();
}
motion.addEventListener('click', () => {
  setPaused(!paused);
  try {
    if (paused) localStorage.setItem(pauseKey, '1');
    else localStorage.removeItem(pauseKey);
  } catch { /* The button still works when storage is unavailable. */ }
});
reduced.addEventListener('change', () => { pointerX = pointerY = 0; });
setPaused(paused);
updateCount(count);
onProgressChange(updateCount);
new ResizeObserver(resize).observe(canvas.parentElement);
function resetFrameClock() {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  lastFrame = null;
}
document.addEventListener('visibilitychange', () => {
  resetFrameClock();
  requestFrame();
});
window.addEventListener('pagehide', resetFrameClock);
window.addEventListener('pageshow', () => {
  resetFrameClock();
  requestFrame();
});
canvas.addEventListener('pointermove', e => {
  if (paused || reduced.matches) return;
  pointerX = 2 * e.offsetX / canvas.clientWidth - 1;
  pointerY = 2 * e.offsetY / canvas.clientHeight - 1;
});
canvas.addEventListener('pointerleave', () => { pointerX = pointerY = 0; });
canvas.addEventListener('pointerdown', e => {
  const y = 1 - e.offsetY / canvas.clientHeight;
  if (!paused && !reduced.matches && y < .31) tide?.disturb(e.offsetX / canvas.clientWidth, y, elapsed);
});
resize();
// The shoal can swim while the optional water renderer is downloading.
import('./tide.js').then(({ createTide }) => {
  tide = createTide(get('tide'), image, requestFrame);
  resize();
}).catch(() => { /* The shoreline photograph and swimming fish remain available. */ });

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
