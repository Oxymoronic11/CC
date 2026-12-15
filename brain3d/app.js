// app.js: draws the stories brain as a 3D tower and lights it up as it reads and writes.
// The brain itself runs in brain-worker.js. This file only draws and explains.
import * as THREE from "./three.min.js";
const { OrbitControls } = THREE;

const $ = (id) => document.getElementById(id);
const BASE = new URL(".", location.href).href;
const EMB_SIDE = 24;                 // the 576 numbers of the main road drawn as 24 x 24
const RING = 33;                     // how far the attention heads sit from the middle of a floor
let GAP = +$("gap").value;           // height of one floor

// ------------------------------------------------------------------ word pieces (for showing text)
function byteDecoder() {
  const bs = []; for (let i = 33; i <= 126; i++) bs.push(i); for (let i = 161; i <= 172; i++) bs.push(i); for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = bs.slice(); let n = 0;
  for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n++); }
  const dec = new Map(); bs.forEach((b, i) => dec.set(String.fromCharCode(cs[i]), b)); return dec;
}
let PIECES = [], EOT = -1;
const show = (id) => (PIECES[id] ?? "?").replace(/\n/g, "↵");
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const chip = (id, cls = "") => `<span class="chip ${cls}">${esc(show(id))}</span>`;
const fmt = (n) => n.toLocaleString("en-US");

// ------------------------------------------------------------------ scene
const canvas = $("scene");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x05060d, 0.0022);
const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 2000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.08;
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener("resize", resize); resize();

// soft round glowing dots, one draw call for all ~19,000 of them
const dotMaterial = new THREE.ShaderMaterial({
  uniforms: { scale: { value: innerHeight / 2 } },
  vertexShader: `attribute float size; attribute vec3 color; varying vec3 vColor; uniform float scale;
    void main() { vColor = color; vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `varying vec3 vColor;
    void main() { vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard;
      float a = smoothstep(0.5, 0.0, r); gl_FragColor = vec4(vColor * (0.35 + 0.65 * a), a); }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
});
addEventListener("resize", () => { dotMaterial.uniforms.scale.value = innerHeight / 2; });

