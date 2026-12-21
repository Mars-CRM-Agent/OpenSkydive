import { BufferGeometry, Float32BufferAttribute, Scene, Mesh, ShaderMaterial,
  DoubleSide, WebGLRenderer, OrthographicCamera } from './three.js';

// Each Blender sweep comes across as ordered edge pairs in quarter pixels.
function strip(samples) {
  const geometry = new BufferGeometry();
  const points = samples.map(n => n / 4);
  const uv = [], triangles = [];
  const count = points.length / 3;
  for (let i = 0; i < count; i += 2) {
    const t = i / (count - 2);
    uv.push(t, 0, t, 1);
    if (i) triangles.push(i - 2, i - 1, i, i, i - 1, i + 1);
  }
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  return geometry;
}

const vertexShader = `
  uniform float time, band;
  varying vec2 st;
  varying vec3 tilt;
  void main() {
    st = uv;
    vec3 p = position;
    float phase = uv.x * 22.0 + band * .52;
    float wave = sin(phase + time) - sin(phase);
    float amplitude = smoothstep(80., 590., abs(p.x));
    p.y += wave * (3. + 11. * amplitude);
    p.z += wave * 12.;
    p.x += amplitude * 8. * sin(time + phase) * sin(time * .5);
    tilt = normal + vec3(.08 * wave, .09 * wave, 0.);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
  }
`;

// A warm satin face, darker reverse and two hairline selvedges.
const fragmentShader = `
  uniform float time, band, light;
  varying vec2 st;
  varying vec3 tilt;
  void main() {
    float u = st.x;
    float v = st.y * 2. - 1.;
    vec3 n = normalize(tilt + vec3(0., .14 * v, 0.));
    float turn = abs(n.z);
    float sheen = abs(dot(n, normalize(vec3(.42, .22, .91))));
    float warm = .5 + .5 * sin(u * 15. + 1.2 * band + .22 * time);
    vec3 dye = mix(vec3(.94,.065,.14), vec3(1.,.47,.075),warm);
    if (band == 0.) dye = mix(vec3(.79,.035,.13),vec3(1.,.28,.09),warm);
    if (band == 2.) dye = mix(vec3(1.,.37,.085),vec3(1.,.83,.57),warm);
    if (band == 3.) dye = vec3(1.,.78,.47);
    vec3 c = dye * (.56 + .43 * turn + .08 * v + .05 * light);
    c += vec3(1.,.69,.42) * (.36 * pow(sheen, 9.) + .24 * pow(sheen, 60.));
    c += vec3(.34,.22,.18) * pow(1.-turn, 3.);
    c *= 1. - .14 * smoothstep(.78, 1., abs(v));
    float thread = abs(abs(v) - .89);
    float aa = max(.008, fwidth(v));
    c += vec3(.96,.75,.46) * (.46 * (1. - smoothstep(.0, aa, thread)) + .4 * pow(abs(v), 32.));
    gl_FragColor = vec4(c, 1.);
  }
`;

export async function createScene(canvas) {
  const response = await fetch(new URL('edges.json', import.meta.url));
  if (!response.ok) throw Error('Flight geometry unavailable');
  const bands = await response.json();
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  const camera = new OrthographicCamera(-720, 720, 400, -400, 1, 2000);
  camera.position.z = 1000;
  const scene = new Scene();
  const time = { value: 0 }, light = { value: 0 };
  bands.forEach((samples, i) => {
    const material = new ShaderMaterial({
      vertexShader, fragmentShader, side: DoubleSide,
      uniforms: { time, light, band: { value: i } }
    });
    scene.add(new Mesh(strip(samples), material));
  });
  return (phase, day, width, height) => {
    if (width !== canvas.width || height !== canvas.height) renderer.setSize(width, height, false);
    time.value = phase;
    light.value = Number(day);
    renderer.render(scene, camera);
  };
}
