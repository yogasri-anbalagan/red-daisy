import * as THREE from './vendor/three.module.js';
import { LANGUAGES } from './languages.js';

/* ------------------------------------------------------------------ *
 *  Tweak these
 * ------------------------------------------------------------------ */
const CONFIG = {
  count: 22000,          // number of "I love you" sentences
  petals: 30,            // petals per layer (two layers)
  assembleSeconds: 8,    // time for the text to fly into the daisy
  totalSeconds: 25,      // length of one loop (bloom + close-up walkthrough + pull-out)
  fallingWords: 0,       // loose words drifting down after the bloom (0 = off)
  closeUpKeep: 0.05,      // fraction of words kept during the close-up (lower = fewer, easier to read)
  zoomInAt: 8,           // second the camera starts diving into the petals
  walkAt: 11,            // second the close-up glide starts
  walkEnd: 20,           // second the close-up glide ends and the pull-out begins
  holdSeconds: 2.5,      // pause on the last frame before looping
  loop: false,           // false: after the walkthrough the daisy keeps spinning until you click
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
const stemBend = t => 0.18 * Math.sin(t * Math.PI * 0.9);          // stem curve (t: 0 top .. 1 bottom)
const STEM_LEN = 2.5;
function stemPoint() {
  const t = rnd(), y = -0.05 - t * STEM_LEN, a = rnd() * Math.PI * 2, rad = 0.085 * (1 - 0.15 * t);
  const c = new THREE.Color(CONFIG.stemColor).multiplyScalar(0.55 + rnd() * 0.5);
  return { pos: [stemBend(t) + Math.cos(a) * rad, y, Math.sin(a) * rad], c, sz: 0.032 };
}
// leaf: side = +1 (right) or -1 (left); attaches to the stem at height baseY
function leafPoint(side, baseY, len, wid) {
  const t = rnd(), s = rnd() * 2 - 1;
  const w = wid * Math.sin(Math.PI * Math.min(1, t * 0.95 + 0.03)) ** 0.8;
  const stemT = (-baseY - 0.05) / STEM_LEN;
  const x = stemBend(stemT) + side * (0.05 + t * len);
  const y = baseY + 0.45 * Math.sin(t * Math.PI * 0.8) - 0.12 * t + (1 - s * s) * 0.03;
  const c = new THREE.Color(CONFIG.stemColor).multiplyScalar(0.5 + 0.6 * rnd());
  return { pos: [x, y, s * w], c, sz: 0.034 };
}

for (let i = 0; i < N; i++) {
  const k = rnd();
  const P = k < 0.68 ? petalPoint() : k < 0.78 ? centrePoint() : k < 0.89 ? stemPoint()
          : k < 0.945 ? leafPoint(+1, -1.45, 1.5, 0.27) : leafPoint(-1, -1.95, 1.25, 0.23);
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
    uP: { value: 0 }, uTime: { value: 0 }, uFocus: { value: 0 }, uFallStart: { value: CONFIG.assembleSeconds - 1 }, uAtlas: { value: atlasTex },
    uGrid: { value: new THREE.Vector2(COLS, ROWS) }, uGlitch: { value: new THREE.Vector3(...CONFIG.glitchColor) },
  },
  vertexShader: /* glsl */`
    #define CONFIG_KEEP ${CONFIG.closeUpKeep.toFixed(3)}
    attribute vec3 aStart; attribute vec3 aTarget; attribute vec3 aColor;
    attribute float aSize; attribute float aDelay; attribute float aTex; attribute float aSeed;
    uniform float uP; uniform float uTime; uniform float uFocus; uniform float uFallStart; uniform vec2 uGrid;
    varying vec2 vUv; varying vec2 vCell; varying vec3 vColor; varying float vE; varying float vFocus;
    void main() {
#ifdef FALL
      float tt = uTime - uFallStart;
      float ph = fract(aSeed * 13.0 + max(tt, 0.0) * 0.05 * (0.7 + aSeed));          // 0 top .. 1 bottom
      vec3 pos = vec3(aTarget.x + sin(uTime * 0.7 + aSeed * 40.0) * 0.3, 3.1 - ph * 5.6, aTarget.z + cos(uTime * 0.6 + aSeed * 25.0) * 0.3);
      float e = 1.0;
      float fade = smoothstep(0.0, 2.0, tt) * smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.88, 1.0, ph)) * (1.0 - uFocus * 0.9);   // keep the close-up uncluttered
#else
      float t = clamp((uP - aDelay) / 0.5, 0.0, 1.0);
      float e = 1.0 - pow(1.0 - t, 3.0);                 // ease-out
      vec3 pos = mix(aStart, aTarget, e);
      float travel = e * (1.0 - e) * 4.0;                // 0 at rest, 1 mid-flight
      pos += vec3(sin(aSeed*40.0 + uTime*2.0), cos(aSeed*30.0 + uTime*1.5), sin(aSeed*20.0 + uTime)) * 0.28 * travel;
      pos.y += sin(uTime*1.4 + aSeed*30.0) * 0.006 * e;  // gentle breathing
      float fade = 1.0;
#endif
      vec4 mv = modelViewMatrix * vec4(pos, 1.0);
      float stretch = mix(2.6, 1.0, e);                  // streaks are longer than settled words
      // close-up mode: keep only a thin, evenly spread subset of words and make them bigger, so they can be read
      float keep = 1.0 - uFocus * step(CONFIG_KEEP, aSeed);
      float grow = 1.0 + uFocus * 0.6;
      mv.xy += position.xy * vec2(4.0 * stretch, 1.0) * aSize * mix(0.75, 1.0, e) * keep * grow * fade;
      gl_Position = projectionMatrix * mv;
      vUv = uv; vE = e; vColor = aColor; vFocus = uFocus;
      vCell = vec2(mod(aTex, uGrid.x), floor(aTex / uGrid.x));
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D uAtlas; uniform vec2 uGrid; uniform vec3 uGlitch;
    varying vec2 vUv; varying vec2 vCell; varying vec3 vColor; varying float vE; varying float vFocus;
    void main() {
      vec2 uv = vec2((vCell.x + vUv.x) / uGrid.x, 1.0 - (vCell.y + 1.0 - vUv.y) / uGrid.y);
      float a = texture2D(uAtlas, uv).a;
      if (a < 0.38) discard;
      vec3 col = mix(vColor, uGlitch, (1.0 - vE) * 0.75);
      col = mix(col, col * 1.5 + vec3(0.18, 0.04, 0.05), vFocus);   // brighter words in close-up
      gl_FragColor = vec4(col, 1.0);
    }`,
  side: THREE.DoubleSide,
});