function textSprite(text, { size = 3, color = "#fff", bg = null, bold = false } = {}) {
  const c = document.createElement("canvas"), ctx = c.getContext("2d"), fs = 64;
  ctx.font = `${bold ? "700" : "500"} ${fs}px system-ui, Segoe UI, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 40; c.width = w; c.height = fs + 32;
  ctx.font = `${bold ? "700" : "500"} ${fs}px system-ui, Segoe UI, sans-serif`;
  if (bg) { ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(0, 0, w, c.height, 22); ctx.fill(); }
  ctx.fillStyle = color; ctx.textBaseline = "middle"; ctx.fillText(text, 20, c.height / 2 + 2);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(size * w / c.height, size, 1); s.userData.text = text;
  return s;
}

// ------------------------------------------------------------------ state
let cfg, atlas, meta, L, C, NN, H, G;
let worker, ready = false;
let dots, dotPos, dotCol, dotSize, baseCol;   // all neuron + road dots
let glow;                                       // displayed brightness of each neuron (eases toward target)
let target;                                     // brightness the current word asks for
let reveal = [];                                // time each floor lights up (wave going up the tower)
const floorGroup = new THREE.Group(), headMeshes = [], floorLabels = [], hoodLabels = [], floorPlates = [];
let spine, pulse, wireLines, linkLines, outGroup = new THREE.Group(), inLabel = null, selMarker;
let traces = [], cur = -1, selected = null, focusFloor = -1;
const hoodColor = [];
scene.add(floorGroup, outGroup);

const yOf = (l) => l * GAP;                       // floor l height; -1 = dictionary plate; L = output
function neuronXYZ(l, n, out = new THREE.Vector3()) {
  const cell = atlas.layers[l].cell[n], gx = cell % G, gy = Math.floor(cell / G);
  return out.set(gx - (G - 1) / 2, yOf(l), gy - (G - 1) / 2);
}
function embXYZ(i, out = new THREE.Vector3()) {
  const gx = i % EMB_SIDE, gy = Math.floor(i / EMB_SIDE), s = (G - 1) / (EMB_SIDE - 1);
  return out.set((gx - (EMB_SIDE - 1) / 2) * s, yOf(-1), (gy - (EMB_SIDE - 1) / 2) * s);
}
function headXYZ(l, h, out = new THREE.Vector3()) {
  const a = (h / H) * Math.PI * 2 + Math.PI / H;
  return out.set(Math.cos(a) * RING, yOf(l), Math.sin(a) * RING);
}

// ------------------------------------------------------------------ build the tower
function build() {
  const total = L * NN + C;
  dotPos = new Float32Array(total * 3); dotCol = new Float32Array(total * 3); dotSize = new Float32Array(total);
  baseCol = new Float32Array(total * 3); glow = new Float32Array(total); target = new Float32Array(total);
  for (let k = 0; k < 12; k++) hoodColor.push(new THREE.Color().setHSL(((k * 0.618) % 1), 0.75, 0.55));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(dotPos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(dotCol, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("size", new THREE.BufferAttribute(dotSize, 1).setUsage(THREE.DynamicDrawUsage));
  dots = new THREE.Points(geo, dotMaterial); dots.frustumCulled = false; scene.add(dots);
  setBaseColours();

  const plateGeo = new THREE.PlaneGeometry(G + 6, G + 6).rotateX(-Math.PI / 2);
  for (let l = -1; l <= L; l++) {
    const plate = new THREE.Mesh(plateGeo, new THREE.MeshBasicMaterial({ color: l === -1 ? 0x0d2338 : l === L ? 0x2a230b : 0x121830, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(plateGeo), new THREE.LineBasicMaterial({ color: l === -1 ? 0x2c6a9c : l === L ? 0x8a7020 : 0x2b3561, transparent: true, opacity: 0.7 }));
    plate.add(edge); plate.userData.floor = l; floorGroup.add(plate); floorPlates.push(plate);
    const name = l === -1 ? "Dictionary: the word becomes 576 numbers" : l === L ? "Guessing the next word" : `Floor ${l + 1}`;
    const lab = textSprite(name, { size: l === -1 || l === L ? 2.6 : 3.2, color: l === -1 ? "#8fd3ff" : l === L ? "#ffd45c" : "#c8d0ff", bold: true });
    lab.userData.floor = l; floorLabels.push(lab); floorGroup.add(lab);
  }
  // attention heads: 8 balls around each floor
  const ballGeo = new THREE.SphereGeometry(1.15, 20, 14);
  for (let l = 0; l < L; l++) {
    headMeshes.push([]);
    for (let h = 0; h < H; h++) {
      const m = new THREE.Mesh(ballGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL(0.05 + h * 0.02, 0.9, 0.25), transparent: true, opacity: 0.9 }));
      m.userData = { head: true, l, h, glow: 0, target: 0 };
      headMeshes[l].push(m); floorGroup.add(m);
      const ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineBasicMaterial({ color: 0xff9b5e, transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending }));
      m.userData.ray = ray; floorGroup.add(ray);
    }
  }
  // the main road: a beam through the middle of every floor
  spine = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(spine);
  pulse = new THREE.Mesh(new THREE.SphereGeometry(1.6, 20, 14), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending }));
  scene.add(pulse);
  selMarker = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.25, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd45c, side: THREE.DoubleSide, transparent: true }));
  selMarker.visible = false; scene.add(selMarker);

  // the strongest wires between floors (found by export_web.py)
  const n = atlas.wires.reduce((a, w) => a + w.length, 0), wp = new Float32Array(n * 6), wc = new Float32Array(n * 6);
  wireLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false }));
  wireLines.geometry.setAttribute("position", new THREE.BufferAttribute(wp, 3));
  wireLines.geometry.setAttribute("color", new THREE.BufferAttribute(wc, 3));
  scene.add(wireLines);
  linkLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(linkLines);

  layout();
  // floor buttons
  const fb = $("floorBtns");
  const add = (txt, fn, title) => { const b = document.createElement("button"); b.textContent = txt; b.onclick = fn; if (title) b.title = title; fb.appendChild(b); return b; };
  add("Whole tower", () => focusOn(-2));
  add("Dictionary", () => focusOn(-1), "the bottom plate: where a word becomes 576 numbers");
  for (let l = 0; l < L; l++) add(`Floor ${l + 1}`, () => focusOn(l));
  add("Guesses", () => focusOn(L), "the top: scores for all 4,096 word pieces");
}

function setBaseColours() {
  const hoods = $("optHoods").checked;
  for (let l = 0; l < L; l++) {
    const cl = atlas.layers[l].cluster;
    for (let n = 0; n < NN; n++) {
      const k = (l * NN + n) * 3, c = hoods ? hoodColor[cl[n]] : null;
      baseCol[k] = c ? c.r * 0.32 : 0.16; baseCol[k + 1] = c ? c.g * 0.32 : 0.2; baseCol[k + 2] = c ? c.b * 0.32 : 0.34;
    }
  }
  for (let i = 0; i < C; i++) { const k = (L * NN + i) * 3; baseCol[k] = 0.1; baseCol[k + 1] = 0.25; baseCol[k + 2] = 0.38; }
}

// put everything at its height (the "Spread floors" slider changes GAP)
function layout() {
  const v = new THREE.Vector3();
  for (let l = 0; l < L; l++) for (let n = 0; n < NN; n++) { neuronXYZ(l, n, v); dotPos.set([v.x, v.y, v.z], (l * NN + n) * 3); }
  for (let i = 0; i < C; i++) { embXYZ(i, v); dotPos.set([v.x, v.y, v.z], (L * NN + i) * 3); }
  dots.geometry.attributes.position.needsUpdate = true;
  dots.geometry.computeBoundingSphere();
  floorPlates.forEach((p) => p.position.y = yOf(p.userData.floor) - 0.05);
  floorLabels.forEach((s) => { const l = s.userData.floor; s.position.set(-(G / 2 + 6), yOf(l) + 2.2, G / 2 + 4); s.center.set(0, 0.5); });
  for (let l = 0; l < L; l++) for (let h = 0; h < H; h++) {
    const m = headMeshes[l][h]; headXYZ(l, h, m.position);
    m.userData.ray.geometry.setFromPoints([m.position.clone(), new THREE.Vector3(0, yOf(l), 0)]);
  }
  spine.scale.y = yOf(L) - yOf(-1); spine.position.y = (yOf(L) + yOf(-1)) / 2;
  const wp = wireLines.geometry.attributes.position.array, wc = wireLines.geometry.attributes.color.array;
  let k = 0; const a = new THREE.Vector3(), b = new THREE.Vector3();
  atlas.wires.forEach((list, l) => {
    const mx = Math.max(...list.map((w) => Math.abs(w[2])));
    for (const [from, to, s] of list) {
      neuronXYZ(l, from, a); neuronXYZ(l + 1, to, b); wp.set([a.x, a.y, a.z, b.x, b.y, b.z], k * 6);
      const t = 0.25 + 0.75 * Math.abs(s) / mx, c = s > 0 ? [0.25 * t, 0.9 * t, 0.45 * t] : [0.95 * t, 0.25 * t, 0.25 * t];
      wc.set([...c, ...c], k * 6); k++;
    }
  });
  wireLines.geometry.attributes.position.needsUpdate = true; wireLines.geometry.attributes.color.needsUpdate = true;
  wireLines.geometry.computeBoundingSphere();
  layoutHoodLabels();
  if (selected && selected.kind === "neuron") drawLinks();
  if (cur >= 0) showOutputs(traces[cur]);
}

function layoutHoodLabels() {
  hoodLabels.forEach((s) => { floorGroup.remove(s); disposeSprite(s); }); hoodLabels.length = 0;
  if (focusFloor < 0 || focusFloor >= L || !$("optLabels").checked) return;
  atlas.layers[focusFloor].clusters.forEach((c, k) => {
    const words = c.words.slice(0, 3).map((t) => show(t).trim() || "␣").join(" · ");
    const s = textSprite(words, { size: 2.2, color: "#" + hoodColor[k].getHexString(), bg: "#05060dcc" });
    s.position.set(c.cx - (G - 1) / 2, yOf(focusFloor) + 2.2, c.cy - (G - 1) / 2);
    hoodLabels.push(s); floorGroup.add(s);
  });
}

// ------------------------------------------------------------------ camera
let camAnim = null;
function flyTo(pos, look, ms = 1100) {
  camAnim = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: look, start: performance.now(), ms };
}
function focusOn(l) {
  focusFloor = l;
  const top = yOf(L), mid = (yOf(-1) + top) / 2;
  const span = top - yOf(-1);
  if (l === -2) flyTo(new THREE.Vector3(span * 0.65, mid + span * 0.25, span * 1.2), new THREE.Vector3(0, mid, 0));
  else flyTo(new THREE.Vector3(28, yOf(l) + 62, 74), new THREE.Vector3(0, yOf(l) - 4, 0));
  layoutHoodLabels();
  if (l >= 0 && l < L) inspectFloor(l);
  else if (l === -1) inspectDictionary();
  else if (l === L) inspectGuesses();
}

// ------------------------------------------------------------------ the wave: light the tower for one word
let animStart = 0, animDur = 800, animDone = null;
function speedMs() { const s = +$("speed").value; return Math.round(2600 * Math.pow(0.03, s / 100)); }
function applyTrace(tr, animate) {
  // neuron brightness: how hard it fires now, compared with its strongest firing seen in the atlas
  for (let l = 0; l < L; l++) {
    const m = tr.mlp[l], mx = atlas.layers[l].max;
    for (let n = 0; n < NN; n++) target[l * NN + n] = Math.max(0, Math.min(1.4, m[n] / Math.max(mx[n], 0.05)));
  }
  let er = 0; for (let i = 0; i < C; i++) er = Math.max(er, Math.abs(tr.emb[i]));
  for (let i = 0; i < C; i++) target[L * NN + i] = Math.min(1, Math.abs(tr.emb[i]) / er);
  for (let l = 0; l < L; l++) for (let h = 0; h < H; h++) {
    const a = tr.att[l][h]; let ent = 0; for (const p of a) if (p > 1e-9) ent -= p * Math.log(p);
    headMeshes[l][h].userData.target = a.length > 1 ? 1 - ent / Math.log(a.length) : 0.3;  // focused heads glow
  }
  animDur = animate ? speedMs() : 0; animStart = performance.now();
  reveal = []; for (let l = -1; l <= L; l++) reveal.push(animStart + ((l + 1) / (L + 2)) * animDur * 0.85);
  showOutputs(tr); showInput(tr);
  return new Promise((r) => { animDone = r; if (!animate) { animDone = null; r(); } });
}

function showInput(tr) {
  if (inLabel) { scene.remove(inLabel); disposeSprite(inLabel); }
  inLabel = textSprite(`reading: "${show(tr.id)}"`, { size: 3.2, color: "#8fd3ff", bg: "#05060dcc", bold: true });
  inLabel.position.set(0, yOf(-1) - 5, G / 2 + 2); scene.add(inLabel);
}

function probs(tr, temp, k = 40) {
  const lg = tr.logits, idx = [...lg.keys()].sort((a, b) => lg[b] - lg[a]).slice(0, k), t = Math.max(temp, 0.05);
  const mx = lg[idx[0]] / t; let s = 0; const p = idx.map((i) => { const e = Math.exp(lg[i] / t - mx); s += e; return e; });
  return idx.map((id, j) => ({ id, p: p[j] / s }));
}
function disposeSprite(s) { s.material.map.dispose(); s.material.dispose(); }
function showOutputs(tr) {
  outGroup.children.forEach(disposeSprite); outGroup.clear();
  if (!tr) return;
  const pr = probs(tr, 1).slice(0, 8), next = traces[tr.index + 1];
  pr.forEach((e, j) => {
    const chosen = next && next.id === e.id;
    const s = textSprite(`${show(e.id)}  ${(e.p * 100).toFixed(0)}%`, { size: 1.6 + 5 * Math.sqrt(e.p), color: chosen ? "#1a1300" : "#ffd45c", bg: chosen ? "#ffd45c" : "#05060dbb", bold: chosen });
    const a = (j / 8) * Math.PI * 1.6 - Math.PI * 0.8;
    s.position.set(Math.sin(a) * 18, yOf(L) + 6 + (j % 2) * 3, Math.cos(a) * 18 - 4); outGroup.add(s);
  });
}

// ------------------------------------------------------------------ per-frame drawing
const tmp = new THREE.Color();
function frame(now) {
  requestAnimationFrame(frame);
  if (camAnim) {
    const t = Math.min(1, (now - camAnim.start) / camAnim.ms), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e); controls.target.lerpVectors(camAnim.t0, camAnim.t1, e);
    if (t >= 1) camAnim = null;
  }
  controls.autoRotate = $("optSpin").checked; controls.autoRotateSpeed = 0.6;
  controls.update();
  if (dots) {
    const ease = 0.22;
    for (let l = -1; l < L; l++) {
      const on = now >= reveal[l + 1], from = l < 0 ? L * NN : l * NN, to = l < 0 ? L * NN + C : (l + 1) * NN;
      for (let i = from; i < to; i++) {
        const g = glow[i] += ((on ? target[i] : glow[i] * 0.9) - glow[i]) * ease, k = i * 3, t = Math.min(g, 1.2);
        const hot = l < 0 ? [0.35, 0.8, 1.0] : [1.0, 0.86, 0.45];
        dotCol[k] = baseCol[k] + (hot[0] - baseCol[k]) * t; dotCol[k + 1] = baseCol[k + 1] + (hot[1] - baseCol[k + 1]) * t; dotCol[k + 2] = baseCol[k + 2] + (hot[2] - baseCol[k + 2]) * t;
        dotSize[i] = 0.55 + 1.9 * t;
      }
    }
    dots.geometry.attributes.color.needsUpdate = true; dots.geometry.attributes.size.needsUpdate = true;
    for (let l = 0; l < L; l++) {
      const on = now >= reveal[l + 1];
      for (const m of headMeshes[l]) {
        const u = m.userData; u.glow += ((on ? u.target : u.glow * 0.9) - u.glow) * 0.2;
        const sel = selected && selected.kind === "head" && selected.l === l && selected.h === m.userData.h;
        m.material.color.setHSL(0.06, 0.95, 0.22 + 0.5 * u.glow + (sel ? 0.2 : 0)); m.scale.setScalar(0.8 + 0.8 * u.glow + (sel ? 0.4 : 0));
        u.ray.material.opacity = 0.05 + 0.5 * u.glow;
      }
    }
    // the pulse rides up the main road during the wave
    if (animDur > 0 && now - animStart < animDur) {
      const t = (now - animStart) / animDur; pulse.position.y = yOf(-1) + (yOf(L) - yOf(-1)) * Math.min(1, t / 0.85);
      pulse.material.opacity = 0.9 * (1 - Math.max(0, t - 0.85) / 0.15);
    } else pulse.material.opacity *= 0.9;
    if (animDone && now - animStart >= animDur) { const r = animDone; animDone = null; r(); }
    wireLines.visible = $("optWires").checked;
    wireLines.material.opacity = selected && selected.kind === "neuron" && selected.links ? 0.06 : 0.32;
    floorLabels.forEach((s) => s.visible = $("optLabels").checked);
    if (selMarker.visible) selMarker.material.opacity = 0.6 + 0.4 * Math.sin(now / 200);
  }
  renderer.render(scene, camera);
}

// ------------------------------------------------------------------ picking (hover + click)
const ray = new THREE.Raycaster(); ray.params.Points.threshold = 0.55;
const mouse = new THREE.Vector2();
function pick(ev) {
  mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const heads = ray.intersectObjects(headMeshes.flat(), false);
  const pts = ray.intersectObject(dots, false);
  const hd = heads[0], pt = pts.find((p) => p.index < L * NN || true);
  if (hd && (!pt || hd.distance < pt.distance + 2)) return { kind: "head", l: hd.object.userData.l, h: hd.object.userData.h };
  if (pt) {
    if (pt.index >= L * NN) return { kind: "road", i: pt.index - L * NN };
    return { kind: "neuron", l: Math.floor(pt.index / NN), n: pt.index % NN };
  }
  const plates = ray.intersectObjects(floorLabels, false);
  if (plates[0]) return { kind: "floor", l: plates[0].object.userData.floor };
  return null;
}
let down = null, hoverT = 0;
canvas.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
canvas.addEventListener("pointerup", (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || !atlas) return;
  const p = pick(e); if (!p) return;
  if (p.kind === "neuron") selectNeuron(p.l, p.n);
  else if (p.kind === "head") selectHead(p.l, p.h);
  else if (p.kind === "floor") focusOn(p.l);
  else if (p.kind === "road") inspectDictionary();
});
canvas.addEventListener("pointermove", (e) => {
  const tip = $("tip");
  if (!atlas || e.buttons || performance.now() - hoverT < 50) { if (e.buttons) tip.style.display = "none"; return; }
  hoverT = performance.now();
  const p = pick(e);
  if (!p || p.kind === "floor") { tip.style.display = "none"; canvas.style.cursor = ""; return; }
  canvas.style.cursor = "pointer";
  let html = "";
  if (p.kind === "neuron") {
    const A = atlas.layers[p.l], ex = (A.likes ? A.likes[p.n].slice(0, 4) : A.top[p.n].slice(0, 3).map((pos) => atlas.stream[pos])).map((t) => chip(t)).join(" ");
    html = `<b>Floor ${p.l + 1}, neuron ${p.n}</b><br>likes: ${ex}` + (cur >= 0 ? `<br>right now: ${(traces[cur].mlp[p.l][p.n]).toFixed(2)}` : "");
  } else if (p.kind === "head") html = `<b>Floor ${p.l + 1}, attention head ${p.h + 1}</b><br>${headHabit(p.l, p.h)}`;
  else html = `<b>Main-road number ${p.i}</b><br>one of the 576 numbers the word becomes`;
  tip.innerHTML = html; tip.style.display = "block";
  tip.style.left = Math.min(e.clientX + 14, innerWidth - 300) + "px"; tip.style.top = (e.clientY + 14) + "px";
});

// ------------------------------------------------------------------ the inspector (right panel)
const insp = $("inspector");
let reqId = 0; const pending = new Map();
function ask(msg) { return new Promise((r) => { const rid = ++reqId; pending.set(rid, r); worker.postMessage({ ...msg, rid }); }); }

function headHabit(l, h) {
  const s = atlas.layers[l].heads[h], parts = [];
  if (s.prev > 0.35) parts.push(`mostly looks at <b>the word just before</b> (${Math.round(s.prev * 100)}% of its attention)`);
  if (s.first > 0.35) parts.push(`parks on <b>the first word</b> when nothing is useful (${Math.round(s.first * 100)}%)`);
  if (s.self > 0.35) parts.push(`mostly looks at <b>the current word itself</b> (${Math.round(s.self * 100)}%)`);
  if (!parts.length) parts.push(s.dist > 20 ? `looks <b>far back</b>, on average ${s.dist.toFixed(0)} pieces ago, to remember the story` : `spreads its attention over recent words, on average ${s.dist.toFixed(1)} pieces back`);
  return parts.join("; ");
}

function snippet(pos) {
  const s = atlas.stream, a = Math.max(0, pos - 10), b = Math.min(s.length, pos + 3);
  let t = ""; for (let i = a; i < b; i++) { const w = esc(show(s[i])); t += i === pos ? `<b>${w}</b>` : w; }
  return `<div class="snip">…${t}…</div>`;
}

async function selectNeuron(l, n) {
  selected = { kind: "neuron", l, n }; drawLinks();
  const A = atlas.layers[l], k = A.cluster[n], hood = A.clusters[k];
  const nowv = cur >= 0 ? traces[cur].mlp[l][n] : null;
  insp.innerHTML = `<div class="kind">Thinking neuron</div><h2>Floor ${l + 1}, neuron ${n}</h2>
    <p>One of the ${fmt(L * NN)} thinking neurons. It reads all 576 numbers on the main road through 576 weights, adds them up, and fires if the total is high. Then it writes its result back onto the road through 576 more weights. So this one dot owns <b>${fmt(2 * C + 1)}</b> weights.</p>
    ${nowv !== null ? `<h3>Right now (reading "${esc(show(traces[cur].id))}")</h3><div class="bar"><i style="width:${Math.max(0, Math.min(100, nowv / A.max[n] * 100))}%"></i></div>
    <p class="hint">${nowv > 0.1 ? `Firing at ${nowv.toFixed(2)}, which is ${Math.round(nowv / A.max[n] * 100)}% of its strongest.` : "Quiet on this word."}</p>` : ""}
    <h3>Its neighbourhood</h3>
    <p><span class="sw" style="background:#${hoodColor[k].getHexString()}"></span>${A.clusters[k].size} neighbours that tend to fire with it, often on: ${hood.words.map((t) => chip(t)).join(" ")}</p>
    <p class="hint">It fires on ${(A.rate[n] * 100).toFixed(1)}% of all word pieces.</p>
    ${A.likes ? `<h3>Word pieces it likes most</h3><p class="hint">On average over unseen stories, it fires more on these than the other neurons on its floor do.</p><div class="chips">${A.likes[n].map((t) => chip(t)).join("")}</div>` : ""}
    <h3>The story moments it fires hardest on</h3>
    <p class="hint">From 32,768 word pieces of stories it had never seen. The highlighted piece is where it fired.</p>
    ${A.top[n].slice(0, 6).map((p, j) => snippet(p).replace('<div class="snip">', `<div class="snip"><span style="color:#ffd45c">${A.topv[n][j].toFixed(1)}</span> `)).join("")}
    <div id="nwires"><p class="hint">${ready ? "Tracing its wires…" : "Its wires show up once the brain has finished loading."}</p></div>`;
  focusFloor = l; layoutHoodLabels();
  if (!ready) return;
  const r = await ask({ type: "neuron", l, i: n });
  if (!selected || selected.l !== l || selected.n !== n) return;
  selected.links = r; drawLinks();
  const list = (arr, lyr, sign) => {
    if (!arr) return "";
    const mx = lyr === l + 1 ? atlas.layers[l].max[n] : null;
    const sc = [...arr.keys()].map((j) => [j, arr[j] * (lyr === l - 1 ? atlas.layers[lyr].max[j] : mx)]).sort((a, b) => sign * (b[1] - a[1])).slice(0, 8);
    return sc.map(([j]) => `<span class="chip link ${sign > 0 ? "up" : "down"}" data-l="${lyr}" data-n="${j}">#${j} · ${esc((atlas.layers[lyr].likes ? show(atlas.layers[lyr].likes[j][0]) : show(atlas.stream[atlas.layers[lyr].top[j][0]])).trim() || "␣")}</span>`).join("");
  };
  $("nwires").innerHTML = `
    <h3>Words it votes for</h3><p class="hint">When it fires, it nudges the final guess toward these word pieces…</p>
    <div class="chips">${r.votesUp.map(([id]) => chip(id, "up")).join("")}</div>
    <p class="hint">…and away from these.</p><div class="chips">${r.votesDown.map(([id]) => chip(id, "down")).join("")}</div>
    ${r.wakes ? `<h3>Words that wake it directly</h3><div class="chips">${r.wakes.map(([id]) => chip(id)).join("")}</div>` : ""}
    ${r.down ? `<h3>Neurons on floor ${l} that wake it</h3><p class="hint">Click one to jump to it. The word is the one that neuron likes most.</p><div class="chips">${list(r.down, l - 1, 1)}</div>
    <h3>Neurons on floor ${l} that calm it</h3><div class="chips">${list(r.down, l - 1, -1)}</div>` : ""}
    ${r.up ? `<h3>Neurons on floor ${l + 2} it wakes</h3><div class="chips">${list(r.up, l + 1, 1)}</div>
    <h3>Neurons on floor ${l + 2} it calms</h3><div class="chips">${list(r.up, l + 1, -1)}</div>` : ""}
    <p class="hint">Green lines in the tower = wakes, red = calms. These links pass through the main road, so they are the sum of 576 tiny wire-pairs.</p>`;
  insp.querySelectorAll(".chip.link").forEach((c) => c.onclick = () => { const L2 = +c.dataset.l, N2 = +c.dataset.n; selectNeuron(L2, N2); const v = neuronXYZ(L2, N2); flyTo(v.clone().add(new THREE.Vector3(22, 34, 44)), v); });
}

