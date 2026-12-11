import * as THREE from '../assets/vendor/three.module.min.js';

// When a GPU context is unavailable, refract the existing photo in narrow strips.
// Both renderers use the displayed image's crop and leave the dry beach still.
function createCanvasTide(previous, image, invalidate) {
  // A canvas that has owned a WebGL context cannot subsequently acquire a 2D one.
  const canvas = previous.cloneNode(false);
  canvas.style.removeProperty('visibility');
  previous.replaceWith(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const levels = [.625, .67, .714, .787, .865, .936, 1];
  const sourceRows = new Float64Array(levels.length);
  const targetRows = new Float64Array(levels.length);
  let top = 0, frameHeight = 1, crop = 1, left = 0, strips = 1;
  let lastDraw = -Infinity, splashX = 0, splashY = 0, splashTime = -100;
  function resize() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height || !image.naturalWidth || !image.clientWidth) return;
    const density = Math.min(devicePixelRatio, 1.35, 1280 / width);
    canvas.width = Math.max(1, Math.round(width * density));
    canvas.height = Math.max(1, Math.round(height * density));
    frameHeight = canvas.height * canvas.parentElement.clientHeight / height;
    top = frameHeight - canvas.height;
    crop = image.naturalWidth * width / image.getBoundingClientRect().width;
    left = (image.naturalWidth - crop) / 2;
    strips = Math.max(14, Math.ceil(canvas.width / 24));
    for (let i = 0; i < levels.length; i++) {
      sourceRows[i] = levels[i] * image.naturalHeight;
      targetRows[i] = levels[i] * frameHeight - top;
    }
    lastDraw = -Infinity;
  }
  image.addEventListener('load', () => { resize(); invalidate(); });
  resize();
  return {
    resize,
    disturb(x, y, t) { splashX = x; splashY = y; splashTime = t; },
    render(t) {
      if (!image.complete || !image.naturalWidth || t - lastDraw < 1 / 30) return;
      lastDraw = t;
      const age = t - splashTime;
      const aspect = canvas.width / frameHeight;
      for (let col = 0; col < strips; col++) {
        const u = (col + .5) / strips, x = u * aspect;
        const swash = Math.sin(t * 1.03 + x * 3.7 + .55 * Math.sin(x * 8.1 - t * .46));
        const x0 = Math.floor(col * canvas.width / strips);
        const width = Math.floor((col + 1) * canvas.width / strips) - x0;
        let sy = sourceRows[0];
        for (let row = 1; row < levels.length; row++) {
          const y = levels[row];
          const wet = Math.exp(-Math.pow((y - .686) / .064, 2));
          const crest = Math.sin(47 * y + 10 * x - 2.3 * t + .7 * Math.sin(x * 15 + t));
          const shift = .0155 * swash * wet + .0038 * crest * (1 - wet);
          // The bottom edge stays anchored so the photo always fills the screen.
          const next = row === levels.length - 1 ? sourceRows[row] : (y + shift) * image.naturalHeight;
          ctx.drawImage(image, left + col * crop / strips, sy, crop / strips, next - sy,
            x0, targetRows[row - 1], width, targetRows[row] - targetRows[row - 1] + .55);
          sy = next;
        }
      }
      if (age >= 0 && age < 1.7) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, frameHeight * .7 - top, canvas.width, canvas.height);
        ctx.clip();
        ctx.lineWidth = Math.max(1, frameHeight * .0015);
        ctx.strokeStyle = 'rgba(233,255,247,' + (.35 * (1 - age / 1.7)) + ')';
        for (let i = 0; i < 2; i++) {
          const radius = (age * .12 - i * .01) * frameHeight;
          if (radius <= 0) continue;
          ctx.beginPath();
          ctx.ellipse(splashX * canvas.width, (1 - splashY) * frameHeight - top,
            radius, radius * .69, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  };
}

// The browser supplies the same responsive photo to both the beach and the water texture.
export function createTide(canvas, image, invalidate) {
  let renderer;
  try {
    const options = {alpha: true, antialias: false, powerPreference: 'low-power'};
    const context = canvas.getContext('webgl2', options) || canvas.getContext('webgl', options);
    if (!context) return createCanvasTide(canvas, image, invalidate);
    renderer = new THREE.WebGLRenderer({canvas, context, ...options});
  } catch {
    return createCanvasTide(canvas, image, invalidate);
  }
  renderer.setClearColor(0x000000, 0);
  const texture = new THREE.Texture();
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const uniforms = {
    photo: {value: texture}, clock: {value: 0}, view: {value: new THREE.Vector2(1, 1)},
    framing: {value: new THREE.Vector2(1, .4)}, touch: {value: new THREE.Vector3(-5, -5, -100)}
  };
  const material = new THREE.ShaderMaterial({
    uniforms, depthWrite: false, depthTest: false, transparent: true,
    vertexShader: `
      varying vec2 point;
      void main() {
        point = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }`,
    fragmentShader: `
      uniform sampler2D photo;
      uniform float clock;
      uniform vec2 view, framing;
      uniform vec3 touch;
      varying vec2 point;
      void main() {
        // Coordinates in the whole page, measured upward from the water's lower edge.
        vec2 page = vec2(point.x, point.y * framing.y);
        float blend = 1. - smoothstep(.34, .387, page.y);
        if (blend < .002) discard;
        float depth = 1. - smoothstep(.035, .31, page.y);
        vec2 p = page * vec2(view.x / view.y, 1.);
        float t = clock;
        // Long swash moves the shore itself. Short crossing wavelets refract the submerged bed.
        float swash = sin(t * 1.03 + p.x * 3.7 + .55 * sin(p.x * 8.1 - t * .46));
        float crest = sin(p.y * 65. + p.x * 21. - t * 2.3 + sin(16. * p.x + t * .67));
        float crossWave = sin(p.x * 34. - p.y * 37. + t * 1.83);
        vec2 shift = vec2((crest + .55 * crossWave) * .0035 * depth,
                          swash * mix(.0165, .003, depth) + crest * depth * .004);
        vec2 radial = p - touch.xy * vec2(view.x / view.y, 1.);
        float radius = length(radial);
        float age = max(0., t - touch.z);
        float band = radius - age * .17;
        float ring = exp(-band * band * 1200. - age * 1.75) * sin(band * 165.);
        shift += radial / max(.0001, radius) * ring * .005;
        vec2 moved = page + shift * vec2(view.y / view.x, 1.) * blend;
        vec2 uv = vec2((moved.x - .5) * framing.x + .5, moved.y);
        vec3 color = texture2D(photo, clamp(uv, .0001, .9999)).rgb;
        float shimmer = crest * crossWave * .027 * depth;
        gl_FragColor = vec4(color * (1. + shimmer) + .012 * ring, blend);
      }`
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  const camera = new THREE.Camera();
  let fallback;
  function resize() {
    if (fallback) return fallback.resize();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const fullHeight = canvas.parentElement.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    renderer.setSize(w, h, false);
    uniforms.view.value.set(w, fullHeight);
    uniforms.framing.value.set(w / image.getBoundingClientRect().width, h / fullHeight);
  }
  let wanted = '', ready = false;
  function loadPhoto() {
    if (!image.complete || !image.naturalWidth || !image.currentSrc) return;
    wanted = image.currentSrc;
    ready = false;
    canvas.style.visibility = 'hidden';
    // WebGL allocates the texture from image.width and image.height. A detached
    // source preserves the intrinsic dimensions when the responsive photo is scaled.
    const original = new Image();
    original.onload = () => {
      if (original.src !== wanted) return;
      texture.image = original;
      texture.needsUpdate = true;
      ready = true;
      resize();
      invalidate();
    };
    original.src = wanted;
  }
  image.addEventListener('load', loadPhoto);
  canvas.addEventListener('webglcontextlost', () => {
    ready = false;
    wanted = '';
    image.removeEventListener('load', loadPhoto);
    renderer.dispose();
    fallback = createCanvasTide(canvas, image, invalidate);
    invalidate();
  }, {once: true});
  loadPhoto();
  return {
    resize,
    disturb(x, y, t) {
      if (fallback) fallback.disturb(x, y, t);
      else uniforms.touch.value.set(x, y, t);
    },
    render(t) {
      if (fallback) return fallback.render(t);
      if (!ready || canvas.hidden) return;
      uniforms.clock.value = t;
      renderer.render(scene, camera);
      if (canvas.style.visibility) canvas.style.removeProperty('visibility');
    }
  };
}
