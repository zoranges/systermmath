import * as THREE from '../assets/vendor/three.module.min.js';

const COAST_SAMPLES = 96;
const SCAN_TOP = .60, SCAN_BOTTOM = .75;

// Trace the bright edge of the actual wash. Nearby columns vote together so a
// single shell or a patch of white mineral won't become part of the coast.
function traceCoast(image, frame) {
  const rows = 76;
  const sample = document.createElement('canvas');
  sample.width = COAST_SAMPLES;
  sample.height = rows;
  const ctx = sample.getContext('2d', {willReadFrequently: true});
  const coast = new Float32Array(COAST_SAMPLES).fill(.67);
  if (!ctx) return coast;
  let data;
  try {
    ctx.drawImage(image, frame.x * image.naturalWidth, (frame.y + SCAN_TOP * frame.sy) * image.naturalHeight,
      frame.sx * image.naturalWidth, (SCAN_BOTTOM - SCAN_TOP) * frame.sy * image.naturalHeight,
      0, 0, sample.width, rows);
    data = ctx.getImageData(0, 0, sample.width, rows).data;
  } catch { return coast; }
  const peaks = new Float32Array(coast.length);
  for (let x = 0; x < peaks.length; x++) {
    let best = -Infinity;
    for (let y = 3; y < rows - 3; y++) {
      const i = 4 * (y * peaks.length + x);
      const low = Math.min(data[i], data[i + 1], data[i + 2]);
      const prominence = data[i + 2] - .5 * (data[i + 2 - 12 * peaks.length] + data[i + 2 + 12 * peaks.length]);
      const score = .7 * low + prominence - .38 * Math.abs(y - rows / 2);
      if (score > best) {
        best = score;
        peaks[x] = SCAN_TOP + (y + .5) / rows * (SCAN_BOTTOM - SCAN_TOP);
      }
    }
  }
  const medians = new Float32Array(peaks.length);
  for (let x = 0; x < coast.length; x++) {
    const neighbors = peaks.slice(Math.max(0, x - 3), x + 4).sort();
    medians[x] = neighbors[Math.floor(neighbors.length / 2)];
  }
  for (let x = 0; x < coast.length; x++) {
    let sum = 0, weight = 0;
    for (let j = Math.max(0, x - 5); j <= Math.min(coast.length - 1, x + 5); j++) {
      const w = 6 - Math.abs(j - x);
      sum += medians[j] * w;
      weight += w;
    }
    coast[x] = sum / weight;
  }
  return coast;
}

function measure(canvas, image) {
  const world = canvas.parentElement.getBoundingClientRect();
  const photo = image.getBoundingClientRect();
  if (!photo.width || !photo.height || !world.width || !world.height || !image.naturalWidth) return null;
  const frame = {
    width: world.width, height: world.height,
    x: (world.left - photo.left) / photo.width, y: (world.top - photo.top) / photo.height,
    sx: world.width / photo.width, sy: world.height / photo.height
  };
  frame.coast = traceCoast(image, frame);
  return frame;
}