function drawLinks() {
  const sel = selected; const pos = [], col = [];
  if (sel && sel.kind === "neuron") {
    const a = neuronXYZ(sel.l, sel.n); selMarker.position.copy(a).add(new THREE.Vector3(0, 0.1, 0)); selMarker.visible = true;
    const r = sel.links;
    const addSet = (arr, lyr, w) => {
      if (!arr) return;
      const sc = [...arr.keys()].map((j) => [j, arr[j] * w(j)]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 40);
      const mx = Math.abs(sc[0][1]) || 1, b = new THREE.Vector3();
      for (const [j, s] of sc) {
        neuronXYZ(lyr, j, b); pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
        const t = 0.3 + 0.7 * Math.abs(s) / mx, c = s > 0 ? [0.3 * t, 1 * t, 0.5 * t] : [1 * t, 0.3 * t, 0.3 * t];
        col.push(...c, ...c);
      }
    };
    if (r) { addSet(r.down, sel.l - 1, (j) => atlas.layers[sel.l - 1].max[j]); addSet(r.up, sel.l + 1, () => 1); }
  } else selMarker.visible = false;
  linkLines.geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  linkLines.geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  linkLines.geometry.computeBoundingSphere();
}

function selectHead(l, h) {
  selected = { kind: "head", l, h }; drawLinks(); focusFloor = l; layoutHoodLabels();
  const tr = cur >= 0 ? traces[cur] : null;
  let att = "";
  if (tr) {
    const a = tr.att[l][h], ctx = tr.context, off = ctx.length - a.length;
    const rows = [...a.keys()].sort((x, y) => a[y] - a[x]).slice(0, 10);
    att = `<h3>Right now, reading "${esc(show(tr.id))}", it looks at:</h3>` + rows.map((t) =>
      `<div class="attrow"><span class="w">${esc(show(ctx[off + t]))}${t === a.length - 1 ? " (itself)" : ""}</span><span><span class="b" style="display:block;width:${(a[t] * 100).toFixed(1)}%"></span></span><span class="v">${(a[t] * 100).toFixed(0)}%</span></div>`).join("");
  }
  const s = atlas.layers[l].heads[h];
  insp.innerHTML = `<div class="kind">Attention head</div><h2>Floor ${l + 1}, head ${h + 1}</h2>
    <p>Attention is how the brain remembers. For every new word piece this head asks a question ("who is the story about?"), every earlier word answers with a label, and the head copies information from the best matches onto the main road.</p>
    <p>Each of the 8 heads on a floor has its own 72 question numbers, 72 label numbers and 72 information numbers per word. The whole floor's attention part owns ${fmt(4 * C * C + 4 * C)} weights.</p>
    <h3>Its habit</h3><p>It ${headHabit(l, h)}.</p>
    <p class="hint">Average over unseen stories: ${Math.round(s.prev * 100)}% on the previous word, ${Math.round(s.self * 100)}% on itself, ${Math.round(s.first * 100)}% on the first word, looking ${s.dist.toFixed(1)} pieces back on average.</p>
    ${att || `<p class="hint">Write a story to see where it looks, word by word.</p>`}
    <p class="hint">The ball glows brighter when the head is sure where to look, and dims when it spreads its attention thinly.</p>`;
}

