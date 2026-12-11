import * as THREE from '../assets/vendor/three.module.min.js';

// The browser supplies the same responsive photo to both the beach and the water texture.
export function createTide(canvas, image, invalidate) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({canvas, alpha: true, antialias: false, powerPreference: 'low-power'});
  } catch {
    return null;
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
        float swash = sin(t * .77 + p.x * 4.8 + .5 * sin(p.x * 8. - t * .23));
        float crest = sin(p.y * 75. + p.x * 27. - t * 1.7 + sin(19. * p.x + t * .42));
        float crossWave = sin(p.x * 40. - p.y * 45. + t * 1.5);
        vec2 shift = vec2((crest + .45 * crossWave) * .00155 * depth,
                          swash * mix(.008, .002, depth) + crest * depth * .0021);
        vec2 radial = p - touch.xy * vec2(view.x / view.y, 1.);
        float radius = length(radial);
        float age = max(0., t - touch.z);
        float band = radius - age * .17;
        float ring = exp(-band * band * 1200. - age * 1.75) * sin(band * 165.);
        shift += radial / max(.0001, radius) * ring * .005;
        vec2 moved = page + shift * vec2(view.y / view.x, 1.) * blend;
        vec2 uv = vec2((moved.x - .5) * framing.x + .5, moved.y);
        vec3 color = texture2D(photo, clamp(uv, .0001, .9999)).rgb;
        float shimmer = crest * crossWave * .014 * depth;
        gl_FragColor = vec4(color * (1. + shimmer) + .012 * ring, blend);
      }`
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  const camera = new THREE.Camera();
  function resize() {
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
  canvas.addEventListener('webglcontextlost', () => { canvas.hidden = true; });
  canvas.addEventListener('webglcontextrestored', () => { canvas.hidden = false; loadPhoto(); });
  loadPhoto();
  return {
    resize,
    disturb(x, y, t) { uniforms.touch.value.set(x, y, t); },
    render(t) {
      if (!ready || canvas.hidden) return;
      uniforms.clock.value = t;
      renderer.render(scene, camera);
      if (canvas.style.visibility) canvas.style.removeProperty('visibility');
    }
  };
}
