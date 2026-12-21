// Start only in a visible hero after page load. The CSS poster is also the
// fallback for data saver, reduced motion, WebGL loss and network errors.
const host = document.querySelector('.flight');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const canvas = document.createElement('canvas');
let visible = false, loaded = document.readyState === 'complete';
let pending = false, failed = false, draw;
let frame = 0, last = 0, phase = 0;
let width, height, light;

function measure() {
  const scale = Math.min(devicePixelRatio, 2, 1680 / host.clientWidth);
  width = Math.round(host.clientWidth * scale);
  height = Math.round(host.clientHeight * scale);
  light = getComputedStyle(host).colorScheme === 'light';
}

function tick(now) {
  frame = requestAnimationFrame(tick);
  if (now - last < 1000 / 24) return;
  if (last) phase += Math.min(now - last, 100) * .00085;
  last = now;
  draw(phase, light, width, height);
  host.classList.add('live');
}

function stop() {
  cancelAnimationFrame(frame);
  frame = last = 0;
  host.classList.remove('live');
}

async function update() {
  if (!loaded || !visible || document.hidden || failed || still.matches || navigator.connection?.saveData) {
    stop();
    return;
  }
  if (pending || frame) return;
  if (draw) {
    measure();
    frame = requestAnimationFrame(tick);
    return;
  }
  pending = true;
  try {
    const { createScene } = await import('./assets/flight/scene.js');
    draw = await createScene(canvas);
    host.append(canvas);
  } catch {
    failed = true;
  }
  pending = false;
  update();
}

canvas.addEventListener('webglcontextlost', () => { failed = true; stop(); });
new ResizeObserver(measure).observe(host);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  update();
}).observe(host);
still.addEventListener('change', update);
matchMedia('(prefers-color-scheme: light)').addEventListener('change', measure);
new MutationObserver(measure).observe(document.documentElement, { attributeFilter: ['data-theme'] });
document.addEventListener('visibilitychange', update);
window.addEventListener('load', () => { loaded = true; update(); }, { once: true });
