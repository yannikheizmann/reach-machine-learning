/**
 * layouts/order — Orderer: HACS, Hierarchical Anchored Circular
 * Seriation. Chooses the order of children at every node so that
 * related branches sit angularly close, at every level at once.
 * Full derivation, formulas and references: layouts/ORDERING.md.
 *
 *   order(model, options) -> Map<nodeId, childIds[]>
 *
 * Renderer-independent and deterministic (no randomness; ties keep
 * the input order). Computed once on the fully unfolded tree, so
 * folding/unfolding never reshuffles anything.
 */
export const DEFAULTS = {
  // per-type strength of a cross-edge as a proximity signal
  typeWeights: { "same-family": 1, follows: .8, reuses: .8,
    "tested-by": .8, informs: .5, cites: .3 },
  defaultTypeWeight: .5,
  text: .25,        // kappa_0: weight of the text prior ... (held-out
                    // validation, ORDERING.md §7: text is a tie-breaker)
  textPrior: 8,     // n_0: ... shrinking as k0*n0/(n0 + link mass)
  textChars: 3000,  // characters of a node's own document to read
  anchors: .5,      // lambda: pull toward linked nodes outside
  passes: 3,        // top-down passes (anchors need re-solving)
  exactCyclic: 8,   // root: exhaustive search up to k children
  exactLinear: 14,  // sectors: exact subset DP up to k children
  window: 8,        // local-search move window for sets > 3*window
};

const TAU = 2 * Math.PI;
const circ = (a, b) => {
  const d = Math.abs(a - b) % TAU;
  return Math.min(d, TAU - d);
};

// ------------------------------------------------------------ text
const STOP = new Set(("the a an and or of to in on for with by from at as" +
  " is are be this that it its into via we our their these those which" +
  " what when where how not no can may will one two using use used than" +
  " then also between under over per each all any more most such both" +
  " only has have had was were been being there here about after before" +
  " other some same new see note notes").split(" "));
const tokens = (s) => (String(s || "").toLowerCase()
  .match(/[a-z][a-z0-9]+(?:-[a-z0-9]+)*/g) || [])
  .filter(t => t.length > 2 && !STOP.has(t));

/** TF-IDF vector of every node's whole subtree (L2-normalized) */
function subtreeVectors(model, o) {
  const own = new Map(), df = new Map();
  for (const n of model.nodes()) {
    const tf = new Map();
    const add = (s, w) => { for (const t of tokens(s)) tf.set(t, (tf.get(t) || 0) + w); };
    add(n.title, 3);
    add(String(n.docText || "").slice(0, o.textChars), 1);
    own.set(n.id, tf);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  }
  const N = model.nodes().length;
  const idf = (t) => Math.log((N + 1) / ((df.get(t) || 0) + 1)) + 1;
  const raw = new Map();
  const sum = (id) => {
    const acc = new Map(own.get(id));
    for (const c of model.children(id))
      for (const [t, v] of sum(c)) acc.set(t, (acc.get(t) || 0) + v);
    raw.set(id, acc);
    return acc;
  };
  sum(model.rootId());
  const vec = new Map();
  for (const [id, tf] of raw) {
    let nn = 0;
    const v = new Map();
    for (const [t, c] of tf) { const x = c * idf(t); v.set(t, x); nn += x * x; }
    nn = Math.sqrt(nn) || 1;
    for (const [t, x] of v) v.set(t, x / nn);
    vec.set(id, v);
  }
  return vec;
}
const cosine = (a, b) => {
  if (a.size > b.size) [a, b] = [b, a];
  let s = 0;
  for (const [t, x] of a) { const y = b.get(t); if (y) s += x * y; }
  return s;
};

// ------------------------------------------------------- spectral
/** cyclic Jacobi eigen-decomposition of a small symmetric matrix;
 *  returns eigenpairs sorted by ascending eigenvalue */
function eigen(M) {
  const n = M.length, a = M.map(r => r.slice());
  const V = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(a[p][q]) < 1e-15) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let r = 0; r < n; r++) {
        const rp = a[r][p], rq = a[r][q];
        a[r][p] = c * rp - s * rq; a[r][q] = s * rp + c * rq;
      }
      for (let r = 0; r < n; r++) {
        const pr = a[p][r], qr = a[q][r];
        a[p][r] = c * pr - s * qr; a[q][r] = s * pr + c * qr;
      }
      for (let r = 0; r < n; r++) {
        const rp = V[r][p], rq = V[r][q];
        V[r][p] = c * rp - s * rq; V[r][q] = s * rp + c * rq;
      }
    }
  }
  return a.map((r, i) => ({ value: r[i], vector: V.map(row => row[i]) }))
    .sort((x, y) => x.value - y.value);
}
/** seed order from the graph Laplacian of A: the Fiedler vector for
 *  a sector (linear), the angle of eigenvectors 2-3 for a full circle */