function inspectFloor(l) {
  selected = { kind: "floor", l }; drawLinks();
  const A = atlas.layers[l], tr = cur >= 0 ? traces[cur] : null;
  let firing = "";
  if (tr) { let c = 0; for (const v of tr.mlp[l]) if (v > 0.1) c++; firing = `<p>Reading "${esc(show(tr.id))}": <b>${fmt(c)}</b> of its ${fmt(NN)} neurons are firing (${(c / NN * 100).toFixed(1)}%).</p>`; }
  insp.innerHTML = `<div class="kind">Floor</div><h2>Floor ${l + 1} of ${L}</h2>
    <p>Every floor does the same two jobs, with its own weights:</p>
    <p><b>1. Look back</b> with 8 attention heads (the balls), so words can share facts.<br><b>2. Think</b> with ${fmt(NN)} neurons (the dots), each one checking the main road for one pattern.</p>
    <p class="hint">${l < 2 ? "Low floors mostly notice spelling and grammar: what kind of word this is." : l < 5 ? "Middle floors combine words into meaning: who is doing what." : "High floors prepare the guess: which words could come next."} (That's the usual pattern in brains like this one, not a rule.)</p>
    ${firing}
    <p>This floor owns <b>${fmt(12 * C * C + 13 * C)}</b> weights.</p>
    <h3>Neighbourhoods</h3><p class="hint">Neurons that fire together were placed together. These are the 12 areas of this floor, with the words their neurons fire on most. Click one to fly there.</p>
    ${A.clusters.map((c, k) => `<div class="hood" data-k="${k}"><span class="sw" style="background:#${hoodColor[k].getHexString()}"></span><span>${c.size} neurons: ${c.words.slice(0, 5).map((t) => chip(t)).join(" ")}</span></div>`).join("")}
    <h3>Its 8 heads</h3>${A.heads.map((s, h) => `<div class="hood" data-h="${h}"><span class="sw" style="background:#ff9b5e"></span><span>Head ${h + 1}: ${headHabit(l, h)}</span></div>`).join("")}`;
  insp.querySelectorAll(".hood[data-k]").forEach((d) => d.onclick = () => {
    const c = A.clusters[+d.dataset.k], v = new THREE.Vector3(c.cx - (G - 1) / 2, yOf(l), c.cy - (G - 1) / 2);
    flyTo(v.clone().add(new THREE.Vector3(10, 20, 22)), v);
  });
  insp.querySelectorAll(".hood[data-h]").forEach((d) => d.onclick = () => selectHead(l, +d.dataset.h));
}

