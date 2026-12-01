#!/usr/bin/env node
/**
 * ordering-bench — empirical scoring of branch orderings on a real
 * graph. Every ordering strategy is a function
 *     (model, opts) -> Map<nodeId, childIds[]>
 * and is scored by the same geometry the radial layouter uses
 * (leaves evenly on the rim, every node at the center of its
 * subtree's leaf span).
 *
 *   node webapp/layouts/bench/ordering-bench.mjs [graph.json]
 *
 * Metrics (lower is better unless noted), all over cross-edges:
 *   stretch@full   weighted mean angular length, in units of pi
 *                  (0 = endpoints coincide, 1 = opposite sides;
 *                  a random order sits near 0.5)
 *   stretch@dK     same, with both endpoints lifted to their depth-K
 *                  ancestors (the picture when folded to depth K);
 *                  edges inside one depth-K branch are skipped
 *   crossings      pairs of cross-edge chords that intersect
 *   z(random)      (score - mean_random) / sd_random over seeded
 *                  random orders; strongly negative = far better
 *                  than chance
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GraphModel } from "../../core/model.js";

const here = dirname(fileURLToPath(import.meta.url));

// ---------- geometry: angles of every node under an ordering ----------
export function angles(model, order) {
  const root = model.rootId();
  const kids = (id) => (order && order.get(id)) || model.children(id);
  const span = new Map();          // id -> [firstSlot, lastSlot]
  let slot = 0;
  const walk = (id) => {
    const cs = kids(id);
    if (!cs.length) { span.set(id, [slot, slot]); slot++; return; }
    for (const c of cs) walk(c);
    span.set(id, [span.get(cs[0])[0], span.get(cs[cs.length - 1])[1]]);
  };
  walk(root);
  const total = slot, th = new Map();
  for (const [id, [a, b]] of span)
    th.set(id, ((a + b) / 2 + .5) / total * 2 * Math.PI);
  return th;
}

const circ = (a, b) => {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return Math.min(d, 2 * Math.PI - d);
};

/** ancestor chain root..id */
function chain(model, id) {
  const out = [id];
  for (let p = model.parent(id); p; p = model.parent(p)) out.push(p);
  return out.reverse();
}

export function crossEdges(model, weights = {}) {
  return model.edges()
    .filter(e => e.type !== "contains")
    .map(e => ({ from: e.from, to: e.to, type: e.type,
      w: weights[e.type] ?? 1 }));
}

export function score(model, order, edges, depths = [1, 2, 3]) {
  const th = angles(model, order);
  const res = {};
  const stretch = (lift) => {
    let s = 0, W = 0;
    for (const e of edges) {
      let u = e.from, v = e.to;
      if (lift) {
        const cu = chain(model, u), cv = chain(model, v);
        if (cu.length <= lift || cv.length <= lift) continue;
        u = cu[lift]; v = cv[lift];
        if (u === v) continue;
      }
      s += e.w * circ(th.get(u), th.get(v)) / Math.PI; W += e.w;
    }
    return W ? s / W : 0;
  };
  res["stretch@full"] = stretch(0);
  for (const d of depths) res["stretch@d" + d] = stretch(d);
  // chord crossings: endpoints interleave on the circle
  const ch = edges.map(e => {
    const a = th.get(e.from), b = th.get(e.to);
    return a < b ? [a, b] : [b, a];
  }).filter(([a, b]) => a !== b);
  let x = 0;
  for (let i = 0; i < ch.length; i++)
    for (let j = i + 1; j < ch.length; j++) {
      const [a, b] = ch[i], [c, d] = ch[j];
      if ((a < c && c < b && b < d) || (c < a && a < d && d < b)) x++;
    }
  res.crossings = x;
  return res;
}

// ---------- baselines ----------
function rng(seed) {             // mulberry32: deterministic
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const baselines = {
  input: () => null,                         // crawler order
  random: (model, { seed = 1 } = {}) => {
    const r = rng(seed), m = new Map();
    for (const n of model.nodes()) {
      const cs = model.children(n.id).slice();
      for (let i = cs.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1)); [cs[i], cs[j]] = [cs[j], cs[i]];
      }
      m.set(n.id, cs);
    }
    return m;
  },
};

