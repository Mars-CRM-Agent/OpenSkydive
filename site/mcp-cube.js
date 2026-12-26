// The poster works without WebGL. A scene that will play warms up before it is
// seen: when the page is idle after load, or once a reader scrolls within two
// screens of it, it fetches the renderer and draws one hidden frame, so it is
// already moving when it scrolls into view. Data saver keeps the poster until tapped.
const host = document.querySelector('.mcp-cube');
const button = host.querySelector('button');
const canvas = document.createElement('canvas');
canvas.setAttribute('aria-hidden', 'true');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const small = matchMedia('(max-width: 720px)');
let idleAfterLoad = false, near = false, scrolled = false, visible = false, failed = false;
let draw, warming, userChoice, frame, last, width, height, time = 0;

function measure() {
  if (!host.clientWidth || !host.clientHeight) return;
  const scale = Math.min(devicePixelRatio || 1, small.matches ? 1.5 : 2, (small.matches ? 640 : 1600) / host.clientWidth);
  width = Math.round(host.clientWidth * scale);
  height = Math.round(host.clientHeight * scale);
}

function fallback() {
  failed = true;
  canvas.remove();
  host.classList.remove('live');
  update();
}

// Each warm-up step runs in its own task: in idle time off screen, at once on screen.
function pause() {
  return new Promise(resolve => {
    if (visible || !window.requestIdleCallback) setTimeout(resolve, visible ? 0 : 50);
    else requestIdleCallback(resolve, { timeout: 1000 });
  });
}

// The renderer needs WebGL2; without it the poster stays and nothing is fetched.
function webgl2() {
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
}

async function warm() {
  try {
    if (!webgl2()) throw new Error('no WebGL2');
    // Ask for the scene's imports with it, not after it: each request waits for the edge's first byte.
    const [{ createScene }] = await Promise.all(
      ['./assets/mcp/scene.js', './assets/mcp/three.js', './assets/mcp/art.js'].map(url => import(url)));
    await pause();
    const scene = await createScene(canvas);
    host.insertBefore(canvas, button);
    measure();
    await pause();
    // Compile the shaders on a hidden frame at time zero, the poster's frame.
    if (width) scene(time, width, height, small.matches);
    draw = scene;
  } catch {
    fallback();
  }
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
  return userChoice ?? !navigator.connection?.saveData;
}

function update() {
  button.hidden = reduced.matches || failed;
  button.setAttribute('aria-label', playing() ? button.dataset.pause : button.dataset.play);
  button.classList.toggle('playing', playing());
  const wanted = !button.hidden && playing();
  if (wanted && ((near && scrolled) || visible || idleAfterLoad) && !warming) warming = warm();
  if (!visible || document.hidden || !draw || !wanted) {
    cancelAnimationFrame(frame);
    frame = last = undefined;
    if (reduced.matches || (!playing() && userChoice === undefined)) host.classList.remove('live');
    return;
  }
  if (frame) return;
  measure();
  frame = requestAnimationFrame(tick);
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
// Before load, only a reader scrolling towards the cube starts the warm-up: the
// first screen keeps its bandwidth even when the cube is within two screens of it.
new IntersectionObserver(([entry]) => {
  near = near || entry.isIntersecting;
  update();
}, { rootMargin: '200% 0px' }).observe(host);
addEventListener('scroll', () => { scrolled = true; update(); }, { once: true, passive: true });
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  update();
}).observe(host);
reduced.addEventListener('change', update);
navigator.connection?.addEventListener?.('change', update);
document.addEventListener('visibilitychange', update);
function afterLoad() {
  pause().then(() => { idleAfterLoad = true; update(); });
}
if (document.readyState === 'complete') afterLoad();
else window.addEventListener('load', afterLoad, { once: true });