function inspectDictionary() {
  selected = { kind: "dict" }; drawLinks();
  const tr = cur >= 0 ? traces[cur] : null;
  insp.innerHTML = `<div class="kind">The dictionary (bottom plate)</div><h2>A word becomes 576 numbers</h2>
    <p>The brain can't read letters. It has a dictionary of <b>${fmt(cfg.vocab_size)}</b> word pieces, and each piece has its own row of <b>${C}</b> numbers. That's ${fmt(cfg.vocab_size * C)} weights.</p>
    <p>It also adds a second row that says <em>where</em> the piece is in the story (position 1 to ${cfg.block_size}), another ${fmt(cfg.block_size * C)} weights.</p>
    <p>The 24 × 24 blue dots are those 576 numbers for the current piece. Bright = big number (positive or negative). They then travel up the white beam, the <b>main road</b>, where every floor reads them and adds notes.</p>
    ${tr ? `<p>Now: "<b>${esc(show(tr.id))}</b>" at position ${tr.pos + 1}.</p>` : ""}`;
}

function inspectGuesses() {
  selected = { kind: "out" }; drawLinks();
  const tr = cur >= 0 ? traces[cur] : null;
  let g = "";
  if (tr) {
    const pr = probs(tr, 1).slice(0, 15), mx = pr[0].p;
    g = `<h3>After "${esc(show(tr.id))}", its top guesses</h3>` + pr.map((e) => `<div class="guess"><span class="w">${esc(show(e.id))}</span><span><span class="b" style="display:block;width:${e.p / mx * 100}%"></span></span><span>${(e.p * 100).toFixed(1)}%</span></div>`).join("");
  }
  insp.innerHTML = `<div class="kind">The top</div><h2>Guessing the next word</h2>
    <p>After the last floor, the 576 numbers on the main road are compared with every one of the ${fmt(cfg.vocab_size)} word pieces (${fmt(cfg.vocab_size * C)} weights). Each gets a score, and the scores become chances.</p>
    <p>To write, it rolls a weighted dice over the top 40 guesses. The <b>Creativity</b> slider flattens or sharpens the chances: low = always the safe word, high = more surprises.</p>${g}`;
}

