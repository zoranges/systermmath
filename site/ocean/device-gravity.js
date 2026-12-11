// Vectors below are the downhill components in the device's natural screen
// orientation. CSS has a downward y axis. Compass heading never affects gravity.
const radians = Math.PI / 180;

function fromOrientation({beta, gamma}) {
  if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return null;
  const pitch = beta * radians, roll = gamma * radians;
  return {x: Math.sin(roll) * Math.cos(pitch), y: Math.sin(pitch)};
}

function fromMotion({accelerationIncludingGravity: total, acceleration: linear}, polarity) {
  if (!total || ![total.x, total.y, total.z].every(Number.isFinite)) return null;
  const hasLinear = linear && [linear.x, linear.y, linear.z].every(Number.isFinite);
  const x = total.x - (hasLinear ? linear.x : 0);
  const y = total.y - (hasLinear ? linear.y : 0);
  const z = total.z - (hasLinear ? linear.z : 0);
  const g = Math.hypot(x, y, z);
  // Very small and very large samples come from free fall, unsupported
  // sensors, or a jolt. They cannot reliably locate the water's lower edge.
  if (g < 4 || g > 16) return null;
  return {x: -polarity * x / g, y: polarity * y / g};
}

function inViewport(vector) {
  const angle = (window.screen.orientation?.angle ?? window.orientation ?? 0) * radians;
  const c = Math.cos(angle), s = Math.sin(angle);
  const length = Math.hypot(vector.x, vector.y);
  if (length < .025) return {x: 0, y: 1, tilt: 0};
  return {
    x: (c * vector.x + s * vector.y) / length,
    y: (c * vector.y - s * vector.x) / length,
    tilt: Math.min(1, length)
  };
}

export function createDeviceGravity({onChange, onStatus}) {
  let status, timer, lastVector, lastMotionTime, hasOrientation = false;
  let disposed = false, listening = false, pending;
  const sources = [
    {event: 'deviceorientation', api: window.DeviceOrientationEvent, read: orientation},
    {event: 'devicemotion', api: window.DeviceMotionEvent, read: motion}
  ].filter(source => source.api);
  // Safari can retain an origin's grant while navigating from the bank back
  // to the ocean. Try the already-granted listener without another prompt.
  const grantKey = 'math-ocean-sensor-grants';
  let previous = [];
  try { previous = (window.sessionStorage.getItem(grantKey) || '').split(','); } catch { /* Private browsing. */ }
  for (const source of sources) {
    source.allowed = typeof source.api.requestPermission !== 'function';
    source.remembered = !source.allowed && previous.includes(source.event);
  }
  // WebKit on iOS passes CoreMotion's downhill gravity straight through.
  // In the W3C accelerationIncludingGravity convention a stationary,
  // face-up device instead reports +g along z. This only affects motion-only input.
  const {userAgent, platform, maxTouchPoints} = window.navigator;
  const appleMobile = /iP(ad|hone|od)/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const polarity = appleMobile && /AppleWebKit\//.test(userAgent) ? -1 : 1;

  function setStatus(next) {
    if (next === status || disposed) return;
    status = next;
    onStatus?.(next);
  }

  function publish() {
    if (!lastVector || disposed || document.hidden) return;
    clearTimeout(timer);
    setStatus('active');
    onChange(inViewport(lastVector));
  }

  function orientation(event) {
    const sample = fromOrientation(event);
    if (!sample) return;
    // The device's fused attitude is stable even when a hand moves the tablet.
    // Some platforms only emit orientation when the angles actually change.
    hasOrientation = true;
    lastVector = sample;
    publish();
  }

  function motion(event) {
    if (hasOrientation) return;
    const sample = fromMotion(event, polarity);
    if (!sample) return;
    const now = performance.now();
    if (lastVector && lastMotionTime !== undefined) {
      // Low-pass filter the motion-only path to suppress short accelerometer spikes.
      const blend = -Math.expm1(-(now - lastMotionTime) / 100);
      sample.x = lastVector.x + (sample.x - lastVector.x) * blend;
      sample.y = lastVector.y + (sample.y - lastVector.y) * blend;
    }
    lastMotionTime = now;
    lastVector = sample;
    publish();
  }

  function stop() {
    clearTimeout(timer);
    for (const source of sources) window.removeEventListener(source.event, source.read);
    listening = false;
    hasOrientation = false;
    lastVector = undefined;
    lastMotionTime = undefined;
  }

  function start() {
    const enabled = sources.filter(source => source.allowed || source.remembered);
    if (disposed || document.hidden || listening || status === 'requesting' || !enabled.length) return;
    for (const source of enabled) window.addEventListener(source.event, source.read);
    listening = true;
    setStatus('listening');
    timer = setTimeout(() => setStatus(sources.some(source => !source.allowed && !source.asked)
      ? 'permission' : 'no-data'), 3000);
  }

  async function ask() {
    stop();
    setStatus('requesting');
    // Invoke each permission API within the original click's activation.
    // Ask again on a manual retry, including when a previous grant yielded no data.
    await Promise.all(sources.filter(source => typeof source.api.requestPermission === 'function').map(async source => {
      source.asked = true;
      source.remembered = false;
      try { source.allowed = await source.api.requestPermission() === 'granted'; }
      catch { source.allowed = false; }
    }));
    if (disposed) return status;
    try {
      const granted = sources.filter(source => source.asked && source.allowed).map(source => source.event);
      window.sessionStorage.setItem(grantKey, granted.join(','));
    } catch { /* The browser still enforces its own permission. */ }
    if (sources.some(source => source.allowed || source.remembered)) {
      setStatus('listening');
      start();
    }
    else setStatus('denied');
    return status;
  }

  function request() {
    if (disposed || status === 'insecure' || status === 'unavailable' || status === 'active') {
      return Promise.resolve(status);
    }
    if (!pending) pending = ask().finally(() => { pending = undefined; });
    return pending;
  }

  function visibility() { if (document.hidden) stop(); else start(); }
  const lifetime = new AbortController();
  const options = {signal: lifetime.signal};
  if (!window.isSecureContext) setStatus('insecure');
  else if (!sources.length) setStatus('unavailable');
  else {
    document.addEventListener('visibilitychange', visibility, options);
    window.addEventListener('pagehide', stop, options);
    window.addEventListener('pageshow', start, options);
    window.screen.orientation?.addEventListener('change', publish, options);
    window.addEventListener('orientationchange', publish, options);
    if (sources.some(source => source.allowed || source.remembered)) {
      setStatus('listening');
      start();
    } else setStatus('permission');
  }

  return {
    get status() { return status; },
    request,
    dispose() {
      disposed = true;
      stop();
      lifetime.abort();
    }
  };
}