const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('scene'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 1);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 60);
const tilt = new THREE.Group();                 // tilts the flower toward the camera (camera close-ups are defined in this space)
const daisy = new THREE.Group();                // spins around the flower's own axis
const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false;
daisy.add(mesh); tilt.add(daisy); tilt.rotation.x = 0.42; tilt.position.y = 0.45;
scene.add(tilt);

if (CONFIG.fallingWords > 0) {
  const F = CONFIG.fallingWords, z3 = new Float32Array(F * 3), z1 = new Float32Array(F);
  const fT = new Float32Array(F * 3), fC = new Float32Array(F * 3), fS = new Float32Array(F), fTex = new Float32Array(F), fSeed = new Float32Array(F);
  for (let i = 0; i < F; i++) {
    const r = 3.0 * Math.sqrt(rnd()), a = rnd() * Math.PI * 2;
    fT.set([Math.cos(a) * r, 0, Math.sin(a) * r], i * 3);
    const c = rnd() < 0.7 ? grad(CONFIG.petalColors, 0.6 + rnd() * 0.4) : new THREE.Color('#ffc2cb');
    fC.set([c.r, c.g, c.b], i * 3); fS[i] = 0.05 + rnd() * 0.025;
    fTex[i] = Math.floor(rnd() * LANGUAGES.length); fSeed[i] = rnd();
  }
  const g2 = new THREE.InstancedBufferGeometry();
  g2.index = geo.index; g2.setAttribute('position', geo.getAttribute('position')); g2.setAttribute('uv', geo.getAttribute('uv'));
  g2.setAttribute('aStart', new THREE.InstancedBufferAttribute(z3, 3));
  g2.setAttribute('aTarget', new THREE.InstancedBufferAttribute(fT, 3));
  g2.setAttribute('aColor', new THREE.InstancedBufferAttribute(fC, 3));
  g2.setAttribute('aSize', new THREE.InstancedBufferAttribute(fS, 1));
  g2.setAttribute('aDelay', new THREE.InstancedBufferAttribute(z1, 1));
  g2.setAttribute('aTex', new THREE.InstancedBufferAttribute(fTex, 1));
  g2.setAttribute('aSeed', new THREE.InstancedBufferAttribute(fSeed, 1));
  g2.instanceCount = F;
  const fallMat = mat.clone(); fallMat.uniforms = mat.uniforms; fallMat.defines = { FALL: 1 }; fallMat.needsUpdate = true;
  const fallMesh = new THREE.Mesh(g2, fallMat); fallMesh.frustumCulled = false; fallMesh.position.y = 0.45;
  scene.add(fallMesh);
}

