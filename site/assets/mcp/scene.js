import { CanvasTexture, DoubleSide, Mesh, OrthographicCamera, PlaneGeometry,
  RoundedBoxGeometry, Scene, ShaderMaterial, WebGLRenderer } from './three.js';
import { faces, sticker } from './art.js';

const names = ['Claude Code', 'Codex', 'Cursor', 'Antigravity', 'Orca'];
const colors = ['#fc5627', '#6858ea', '#008be4', '#ec3870', '#00ac8e'];
const tau = 2 * Math.PI;
const smooth = x => x * x * (3 - 2 * x);

function print(canvas, solid = false) {
  const map = new CanvasTexture(canvas);
  return new ShaderMaterial({
    uniforms: { art: { value: map }, solid: { value: solid } },
    side: DoubleSide, transparent: !solid, depthWrite: solid,
    vertexShader: `
      varying vec2 st;
      varying vec3 outward;
      void main() {
        st = uv;
        outward = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 st;
      varying vec3 outward;
      uniform sampler2D art;
      uniform bool solid;
      void main() {
        vec4 c = texture2D(art, st);
        if (solid) {
          vec3 n = normalize(outward);
          float key = max(0., dot(n, normalize(vec3(.3,.85,.6))));
          float gloss = pow(max(0., dot(n, normalize(vec3(-.3,.55,.8)))), 42.);
          float rim = pow(1. - abs(n.z), 3.);
          c.rgb = c.rgb * (.86 + .26 * key) + .23 * gloss + .34 * rim;
        }
        gl_FragColor = c;
      }`
  });
}

export async function createScene(canvas) {
  const logo = new Image();
  logo.src = new URL('../openskydive-512.png', import.meta.url);
  await logo.decode();
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new Scene();
  const camera = new OrthographicCamera(-500, 500, 0, -520, 1, 1500);
  camera.position.z = 800;
  const cube = new Mesh(new RoundedBoxGeometry(148, 148, 148, 5, 13),
    faces(logo).map(face => print(face, true)));
  scene.add(cube);

  const plane = new PlaneGeometry();
  function badge(material) {
    const mesh = new Mesh(plane, material);
    scene.add(mesh);
    return mesh;
  }
  const tags = names.map((name, i) => badge(print(sticker(i, null, name))));
  const monochrome = Array.from({ length: 9 }, (_, i) => print(sticker(i)));
  const colorful = [2, 10, 9, 8, 11].map((glyph, i) => print(sticker(glyph, colors[i])));
  const tools = Array.from({ length: 45 }, (_, i) => badge(monochrome[i % 9]));
  const actions = Array.from({ length: 10 }, (_, i) => badge(colorful[i % 5]));

  return (time, width, height, compact) => {
    if (canvas.width !== width || canvas.height !== height) {
      renderer.setSize(width, height, false);
    }
    const span = compact ? 500 : 1000;
    if (camera.right !== span / 2) {
      camera.left = -span / 2;
      camera.right = span / 2;
      camera.updateProjectionMatrix();
    }
    const turn = (time / 8 + .2) % 1;
    const spin = smooth(Math.max(0, (turn - .74) / .26));
    cube.rotation.set(.43 + .06 * Math.sin(time), -.58 + .16 * Math.sin(time * .85) - Math.PI * spin,
      -.09 + .075 * Math.sin(time * 1.3), 'ZXY');
    cube.position.y = -317 + Math.sin(time * 1.6) * 5;

    // Launch one client at a time, then replenish its slot at the top.
    tags.forEach((tag, i) => {
      const t = (time / 9 + i * .2 + .06) % 1;
      const drop = Math.max(0, (t - .83) / .17);
      const lane = compact ? (i < 3 ? (i - 1) * 151 : (i - 3.5) * 158) : (i - 2) * 180;
      const start = (compact ? (i < 3 ? 36 : 95) : 53 + (i % 2) * 35);
      const size = Math.min(1, t * 18) * (1 - drop ** 2) * (compact ? 146 : 161);
      tag.position.set(lane * (1 - smooth(drop ** 1.6)), -start - (245 - start) * drop + 5 * Math.sin(time + i), 18);
      tag.rotation.set(.15 * Math.sin(i + time), .18 * Math.cos(time + i), .17 * Math.sin(i * 4 + time * .8) + drop * .6);
      tag.scale.set(size, size / 2.8125, 1);
    });

    // Alternating streams curve down to the slot on the top face.
    tools.forEach((tool, i) => {
      const t = (time / (3.4 + i % 4 * .36) + i * .618) % 1;
      const side = i % 2 ? 1 : -1;
      const x = side * (.06 + (i * .317 % 1) * .41) * span;
      const start = compact ? 118 : 106;
      const y = start + (246 - start) * t;
      const size = (compact ? 36 : 47) * (.8 + .23 * Math.sin(i)) * Math.min(1, t * 7, (1 - t) * 5);
      tool.visible = !compact || i < 19;
      tool.position.set(x * (1 - t ** 1.65) + 19 * Math.sin(i + time * 1.4), -y, -26);
      tool.rotation.set(.7 * Math.cos(i + time * 2), .8 * Math.sin(i + time), i + time * side);
      tool.scale.set(size, size, 1);
    });

    // The same connector produces different computer actions.
    actions.forEach((action, i) => {
      const t = (time / 3.9 + i * .31 + .14) % 1;
      const x = (i % 2 ? 1 : -1) * span * (.38 + .11 * Math.sin(i * 9));
      const size = (compact ? 49 : 61) * Math.min(1, t * 6, (1 - t) * 6);
      action.visible = !compact || i < 7;
      action.position.set(x * t ** .85, -382 - 110 * t + 25 * Math.sin(i), -30);
      action.rotation.set(.24 * Math.cos(time + i), .32 * Math.sin(time + i), .38 * Math.sin(i + time * 2));
      action.scale.set(size, size, 1);
    });
    renderer.render(scene, camera);
  };
}