// When a GPU context is unavailable, refract the existing photo in narrow strips.
// Both renderers use the displayed image's crop and leave the dry beach still.
function createCanvasTide(previous, image, invalidate) {
  // A canvas that has owned a WebGL context cannot subsequently acquire a 2D one.
  const canvas = previous.cloneNode(false);
  canvas.style.removeProperty('visibility');
  previous.replaceWith(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  let top = 0, frameHeight = 1, frame = null, columns = [];
  let lastDraw = -Infinity, splashX = 0, splashY = 0, splashTime = -100;
  function resize() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    frame = measure(canvas, image);
    if (!width || !height || !frame) return;
    const density = Math.min(devicePixelRatio, 1.35, 1280 / width);
    canvas.width = Math.max(1, Math.round(width * density));
    canvas.height = Math.max(1, Math.round(height * density));
    frameHeight = canvas.height * frame.height / height;
    top = frameHeight - canvas.height;
    const strips = Math.max(16, Math.ceil(canvas.width / 14));
    columns = Array.from({length: strips}, (_, col) => {
      const u = (col + .5) / strips;
      const at = Math.max(0, Math.min(COAST_SAMPLES - 1, u * COAST_SAMPLES - .5));
      const lo = Math.floor(at), hi = Math.ceil(at);
      const coast = frame.coast[lo] + (frame.coast[hi] - frame.coast[lo]) * (at - lo);
      const levels = [coast - .04, coast - .021, coast, coast + .028, coast + .065, .85, .925, 1];
      const x = Math.floor(col * canvas.width / strips);
      return {u, x, width: Math.floor((col + 1) * canvas.width / strips) - x,
        sx: (frame.x + frame.sx * col / strips) * image.naturalWidth,
        sw: frame.sx * image.naturalWidth / strips, levels,
        weights: [0, .15, 1, .68, .08, 0, 0, 0],
        target: levels.map(y => y * frameHeight - top)};
    });
    lastDraw = -Infinity;
  }
  image.addEventListener('load', () => { resize(); invalidate(); });
  resize();
  return {
    resize,
    disturb(x, y, t) { splashX = x; splashY = y; splashTime = t; },
    render(t) {
      if (!frame || !image.complete || !image.naturalWidth || t - lastDraw < 1 / 30) return;
      lastDraw = t;
      const age = t - splashTime;
      const aspect = canvas.width / frameHeight;
      for (const col of columns) {
        const x = col.u * aspect;
        const swash = .78 * Math.sin(.93 * t - 2.4 * x + .22 * Math.sin(5.3 * x))
          + .22 * Math.sin(1.47 * t + 2.9 * x + 1.);
        let sy = (frame.y + col.levels[0] * frame.sy) * image.naturalHeight;
        for (let row = 1; row < col.levels.length; row++) {
          const y = col.levels[row];
          const crest = Math.sin(54 * y + 12 * x + 1.9 * t + .45 * Math.sin(14 * x - t));
          const shift = .012 * swash * col.weights[row] + (row >= 4 && row <= 6 ? .0019 * crest : 0);
          const next = (frame.y + (y + shift) * frame.sy) * image.naturalHeight;
          ctx.drawImage(image, col.sx, sy, col.sw, next - sy, col.x, col.target[row - 1],
            col.width, col.target[row] - col.target[row - 1] + .5);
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
  const coastBytes = new Uint8Array(COAST_SAMPLES * 4);
  const coastMap = new THREE.DataTexture(coastBytes, COAST_SAMPLES, 1, THREE.RGBAFormat);
  coastMap.minFilter = coastMap.magFilter = THREE.LinearFilter;
  const uniforms = {
    photo: {value: texture}, clock: {value: 0}, view: {value: new THREE.Vector2(1, 1)},
    coast: {value: coastMap}, photoCrop: {value: new THREE.Vector4(0, 0, 1, 1)},
    canvasFraction: {value: .4}, touch: {value: new THREE.Vector3(-5, -5, -100)}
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
      uniform sampler2D photo, coast;
      uniform float clock, canvasFraction;
      uniform vec2 view;
      uniform vec4 photoCrop;
      uniform vec3 touch;
      varying vec2 point;
      vec3 photoAt(vec2 page) {
        vec2 uv = photoCrop.xy + page * photoCrop.zw;
        return texture2D(photo, clamp(uv, .0001, .9999)).rgb;
      }
      float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
      // Only transport narrow highlights that are already present in the photo.
      // Paired taps estimate the diffuse light on the sand next to a caustic.
      float glint(vec2 page, vec3 center, vec2 span) {
        vec3 neighbors = .5 * (photoAt(page + span) + photoAt(page - span));
        return clamp(luma(center - neighbors) - .024, 0., .23);
      }
      void main() {
        // Coordinates in the whole page, measured upward from the water's lower edge.
        vec2 page = vec2(point.x, point.y * canvasFraction);
        float coastline = mix(.60, .75, texture2D(coast, vec2(point.x, .5)).r);
        float depth = (1. - page.y) - coastline;
        float blend = smoothstep(-.039, -.014, depth);
        if (blend < .002) discard;
        vec2 toWorld = vec2(view.x / view.y, 1.);
        vec2 p = page * toWorld;
        float t = clock;
        float swash = .78 * sin(.93 * t - 2.4 * p.x + .22 * sin(5.3 * p.x))
                    + .22 * sin(1.47 * t + 2.9 * p.x + 1.);
        float foam = exp(-pow(abs(depth) / .036, 2.));
        float water = smoothstep(.002, .09, depth);
        float ripple = sin(p.y * 59. + p.x * 14. - t * 2.1 + .85 * sin(p.x * 7.6 + t * .4));
        float crossWave = sin(p.x * 31. - p.y * 47. + t * 1.66);
        vec2 tilt = vec2(.77 * ripple + .4 * crossWave, ripple - .45 * crossWave);
        vec2 shift = .0015 * tilt * water;
        shift.y -= .012 * swash * foam;
        vec2 radial = p - touch.xy * toWorld;
        float radius = length(radial);
        float age = max(0., t - touch.z);
        float band = radius - age * .17;
        float ring = exp(-band * band * 1200. - age * 1.75) * sin(band * 165.);
        shift += radial / max(.0001, radius) * ring * .005;
        vec2 bed = page + shift / toWorld * blend;
        vec3 color = photoAt(bed);
        if (water > .01) {
          vec2 span = vec2(.0026, .0038) / toWorld;
          vec2 light = bed + .0051 * tilt / toWorld;
          float change = glint(light, photoAt(light), span) - glint(bed, color, span);
          color += water * change * vec3(.73, .70, .59);
        }
        // A retreating water film briefly darkens a thin band of exposed wet sand.
        float film = (1. - smoothstep(.0, .027, abs(depth + .014))) * (.5 - .5 * swash);
        gl_FragColor = vec4(color * (1. - .049 * film) + .009 * ring, blend);
      }`
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  const camera = new THREE.Camera();
  let fallback;
  function resize() {
    if (fallback) return fallback.resize();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const frame = measure(canvas, image);
    if (!w || !h || !frame) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    renderer.setSize(w, h, false);
    uniforms.view.value.set(w, frame.height);
    uniforms.canvasFraction.value = h / frame.height;
    uniforms.photoCrop.value.set(frame.x, 1 - frame.y - frame.sy, frame.sx, frame.sy);
    for (let i = 0; i < frame.coast.length; i++) {
      coastBytes[4 * i] = Math.round(255 * (frame.coast[i] - SCAN_TOP) / (SCAN_BOTTOM - SCAN_TOP));
    }
    coastMap.needsUpdate = true;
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
