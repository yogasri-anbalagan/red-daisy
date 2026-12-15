import * as THREE from './vendor/three.module.js';
import { LANGUAGES } from './languages.js';

/* ------------------------------------------------------------------ *
 *  Tweak these
 * ------------------------------------------------------------------ */
const CONFIG = {
  count: 22000,          // number of "I love you" sentences
  petals: 30,            // petals per layer (two layers)
  assembleSeconds: 8,    // time for the text to fly into the daisy
  totalSeconds: 15,      // length of one loop (camera move finishes here)
  holdSeconds: 2.5,      // pause on the last frame before looping
  loop: true,
  petalColors: ['#7a0014', '#d4122b', '#ff3b4e'],  // base -> mid -> tip
  centerColors: ['#5a2200', '#ffb21a'],            // rim -> middle
  stemColor: '#35e08a',
  glitchColor: [0.35, 1.0, 0.85],                  // colour of the flying streaks
};

/* ------------------------------------------------------------------ *
 *  Helpers
 * ------------------------------------------------------------------ */
const params = new URLSearchParams(location.search);
const frozenT = params.has('t') ? parseFloat(params.get('t')) : null;   // ?t=7.5 freezes time (for testing)

function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = mulberry32(2026);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const grad = (stops, t) => {              // colour ramp through hex stops
  const cs = stops.map(h => new THREE.Color(h));
  const x = Math.min(0.9999, Math.max(0, t)) * (cs.length - 1), i = Math.floor(x);
  return cs[i].clone().lerp(cs[i + 1], x - i);
};

/* ------------------------------------------------------------------ *
 *  Text atlas: one cell per language, drawn once on a canvas
 * ------------------------------------------------------------------ */
const COLS = 8, CW = 256, CH = 64;
const ROWS = Math.ceil(LANGUAGES.length / COLS);
const atlas = document.createElement('canvas');
atlas.width = COLS * CW; atlas.height = ROWS * CH;
{
  const g = atlas.getContext('2d');
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  LANGUAGES.forEach((L, i) => {
    let size = 34;
    const family = '"Noto Sans","Segoe UI","Nirmala UI","Noto Sans CJK SC","Apple SD Gothic Neo",system-ui,sans-serif';
    do { g.font = `700 ${size}px ${family}`; size -= 2; } while (g.measureText(L.text).width > CW - 20 && size > 10);
    g.fillText(L.text, (i % COLS) * CW + CW / 2, Math.floor(i / COLS) * CH + CH / 2 + 2);
  });
}
const atlasTex = new THREE.CanvasTexture(atlas);
atlasTex.generateMipmaps = true;
atlasTex.minFilter = THREE.LinearMipmapLinearFilter;
atlasTex.anisotropy = 8;

/* ------------------------------------------------------------------ *
 *  Daisy geometry: sample points on petals, centre disc, stem, leaf
 * ------------------------------------------------------------------ */
const N = CONFIG.count;
const target = new Float32Array(N * 3), start = new Float32Array(N * 3);
const colour = new Float32Array(N * 3), size = new Float32Array(N);
const delay = new Float32Array(N), tex = new Float32Array(N), seed = new Float32Array(N);