function spectralSeed(A, cyclic) {
  const k = A.length;
  const L = A.map((r, i) => r.map((x, j) =>
    (i === j ? r.reduce((s, y, jj) => s + (jj === i ? 0 : y), 0) : -x)));
  const ev = eigen(L);
  const v2 = ev[1].vector, v3 = (ev[2] || ev[1]).vector;
  const key = cyclic ? v2.map((x, i) => Math.atan2(v3[i], x)) : v2;
  return [...Array(k).keys()].sort((i, j) => key[i] - key[j] || i - j);
}

// ------------------------------------------------------ the solver
export function computeOrder(model, opts = {}) {
  const o = { ...DEFAULTS, ...opts,
    typeWeights: { ...DEFAULTS.typeWeights, ...(opts.typeWeights || {}) } };
  const root = model.rootId();

  // leaf widths on the fully unfolded tree
  const width = new Map();
  const wOf = (id) => {
    const cs = model.children(id);
    let s = 0;
    for (const c of cs) s += wOf(c);
    width.set(id, cs.length ? s : 1);
    return width.get(id);
  };
  const N = wOf(root), DELTA = TAU / N;

  const chainCache = new Map();
  const chain = (id) => {
    if (!chainCache.has(id)) {
      const out = [id];
      for (let p = model.parent(id); p; p = model.parent(p)) out.push(p);
      chainCache.set(id, out.reverse());
    }
    return chainCache.get(id);
  };

  // 1. lift every cross-edge: a pair term at its LCA, anchors below
  const pairs = new Map(), anchors = new Map();
  const push = (m, k, v) => (m.get(k) || m.set(k, []).get(k)).push(v);
  for (const e of model.edges()) {
    if (e.type === "contains") continue;
    const w = o.typeWeights[e.type] ?? o.defaultTypeWeight;
    if (!w) continue;
    const a = chain(e.from), b = chain(e.to);
    let k = 0;
    while (k < a.length && k < b.length && a[k] === b[k]) k++;
    if (k < a.length && k < b.length) push(pairs, a[k - 1], [a[k], b[k], w]);
    for (let i = k; i < a.length - 1; i++) push(anchors, a[i], [a[i + 1], e.to, w]);
    for (let i = k; i < b.length - 1; i++) push(anchors, b[i], [b[i + 1], e.from, w]);
  }

  const vec = o.text > 0 ? subtreeVectors(model, o) : null;

  // 2. affinity matrix of one sibling set (links + text prior)
  function affinity(X, cs) {
    const k = cs.length, idx = new Map(cs.map((c, i) => [c, i]));
    const W = cs.map(() => new Array(k).fill(0));
    let mass = 0;
    for (const [u, v, w] of pairs.get(X) || []) {
      const i = idx.get(u), j = idx.get(v);
      if (i === undefined || j === undefined || i === j) continue;
      W[i][j] += w; W[j][i] += w; mass += w;
    }
    const s = W.map(r => r.reduce((x, y) => x + y, 0));
    const A = cs.map(() => new Array(k).fill(0));
    let maxR = 0;
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++)
      if (W[i][j] > 0) {             // association strength: obs/expected
        A[i][j] = W[i][j] * 2 * mass / (s[i] * s[j]);
        maxR = Math.max(maxR, A[i][j]);
      }
    if (maxR) for (const r of A) for (let j = 0; j < k; j++) r[j] /= maxR;
    if (vec) {
      const kappa = o.text * o.textPrior / (o.textPrior + mass);
      const C = cs.map(() => new Array(k).fill(0));
      let mu = 0, n = 0, top = 0;
      for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
        C[i][j] = C[j][i] = cosine(vec.get(cs[i]), vec.get(cs[j]));
        mu += C[i][j]; n++;
      }
      mu = n ? mu / n : 0;             // centered: generic overlap is no signal
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++)
        if (i !== j) top = Math.max(top, C[i][j] - mu);
      if (top > 0) for (let i = 0; i < k; i++) for (let j = 0; j < k; j++)
        if (i !== j) A[i][j] += kappa * Math.max(0, C[i][j] - mu) / top;
    }
    return A;
  }

  // 3. objective of one sibling set under a permutation
  function makeCost(A, om, anc, cyclic, s0) {
    const k = A.length, cen = new Float64Array(k);
    const pi = [], pj = [], pa = [];          // nonzero pair terms only
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++)
      if (A[i][j]) { pi.push(i); pj.push(j); pa.push(A[i][j]); }
    const ai = [], at = [], aw = [];          // flattened anchors
    anc.forEach((l, i) => l.forEach(([th, w]) => { ai.push(i); at.push(th); aw.push(w); }));
    return (perm) => {
      let x = s0;
      for (const i of perm) { cen[i] = x + om[i] / 2; x += om[i]; }
      let c = 0;
      for (let t = 0; t < pa.length; t++) {
        const d = cen[pi[t]] - cen[pj[t]];
        c += pa[t] * (cyclic ? circ(cen[pi[t]], cen[pj[t]]) : Math.abs(d));
      }
      for (let t = 0; t < aw.length; t++) c += aw[t] * circ(cen[ai[t]], at[t]);
      return c;
    };
  }

  // exact: every cyclic order with child 0 fixed (rotation-invariant)
  function bruteCyclic(k, cost) {
    const rest = [...Array(k).keys()].slice(1);
    let best = null, bc = Infinity;
    const rec = (pre, left) => {
      if (!left.length) {
        const p = [0, ...pre], c = cost(p);
        if (c < bc - 1e-12) { bc = c; best = p; }
        return;
      }
      for (let i = 0; i < left.length; i++)
        rec([...pre, left[i]], left.filter((_, j) => j !== i));
    };
    rec([], rest);
    return best;
  }

  // exact: subset DP over a sector, cut-decomposed (see ORDERING.md §4)
  function dpLinear(A, om, anc, s0) {
    const k = A.length, F = 1 << k;
    const f = new Float64Array(F).fill(Infinity), back = new Int8Array(F).fill(-1);
    const wid = new Float64Array(F), out = new Float64Array(F);
    const g = new Float64Array(F * k);    // g[S*k+c] = sum_{a in S} A[a][c]
    const row = A.map(r => r.reduce((x, y) => x + y, 0));
    for (let S = 1; S < F; S++) {
      const lo = 31 - Math.clz32(S & -S), P = S & (S - 1);
      wid[S] = wid[P] + om[lo];
      out[S] = out[P] + row[lo] - 2 * g[P * k + lo];
      for (let c = 0; c < k; c++) g[S * k + c] = g[P * k + c] + A[lo][c];
    }
    const ac = (i, x) => { let c = 0; for (const [th, w] of anc[i]) c += w * circ(x, th); return c; };
    f[0] = 0;
    for (let S = 0; S < F; S++) {
      if (f[S] === Infinity) continue;
      for (let c = 0; c < k; c++) {
        if (S & (1 << c)) continue;
        const T = S | (1 << c);
        const v = f[S] + om[c] * (out[S] - g[S * k + c]) +
          ac(c, s0 + wid[S] + om[c] / 2);
        if (v < f[T] - 1e-12) { f[T] = v; back[T] = c; }
      }
    }
    const perm = [];
    for (let S = F - 1; S; S &= ~(1 << back[S])) perm.unshift(back[S]);
    return perm;
  }

  // heuristic: deterministic local search (Or-opt moves + 2-opt
  // segment reversals) from the input order and a spectral seed
  function search(A, cost, cyclic) {
    const k = A.length;
    // large sets: the spectral seed already orders globally; polish
    // only locally (moves and reversals within a window)
    const win = k > o.window * 3 ? o.window : k;
    const polish = (p) => {
      let best = cost(p);
      for (let guard = 0, improved = true; improved && guard < 40; guard++) {
        improved = false;
        for (let i = 0; i < k; i++) for (let j = Math.max(0, i - win);
          j < Math.min(k, i + win + 1); j++) {
          if (i === j) continue;
          const q = p.slice(), [x] = q.splice(i, 1);
          q.splice(j, 0, x);
          const c = cost(q);
          if (c < best - 1e-12) { best = c; p = q; improved = true; }
        }
        for (let i = 0; i < k; i++) for (let j = i + 2; j <= Math.min(k, i + win); j++) {
          const q = [...p.slice(0, i), ...p.slice(i, j).reverse(), ...p.slice(j)];
          const c = cost(q);
          if (c < best - 1e-12) { best = c; p = q; improved = true; }
        }
      }
      return [p, best];
    };
    const seeds = [[...Array(k).keys()], spectralSeed(A, cyclic)];
    let best = null, bc = Infinity;
    for (const s of seeds) {
      const [p, c] = polish(s);
      if (c < bc - 1e-12) { bc = c; best = p; }
    }
    return best;
  }

  // 4. top-down passes
  const order = new Map(model.nodes().map(n => [n.id, model.children(n.id).slice()]));
  const cache = new Map();
  let angles = null;
  const placeAngles = (id, slot) => {
    const first = slot;
    angles.first.set(id, first);
    const cs = order.get(id);
    if (!cs.length) slot++;
    else for (const c of cs) slot = placeAngles(c, slot);
    angles.th.set(id, (first + width.get(id) / 2) * DELTA);
    return slot;
  };
  const angleState = () => {      // sector starts + centers, current order
    if (angles) return angles;
    angles = { first: new Map(), th: new Map() };
    placeAngles(root, 0);
    return angles;
  };

  for (let pass = 0; pass < o.passes; pass++) {
    let changed = false;
    const queue = [root];
    while (queue.length) {
      const X = queue.shift();
      const cs = order.get(X);
      queue.push(...cs);
      if (cs.length < 2) continue;
      const cyclic = X === root;
      if (!cache.has(X)) cache.set(X, affinity(X, cs.slice().sort()));
      // the affinity is keyed by a canonical (sorted) child list
      const canon = cs.slice().sort(), A0 = cache.get(X);
      const pos = canon.map(c => cs.indexOf(c));
      const k = cs.length;
      const A = cs.map(() => new Array(k).fill(0));
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) A[pos[i]][pos[j]] = A0[i][j];
      const om = cs.map(c => width.get(c) * DELTA);
      const anc = cs.map(() => []);
      let s0 = 0;
      const al = o.anchors > 0 && !cyclic ? anchors.get(X) : null;
      if (al && al.length) {
        const st = angleState();
        s0 = st.first.get(X) * DELTA;
        const idx = new Map(cs.map((c, i) => [c, i]));
        for (const [c, other, w] of al)
          anc[idx.get(c)].push([st.th.get(other), w * o.anchors]);
      }
      const hasSignal = A.some(r => r.some(x => x > 0)) || anc.some(l => l.length);
      if (!hasSignal) continue;          // nothing to say: keep input order
      const cost = makeCost(A, om, anc, cyclic, s0);
      let perm;
      if (cyclic && k <= o.exactCyclic) perm = bruteCyclic(k, cost);
      else if (!cyclic && k <= o.exactLinear) perm = dpLinear(A, om, anc, s0);
      else perm = search(A, cost, cyclic);
      const next = perm.map(i => cs[i]);
      if (cost(perm) < cost([...Array(k).keys()]) - 1e-12 &&
          next.some((c, i) => c !== cs[i])) {
        order.set(X, next); changed = true;
        // A sibling permutation only moves THIS subtree. Its total
        // leaf width and starting slot stay fixed, so every outside
        // angle is unchanged. Reuse the exact integer-slot arithmetic.
        if (angles) placeAngles(X, angles.first.get(X));
      }
    }
    if (!changed) break;
  }
  return order;
}

