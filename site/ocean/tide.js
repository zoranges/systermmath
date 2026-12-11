import { Camera, Mesh, PlaneGeometry, Scene, ShaderMaterial, Texture, Vector2, Vector4, WebGLRenderer, LinearFilter } from '../assets/vendor/three.module.min.js';

// Match the centered object-fit: cover crop of the photographic base layer.
function cropFor(image, width, height) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const w = width / (image.naturalWidth * scale);
  const h = height / (image.naturalHeight * scale);
  return [(1 - w) / 2, (1 - h) / 2, w, h];
}

const VERTEX = `
  varying vec2 uvView;
  void main() {
    uvView = uv;
    gl_Position = vec4(position.xy, 0., 1.);
  }`;

const FRAGMENT = `
  varying vec2 uvView;
  uniform sampler2D photograph;
  uniform vec4 crop;
  uniform vec4 impacts[4];
  uniform vec2 view, slosh;
  uniform float clock;

  void main() {
    float unit = min(view.x, view.y);
    vec2 p = uvView * view / unit;
    float t = clock;
    // Long crossing swells carry the shorter capillary waves on their slopes.
    float swell = sin(dot(p, vec2(5.2, 8.4)) - t * .63);
    float roll = sin(dot(p, vec2(-7.9, 4.6)) + .83 * t + .38 * swell);
    float crease = sin(dot(p, vec2(19.0, 31.)) - 1.55 * t + 1.25 * swell);
    float crossWave = sin(dot(p, vec2(-29., 12.)) + 1.37 * t + roll);
    vec2 slope = vec2(2.6 * swell - 1.6 * roll + .9 * crease,
                      1.7 * swell + 1.9 * roll + .7 * crossWave);
    vec2 drift = min(unit / 620., 2.) * slope;
    float shimmer = 0.;
    for (int i = 0; i < 4; ++i) {
      vec4 hit = impacts[i];
      vec2 radial = (uvView - hit.xy) * view;
      float r = length(radial);
      float age = max(0., t - hit.z);
      float band = r - 150. * age;
      float envelope = exp(-band * band / 480. - age * 1.75);
      float ring = hit.w * envelope * sin(band * .32);
      drift += 6.0 * ring * radial / max(1., r);
      shimmer += ring * .035;
    }
    // Boundary damping keeps the edge of the photograph covered during a drag.
    vec2 edge = smoothstep(vec2(0.), vec2(41.), min(uvView, 1.-uvView) * view);
    vec2 samplePoint = uvView + (drift - slosh) * edge / view;
    vec3 color = texture2D(photograph, crop.xy + samplePoint * crop.zw).rgb;
    // Light already caught by a photographic crest brightens and fades as it rolls.
    float gleam = smoothstep(.12, .70, dot(color, vec3(.21,.72,.07)));
    float glint = gleam * (.07 * crease + .035 * crossWave);
    color += (glint + shimmer) * vec3(.70, .88, .94);
    gl_FragColor = vec4(color, 1.);
  }`;

function createCanvasSurface(original, image, invalidate) {
  // A canvas with a failed/lost WebGL context cannot be reused as a 2D canvas.
  const canvas = original.cloneNode(false);
  original.replaceWith(canvas);
  const ctx = canvas.getContext('2d');
  let frame;
  let lastDraw = -Infinity;

  function resize() {
    if (!image.naturalWidth) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 1.35, 1500 / width, 1400 / height);
    canvas.width = Math.max(1, Math.round(width * density));
    canvas.height = Math.max(1, Math.round(height * density));
    const [x, y, w, h] = cropFor(image, width, height);
    frame = { x:x * image.naturalWidth, y:y * image.naturalHeight,
      w:w * image.naturalWidth, h:h * image.naturalHeight, width, height };
    lastDraw = -Infinity;
  }
  image.addEventListener('load', () => { resize(); invalidate(); });
  resize();

  return {
    resize,
    // The independent gravity overlay draws the splash and rings in software mode.
    disturb() {},
    render(t, dx = 0, dy = 0) {
      if (!frame || t - lastDraw < 1 / 30) return;
      lastDraw = t;
      if (!ctx) {
        image.style.transform = dx || dy ? 'scale(1.09) translate(' + (dx * .5) + 'px,' + (dy * .5) + 'px)' : '';
        return;
      }
      const {x, y, w, h, width, height} = frame;
      const cw = canvas.width, ch = canvas.height;
      const sourcePerPixel = w / width;
      // Small remembered corners in the source crop supply the lateral overscan.
      const padX = Math.min(w * .035, (Math.abs(dx) + 3) * sourcePerPixel);
      const rows = Math.max(16, Math.ceil(ch / 12));
      let start = 0;
      for (let row = 0; row < rows; row++) {
        const v = (row + 1) / rows;
        const phase = v * 16 - .82 * t;
        const damp = Math.min(1, v * height / 48, (1 - v) * height / 48);
        const end = v * h + damp * (.95 * Math.sin(phase + .8) - dy) * sourcePerPixel;
        const shift = Math.max(-padX, Math.min(padX, (1.6 * Math.sin(phase)
          + .73 * Math.sin(phase * 2.1 + t * .6) - dx) * sourcePerPixel));
        const top = Math.floor(row * ch / rows), bottom = Math.floor(v * ch);
        ctx.drawImage(image, x + padX + shift, y + start, w - 2 * padX, Math.max(0.1, end - start),
                      0, top, cw, bottom - top);
        start = end;
      }
      canvas.style.visibility = 'visible';
    }
  };
}

