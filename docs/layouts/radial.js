/**
 * layouts/radial — Layouter: root in the center, the tree fanned out
 * around it (the "codex" shape). Renderer-independent: returns polar
 * and cartesian coordinates per visible node.
 *
 * Options (all overridable via theme tokens().radial):
 *   leafAlign    "depth"— radius follows tree depth: a node's
 *                direct children always sit on the NEXT layer (its
 *                two stagger sublevels at most) — never further out
 *                "rim"  — every leaf sits on the outer ring (children
 *                can then skip rings; kept for compatibility)
 *   leafSpacing  px of arc per leaf on the outer ring
 *   innerRadius  radius of the first ring (room around the hub)
 *   ringGap      minimum px between two depth rings
 *   branchGap    extra leaf-slots of air between top-level branches
 *   startAngle   radians; 0 = 12 o'clock, clockwise
 *   stagger      when a ring lacks circumference, its nodes alternate
 *                between an inner and an outer level (separated by the
 *                longest measured box + gap), so each needs only half
 *                its width along the ring. "auto": only when the ring
 *                would otherwise force the graph to grow
 *   satKinds     node kinds that are attributes of a research node
 *                (literature): folded, they sit
 *                orthogonal beside it; unfolded, they join the fan
 *   satGap       px placeholder along the ring (renderer measures)
 *   satDrop      px placeholder radial shift (renderer measures)
 *   compact      re-pack inflated depth bands independently, keeping
 *                the first ring fixed and measured boxes separated
 */
import { compactDepthBands } from "./compact.js";

export const DEFAULTS = {
  leafAlign: "rim", leafSpacing: 6, innerRadius: 280, ringGap: 110,
  ringRoom: 46, branchGap: 7.5,
  startAngle: 0, satGap: 70, satDrop: 0,
  satKinds: ["literature"],
  stagger: "auto",   // "auto" | true | false — see below
  chipRows: 4, chipGap: 4,   // attribute chip grid beside a node
  compact: false,          // independently pack inflated depth bands
};

