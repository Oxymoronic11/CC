// brain-worker.js: runs the 36.8M stories brain in the background, so the 3D view never freezes.
// It is a JavaScript copy of llm/model.py. Weights stay as 1-byte numbers (int8) with one
// "zoom" number per row, exactly as export_web.py wrote them.
"use strict";
let cfg, T = {}, bpe, K = [], V = [], tokens = [];

function erf(x) {
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x));
}
// y = W x + b. W has `rows` rows of `cols` numbers. int8 rows are multiplied by their scale at the end.
function linear(x, name, bias) {
  const w = T[name], rows = w.shape[0], cols = w.shape[1], y = new Float32Array(rows), b = bias ? T[bias].f : null;
  if (w.q) {
    const q = w.q, s = w.s;
    for (let o = 0; o < rows; o++) {
      let acc = 0; const r = o * cols;
      for (let i = 0; i < cols; i++) acc += q[r + i] * x[i];
      y[o] = acc * s[o] + (b ? b[o] : 0);
    }
  } else {
    const f = w.f;
    for (let o = 0; o < rows; o++) { let acc = b ? b[o] : 0; const r = o * cols; for (let i = 0; i < cols; i++) acc += f[r + i] * x[i]; y[o] = acc; }
  }
  return y;
}
function row(name, r) { // one row of a weight table as normal numbers
  const w = T[name], cols = w.shape[1], out = new Float32Array(cols);
  if (w.q) { const s = w.s[r]; for (let i = 0; i < cols; i++) out[i] = w.q[r * cols + i] * s; }
  else out.set(w.f.subarray(r * cols, (r + 1) * cols));
  return out;
}
function col(name, c) { // one column of a weight table
  const w = T[name], rows = w.shape[0], cols = w.shape[1], out = new Float32Array(rows);
  for (let r = 0; r < rows; r++) out[r] = w.q ? w.q[r * cols + c] * w.s[r] : w.f[r * cols + c];
  return out;
}
function layernorm(x, g, b) {
  const n = x.length; let m = 0, v = 0;
  for (let i = 0; i < n; i++) m += x[i]; m /= n;
  for (let i = 0; i < n; i++) v += (x[i] - m) ** 2; v /= n;
  const r = 1 / Math.sqrt(v + 1e-5), y = new Float32Array(n), G = T[g].f, B = T[b].f;
  for (let i = 0; i < n; i++) y[i] = (x[i] - m) * r * G[i] + B[i];
  return y;
}

// ---- word pieces (byte-level BPE, the same scheme as GPT-2) ----
function byteMap() {
  const bs = []; for (let i = 33; i <= 126; i++) bs.push(i); for (let i = 161; i <= 172; i++) bs.push(i); for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = bs.slice(); let n = 0;
  for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n++); }
  const enc = new Map(), dec = new Map(); bs.forEach((b, i) => { enc.set(b, String.fromCharCode(cs[i])); dec.set(String.fromCharCode(cs[i]), b); });
  return { enc, dec };
}
class BPE {
  constructor(j) {
    this.vocab = new Map(Object.entries(j.vocab)); this.inv = []; for (const [t, i] of this.vocab) this.inv[i] = t;
    this.ranks = new Map(j.merges.map((m, i) => [Array.isArray(m) ? m.join(" ") : m, i]));
    this.bm = byteMap(); this.cache = new Map();
    this.re = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;
  }
  word(w) {
    if (this.cache.has(w)) return this.cache.get(w);
    let parts = [...w];
    for (;;) {
      let best = -1, bi = -1;
      for (let i = 0; i < parts.length - 1; i++) { const r = this.ranks.get(parts[i] + " " + parts[i + 1]); if (r !== undefined && (best < 0 || r < best)) { best = r; bi = i; } }
      if (bi < 0) break;
      parts.splice(bi, 2, parts[bi] + parts[bi + 1]);
    }
    const ids = parts.map(p => this.vocab.get(p)).filter(x => x !== undefined); this.cache.set(w, ids); return ids;
  }
  encode(s) {
    const out = [], te = new TextEncoder();
    for (const m of s.matchAll(this.re)) out.push(...this.word([...te.encode(m[0])].map(b => this.bm.enc.get(b)).join("")));
    return out;
  }
  piece(id) { return new TextDecoder().decode(new Uint8Array([...(this.inv[id] || "")].map(c => this.bm.dec.get(c)))); }
}