let fit = 1;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  fit = Math.max(1, 3.9 / (3.8 * camera.aspect));       // pull back on tall (phone) screens
}
addEventListener('resize', resize); resize();

/* ------------------------------------------------------------------ *
 *  HUD + scrolling code panel
 * ------------------------------------------------------------------ */
const $ = id => document.getElementById(id);
$('nTotal').textContent = '/ ' + N.toLocaleString(); $('lTotal').textContent = '/ ' + LANGUAGES.length;
const linesEl = document.getElementById('lines');   // optional: the code panel can be deleted from index.html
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
const A = { pos: new THREE.Vector3(0, 0.55, 4.6), look: new THREE.Vector3(0, -0.4, 0) };   // wide shot, stem visible
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const wA = new THREE.Vector3(), lA = new THREE.Vector3(), wB = new THREE.Vector3(), lB = new THREE.Vector3();
let t0 = performance.now(), lastCode = -1;

// Close-up path hugging the petals. u: 0..1 -> world-space camera + look-at point.
// Defined in the tilted flower's space so the words stay in frame as the flower turns.
function closeUp(u, outPos, outLook) {
  const phi = u * 4.2 - 0.4;                                  // sweep around the flower
  const R = 1.65 - 0.5 * Math.sin(Math.PI * u) ** 1.2;       // dip inwards toward the golden centre mid-way
  const h = 1.0 - 0.15 * Math.sin(Math.PI * u);              // height above the petals
  viewAt(phi, R, h, outPos, outLook);
}
function viewAt(phi, R, h, outPos, outLook) {
  outPos.set(Math.sin(phi) * R, h, Math.cos(phi) * R);
  outLook.set(Math.sin(phi + 0.3) * R * 0.78, 0.05, Math.cos(phi + 0.3) * R * 0.78);
  tilt.localToWorld(outPos); tilt.localToWorld(outLook);
}

// Manual zoom (after the walkthrough): scroll / pinch / + - keys to zoom, drag to look around the flower.
// The camera moves in the flower's tilted space, so the daisy's own rotation is never touched.
const view = { target: 0, zoom: 0, phi: 0.6 };
let interactive = false;
const clamp01 = v => Math.min(1, Math.max(0, v));
const zoomBy = d => { if (interactive) view.target = clamp01(view.target + d); };
addEventListener('wheel', e => { zoomBy(-e.deltaY * 0.0012); e.preventDefault(); }, { passive: false });
addEventListener('keydown', e => { if (e.key === '+' || e.key === '=') zoomBy(0.12); if (e.key === '-' || e.key === '_') zoomBy(-0.12); });
const ptrs = new Map(); let pinch0 = 0, zoom0 = 0, moved = 0;
addEventListener('pointerdown', e => {
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0;
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); zoom0 = view.target; }
});
addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p.x; moved += Math.abs(dx) + Math.abs(e.clientY - p.y);
  p.x = e.clientX; p.y = e.clientY;
  if (!interactive) return;
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; view.target = clamp01(zoom0 + (Math.hypot(a.x - b.x, a.y - b.y) - pinch0) * 0.004); }
  else if (view.zoom > 0.02) view.phi -= dx * 0.005;          // drag sideways to look around
});
const endPtr = e => {
  const wasTap = ptrs.size === 1 && moved < 6;
  ptrs.delete(e.pointerId);
  if (wasTap && view.target < 0.05) restart();                // a plain tap on the wide view replays the animation
};
addEventListener('pointerup', endPtr); addEventListener('pointercancel', e => ptrs.delete(e.pointerId));