function petalPoint() {
  const layer = rnd() < 0.55 ? 0 : 1;
  const p = Math.floor(rnd() * CONFIG.petals);
  const a = (p + layer * 0.5) * Math.PI * 2 / CONFIG.petals + (rnd() - 0.5) * 0.03;
  const t = Math.pow(rnd(), 0.8);                 // along the petal 0..1
  const s = rnd() * 2 - 1;                        // across the petal -1..1
  const r = 0.42 + t * (layer ? 1.35 : 1.6);
  const half = 0.15 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.06)), 0.7) * (1 + 0.15 * t);
  const ux = Math.cos(a), uz = Math.sin(a), vx = -uz, vz = ux;
  const x = ux * r + vx * s * half, z = uz * r + vz * s * half;
  const y = 0.2 * Math.sin(t * Math.PI * 0.7) - 0.5 * t * t - layer * 0.04 + (1 - s * s) * 0.035;
  const c = grad(CONFIG.petalColors, t * 0.85 + rnd() * 0.15).multiplyScalar((0.45 + 0.75 * rnd()) * (0.8 + 0.3 * (1 - Math.abs(s))));
  return { pos: [x, y, z], c, sz: 0.034 + rnd() * 0.008 };
}
function centrePoint() {
  const u = rnd(), R = 0.5, r = R * Math.sqrt(u), a = rnd() * Math.PI * 2;
  const y = 0.16 * (1 - u) + 0.03;
  const c = grad(CONFIG.centerColors, 1 - u * 0.8 + (rnd() - 0.5) * 0.15);
  return { pos: [Math.cos(a) * r, y, Math.sin(a) * r], c, sz: 0.024 };
}
function stemPoint() {
  const t = rnd(), y = -0.05 - t * 2.5, a = rnd() * Math.PI * 2, rad = 0.05 * (1 - 0.2 * t);
  const bend = 0.18 * Math.sin(t * Math.PI * 0.9);
  const c = new THREE.Color(CONFIG.stemColor).multiplyScalar(0.55 + rnd() * 0.5);
  return { pos: [bend + Math.cos(a) * rad, y, Math.sin(a) * rad], c, sz: 0.03 };
}
function leafPoint() {
  const t = rnd(), s = rnd() * 2 - 1;
  const len = 0.9, w = 0.16 * Math.sin(Math.PI * t) ** 0.8;
  const baseY = -1.5, baseX = 0.15;
  const x = baseX + t * len + 0.0, z = s * w;
  const y = baseY + 0.35 * Math.sin(t * Math.PI * 0.8) - 0.1 * t;
  const c = new THREE.Color(CONFIG.stemColor).multiplyScalar(0.5 + 0.5 * rnd());
  return { pos: [x, y, z], c, sz: 0.032 };
}

for (let i = 0; i < N; i++) {
  const k = rnd();
  const P = k < 0.76 ? petalPoint() : k < 0.88 ? centrePoint() : k < 0.96 ? stemPoint() : leafPoint();
  target.set(P.pos, i * 3); colour.set([P.c.r, P.c.g, P.c.b], i * 3); size[i] = P.sz;
  // start: horizontal text streaks, like lines of a page being typed
  const row = Math.floor(rnd() * 46);
  start.set([(rnd() - 0.5) * 11, (row / 46 - 0.5) * 5.4 - 0.2, (rnd() - 0.5) * 1.6], i * 3);
  delay[i] = rnd() * 0.5; tex[i] = Math.floor(rnd() * LANGUAGES.length); seed[i] = rnd();
}

/* ------------------------------------------------------------------ *
 *  Instanced billboard quads with a tiny shader
 * ------------------------------------------------------------------ */
const geo = new THREE.InstancedBufferGeometry();
geo.setAttribute('position', new THREE.Float32BufferAttribute([-.5,-.5,0, .5,-.5,0, .5,.5,0, -.5,.5,0], 3));
geo.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 1,1, 0,1], 2));
geo.setIndex([0, 1, 2, 0, 2, 3]);
geo.setAttribute('aStart',  new THREE.InstancedBufferAttribute(start, 3));
geo.setAttribute('aTarget', new THREE.InstancedBufferAttribute(target, 3));
geo.setAttribute('aColor',  new THREE.InstancedBufferAttribute(colour, 3));
geo.setAttribute('aSize',   new THREE.InstancedBufferAttribute(size, 1));
geo.setAttribute('aDelay',  new THREE.InstancedBufferAttribute(delay, 1));
geo.setAttribute('aTex',    new THREE.InstancedBufferAttribute(tex, 1));
geo.setAttribute('aSeed',   new THREE.InstancedBufferAttribute(seed, 1));
geo.instanceCount = N;