function reset() { tokens = []; K = []; V = []; for (let l = 0; l < cfg.n_layer; l++) { K.push([]); V.push([]); } }

// Feed one word piece through all the floors. Returns everything the 3D view lights up.
function step(id, record = true) {
  const C = cfg.n_embd, H = cfg.n_head, L = cfg.n_layer, B = cfg.block_size;
  if (tokens.length >= B) { const keep = tokens.slice(-Math.floor(B / 2)); reset(); for (const t of keep) step(t, false); }
  const pos = tokens.length; tokens.push(id);
  const te = row("token_emb.weight", id), pe = row("pos_emb.weight", pos);
  let x = new Float32Array(C); for (let i = 0; i < C; i++) x[i] = te[i] + pe[i];
  const hs = C / H, sc = 1 / Math.sqrt(hs);
  const tr = record ? { id, pos, emb: x.slice(), mlp: [], att: [], resid: [], attOut: [], mlpOut: [] } : null;
  for (let l = 0; l < L; l++) {
    const p = "blocks." + l + ".";
    const h = layernorm(x, p + "ln1.weight", p + "ln1.bias");
    const qkv = linear(h, p + "attn.qkv.weight", p + "attn.qkv.bias");
    const q = qkv.subarray(0, C); K[l].push(qkv.slice(C, 2 * C)); V[l].push(qkv.slice(2 * C));
    const n = K[l].length, y = new Float32Array(C), heads = [];
    for (let hh = 0; hh < H; hh++) {
      const o = hh * hs, a = new Float32Array(n); let mx = -Infinity;
      for (let t = 0; t < n; t++) { const k = K[l][t]; let s = 0; for (let i = 0; i < hs; i++) s += q[o + i] * k[o + i]; a[t] = s * sc; if (a[t] > mx) mx = a[t]; }
      let sum = 0; for (let t = 0; t < n; t++) { a[t] = Math.exp(a[t] - mx); sum += a[t]; }
      for (let t = 0; t < n; t++) { a[t] /= sum; const v = V[l][t], w = a[t]; for (let i = 0; i < hs; i++) y[o + i] += w * v[o + i]; }
      heads.push(a);
    }
    const ao = linear(y, p + "attn.proj.weight", p + "attn.proj.bias");
    for (let i = 0; i < C; i++) x[i] += ao[i];
    const h2 = layernorm(x, p + "ln2.weight", p + "ln2.bias");
    const m = linear(h2, p + "mlp.net.0.weight", p + "mlp.net.0.bias");
    for (let i = 0; i < m.length; i++) m[i] = 0.5 * m[i] * (1 + erf(m[i] / Math.SQRT2));
    const m2 = linear(m, p + "mlp.net.2.weight", p + "mlp.net.2.bias");
    for (let i = 0; i < C; i++) x[i] += m2[i];
    if (tr) { tr.att.push(heads); tr.mlp.push(m); tr.resid.push(x.slice()); tr.attOut.push(norm(ao)); tr.mlpOut.push(norm(m2)); }
  }
  if (!tr) return null;
  const logits = linear(layernorm(x, "ln_f.weight", "ln_f.bias"), "head.weight");
  tr.logits = logits; tr.context = tokens.slice();
  return tr;
}
function norm(v) { let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * v[i]; return Math.sqrt(s); }
function topIdx(arr, k, sign = 1) {
  const idx = [...arr.keys()].sort((a, b) => sign * (arr[b] - arr[a])); return idx.slice(0, k);
}