// ------------------------------------------------------------------ story writing
let running = false, paused = false, stepOnce = null;
const storyEl = $("story");
function addStoryToken(tr, kind) {
  const s = document.createElement("span"); s.textContent = show(tr.id); s.className = kind + (tr.id === EOT ? " eot" : "");
  s.onclick = () => goTo(tr.index); storyEl.appendChild(s); tr.el = s;
}
function goTo(i) {
  if (traces[cur] && traces[cur].el) traces[cur].el.classList.remove("cur");
  cur = i; const tr = traces[i]; tr.el.classList.add("cur"); tr.el.scrollIntoView({ block: "nearest" });
  applyTrace(tr, false); refreshInspector(); updateStats();
}
function refreshInspector() {
  if (!selected) return;
  if (selected.kind === "neuron") { const { l, n, links } = selected; if (links) { // just refresh the "right now" part quickly
      const A = atlas.layers[l], v = traces[cur].mlp[l][n], bar = insp.querySelector(".bar i"), hint = bar && bar.parentElement.nextElementSibling;
      if (bar) { bar.style.width = Math.max(0, Math.min(100, v / A.max[n] * 100)) + "%"; hint.textContent = v > 0.1 ? `Firing at ${v.toFixed(2)}, which is ${Math.round(v / A.max[n] * 100)}% of its strongest.` : "Quiet on this word."; bar.parentElement.previousElementSibling.textContent = `Right now (reading "${show(traces[cur].id)}")`; return; }
    } selectNeuron(l, n); }
  else if (selected.kind === "head") selectHead(selected.l, selected.h);
  else if (selected.kind === "floor") inspectFloor(selected.l);
  else if (selected.kind === "dict") inspectDictionary();
  else if (selected.kind === "out") inspectGuesses();
}
function updateStats() {
  const tr = traces[cur]; if (!tr) return;
  let c = 0; for (const m of tr.mlp) for (const v of m) if (v > 0.1) c++;
  const p = probs(tr, 1)[0];
  $("stats").innerHTML = `Reading <b>${esc(show(tr.id))}</b> (piece ${tr.pos + 1}) · neurons firing: <b>${fmt(c)}</b> of ${fmt(L * NN)} (${(c / (L * NN) * 100).toFixed(1)}%) · top guess: <b>${esc(show(p.id))}</b> ${(p.p * 100).toFixed(0)}% · ${tr.ms.toFixed(0)} ms to think`;
}