// ---------- held-out validation ----------
/** Hide a random half of the cross-edges, order with the other half,
 *  score only the hidden half. Tests whether a signal (e.g. the text
 *  prior) predicts relations the optimizer never saw. */
async function holdout(data, strategies, splits = 10) {
  const full = new GraphModel(data);
  const cross = data.edges.filter(e => e.type !== "contains");
  const acc = {};
  for (let s = 1; s <= splits; s++) {
    const r = rng(1000 + s), train = new Set(), test = [];
    for (const e of cross) (r() < .5 ? train.add(e) : test.push(e));
    const m = new GraphModel({ ...data, edges: data.edges.filter(e =>
      e.type === "contains" || train.has(e)) });
    const te = test.map(e => ({ from: e.from, to: e.to, type: e.type, w: 1 }));
    for (const [name, fn] of Object.entries(strategies)) {
      const sc = score(full, fn(m, {}), te);
      acc[name] = acc[name] || {};
      for (const [k, v] of Object.entries(sc))
        acc[name][k] = (acc[name][k] || 0) + v / splits;
    }
  }
  return acc;
}

// ---------- CLI ----------
async function main() {
  const args = process.argv.slice(2);
  const file = args.find(a => !a.startsWith("--")) ||
    join(here, "../../data/graph.json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  const model = new GraphModel(data);
  const edges = crossEdges(model);
  const strategies = { input: baselines.input };
  try {                          // algorithms join here once they exist
    const mod = await import("../order.js");
    Object.assign(strategies, mod.strategies || {});
  } catch (e) {
    if (e.code !== "ERR_MODULE_NOT_FOUND") throw e;
  }
  if (args.includes("--holdout")) {
    const all = { random: (m) => baselines.random(m, { seed: 7 }), ...strategies };
    const acc = await holdout(data, all);
    const keys = Object.keys(Object.values(acc)[0]);
    const rows = [["strategy (held-out edges)", ...keys]];
    for (const [n, sc] of Object.entries(acc))
      rows.push([n, ...keys.map(k => k === "crossings"
        ? sc[k].toFixed(1) : sc[k].toFixed(3))]);
    const w = rows[0].map((_, i) => Math.max(...rows.map(r => r[i].length)));
    for (const r of rows) console.log(r.map((c, i) => c.padEnd(w[i])).join("  "));
    console.log("\nmean over 10 seeded 50/50 splits of the cross-edges");
    return;
  }
  // random null model
  const R = 200, rs = [];
  for (let s = 1; s <= R; s++)
    rs.push(score(model, baselines.random(model, { seed: s }), edges));
  const keys = Object.keys(rs[0]);
  const mean = {}, sd = {};
  for (const k of keys) {
    mean[k] = rs.reduce((a, r) => a + r[k], 0) / R;
    sd[k] = Math.sqrt(rs.reduce((a, r) => a + (r[k] - mean[k]) ** 2, 0) / R);
  }
  const fmt = (k, v) => (k === "crossings" ? String(v) : v.toFixed(3));
  const rows = [["strategy", ...keys, "ms"]];
  rows.push(["random(mean)", ...keys.map(k => fmt(k, mean[k])), ""]);
  for (const [name, fn] of Object.entries(strategies)) {
    const t0 = performance.now();
    const order = fn(model, {});
    const ms = (performance.now() - t0).toFixed(0);
    const sc = score(model, order, edges);
    rows.push([name, ...keys.map(k => {
      const z = sd[k] ? (sc[k] - mean[k]) / sd[k] : 0;
      return `${fmt(k, sc[k])} (z${z >= 0 ? "+" : ""}${z.toFixed(1)})`;
    }), ms]);
  }
  const w = rows[0].map((_, i) => Math.max(...rows.map(r => r[i].length)));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(w[i])).join("  "));
  console.log(`\n${edges.length} cross-edges, ${model.nodes().length} nodes,`
    + ` null model: ${R} seeded random orders`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
