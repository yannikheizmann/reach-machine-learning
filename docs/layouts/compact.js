/** Regular depth bands with local radial lanes. Children keep a
 * parent-centered fan; dense sibling fans gain alternating lanes
 * instead of pushing unrelated branches sideways or deep layers out. */
const TAU = 2 * Math.PI;
const positive = a => ((a % TAU) + TAU) % TAU;

export function compactDepthBands(model, nodes, {
  sizes, gap = 12, ringGap = 260, branchAir = 45,
  startAngle = 0, stagger = true, children, badgeKinds = [], maxLanes = 6,
} = {}) {
  const research = new Set(Object.keys(nodes).filter(id => !nodes[id].sat));
  const root = [...research].find(id => nodes[id].depth === 0);
  if (!root) return null;
  const records = [], rows = new Map(), attributes = new Map();
  for (const [id, n] of Object.entries(nodes)) if (n.sat) {
    const list = attributes.get(n.owner) || [];
    list.push((model.get(id) || {}).kind);
    attributes.set(n.owner, list);
  }
  const walk = (id, siblings, rank) => {
    const n = nodes[id], index = records.length;
    const record = { id, n, siblings, rank, cs: [] };
    records.push(record);
    if (n.depth) (rows.get(n.depth) || rows.set(n.depth, []).get(n.depth)).push(index);
    const cs = (children ? children(id) : model.children(id)).filter(c => research.has(c));
    record.cs = cs.map((c, i) => walk(c, cs.length, i));
    return index;
  };
  walk(root, 1, 0);
  if (!rows.size) return null;
  const depth = Math.max(...rows.keys());
  if (!depth) return null;
  const sizeOf = id => sizes?.get(id) || { w: 160, h: 40 };
  const metrics = [null];
  let originalRadius = 0;
  for (let d = 1; d <= depth; d++) {
    const row = rows.get(d) || [];
    const maxW = Math.max(...row.map(i => sizeOf(records[i].id).w));
    const maxH = Math.max(...row.map(i => sizeOf(records[i].id).h));
    let grid = 0, badges = false, fan = 1;
    for (const i of row) {
      const r = records[i], attrs = attributes.get(r.id) || [];
      badges ||= attrs.some(kind => badgeKinds.includes(kind));
      if (attrs.some(kind => !badgeKinds.includes(kind))) grid = Math.max(grid, r.n.grid?.px || 0);
      fan = Math.max(fan, r.siblings);
      originalRadius = Math.max(originalRadius, r.n.r);
    }
    // Literature is a radial badge, not a tangential chip grid. Its
    // hover envelope still counts in the band's radial footprint.
    const half = Math.max(maxW / 2, maxH / 2 + (badges ? 65 : 0)) + 2;
    metrics[d] = { half, step: 2 * half + gap, tangent: maxH / 2 + grid + gap / 2, fan };
  }
  const first = rows.get(1).map(i => records[i].n.r);
  let firstRadius = Math.max((Math.min(...first) + Math.max(...first)) / 2, metrics[1].half + gap + 1);
  const floors = [1], caps = [1];
  for (let d = 1; d <= depth; d++) {
    floors[d] = d === 1 || !stagger || metrics[d].fan < 3 ? 1 : 2;
    caps[d] = d === 1 || !stagger ? 1 : Math.min(maxLanes, metrics[d].fan);
  }
  const rootCount = records[0].cs.length;
  const rootFits = r => rootCount * (2 * Math.atan(metrics[1].tangent / (r - metrics[1].half)) + branchAir / r) < TAU * .98;
  while (!rootFits(firstRadius)) firstRadius *= 1.1;
  const angles = new Float64Array(depth + 1), familyAir = new Float64Array(depth + 1);
  const stride = 2 * maxLanes + 1, contourSize = (depth + 1) * stride;
  for (const r of records) {
    r.left = new Float64Array(contourSize);
    r.right = new Float64Array(contourSize);
  }
  const configure = lanes => {
    for (let i = records.length - 1; i >= 0; i--) {
      const r = records[i], d = r.n.depth;
      r.local = d ? Math.min(lanes[d], r.siblings) : 1;
      r.level = r.rank % r.local;
      r.fineLane = 2 * r.level - (r.local - 1);
      r.key = d * stride + maxLanes + r.fineLane;
      const keys = new Set(d ? [r.key] : []);
      for (const c of r.cs) for (const key of records[c].keys) keys.add(key);
      r.keys = [...keys];
    }
  };
  const separation = (a, b, extra) => {
    let distance = 0;
    for (const k of b.keys) distance = Math.max(distance,
      Math.max(a.right[k - 1], a.right[k], a.right[k + 1]) - b.left[k] +
      (extra ? familyAir[Math.floor(k / stride)] : 0));
    return distance;
  };
  const worldPair = root !== model.rootId() && rootCount === 2;
  const measure = (pitch, lanes) => {
    for (let d = 1; d <= depth; d++) {
      const m = metrics[d], inner = firstRadius + (d - 1) * pitch - (lanes[d] - 1) * m.step / 2;
      if (inner <= m.half) return Infinity;
      angles[d] = 2 * Math.atan(m.tangent / (inner - m.half));
      familyAir[d] = branchAir / inner;
    }
    for (let i = records.length - 1; i >= 0; i--) {
      const r = records[i], d = r.n.depth;
      r.left.fill(Infinity); r.right.fill(-Infinity);
      let last = 0;
      for (let j = 0; j < r.cs.length; j++) {
        const child = records[r.cs[j]];
        // A sibling fan alternates radial lanes. Different lanes may
        // overlap angularly; compare only contours whose radial boxes
        // can touch. This is a tidy-tree merge, not disjoint wedges.
        const shift = j ? Math.max(last + angles[d + 1] /
          Math.min(lanes[d + 1], r.cs.length), separation(r, child, !d)) : 0;
        child.offset = shift; last = shift;
        for (const k of child.keys) {
          r.left[k] = Math.min(r.left[k], child.left[k] + shift);
          r.right[k] = Math.max(r.right[k], child.right[k] + shift);
        }
      }
      const center = r.cs.length ? (records[r.cs[0]].offset + last) / 2 : 0;
      for (const c of r.cs) records[c].offset -= center;
      for (const k of r.keys) { r.left[k] -= center; r.right[k] -= center; }
      if (d) { r.left[r.key] = -angles[d] / 2; r.right[r.key] = angles[d] / 2; }
    }
    if (worldPair) {
      const [a, b] = records[0].cs.map(i => records[i]);
      return 2 * Math.max(separation(a, b, true), separation(b, a, true));
    }
    const r = records[0];
    return Math.max(...r.keys.map(k => r.right[k])) -
      Math.min(...r.keys.map(k => r.left[k])) + familyAir[1];
  };
  const cache = new Map();
  const solve = lanes => {
    const key = lanes.join(',');
    if (cache.has(key)) return cache.get(key);
    configure(lanes);
    let lower = ringGap;
    for (let d = 2; d <= depth; d++) {
      const a = metrics[d - 1], b = metrics[d];
      lower = Math.max(lower, (lanes[d - 1] - 1) * a.step / 2 + a.half +
        (lanes[d] - 1) * b.step / 2 + b.half + ringGap + gap);
    }
    let lo = lower, hi = lower;
    if (measure(hi, lanes) > TAU * .98) {
      while (measure(hi, lanes) > TAU * .98) hi *= 1.5;
      for (let it = 0; it < 36; it++) {
        const mid = (lo + hi) / 2;
        if (measure(mid, lanes) > TAU * .98) lo = mid;
        else hi = mid;
      }
    }
    const result = { lanes: lanes.slice(), pitch: hi,
      radius: firstRadius + (depth - 1) * hi + (lanes[depth] - 1) * metrics[depth].step / 2 };
    cache.set(key, result);
    return result;
  };
  const better = (a, b) => a.radius < b.radius - 1e-5 ||
    (Math.abs(a.radius - b.radius) <= 1e-5 && a.lanes.reduce((s, n) => s + n, 0) < b.lanes.reduce((s, n) => s + n, 0));
  let best = solve(floors);
  for (let ceiling = 2; ceiling <= maxLanes; ceiling++) {
    const lanes = floors.map((n, d) => d ? Math.max(n, Math.min(caps[d], ceiling)) : 1);
    const candidate = solve(lanes);
    if (better(candidate, best)) best = candidate;
  }
  for (let pass = 0; pass < depth * maxLanes; pass++) {
    let next = best;
    for (let d = 2; d <= depth; d++) for (const delta of [-1, 1]) {
      const lanes = best.lanes.slice(); lanes[d] += delta;
      if (lanes[d] < floors[d] || lanes[d] > caps[d]) continue;
      const candidate = solve(lanes);
      if (better(candidate, next)) next = candidate;
    }
    if (next === best) break;
    best = next;
  }
  const { pitch, lanes, radius } = best;
  if (radius >= originalRadius) return null;
  configure(lanes);
  measure(pitch, lanes);
  const bounds = records[0];
  const minimum = Math.min(...bounds.keys.map(k => bounds.left[k]));
  const maximum = Math.max(...bounds.keys.map(k => bounds.right[k]));
  const factor = worldPair ? TAU * .99 / measure(pitch, lanes)
    : (TAU - familyAir[1]) / (maximum - minimum);
  const origin = root !== model.rootId() && rootCount <= 2
    ? Math.PI / 2 : startAngle - minimum * factor + familyAir[1] / 2;
  const proposed = new Array(records.length), bands = [];
  const place = (i, angle) => {
    const r = records[i], d = r.n.depth, cs = r.cs;
    for (let j = 0; j < cs.length; j++) {
      const c = cs[j];
      place(c, !d && worldPair ? Math.PI / 2 + j * Math.PI : angle + records[c].offset * factor);
    }
    const primary = d ? firstRadius + (d - 1) * pitch : 0;
    const localLeft = Math.min(...r.keys.map(k => r.left[k]));
    const localRight = Math.max(...r.keys.map(k => r.right[k]));
    proposed[i] = { a: angle, r: d ? primary + r.fineLane * metrics[d].step / 2 : 0,
      level: r.level, lanes: r.local, layerRadius: primary,
      span: (localRight - localLeft) * factor,
      sector: [angle + localLeft * factor, angle + localRight * factor] };
  };
  place(0, origin);
  proposed.forEach((p, i) => {
    const n = records[i].n;
    p.a = startAngle + positive(p.a - startAngle);
    Object.assign(n, p, { x: p.r * Math.sin(p.a), y: -p.r * Math.cos(p.a) });
  });
  for (let d = 1; d <= depth; d++) {
    const ns = rows.get(d).map(i => nodes[records[i].id]);
    bands.push({ depth: d, r: firstRadius + (d - 1) * pitch,
      inner: Math.min(...ns.map(n => n.r)), outer: Math.max(...ns.map(n => n.r)),
      count: ns.length, stagger: ns.some(n => n.lanes > 1), lanes: Math.max(...ns.map(n => n.lanes)) });
  }
  return { originalRadius, radius, pitch, bands };
}