async function feed(id, kind, animate) {
  const tr = await ask({ type: "step", id });
  tr.index = traces.length; traces.push(tr);
  if (traces[cur] && traces[cur].el) traces[cur].el.classList.remove("cur");
  cur = tr.index; addStoryToken(tr, kind); tr.el.classList.add("cur"); tr.el.scrollIntoView({ block: "nearest" });
  if (tr.index > 0) showOutputs(traces[tr.index - 1]);
  await applyTrace(tr, animate);
  refreshInspector(); updateStats();
  return tr;
}
async function waitIfPaused() {
  while (paused) await new Promise((r) => { stepOnce = r; });
}
async function write() {
  if (running) { running = false; return; }
  running = true; paused = false; $("writeBtn").textContent = "Stop"; $("pauseBtn").textContent = "Pause";
  traces = []; cur = -1; storyEl.innerHTML = ""; await ask({ type: "reset" });
  const { ids } = await ask({ type: "encode", text: $("prompt").value });
  for (const id of (ids.length ? ids : [EOT])) { if (!running) break; await waitIfPaused(); await feed(id, "p", +$("speed").value < 90); }
  for (let k = 0; running && k < +$("nwords").value; k++) {
    await waitIfPaused(); if (!running) break;
    const pr = probs(traces[cur], +$("temp").value / 100); let r = Math.random(), id = pr[pr.length - 1].id;
    for (const e of pr) { r -= e.p; if (r <= 0) { id = e.id; break; } }
    showOutputs(traces[cur]);
    const tr = await feed(id, "g", true);
    if (id === EOT) break;
    if (traces.length >= cfg.block_size - 1) break;
  }
  running = false; paused = false; $("writeBtn").textContent = "Write"; $("pauseBtn").textContent = "Pause";
}
$("writeBtn").onclick = write;
$("pauseBtn").onclick = () => { if (!running) return; paused = !paused; $("pauseBtn").textContent = paused ? "Resume" : "Pause"; if (!paused && stepOnce) stepOnce(); };
$("stepBtn").onclick = async () => {
  if (running && paused) { const r = stepOnce; paused = false; r && r(); await new Promise((r2) => setTimeout(r2, 10)); paused = true; $("pauseBtn").textContent = "Resume"; return; }
  if (running) { paused = true; $("pauseBtn").textContent = "Resume"; return; }
  if (!traces.length) { await ask({ type: "reset" }); const { ids } = await ask({ type: "encode", text: $("prompt").value }); for (const id of ids) await feed(id, "p", false); return; }
  if (cur !== traces.length - 1) { goTo(traces.length - 1); }
  const pr = probs(traces[cur], +$("temp").value / 100); let r = Math.random(), id = pr[pr.length - 1].id;
  for (const e of pr) { r -= e.p; if (r <= 0) { id = e.id; break; } }
  await feed(id, "g", true);
};
const lbl = () => { $("speedLbl").textContent = (speedMs() / 1000).toFixed(1) + " s"; $("tempLbl").textContent = (+$("temp").value / 100).toFixed(2); $("nLbl").textContent = $("nwords").value; };
["speed", "temp", "nwords"].forEach((id) => $(id).addEventListener("input", lbl)); lbl();
$("gap").addEventListener("input", () => { GAP = +$("gap").value; if (atlas) layout(); });
$("optHoods").addEventListener("change", () => setBaseColours());
$("optLabels").addEventListener("change", () => layoutHoodLabels());

// ------------------------------------------------------------------ about + weights breakdown
$("aboutBtn").onclick = () => $("about").classList.remove("hidden");
$("aboutClose").onclick = () => $("about").classList.add("hidden");
$("about").onclick = (e) => { if (e.target.id === "about") $("about").classList.add("hidden"); };
function weightsBreakdown() {
  const V = cfg.vocab_size, B = cfg.block_size;
  const parts = [
    ["Dictionary (word → 576 numbers)", V * C, "#58c4ff"],
    ["Position table (where in the story)", B * C, "#3d7fb0"],
    [`Attention heads (${L} floors × ${fmt(4 * C * C + 4 * C)})`, L * (4 * C * C + 4 * C), "#ff9b5e"],
    [`Thinking neurons (${L} floors × ${fmt(8 * C * C + 5 * C)})`, L * (8 * C * C + 5 * C), "#ffe08a"],
    ["Balancers (layer norms)", L * 4 * C + 2 * C, "#9aa2c0"],
    ["Guessing table (576 numbers → 4,096 scores)", V * C, "#ffd45c"],
  ];
  const tot = parts.reduce((a, p) => a + p[1], 0);
  $("weightsBar").innerHTML = parts.map((p) => `<div style="width:${p[1] / tot * 100}%;background:${p[2]}" title="${p[0]}"></div>`).join("");
  $("weightsList").innerHTML = parts.map((p) => `<span class="sw" style="background:${p[2]}"></span><span>${p[0]}</span><span class="n">${fmt(p[1])}</span>`).join("") +
    `<span></span><b>Total</b><span class="n"><b>${fmt(tot)}</b></span>`;
}