export const Layouter = {
  meta: { name: "radial", kind: "Layouter" },

  /** -> { nodes: {id: {x, y, a, r, depth, leaf, leaves, branch,
   *      arc}}, radius }  (arc: px of ring this node may occupy) */
  /** is this node an ATTRIBUTE of its parent — a satellite that
   *  sits beside it on its ring — rather than a child research node?
   *  Attribute kinds are a config point (DEFAULTS.satKinds): kinds
   *  that document a node instead of continuing the research fan */
  isAttribute(model, id) {
    return DEFAULTS.satKinds.includes((model.get(id) || {}).kind);
  },

  compute(model, state, { visible, options, sizes, gap } = {}) {
    const o = Object.assign({}, DEFAULTS, options);
    // the view roots from the ACTIVE world's hub — the home's
    // own hub is the goal; a graph tab's hub is its opened
    // node, its children fanning as the first ring
    const root = (state && state.viewRoot) || model.rootId();
    const order = state && state.order;   // from the Orderer slot
    // These inventories are invariant throughout the scale fixpoint.
    // Cache within THIS compute only: folds, worlds and sizes may change
    // on the next call, but surveying a ring must not rescan the tree.
    const kidCache = new Map(), attrCache = new Map();
    const kids = (id) => {
      if (!kidCache.has(id)) kidCache.set(id,
        ((order && order.get(id)) || model.children(id))
          .map(c => (typeof c === "string" ? c : c.id))
          .filter(c => !visible || visible.has(c)));
      return kidCache.get(id);
    };

    // attributes (literature…) never join the
    // research fan: a research node's DIRECT attributes become chips
    // beside it. An attribute BUNDLES its contents (the literature
    // node holds the papers) — they are not drawn as separate chips
    const isA = (id) => o.satKinds.includes((model.get(id) || {}).kind);
    const attrsOf = (id) => {
      if (!attrCache.has(id)) attrCache.set(id, kids(id).filter(isA));
      return attrCache.get(id);
    };

    // measured sizes (from the renderer): the ring budgets room for
    // each node's own box AND its chip grid
    const S = (id) => (sizes && sizes.get(id)) || null;
    const g = gap || 14;
    const gridPx = (L) => {             // ring length of a chip grid
      if (!L.length) return { px: 0, rows: 0, cols: 0 };
      const len = Math.max(...L.map(c => (S(c) ? S(c).w : 26)));
      const rows = Math.min(L.length, o.chipRows);
      const cols = Math.ceil(L.length / rows);
      return { px: g + cols * (len + o.chipGap), rows, cols };
    };

    // ============================================================
    // Radial fan, from the get go:
    //   1. root at the center, descendants fan out around it
    //   2. FIXED rings: depth d sits exactly one pitch (ringGap)
    //      beyond depth d-1; all leaves share the rim, one pitch
    //      beyond the deepest container ring
    //   3. sector per subtree = the MAX angular demand of its
    //      contents at any single ring (measured box + chips), so
    //      neighboring sectors are disjoint at EVERY ring — no
    //      overlap is possible by construction
    //   4. STAGGER: when the rim alone lacks circumference, it
    //      splits into two sublevels — alternating run nodes step
    //      one box length outward, and each needs only half the
    //      tangential angle (radial separation clears the rest)
    //   5. leftover angle is shared out equally (every sector
    //      scaled by 2π/used), so nodes spread around the whole
    //      circle instead of clumping in an arc
    // ============================================================
    let out = {}, maxDepth = 0;
    const iR = o.innerRadius, rG = o.ringGap;
    const isLeafN = (id) => !model.hasChildren(id);
    // tangential px a node's run occupies: [chips][box][air]
    const runPx = (id, depth) =>
      gridPx(depth ? attrsOf(id) : []).px + (S(id) ? S(id).h : 40) + g;

    // pre-walk (independent of radii): depths, per-ring run
    // inventories. A RUN node owns a tangential slot on its ring:
    // either a true leaf (no children at all -> the rim) or an
    // attribute-only container (chips + box on its own depth ring)
    const depthOf = {};
    (function walk(id, d) {
      depthOf[id] = d; maxDepth = Math.max(maxDepth, d);
      for (const c of kids(id)) if (!isA(c)) walk(c, d + 1);
    })(root, 0);
    const runPxOf = (id) => runPx(id, depthOf[id]);
    const runsAt = new Map();            // depth -> run ids on that ring
    for (const [id, d] of Object.entries(depthOf)) {
      if (d === 0) continue;
      if (!kids(id).some(c => !isA(c)))
        (runsAt.get(d) || runsAt.set(d, []).get(d)).push(id);
    }
    const cRunsAt = (d) => (runsAt.get(d) || []).filter(id => !isLeafN(id));
    const rimMode = o.leafAlign === "rim";
    // runs on ring d: in depth mode true leaves sit on their own
    // layer's ring and count like any other run
    const ringRunsAt = (d) => rimMode ? cRunsAt(d) : (runsAt.get(d) || []);
    const radialAll = new Map();         // depth -> longest box (px)
    for (const [id, d] of Object.entries(depthOf)) {
      if (d === 0) continue;
      const w = S(id) ? S(id).w : 160;
      radialAll.set(d, Math.max(radialAll.get(d) || 0, w));
    }
    const runMaxCache = new Map(), radialMaxCache = new Map();
    const runMaxAt = (d) => {
      if (!runMaxCache.has(d)) {
        const rs = ringRunsAt(d);
        runMaxCache.set(d, rs.length ? Math.max(...rs.map(runPxOf)) : 0);
      }
      return runMaxCache.get(d);
    };
    const radialMaxAt = (d) => {
      if (!radialMaxCache.has(d)) {
        const rs = ringRunsAt(d);
        radialMaxCache.set(d, rs.length
          ? Math.max(...rs.map(id => S(id) ? S(id).w : 160)) : 0);
      }
      return radialMaxCache.get(d);
    };
    const leaves = Object.keys(depthOf)
      .filter(id => depthOf[id] > 0 && isLeafN(id));
    const leafRun = new Map(leaves.map(id => [id, runPxOf(id)]));
    const runMax = leaves.length
      ? Math.max(...leaves.map(id => leafRun.get(id))) : 0;
    const leafSum = leaves.reduce((t, id) => t + leafRun.get(id), 0);
    const stagDr = leaves.length
      ? Math.max(...leaves.map(id => S(id) ? S(id).w : 160)) + g : 0;
    const wantStagger = o.stagger === true || o.stagger === "auto";

    // RING SURVEY, in two flavors. Both walk the radii chain ring
    // by ring at scale 1 — ring d+1 starts one pitch past ring d's
    // band, plus a sublevel band when ring d staggers (its runs
    // alone overflow its own circumference) — then run the scale
    // fixpoint. The DENSE BASELINE keeps the tuned compact pitch,
    // bit for bit; its scale inflation (research: 2.08) multiplies
    // the pitch, which is where a dense graph's generous layer
    // margins come from. A sparse graph never inflates, so the
    // AIRY flavor reserves the boxes' radial footprints instead:
    // boxes point OUTWARD (the box width is the radial extent — a
    // long name is a deep box), so the pitch guarantees a full
    // ring gap of clear air between the EDGES of adjacent rings,
    // matching the dense look. Airy is used only when the baseline
    // survey comes out sparse (the scale-1 walk fits the circle) —
    // a dense graph never sees it.
    const bandW = new Map();
    for (const [id, d] of Object.entries(depthOf)) {
      if (d === 0) continue;
      const w = S(id) ? S(id).w : 160;
      bandW.set(d, Math.max(bandW.get(d) || 0, w));
    }
    const survey = (airy) => {
      const stagD = new Map();
      const radii = [0, iR];
      for (let d = 1; d <= maxDepth; d++) {
        const rs = ringRunsAt(d);
        const load = rs.reduce((t, id) => t + runPxOf(id), 0) / radii[d];
        if (wantStagger && rs.length > 3 && load > 2 * Math.PI * .98)
          stagD.set(d, true);
        // the next ring starts beyond this ring's boxes (and its
        // stagger sublevel): radial room is measured, never
        // assumed — airy adds the widest boxes of BOTH adjacent
        // rings plus a full ring gap of clear air between edges
        radii[d + 1] = radii[d] + Math.max(rG, radialMaxAt(d) + g,
            airy ? (bandW.get(d) || 160) / 2
              + (bandW.get(d + 1) || 160) / 2 + rG : 0)
          + (stagD.get(d) ? radialMaxAt(d) + g : 0);
      }
      // the rim: one pitch past the deepest band; leaves stagger
      // when they alone overflow it
      const leafStag = wantStagger && rimMode && leaves.length > 3
        && leafSum / radii[maxDepth + 1] > 2 * Math.PI;
      // staggered runs each need half the ring's longest run
      // (proven: a same-level neighbor is two sectors away, so the
      // pair needs runMax and gets exactly 2 x runMax/2)
      const rimNeed = !rimMode ? 0
        : leafStag ? leaves.length * runMax / (4 * Math.PI)
        : leafSum / (2 * Math.PI);
      // ring 1 is an ABSOLUTE clearance from the hub: the scale
      // fixpoint stretches the gaps BETWEEN rings so deep demand
      // never pushes the first layer away from the center. If a
      // project's first fan-out alone overflows the ring, it
      // grows just enough to fit (the scale cannot help it).
      const ring1Need = (ringRunsAt(1) || []).reduce(
        (t, id) => t + runPxOf(id), 0) / (2 * Math.PI * .98);
      const ringAt = (d, sc) => d === 0 ? 0
        : d === 1 ? Math.max(iR, ring1Need)
        : iR + (radii[d] - iR) * sc;
      const rimAt = (sc) => Math.max(ringAt(maxDepth + 1, sc), rimNeed);

      // bottom-up sector spans (radians) at the current scale
      let rimR = 0;
      const spansAt = (sc) => {
        out = {};
        const rim = rimAt(sc);
        const RR = (d, leaf) => (rimMode && leaf) ? rim : ringAt(d, sc);
        const bgPhi = (o.branchGap * o.leafSpacing) / RR(1, false);
        const spanOf = (id, d) => {
          const n = out[id] = { id, depth: d, leaf: isLeafN(id) };
          const cs = kids(id).filter(c => !isA(c));
          let own = d === 0 ? 0 : runPx(id, d) / Math.max(RR(d, n.leaf), 1);
          if (!cs.length && stagD.get(d) && (!rimMode || !n.leaf))
            own = (runMaxAt(d) / 2) / Math.max(RR(d, false), 1);
          if (!cs.length && rimMode && leafStag && n.leaf)
            own = (runMax / 2) / Math.max(rim, 1);
          if (!cs.length) return (n.span = own);
          let sum = 0;
          for (const c of cs) sum += spanOf(c, d + 1);
          if (d === 0) sum += cs.length * bgPhi;
          return (n.span = Math.max(own, sum));
        };
        spanOf(root, 0);
        return out[root].span;
      };

      // scale fixpoint: growing the hub shrinks every ring's
      // angles (pitch stays absolute). Stagger flags are frozen
      // from the scale-1 walk above, so this converges
      // monotonically. sparse: the scale-1 walk already fits the
      // circle — the fixpoint never had to inflate. (The inflated
      // case can overshoot to a hair under 2π, so f alone — which
      // would read 1.000x — is NOT a sparse signal.)
      let scale = 1, total = 0, sparse = false;
      for (let it = 0; it < 24; it++) {
        total = spansAt(scale);
        if (it === 0) sparse = total < 2 * Math.PI;
        rimR = rimAt(scale);
        if (total <= 2 * Math.PI * 1.0001) break;
        scale *= total / (2 * Math.PI) * 1.001;
      }

      // leftover angle goes to the SECTORS, not the branch air.
      // The air between top-level strands keeps its measured
      // share (raw bgPhi); everything else stretches to fill the
      // circle. Scaling the air too would give a sparse graph
      // huge dead quadrants between a few thin strands (the
      // survey's spans are tiny, so f is big — the air must not
      // ride f). Dense graphs sit at the fixpoint either way:
      // there total ≈ 2π, f ≈ 1, and the two formulas agree.
      const RR = (d, leaf) => (rimMode && leaf) ? rimR : ringAt(d, scale);
      const bgPhi = (o.branchGap * o.leafSpacing) / RR(1, false);
      const nB = kids(root).filter(c => !isA(c)).length;
      const f = total > 0 && total < 2 * Math.PI
        ? Math.max((2 * Math.PI - nB * bgPhi)
          / Math.max(total - nB * bgPhi, 1e-9), 1)
        : 1;
      return { radii, stagD, leafStag, ringAt, rimAt,
        scale, total, rimR, RR, bgPhi, nB, f, sparse };
    };
    let geo = survey(false);              // dense baseline first —
    if (geo.sparse) geo = survey(true);   // airy only when sparse
    const { radii, stagD, leafStag, ringAt, rimAt,
      scale, total, rimR, RR, bgPhi, nB, f, sparse } = geo;
    // top-down: place each sector, children centered in it.
    // A staggered layer splits in two: EVERY node on it alternates
    // sublevels (runs halve their sector, containers keep theirs;
    // same-level neighbors are two sectors apart and provably clear)
    let cursor = 0;
    const lvlCt = new Map();
    const place = (id, d, branch) => {
      const n = out[id];
      n.branch = branch;
      const L = d ? attrsOf(id) : [];
      for (const c of L)
        out[c] = { depth: d + 1, branch, sat: true, owner: id, leaf: true };
      n.grid = gridPx(L);
      const cs = kids(id).filter(c => !isA(c));
      const rr = Math.max(RR(d, n.leaf), 1);
      const sector = n.span * f;
      const a0 = cursor;
      if (!cs.length) {                   // run: [chips][box][air]
        const h = S(id) ? S(id).h : 40;
        const run = runPx(id, d) / rr;    // radians it truly needs
        n.run = true;
        n.a = a0 + (sector - run) / 2 + (n.grid.px + h / 2) / rr;
      } else {
        let block = 0;
        for (const c of cs) block += out[c].span * f;
        if (d === 0) block += cs.length * bgPhi;
        // a single-child chain with angular slack ZIGZAGS: the
        // corridor holds more than the chain needs, so the child
        // swings to alternating sides of it and the parent
        // centers on its own sector instead of following — a
        // ladder (every box on one ray) reads as cramped, a
        // staircase reads as spread. Only when the graph is
        // angularly sparse (the survey never inflated its scale
        // — room to spare) — a dense graph keeps the centered
        // rule exactly, there is no slack to swing in
        const slack = sector - block;
        const swing = d > 0 && cs.length === 1 && sparse
          && slack > block * .05
          ? Math.min(slack * .45, block * .6) * (d % 2 ? 1 : -1)
          : 0;
        cursor = a0 + Math.max(0, slack / 2) + swing;
        const at = [];
        for (const c of cs) {
          at.push(place(c, d + 1, d === 0 ? cs.indexOf(c) : branch));
          if (d === 0) cursor += bgPhi;    // place() advances to its
        }                                  // own sector end already
        // box centers on the children (a swung singleton on its
        // own corridor), CLAMPED inside its own sector
        const h = S(id) ? S(id).h : 40;
        const lo = a0 + (n.grid.px + h / 2) / rr;
        const hi = a0 + sector - (h / 2 + g) / rr;
        const mid = swing ? a0 + sector / 2
          : (at[0] + at[at.length - 1]) / 2;
        n.a = Math.min(Math.max(mid, lo), hi);
      }
      const stag = rimMode
        ? (n.leaf ? leafStag : stagD.get(d))
        : stagD.get(d);
      if (stag && d > 0) {                // the layer splits in two
        const k = (rimMode && n.leaf) ? "rim" : d;
        const ct = lvlCt.get(k) || 0;
        lvlCt.set(k, ct + 1);
        n.level = ct % 2;
        n.r = rr + n.level *
          ((rimMode && n.leaf) ? stagDr : radialAll.get(d) + g);
      } else n.level = 0;
      cursor = a0 + sector;
      return n.a;
    };
    place(root, 0, -1);

    // a WORLD's first fan reads like a sentence on one line: a
    // lone strand points EAST — and two strands read LEFT AND
    // RIGHT, the reading line's two ends. The home's own fan
    // keeps its law (the goal's strands distribute by the
    // survey as ever); deeper single-child chains keep their
    // zigzag — this is only the view's one ring, the whole fan
    // read at a glance
    if (state && state.viewRoot) {
      const cs = kids(root).filter(c => !isA(c));
      if (cs.length >= 1 && cs.length <= 2 &&
          cs.every(c => out[c] && out[c].a != null)) {
        // the whole fan turns as one rigid thing: the FIRST
        // strand lands east, and a second — seated a
        // complementary sector away — comes with it onto the
        // west
        const off = Math.PI / 2 - o.startAngle - out[cs[0]].a;
        for (const n of Object.values(out))
          if (!n.sat && n.a != null) n.a += off;
        if (cs.length === 2) {
          // sector weights differ, so the second strand can
          // land a hair off west: its OWN branch takes the one
          // small turn that seats it on the reading line's
          // other end — exactly
          const want = 3 * Math.PI / 2 - o.startAngle;
          let d = want - out[cs[1]].a;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          if (d) {
            out[cs[1]].a += d;
            const walk = id => {
              for (const k of kids(id) || [])
                if (out[k] && !out[k].sat) {
                  out[k].a += d;
                  walk(k);
                }
            };
            walk(cs[1]);
          }
        }
      }
    }

    // pass 2: radii (fixed pitch, sublevels where staggered),
    // absolute angles
    let radius = rimMode
      ? rimR + (leafStag ? stagDr : 0)
      : ringAt(maxDepth, scale)
        + (stagD.get(maxDepth) ? radialAll.get(maxDepth) + g : 0);
    for (const n of Object.values(out)) {
      if (n.sat) continue;
      if (n.r === undefined)
        n.r = n.depth === 0 ? 0
          : (o.leafAlign === "rim" && n.leaf) ? rimR
          : ringAt(n.depth, scale);
      n.a = o.startAngle + (n.a % (2 * Math.PI));
      n.x = n.r * Math.sin(n.a);
      n.y = -n.r * Math.cos(n.a);
    }
    const compact = o.compact && !rimMode && scale > 1.001
      ? compactDepthBands(model, out, { sizes, gap: g, ringGap: rG,
          branchAir: o.branchGap * o.leafSpacing, startAngle: o.startAngle,
          stagger: wantStagger, children: id => kids(id).filter(c => !isA(c)),
          badgeKinds: o.badgeKinds || [] }) : null;
    if (compact) {
      radius = compact.radius;
      stagD.clear();
      for (const band of compact.bands) if (band.stagger) stagD.set(band.depth, true);
    }
    // diagnostics: per-ring angular load vs capacity
    const diag = { scale, total: +(total * f).toFixed(2),
      rimStag: leafStag, rimR: Math.round(rimR),
      stagRings: [...stagD.keys()], rings: [] };
    if (compact) diag.compact = compact;
    {
      const load = new Map();
      for (const d of [...stagD.keys()].length ? stagD.keys() : []) {}
      for (let d = 1; d <= maxDepth; d++) {
        const rs = cRunsAt(d);
        if (!rs.length) continue;
        diag.rings.push({ d, stag: !!stagD.get(d),
          load: +(rs.reduce((t, id) => t + runPxOf(id), 0)
            / Math.max(compact?.bands.find(b => b.depth === d)?.r || ringAt(d, scale), 1)).toFixed(2),
          r: Math.round(compact?.bands.find(b => b.depth === d)?.r || ringAt(d, scale)) });
      }
    }
    // verification guard: adjacent boxes on the same ring (or the
    // same staggered sublevel) must clear — this PROVES it
    let overlaps = 0;
    {
      const byR = new Map();
      for (const n of Object.values(out))
        if (!n.sat && n.r > 0) {
          const k = Math.round(n.r);
          if (!byR.has(k)) byR.set(k, []);
          byR.get(k).push(n);
        }
      for (const ns of byR.values()) {
        if (ns.length < 2) continue;      // a lone node wraps to itself
        ns.sort((x, y) => x.a - y.a);
        for (let i = 0; i < ns.length; i++) {
          const x = ns[i], y = ns[(i + 1) % ns.length];
          let da = (y.a - x.a) % (2 * Math.PI);
          if (da < 0) da += 2 * Math.PI;
          const need = (n) => S(n.id) ? S(n.id).h : 40;
          const clear = da * x.r - (need(x) + need(y)) / 2;
          if (clear < -0.5) overlaps++;
          if (!diag.worst || clear < diag.worst.clear)
            diag.worst = { a: x.id, b: y.id, r: x.r,
              clear: +clear.toFixed(1) };
        }
      }
    }
    // pass 2b: chip placeholders at their owner (the renderer lays
    // out the grid from measured sizes)
    for (const n of Object.values(out)) {
      if (!n.sat) continue;
      const pa = out[n.owner];
      Object.assign(n, { a: pa.a, r: pa.r, x: pa.x, y: pa.y, arc: 0 });
    }
    return { nodes: out, radius, overlaps, diag };
  },
};
