// Tiny GPT inference in plain JavaScript. Mirrors llm/model.py and llm/spiking/spiking_model.py.
(function (root) {
  function f16(h) {
    const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
    if (e === 0) return s * f * 5.960464477539063e-8;
    if (e === 31) return f ? NaN : s * Infinity;
    return s * (1 + f / 1024) * Math.pow(2, e - 15);
  }
  function decode(t) {
    if (t.q8) { // int8 weights with one fp16 scale per row
      const q = atob(t.q8), sc = decode({ b64: t.scale }), n = q.length, out = new Float32Array(n), cols = n / sc.length;
      for (let i = 0; i < n; i++) { let v = q.charCodeAt(i); if (v > 127) v -= 256; out[i] = v * sc[(i / cols) | 0]; }
      return out;
    }
    const bin = atob(t.b64), n = bin.length / 2, out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = f16(bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8));
    return out;
  }
  function erf(x) {
    const s = x < 0 ? -1 : 1; x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  // y = W x + b, W is (out, in) row-major
  function linear(x, W, b, nout, nin) {
    const y = new Float32Array(nout);
    for (let o = 0; o < nout; o++) {
      let s = b ? b[o] : 0; const r = o * nin;
      for (let i = 0; i < nin; i++) s += W[r + i] * x[i];
      y[o] = s;
    }
    return y;
  }
  function layernorm(x, g, b) {
    const n = x.length; let m = 0, v = 0;
    for (let i = 0; i < n; i++) m += x[i]; m /= n;
    for (let i = 0; i < n; i++) v += (x[i] - m) ** 2; v /= n;
    const r = 1 / Math.sqrt(v + 1e-5), y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = (x[i] - m) * r * g[i] + b[i];
    return y;
  }

  // Byte-level BPE (word pieces), the same scheme as GPT-2, for brains trained on tokens.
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

  class TinyGPT {
    constructor(data) {
      const c = data.config; this.c = c;
      if (data.bpe) { this.bpe = new BPE(data.bpe); this.chars = this.bpe.inv.map((_, i) => this.bpe.piece(i)); }
      else this.chars = data.chars;
      this.stoi = new Map(this.chars.map((ch, i) => [ch, i]));
      const W = {}; for (const k in data.tensors) W[k] = decode(data.tensors[k]); this.W = W;
      if (c.spiking) this.leak = [...Array(c.n_layer).keys()].map(l => W["blocks." + l + ".mlp.leak_logit"].map(z => 1 / (1 + Math.exp(-z))));
      this.reset();
    }
    reset() {
      this.tokens = []; this.K = []; this.V = []; this.Vm = [];
      for (let l = 0; l < this.c.n_layer; l++) { this.K.push([]); this.V.push([]); this.Vm.push(new Float32Array(4 * this.c.n_embd)); }
    }
    encode(s) { return this.bpe ? this.bpe.encode(s) : [...s].filter(ch => this.stoi.has(ch)).map(ch => this.stoi.get(ch)); }
    // Feed one token, return logits for the next one. Uses a key/value cache.
    step(id) {
      const { n_embd: C, n_head: H, n_layer: L, block_size: B, vocab_size: Vn } = this.c, W = this.W;
      if (this.tokens.length >= B) { // window full: keep the last half and rebuild the cache
        const keep = this.tokens.slice(-Math.floor(B / 2)); this.reset();
        for (const t of keep) this.step(t);
      }
      const pos = this.tokens.length; this.tokens.push(id);
      let x = new Float32Array(C);
      for (let i = 0; i < C; i++) x[i] = W["token_emb.weight"][id * C + i] + W["pos_emb.weight"][pos * C + i];
      const hs = C / H, sc = 1 / Math.sqrt(hs);
      // trace: a snapshot of every node's value for this letter, used by the diagram
      const trace = { id, emb: x.slice(), layers: [], ctx: this.tokens.slice() };
      for (let l = 0; l < L; l++) {
        const lt = { att: [] }; trace.layers.push(lt);
        const p = "blocks." + l + ".";
        const h = layernorm(x, W[p + "ln1.weight"], W[p + "ln1.bias"]);
        const qkv = linear(h, W[p + "attn.qkv.weight"], W[p + "attn.qkv.bias"], 3 * C, C);
        const q = qkv.subarray(0, C); this.K[l].push(qkv.slice(C, 2 * C)); this.V[l].push(qkv.slice(2 * C));
        const T = this.K[l].length, y = new Float32Array(C), a = new Float32Array(T);
        for (let hh = 0; hh < H; hh++) {
          const o = hh * hs; let mx = -Infinity;
          for (let t = 0; t < T; t++) { const k = this.K[l][t]; let s = 0; for (let i = 0; i < hs; i++) s += q[o + i] * k[o + i]; a[t] = s * sc; if (a[t] > mx) mx = a[t]; }
          let sum = 0; for (let t = 0; t < T; t++) { a[t] = Math.exp(a[t] - mx); sum += a[t]; }
          lt.att.push(a.map(v => v / sum));
          for (let t = 0; t < T; t++) { const v = this.V[l][t], w = a[t] / sum; for (let i = 0; i < hs; i++) y[o + i] += w * v[o + i]; }
        }
        lt.y = y.slice();
        const ao = linear(y, W[p + "attn.proj.weight"], W[p + "attn.proj.bias"], C, C);
        for (let i = 0; i < C; i++) x[i] += ao[i];
        const h2 = layernorm(x, W[p + "ln2.weight"], W[p + "ln2.bias"]);
        if (this.c.spiking) {
          // Leaky integrate-and-fire: voltage = voltage * leak + current; fire at 1.0, then reset to 0.
          const cur = linear(h2, W[p + "mlp.fc1.weight"], W[p + "mlp.fc1.bias"], 4 * C, C);
          const v = this.Vm[l], lk = this.leak[l], N = 4 * C, s = new Uint8Array(N), before = new Float32Array(N);
          for (let i = 0; i < N; i++) {
            v[i] = v[i] * lk[i] + cur[i]; before[i] = v[i];
            if (v[i] >= 1) { s[i] = 1; v[i] = 0; }
          }
          lt.cur = cur; lt.volt = before; lt.spk = s; lt.after = v.slice();
          // A spike is a 1, so "weight x spike" is just "add that weight": no multiplying needed.
          const W2 = W[p + "mlp.fc2.weight"], b2 = W[p + "mlp.fc2.bias"];
          for (let o = 0; o < C; o++) { let t = b2[o]; const r = o * N; for (let i = 0; i < N; i++) if (s[i]) t += W2[r + i]; x[o] += t; }
          lt.mlp = Float32Array.from(s);
        } else {
        const m = linear(h2, W[p + "mlp.net.0.weight"], W[p + "mlp.net.0.bias"], 4 * C, C);
        for (let i = 0; i < m.length; i++) m[i] = 0.5 * m[i] * (1 + erf(m[i] / Math.SQRT2));
        lt.mlp = m.slice();
        const m2 = linear(m, W[p + "mlp.net.2.weight"], W[p + "mlp.net.2.bias"], C, 4 * C);
        for (let i = 0; i < C; i++) x[i] += m2[i];
        }
        lt.resid = x.slice();
      }
      x = layernorm(x, W["ln_f.weight"], W["ln_f.bias"]);
      const logits = linear(x, W["head.weight"], null, Vn, C);
      trace.logits = logits; this.trace = trace;
      return logits;
    }
    // Turn logits into probabilities (temperature + top-k), returns [{id, p}] sorted.
    probs(logits, temperature, topK) {
      const arr = [...logits].map((l, id) => ({ id, l: l / Math.max(temperature, 1e-6) })).sort((a, b) => b.l - a.l).slice(0, topK);
      const mx = arr[0].l; let s = 0; for (const e of arr) { e.p = Math.exp(e.l - mx); s += e.p; }
      for (const e of arr) e.p /= s; return arr;
    }
    sample(pr, rnd = Math.random()) { let c = 0; for (const e of pr) { c += e.p; if (rnd < c) return e.id; } return pr[pr.length - 1].id; }
  }
  root.TinyGPT = TinyGPT;
})(typeof window !== "undefined" ? window : globalThis);