export function createTide(canvas, image, invalidate) {
  canvas.style.visibility = 'hidden';
  let renderer;
  try {
    renderer = new WebGLRenderer({canvas, alpha: true, antialias: false, powerPreference: 'low-power'});
  } catch {
    return createCanvasSurface(canvas, image, invalidate);
  }
  const texture = new Texture();
  texture.generateMipmaps = false;
  texture.minFilter = texture.magFilter = LinearFilter;
  const hits = Array.from({length:4}, () => new Vector4(-1, -1, -50, 0));
  let hitIndex = 0;
  const uniforms = {
    photograph:{value:texture}, crop:{value:new Vector4()}, view:{value:new Vector2()},
    clock:{value:0}, slosh:{value:new Vector2()}, impacts:{value:hits},
  };
  const material = new ShaderMaterial({uniforms, vertexShader:VERTEX, fragmentShader:FRAGMENT, depthWrite:false, depthTest:false});
  const geometry = new PlaneGeometry(2,2);
  const scene = new Scene(), camera = new Camera();
  scene.add(new Mesh(geometry, material));
  let fallback, ready = false, checked = false;
  let source;
  function resize() {
    if (fallback) return fallback.resize();
    if (!image.naturalWidth) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5, 2000 / w, 1600 / h));
    renderer.setSize(w, h, false);
    uniforms.view.value.set(w,h);
    uniforms.crop.value.set(...cropFor(image,w,h));
  }
  function load() {
    if (!image.complete || !image.naturalWidth) return;
    // The DOM image is sized to the viewport. Upload an intrinsic-size image
    // so texture storage and the pixels supplied by the browser have equal dimensions.
    source = new Image();
    source.onload = () => {
      if (fallback) return;
      texture.image = source;
      texture.needsUpdate = true;
      ready = true;
      checked = false;
      resize();
      invalidate();
    };
    source.onerror = switchToCanvas;
    source.src = image.currentSrc || image.src;
  }
  function switchToCanvas() {
    if (fallback) return;
    image.removeEventListener('load', load);
    texture.dispose();
    material.dispose();
    geometry.dispose();
    renderer.dispose();
    fallback = createCanvasSurface(canvas, image, invalidate);
    invalidate();
  }
  canvas.addEventListener('webglcontextlost', switchToCanvas, {once:true});
  image.addEventListener('load', load);
  load();
  return {
    resize,
    disturb(x, y, strength, t) {
      if (fallback) return fallback.disturb(x, y, strength, t);
      hits[hitIndex].set(x, 1-y, t, strength);
      hitIndex = (hitIndex + 1) % hits.length;
    },
    render(t, dx = 0, dy = 0) {
      if (fallback) return fallback.render(t, dx, dy);
      if (!ready) return;
      uniforms.clock.value = t;
      uniforms.slosh.value.set(dx, -dy);
      renderer.render(scene, camera);
      if (!checked) {
        // Validate the first frame before covering the static water. A driver
        // can produce an empty/black texture even after successful compilation.
        const gl = renderer.getContext();
        const sample = new Uint8Array(4);
        gl.readPixels(Math.floor(canvas.width * .7), Math.floor(canvas.height * .64),
          1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
        if (sample[1] < 3 && sample[2] < 3) { switchToCanvas(); return; }
        checked = true;
        canvas.style.visibility = 'visible';
      }
    },
  };
}
