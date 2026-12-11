import * as THREE from "./assets/vendor/three.module.min.js";

const splash = document.getElementById("splash");
const canvas = document.getElementById("splash-canvas");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

if (splash && canvas && !reduced) {
  try {
    start();
  } catch (error) {
    console.warn("Deep-sea splash is unavailable", error);
  }
}

function start() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x03101b, 0.068);

  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 80);
  camera.position.set(0, 0, 7);

  const clock = new THREE.Clock();
  let elapsed = 0;

  const rayTexture = createRayTexture();
  const dotTexture = createDotTexture();
  const disposable = [rayTexture, dotTexture];
  const shafts = [];

  for (let index = 0; index < 7; index += 1) {
    const material = new THREE.MeshBasicMaterial({
      map: rayTexture,
      color: 0xbfeaff,
      transparent: true,
      opacity: 0.16 + Math.random() * 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(1.1 + Math.random() * 2.2, 10), material);
    shaft.position.set((Math.random() - 0.5) * 12, 3.4, -1.5 - Math.random() * 4);
    shaft.rotation.z = (Math.random() - 0.5) * 0.3;
    shaft.rotation.y = (Math.random() - 0.5) * 0.24;
    scene.add(shaft);
    shafts.push({
      mesh: shaft,
      material,
      baseOpacity: material.opacity,
      baseTilt: shaft.rotation.z,
      phase: Math.random() * Math.PI * 2,
      speed: 0.12 + Math.random() * 0.2,
    });
  }

  const snowCount = 900;
  const snowGeometry = new THREE.BufferGeometry();
  const snowPositions = new Float32Array(snowCount * 3);
  const snowSpeeds = new Float32Array(snowCount);
  for (let index = 0; index < snowCount; index += 1) {
    snowPositions[index * 3] = (Math.random() - 0.5) * 18;
    snowPositions[index * 3 + 1] = (Math.random() - 0.5) * 13;
    snowPositions[index * 3 + 2] = (Math.random() - 0.5) * 12 - 2;
    snowSpeeds[index] = 0.05 + Math.random() * 0.16;
  }
  snowGeometry.setAttribute("position", new THREE.BufferAttribute(snowPositions, 3));
  const snow = new THREE.Points(snowGeometry, new THREE.PointsMaterial({
    map: dotTexture,
    color: 0xbfe9ff,
    size: 0.05,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  scene.add(snow);

  const bubbleCount = 48;
  const bubbles = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 10, 8),
    new THREE.MeshBasicMaterial({
      color: 0xcdefff,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    bubbleCount,
  );
  const bubbleState = Array.from({ length: bubbleCount }, () => ({
    x: (Math.random() - 0.5) * 12,
    y: (Math.random() - 0.5) * 10,
    z: (Math.random() - 0.5) * 9 - 1,
    radius: 0.012 + Math.random() * 0.028,
    speed: 0.16 + Math.random() * 0.36,
    phase: Math.random() * Math.PI * 2,
  }));
  scene.add(bubbles);

  const dummy = new THREE.Object3D();

  function resize() {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function render() {
    const delta = Math.min(clock.getDelta(), 0.05);
    elapsed += delta;

    camera.position.x = Math.sin(elapsed * 0.16) * 0.45;
    camera.position.y = Math.sin(elapsed * 0.21 + 1.2) * 0.25;
    camera.lookAt(0, Math.sin(elapsed * 0.18) * 0.14, 0);

    for (const shaft of shafts) {
      shaft.material.opacity = shaft.baseOpacity * (0.72 + Math.sin(elapsed * shaft.speed * 2 + shaft.phase) * 0.28);
      shaft.mesh.rotation.z = shaft.baseTilt + Math.sin(elapsed * 0.12 + shaft.phase) * 0.035;
    }

    const positions = snowGeometry.attributes.position.array;
    for (let index = 0; index < snowCount; index += 1) {
      const y = index * 3 + 1;
      positions[y] -= snowSpeeds[index] * delta;
      positions[index * 3] += Math.sin(elapsed * 0.4 + index) * 0.0012;
      if (positions[y] < -6.5) positions[y] = 6.5;
    }
    snowGeometry.attributes.position.needsUpdate = true;

    bubbleState.forEach((bubble, index) => {
      bubble.y += bubble.speed * delta;
      if (bubble.y > 6) {
        bubble.y = -6;
        bubble.x = (Math.random() - 0.5) * 12;
      }
      dummy.position.set(
        bubble.x + Math.sin(elapsed * 1.3 + bubble.phase) * 0.09,
        bubble.y,
        bubble.z,
      );
      dummy.scale.setScalar(bubble.radius);
      dummy.updateMatrix();
      bubbles.setMatrixAt(index, dummy.matrix);
    });
    bubbles.instanceMatrix.needsUpdate = true;

    renderer.render(scene, camera);
    frame = requestAnimationFrame(render);
  }

  let frame = requestAnimationFrame(render);
  resize();
  window.addEventListener("resize", resize);

  const observer = new MutationObserver(() => {
    if (document.getElementById("splash")) return;
    observer.disconnect();
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", resize);
    scene.traverse((object) => {
      object.geometry?.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) material?.dispose?.();
    });
    for (const texture of disposable) texture.dispose();
    renderer.dispose();
    renderer.forceContextLoss?.();
  });
  observer.observe(document.body, { childList: true });
}

function createRayTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  const vertical = context.createLinearGradient(0, 0, 0, 256);
  vertical.addColorStop(0, "rgba(205, 242, 255, .95)");
  vertical.addColorStop(0.55, "rgba(120, 200, 255, .34)");
  vertical.addColorStop(1, "rgba(70, 160, 255, 0)");
  context.fillStyle = vertical;
  context.fillRect(0, 0, 64, 256);
  const horizontal = context.createLinearGradient(0, 0, 64, 0);
  horizontal.addColorStop(0, "rgba(0, 0, 0, 0)");
  horizontal.addColorStop(0.5, "rgba(0, 0, 0, 1)");
  horizontal.addColorStop(1, "rgba(0, 0, 0, 0)");
  context.globalCompositeOperation = "destination-in";
  context.fillStyle = horizontal;
  context.fillRect(0, 0, 64, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createDotTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 48;
  const context = canvas.getContext("2d");
  const glow = context.createRadialGradient(24, 24, 0, 24, 24, 24);
  glow.addColorStop(0, "rgba(255, 255, 255, 1)");
  glow.addColorStop(0.35, "rgba(210, 240, 255, .55)");
  glow.addColorStop(1, "rgba(160, 215, 255, 0)");
  context.fillStyle = glow;
  context.fillRect(0, 0, 48, 48);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
