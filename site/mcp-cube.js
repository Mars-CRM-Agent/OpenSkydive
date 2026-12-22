// The poster works without WebGL. Only fetch the renderer for a visible,
// playing scene after page load. Narrow and touch screens opt in.
const host = document.querySelector('.mcp-cube');
const button = host.querySelector('button');
const canvas = document.createElement('canvas');
canvas.setAttribute('aria-hidden', 'true');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const small = matchMedia('(max-width: 720px)');
const mobile = matchMedia('(max-width: 720px), (pointer: coarse)');
let loaded = document.readyState === 'complete';
let visible = false, pending = false, failed = false, draw;
let userChoice, frame, last, width, height, time = 0;

function measure() {
  const scale = Math.min(devicePixelRatio, 2, (small.matches ? 800 : 1600) / host.clientWidth);
  width = Math.round(host.clientWidth * scale);
  height = Math.round(host.clientHeight * scale);
}

function fallback() {
  failed = true;
  canvas.remove();
  host.classList.remove('live');
  update();
}

function tick(now) {
  frame = requestAnimationFrame(tick);
  if (last && now - last < 1000 / 30 - 1) return;
  if (last) time += Math.min(now - last, 100) / 1000;
  last = now;
  try {
    draw(time, width, height, small.matches);
    host.classList.add('live');
  } catch {
    fallback();
  }
}

function playing() {
  return userChoice ?? !(mobile.matches || navigator.connection?.saveData);
}

async function update() {
  button.hidden = reduced.matches || failed;
  button.setAttribute('aria-label', playing() ? button.dataset.pause : button.dataset.play);
  button.classList.toggle('playing', playing());
  if (!visible || document.hidden || !loaded || button.hidden || !playing()) {
    cancelAnimationFrame(frame);
    frame = last = undefined;
    if (reduced.matches || (!playing() && userChoice === undefined)) host.classList.remove('live');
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
    const { createScene } = await import('./assets/mcp/scene.js');
    draw = await createScene(canvas);
    host.insertBefore(canvas, button);
  } catch {
    fallback();
  }
  pending = false;
  update();
}

button.addEventListener('click', () => {
  userChoice = !playing();
  update();
});
canvas.addEventListener('webglcontextlost', fallback);
new ResizeObserver(measure).observe(host);
// Native lazy loading can start more than a screen away, during hero paint.
new IntersectionObserver(([entry], observer) => {
  if (!entry.isIntersecting) return;
  const template = host.querySelector('template');
  template.replaceWith(template.content);
  observer.disconnect();
}, { rootMargin: '240px 0px' }).observe(host);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  update();
}).observe(host);
reduced.addEventListener('change', update);
mobile.addEventListener('change', update);
document.addEventListener('visibilitychange', update);
window.addEventListener('load', () => { loaded = true; update(); }, { once: true });
