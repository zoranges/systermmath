import { fishCount, onProgressChange } from '../progress.js';
import { createShoreFish } from './shore-fish.js';
import { createTide } from './tide.js';

const get = id => document.getElementById(id);
const canvas = get('ocean');
const expedition = get('expedition');
const image = document.querySelector('.shore-view img');
const motion = get('motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const fish = createShoreFish(canvas);
let count = fishCount(), paused = reduced.matches;
let elapsed = 0, lastFrame = null, frame = 0;
let pointerX = 0, pointerY = 0;
const tide = createTide(get('tide'), image, requestFrame);

function requestFrame() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
}
function draw(now) {
  frame = 0;
  if (!paused && lastFrame !== null) elapsed += Math.min(.1, (now - lastFrame) / 1000);
  lastFrame = now;
  tide?.render(elapsed);
  fish.render(elapsed, count, pointerX, pointerY);
  if (!paused) requestFrame();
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
  requestFrame();
}
motion.addEventListener('click', () => setPaused(!paused));
reduced.addEventListener('change', e => setPaused(e.matches));
setPaused(paused);
updateCount(count);
onProgressChange(updateCount);
new ResizeObserver(resize).observe(expedition);
document.addEventListener('visibilitychange', () => {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  lastFrame = null;
  requestFrame();
});
canvas.addEventListener('pointermove', e => {
  if (paused) return;
  pointerX = 2 * e.clientX / canvas.clientWidth - 1;
  pointerY = 2 * e.clientY / canvas.clientHeight - 1;
});
canvas.addEventListener('pointerleave', () => { pointerX = pointerY = 0; });
canvas.addEventListener('pointerdown', e => {
  const y = 1 - e.clientY / canvas.clientHeight;
  if (!paused && y < .31) tide?.disturb(e.clientX / canvas.clientWidth, y, elapsed);
});
resize();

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