const mat = new THREE.ShaderMaterial({
  uniforms: {
    uP: { value: 0 }, uTime: { value: 0 }, uAtlas: { value: atlasTex },
    uGrid: { value: new THREE.Vector2(COLS, ROWS) }, uGlitch: { value: new THREE.Vector3(...CONFIG.glitchColor) },
  },
  vertexShader: /* glsl */`
    attribute vec3 aStart; attribute vec3 aTarget; attribute vec3 aColor;
    attribute float aSize; attribute float aDelay; attribute float aTex; attribute float aSeed;
    uniform float uP; uniform float uTime; uniform vec2 uGrid;
    varying vec2 vUv; varying vec2 vCell; varying vec3 vColor; varying float vE;
    void main() {
      float t = clamp((uP - aDelay) / 0.5, 0.0, 1.0);
      float e = 1.0 - pow(1.0 - t, 3.0);                 // ease-out
      vec3 pos = mix(aStart, aTarget, e);
      float travel = e * (1.0 - e) * 4.0;                // 0 at rest, 1 mid-flight
      pos += vec3(sin(aSeed*40.0 + uTime*2.0), cos(aSeed*30.0 + uTime*1.5), sin(aSeed*20.0 + uTime)) * 0.28 * travel;
      pos.y += sin(uTime*1.4 + aSeed*30.0) * 0.006 * e;  // gentle breathing
      vec4 mv = modelViewMatrix * vec4(pos, 1.0);
      float stretch = mix(2.6, 1.0, e);                  // streaks are longer than settled words
      mv.xy += position.xy * vec2(4.0 * stretch, 1.0) * aSize * mix(0.75, 1.0, e);
      gl_Position = projectionMatrix * mv;
      vUv = uv; vE = e; vColor = aColor;
      vCell = vec2(mod(aTex, uGrid.x), floor(aTex / uGrid.x));
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D uAtlas; uniform vec2 uGrid; uniform vec3 uGlitch;
    varying vec2 vUv; varying vec2 vCell; varying vec3 vColor; varying float vE;
    void main() {
      vec2 uv = vec2((vCell.x + vUv.x) / uGrid.x, 1.0 - (vCell.y + 1.0 - vUv.y) / uGrid.y);
      float a = texture2D(uAtlas, uv).a;
      if (a < 0.38) discard;
      vec3 col = mix(vColor, uGlitch, (1.0 - vE) * 0.75);
      gl_FragColor = vec4(col, 1.0);
    }`,
  side: THREE.DoubleSide,
});

const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('scene'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 1);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 60);
const daisy = new THREE.Group();
const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false;
daisy.add(mesh); daisy.rotation.x = 0.42; daisy.position.y = 0.45;
scene.add(daisy);

let fit = 1;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  fit = Math.max(1, 3.9 / (4.64 * camera.aspect));       // pull back on tall (phone) screens
}
addEventListener('resize', resize); resize();

/* ------------------------------------------------------------------ *
 *  HUD + scrolling code panel
 * ------------------------------------------------------------------ */
const $ = id => document.getElementById(id);
$('nTotal').textContent = '/ ' + N.toLocaleString(); $('lTotal').textContent = '/ ' + LANGUAGES.length;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function codeLines(centre) {
  let out = '';
  for (let i = -3; i <= 3; i++) {
    const L = LANGUAGES[(centre + i + LANGUAGES.length * 10) % LANGUAGES.length];
    const cls = i === 0 ? 'cur' : '';
    out += `<span class="${cls}">  { <span class="k">"lang"</span>: <span class="s">"${esc(L.lang)}"</span>, <span class="k">"text"</span>: <span class="s">"${esc(L.text)}"</span> },</span>\n`;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 *  Timeline
 * ------------------------------------------------------------------ */
const A = { pos: new THREE.Vector3(0, 0.6, 5.6), look: new THREE.Vector3(0, -0.45, 0) };   // wide shot, stem visible
const B = { pos: new THREE.Vector3(0, 2.9, 2.6), look: new THREE.Vector3(0, 0.3, 0.2) };   // swoop in over the petals
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let t0 = performance.now(), lastCode = -1;

function frame(now) {
  let T = frozenT ?? (now - t0) / 1000;
  const cycle = CONFIG.totalSeconds + CONFIG.holdSeconds;
  if (frozenT === null) {
    if (CONFIG.loop && T > cycle) { t0 = now; T = 0; }
    T = Math.min(T, cycle);
  }
  const P = Math.min(1, T / CONFIG.assembleSeconds);
  mat.uniforms.uP.value = P;
  mat.uniforms.uTime.value = T;

  // camera: wide shot -> swoop in
  const k = smooth(CONFIG.assembleSeconds - 0.5, CONFIG.totalSeconds - 0.5, T);
  camPos.copy(A.pos).multiplyScalar(fit).lerp(B.pos.clone().multiplyScalar(1 + (fit - 1) * 0.7), k);
  camLook.copy(A.look).lerp(B.look, k);
  camera.position.copy(camPos); camera.lookAt(camLook);
  daisy.rotation.y = T * 0.38;

  // HUD
  const prog = smooth(0.0, 1.0, P);
  $('n').textContent = Math.floor(prog * N).toLocaleString();
  $('l').textContent = Math.min(LANGUAGES.length, Math.floor(prog * LANGUAGES.length * 1.6));
  const ci = Math.floor(prog * LANGUAGES.length * 6 + T * 2);
  if (ci !== lastCode) { lastCode = ci; $('lines').innerHTML = codeLines(ci); }

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const restart = () => { t0 = performance.now(); };
addEventListener('click', restart);
addEventListener('keydown', e => { if (e.key === 'r' || e.key === 'R') restart(); });