// ------------------------------------------------------------------ the guided tour
const TOUR = [
  { t: "A brain that writes stories", cam: () => focusOn(-2), x: () => `You trained this brain on your own PC, on about 2 million short children's stories. It has <b>${fmt(meta.params)}</b> weights, the numbers it tuned while learning. Its whole job is to guess the next word piece, over and over. That's how it writes.<br><br>This tower is the real thing: the page runs its actual weights. Let's go from the bottom to the top.` },
  { t: "Step 1: the dictionary", cam: () => focusOn(-1), x: () => `A word like " dog" is looked up in a dictionary of ${fmt(cfg.vocab_size)} word pieces and becomes a list of <b>576 numbers</b>, drawn as this 24 × 24 blue plate. Words with similar meanings get similar numbers, because that helped the brain guess better while it trained.` },
  { t: "Step 2: the main road", cam: () => flyTo(new THREE.Vector3(60, yOf(L / 2) + 10, 70), new THREE.Vector3(0, yOf(L / 2), 0)), x: () => `The white beam is the <b>main road</b> (its real name is the <em>residual stream</em>). The 576 numbers ride up it. Every floor reads the road, works something out, and <b>adds</b> its notes back on. Nothing gets erased, so the road at the top holds everything the brain figured out about this word.` },
  { t: "Step 3: attention heads look back", cam: () => { focusOn(2); selectHead(2, 0); }, x: () => `Each floor has <b>8 attention heads</b>, the orange balls. A head lets the current word look back at earlier words and copy what matters. Some heads always look at the word just before. Others search far back, for example to remember that the dog is called Max. The ball glows when the head knows exactly where to look.` },
  { t: "Step 4: thinking neurons", cam: () => { focusOn(4); }, x: () => `Each floor also has <b>${fmt(NN)} thinking neurons</b>, the dots. ${fmt(L * NN)} in total. Each one checks the main road for one pattern and fires when it finds it. The page watched the brain read stories it had never seen and placed neurons that fire together next to each other, so you see <b>neighbourhoods</b> (the colours and labels).` },
  { t: "Step 5: one neuron up close", cam: () => { const l = 4, A = atlas.layers[l]; let best = 0; for (let n = 1; n < NN; n++) if (A.max[n] > A.max[best]) best = n; selectNeuron(l, best); const v = neuronXYZ(l, best); flyTo(v.clone().add(new THREE.Vector3(22, 34, 44)), v); }, x: () => `This is one neuron. The right panel shows the story moments where it fired hardest, the words it votes for, and its strongest wires to the floors above and below (green = wakes up, red = calms down). Click any dot in the tower to explore it the same way.` },
  { t: "Step 6: the guess", cam: () => focusOn(L), x: () => `At the top, the road's 576 numbers are compared with all ${fmt(cfg.vocab_size)} word pieces. Each gets a score; the scores become chances. The golden words are its top guesses, bigger = more sure. It rolls a weighted dice, writes the winner, and the whole tower runs again for the next piece.` },
  { t: "Now you try", cam: () => focusOn(-2), x: () => `Press <b>Write</b> on the left and watch a wave of light climb the tower for every word piece. Slow it down with <b>Speed</b>, press <b>Pause</b>, then click dots and balls to see what each part was doing at that exact moment. Click any word in the story to rewind to it.` },
];
let tourAt = 0;
function tour(i) {
  tourAt = Math.max(0, Math.min(TOUR.length - 1, i)); const s = TOUR[tourAt];
  $("tour").classList.remove("hidden"); $("tourStep").textContent = `Tour ${tourAt + 1} of ${TOUR.length}`;
  $("tourTitle").textContent = s.t; $("tourText").innerHTML = s.x(); s.cam();
  $("tourPrev").disabled = tourAt === 0; $("tourNext").textContent = tourAt === TOUR.length - 1 ? "Start writing" : "Next";
}
$("tourBtn").onclick = () => atlas && tour(0);
$("tourPrev").onclick = () => tour(tourAt - 1);
$("tourNext").onclick = () => { if (tourAt === TOUR.length - 1) { $("tour").classList.add("hidden"); if (ready && !running) write(); } else tour(tourAt + 1); };
$("tourClose").onclick = () => $("tour").classList.add("hidden");

// ------------------------------------------------------------------ start up
async function start() {
  let metaRes, atlasRes;
  try {
    [metaRes, atlasRes] = await Promise.all([fetch(BASE + "brain.json"), fetch(BASE + "atlas.json")]);
    if (!metaRes.ok || !atlasRes.ok) throw new Error("missing");
  } catch (e) { $("missing").classList.remove("hidden"); $("loadtxt").textContent = "Brain files not found."; return; }
  $("loadtxt").textContent = "Loading the map of the brain…";
  [meta, atlas] = await Promise.all([metaRes.json(), atlasRes.json()]);
  cfg = meta.config; L = cfg.n_layer; C = cfg.n_embd; H = cfg.n_head; NN = 4 * C; G = atlas.grid;
  const dec = byteDecoder(), inv = []; for (const [t, i] of Object.entries(meta.bpe.vocab)) inv[i] = t;
  PIECES = inv.map((t) => new TextDecoder().decode(new Uint8Array([...(t || "")].map((c) => dec.get(c) ?? 63))));
  EOT = meta.bpe.vocab["<|endoftext|>"] ?? -1;
  $("sub").textContent = `${fmt(meta.params)} weights · ${L} floors · ${fmt(L * NN)} thinking neurons` + (meta.info && meta.info.val ? ` · unseen loss ${(+meta.info.val).toFixed(2)}` : "");
  weightsBreakdown();
  build();
  camera.position.set(140, yOf(L) + 120, 190); controls.target.set(0, yOf(L / 2), 0);
  focusOn(-2);
  requestAnimationFrame(frame);

  worker = new Worker(BASE + "brain-worker.js");
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "progress") {
      const pct = m.total ? m.got / m.total * 100 : 0;
      $("loadbar").firstElementChild.style.width = pct + "%";
      $("loadtxt").textContent = `Downloading the weights: ${(m.got / 1e6).toFixed(1)}${m.total ? " of " + (m.total / 1e6).toFixed(1) : ""} MB`;
    } else if (m.type === "ready") {
      ready = true; $("loadtxt").textContent = `Brain ready: ${fmt(m.params)} weights loaded and running in your browser.`;
      $("loadbar").firstElementChild.style.width = "100%";
      ["writeBtn", "pauseBtn", "stepBtn"].forEach((id) => $(id).disabled = false);
      if (selected && selected.kind === "neuron") selectNeuron(selected.l, selected.n);
    } else if (m.type === "error") {
      $("loadtxt").textContent = "Something went wrong: " + m.message.split("\n")[0]; console.error(m.message);
      if (pending.has(m.rid)) { pending.get(m.rid)({ error: m.message }); pending.delete(m.rid); }
    } else if (pending.has(m.rid)) { const r = pending.get(m.rid); pending.delete(m.rid); r(m); }
  };
  worker.postMessage({ type: "load", base: BASE });
  window.__brain = { get traces() { return traces; }, get ready() { return ready; }, write, focusOn, selectNeuron, selectHead, tour, applyTrace, renderer, scene, camera, frameOnce: (t) => frame(t) };
}
start();