// Wires of one thinking neuron: how strongly it pushes each neuron on the floor above,
// how strongly each neuron on the floor below pushes it, and which words it votes for.
function neuron(l, i) {
  const C = cfg.n_embd, L = cfg.n_layer, out = { l, i };
  const wout = col("blocks." + l + ".mlp.net.2.weight", i);          // what it writes onto the main road
  if (l + 1 < L) {
    const g = T["blocks." + (l + 1) + ".ln2.weight"].f, v = new Float32Array(C);
    for (let c = 0; c < C; c++) v[c] = wout[c] * g[c];
    out.up = linear(v, "blocks." + (l + 1) + ".mlp.net.0.weight");     // its push on every neuron above
  }
  if (l > 0) {
    const g = T["blocks." + l + ".ln2.weight"].f, win = row("blocks." + l + ".mlp.net.0.weight", i), v = new Float32Array(C);
    for (let c = 0; c < C; c++) v[c] = win[c] * g[c];
    const w = T["blocks." + (l - 1) + ".mlp.net.2.weight"], NN = w.shape[1], d = new Float32Array(NN);
    for (let c = 0; c < C; c++) { const a = v[c] * w.s[c], r = c * NN; for (let j = 0; j < NN; j++) d[j] += a * w.q[r + j]; }
    out.down = d;                                                       // every neuron below's push on it
  }
  const g = T["ln_f.weight"].f, v = new Float32Array(C);
  for (let c = 0; c < C; c++) v[c] = wout[c] * g[c];
  const votes = linear(v, "head.weight");
  out.votesUp = topIdx(votes, 12).map(id => [id, votes[id]]);
  out.votesDown = topIdx(votes, 8, -1).map(id => [id, votes[id]]);
  // which words, read straight from the dictionary, wake it the most (most meaningful on floor 1)
  if (l === 0) {
    const g1 = T["blocks.0.ln2.weight"].f, win = row("blocks.0.mlp.net.0.weight", i), w2 = new Float32Array(C);
    for (let c = 0; c < C; c++) w2[c] = win[c] * g1[c];
    const s = linear(w2, "token_emb.weight");
    out.wakes = topIdx(s, 12).map(id => [id, s[id]]);
  }
  return out;
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "load") {
      const meta = await (await fetch(m.base + "brain.json")).json();
      cfg = meta.config; bpe = new BPE(meta.bpe);
      const res = await fetch(m.base + "brain.bin");
      const total = +res.headers.get("content-length") || 0, reader = res.body.getReader(), parts = []; let got = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; postMessage({ type: "progress", got, total }); }
      const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
      const ab = buf.buffer;
      for (const [k, t] of Object.entries(meta.tensors)) {
        const n = t.shape.reduce((a, b) => a * b, 1);
        if (t.q !== undefined) T[k] = { shape: t.shape, q: new Int8Array(ab, t.q, n), s: new Float32Array(ab, t.s, t.shape[0]) };
        else T[k] = { shape: t.shape.length === 1 ? [1, t.shape[0]] : t.shape, f: new Float32Array(ab, t.f, n) };
      }
      reset();
      const pieces = bpe.inv.map((_, i) => bpe.piece(i));
      postMessage({ type: "ready", config: cfg, info: meta.info, params: meta.params, pieces });
    } else if (m.type === "reset") { reset(); postMessage({ type: "reset", rid: m.rid }); }
    else if (m.type === "encode") postMessage({ type: "encoded", rid: m.rid, ids: bpe.encode(m.text) });
    else if (m.type === "step") {
      const t0 = performance.now(), tr = step(m.id); tr.ms = performance.now() - t0; tr.rid = m.rid; tr.type = "trace";
      postMessage(tr);
    } else if (m.type === "neuron") { const r = neuron(m.l, m.i); r.type = "neuron"; r.rid = m.rid; postMessage(r); }
  } catch (err) { postMessage({ type: "error", rid: m.rid, message: String(err && err.stack || err) }); }
};
