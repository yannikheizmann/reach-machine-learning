/**
 * research-visualization — core model (the enforced structure).
 *
 * The GraphData document is the single source of truth produced by
 * the crawler (crawler.py) and consumed by every visualization
 * module through THIS interface only. The model:
 *   - validates the document (schema violations throw),
 *   - indexes it,
 *   - answers structural queries (hierarchy, adjacency, search,
 *     filtering, subtree collapse).
 *
 * Nothing here knows about any specific research project, any
 * renderer, or any theme. Modules must not read raw GraphData;
 * they go through GraphModel.
 */

const NODE_FIELDS = {
  id: "string", title: "string", depth: "number",
};
const OPTIONAL_FIELDS = {
  parent: ["string", "null"],
  kind: ["string", "null"], uid: ["string", "null"],
  docText: ["string", "null"], files: "array", isFile: "boolean",
  doc: ["string", "null"], path: "string",
};

function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

/** Validate a GraphData document; throw Error with a precise
 *  message on the first violation. Returns the document. */
export function validateGraphData(data) {
  const fail = (m) => { throw new Error(`model: invalid GraphData — ${m}`); };
  if (!data || typeof data !== "object") fail("document must be an object");
  if (!data.meta || typeof data.meta !== "object")
    fail("meta must be an object");
  for (const k of ["title"])
    if (typeof data.meta[k] !== "string") fail(`meta.${k} must be a string`);
  if (!Array.isArray(data.nodes)) fail("nodes must be an array");
  if (!Array.isArray(data.edges)) fail("edges must be an array");

  const ids = new Set();
  data.nodes.forEach((n, i) => {
    const where = `nodes[${i}]`;
    if (!n || typeof n !== "object") fail(`${where} must be an object`);
    for (const [k, t] of Object.entries(NODE_FIELDS))
      if (typeOf(n[k]) !== t) fail(`${where}.${k} must be ${t}`);
    if (ids.has(n.id)) fail(`duplicate node id "${n.id}"`);
    ids.add(n.id);
    for (const [k, ts] of Object.entries(OPTIONAL_FIELDS)) {
      if (n[k] === undefined) continue;
      const t = typeOf(n[k]);
      if (!ts.includes(t))
        fail(`${where}.${k} must be one of [${ts.join(", ")}]`);
    }
  });
  data.edges.forEach((e, i) => {
    const where = `edges[${i}]`;
    if (!e || typeof e !== "object") fail(`${where} must be an object`);
    if (typeof e.from !== "string" || typeof e.to !== "string")
      fail(`${where}.from/.to must be strings`);
    if (!ids.has(e.from)) fail(`${where}: unknown "from" id "${e.from}"`);
    if (!ids.has(e.to)) fail(`${where}: unknown "to" id "${e.to}"`);
    if (typeof e.type !== "string") fail(`${where}.type must be a string`);
  });
  return data;
}

export class GraphModel {
  /** @param data raw GraphData document */
  constructor(data) {
    this.data = validateGraphData(data);
    this._byId = new Map();
    for (const n of this.data.nodes) this._byId.set(n.id, n);
    this._children = new Map();
    this._adj = new Map(); // id -> {out: [], in: []}
    for (const e of this.data.edges) this._addEdge(e);
    // derived sets
    this.edgeTypes = [...new Set(
      this.data.edges.map(e => e.type))].sort();
  }

  _addEdge(e) {
    if (!this._children.has(e.from)) this._children.set(e.from, []);
    if (e.type === "contains")
      this._children.get(e.from).push(e.to);
    const ensure = (id) => {
      if (!this._adj.has(id)) this._adj.set(id, { out: [], in: [] });
      return this._adj.get(id);
    };
    ensure(e.from).out.push(e);
    ensure(e.to).in.push(e);
  }

  nodes() { return this.data.nodes; }
  edges() { return this.data.edges; }
  get(id) { return this._byId.get(id) || null; }
  rootId() { return this.data.meta.root || "."; }
  meta() { return this.data.meta; }

  parent(id) { const n = this.get(id); return n ? n.parent : null; }
  children(id) { return (this._children.get(id) || []).slice(); }
  hasChildren(id) { return (this._children.get(id) || []).length > 0; }

  /** whole subtree ids below `id` (exclusive) */
  subtree(id, acc = []) {
    for (const c of this.children(id)) { acc.push(c); this.subtree(c, acc); }
    return acc;
  }

  ancestors(id) {
    const out = [];
    let cur = this.parent(id);
    while (cur) { out.push(cur); cur = this.parent(cur); }
    return out;
  }

  /** all edges incident to id, excluding tree `contains` if
   *  opts.tree is false */
  incident(id, { tree = true } = {}) {    const a = this._adj.get(id) || { out: [], in: [] };
    return [...a.out, ...a.in].filter(
      e => tree || e.type !== "contains");
  }

  neighbors(id, { tree = true } = {}) {
    const ids = new Set();
    for (const e of this.incident(id, { tree })) {
      ids.add(e.from); ids.add(e.to);
    }
    ids.delete(id);
    return [...ids];
  }

  /** ids within `hops` of id under non-tree edges + tree links */
  neighborhood(id, hops = 1) {
    const seen = new Set([id]);
    let frontier = [id];
    for (let i = 0; i < hops; i++) {
      const next = [];
      for (const cur of frontier)
        for (const nb of this.neighbors(cur))
          if (!seen.has(nb)) { seen.add(nb); next.push(nb); }
      frontier = next;
    }
    seen.delete(id);
    return [...seen];
  }

  /** simple case-insensitive substring search over title and
   *  id; returns ranked node list */
  search(q, limit = 30) {
    q = (q || "").trim().toLowerCase();
    if (!q) return [];
    const score = (n) => {
      const t = (n.title || "").toLowerCase();
      if (t === q) return 100;
      if (t.startsWith(q)) return 80;
      if (t.includes(q)) return 60;
      if ((n.id || "").toLowerCase().includes(q)) return 40;
      return -1;
    };
    return this.nodes()
      .map(n => [score(n), n])
      .filter(([s]) => s >= 0)
      .sort((a, b) => b[0] - a[0])
      .slice(0, limit)
      .map(([, n]) => n);
  }

}