function frame(now) {
  let T = frozenT ?? (now - t0) / 1000;
  const cycle = CONFIG.totalSeconds + CONFIG.holdSeconds;
  if (frozenT === null) {
    if (CONFIG.loop && T > cycle) { t0 = now; T = 0; }
    if (CONFIG.loop) T = Math.min(T, cycle);
  }
  const Tspin = T;                                    // keeps counting after the walkthrough ends, so the spin never stops
  T = Math.min(T, CONFIG.totalSeconds);
  const P = Math.min(1, T / CONFIG.assembleSeconds);
  mat.uniforms.uP.value = P;
  mat.uniforms.uTime.value = Tspin;

  // spin: steady while blooming, slow during the close-up so the words stay readable
  daisy.rotation.y = 0.38 * Math.min(Tspin, CONFIG.zoomInAt) + 0.38 * 0.3 * Math.max(0, Tspin - CONFIG.zoomInAt);
  interactive = Tspin >= CONFIG.totalSeconds;
  view.zoom += (view.target - view.zoom) * 0.1;             // smoothed
  const walkFocus = smooth(CONFIG.zoomInAt + 0.5, CONFIG.walkAt, T) * (1 - smooth(CONFIG.walkEnd, CONFIG.walkEnd + 3.5, T));
  mat.uniforms.uFocus.value = Math.max(walkFocus, interactive ? view.zoom : 0);
  tilt.updateMatrixWorld(true);

  // camera: wide -> dive in -> glide over the words -> pull back out
  wA.copy(A.pos).multiplyScalar(fit); lA.copy(A.look);
  if (T < CONFIG.zoomInAt) {
    camPos.copy(wA); camLook.copy(lA);
  } else if (T < CONFIG.walkAt) {
    closeUp(0, wB, lB);
    const k = smooth(CONFIG.zoomInAt, CONFIG.walkAt, T);
    camPos.copy(wA).lerp(wB, k); camLook.copy(lA).lerp(lB, k);
  } else if (T < CONFIG.walkEnd) {
    closeUp((T - CONFIG.walkAt) / (CONFIG.walkEnd - CONFIG.walkAt), camPos, camLook);
  } else {
    closeUp(1, wB, lB);
    const k = smooth(CONFIG.walkEnd, CONFIG.totalSeconds, T);
    camPos.copy(wB).lerp(wA, k); camLook.copy(lB).lerp(lA, k);
    if (interactive && view.zoom > 0.001) {                  // manual zoom from the wide shot into the words
      const z = view.zoom * view.zoom * (3 - 2 * view.zoom);
      viewAt(view.phi, 1.35, 0.85, wB, lB);
      camPos.lerp(wB, z); camLook.lerp(lB, z);
    }
  }
  camera.position.copy(camPos); camera.lookAt(camLook);

  // HUD
  const prog = smooth(0.0, 1.0, P);
  $('n').textContent = Math.floor(prog * N).toLocaleString();
  $('l').textContent = Math.min(LANGUAGES.length, Math.floor(prog * LANGUAGES.length * 1.6));
  const ci = Math.floor(prog * LANGUAGES.length * 6 + T * 2);
  if (linesEl && ci !== lastCode) { lastCode = ci; linesEl.innerHTML = codeLines(ci); }

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function restart() { t0 = performance.now(); view.target = 0; view.zoom = 0; }
addEventListener('keydown', e => { if (e.key === 'r' || e.key === 'R') restart(); });

// UI hint + touch handling (done here so index.html doesn't need to change)
renderer.domElement.style.touchAction = 'none';
const hintEl = document.getElementById('hint');
if (hintEl) { hintEl.style.textAlign = 'right'; hintEl.style.lineHeight = '1.5'; hintEl.innerHTML = 'scroll or pinch to zoom · drag to look around<br>tap or press R to replay'; }