export const Orderer = {
  meta: { name: "hacs", kind: "Orderer" },
  order(model, options) { return computeOrder(model, options); },

  /** Same solver, off the UI thread. Only the fields it reads cross
   * the boundary; the model and all document content stay on the page.
   * Use the import map's versioned URLs (workers have no import maps).
   * Older browsers, file:// and restrictive CSPs keep the sync path. */
  async orderAsync(model, options = {}) {
    let worker;
    try {
      if (typeof Worker === "undefined" || location.protocol === "file:" ||
          !import.meta.resolve) return computeOrder(model, options);
      worker = new Worker(import.meta.resolve("./order-worker.js"), { type: "module" });
      const chars = { ...DEFAULTS, ...options }.textChars;
      const graph = {
        meta: { title: model.meta().title, root: model.rootId() },
        nodes: model.nodes().map(n => ({ id: n.id, parent: n.parent,
          depth: n.depth, title: n.title,
          docText: chars === undefined || chars < 0 ? String(n.docText || "")
            : String(n.docText || "").slice(0, chars) })),
        edges: model.edges().map(e => ({ from: e.from, to: e.to, type: e.type })),
      };
      return await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => data.error
          ? reject(new Error(data.error)) : resolve(data.order);
        worker.onerror = (event) => { event.preventDefault(); reject(new Error(event.message)); };
        worker.onmessageerror = () => reject(new Error("Unreadable ordering result"));
        worker.postMessage({ graph, options, orderURL: import.meta.url,
          modelURL: import.meta.resolve("../core/model.js") });
      });
    } catch (_) {
      return computeOrder(model, options);
    } finally {
      worker?.terminate();
    }
  },
};

/** variants for layouts/bench/ordering-bench.mjs (ablations) */
export const strategies = {
  "hacs": (m) => computeOrder(m),
  "hacs:links-only": (m) => computeOrder(m, { text: 0 }),
  "hacs:text-only": (m) => computeOrder(m, { typeWeights: Object.fromEntries(
    Object.keys(DEFAULTS.typeWeights).map(k => [k, 0])), defaultTypeWeight: 0,
    anchors: 0 }),
  "hacs:no-anchors": (m) => computeOrder(m, { anchors: 0 }),
  "hacs:text=.5": (m) => computeOrder(m, { text: .5 }),
  "hacs:text=1": (m) => computeOrder(m, { text: 1 }),
};
