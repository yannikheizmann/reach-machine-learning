/**
 * stylepacks/codex — Renderer: plain SVG, no dependencies.
 * Positions come from the registered Layouter (layouts/radial.js);
 * colors come from the color profile via the Theme. This file only
 * draws: swung tree connectors, faint cross-links, boxed nodes with
 * wrapped labels, and the root hub.
 *
 * INVARIANT: no text ever overflows its node. Every string is
 * measured (real font, canvas measureText) BEFORE the node is
 * sized; nodes grow to fit their content. This holds for any
 * project, any title length.
 */
import { md } from "../../kernel/md.js";
import { fitClamp } from "../../kernel/cardfit.js";
import { quadraticLength, quadraticSlice, quadraticViewport } from "./curves.js";
const esc = (s) => String(s).replace(/[&<>"]/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const f = (v) => v.toFixed(1);
const pol = (a, r) => [r * Math.sin(a), -r * Math.cos(a)];
const attr = (el, key, value) => {
  if (value == null) {
    if (el.hasAttribute(key)) el.removeAttribute(key);
  } else if (el.getAttribute(key) !== String(value)) {
    el.setAttribute(key, value);
  }
};

export const Renderer = {
  meta: { name: "codex/svg", kind: "Renderer" },

  mount(el, ctx) {
    this.ctx = ctx;
    this.el = el;
    this.t = ctx.app.registry.resolve("Theme").tokens();
    this.view = { k: 1, x: 0, y: 0 };
    this._fitR = 0;
    this._home = null;
    // text measurement: the same font the page uses, real metrics
    const cs = getComputedStyle(document.documentElement);
    this.font = cs.getPropertyValue("--font").trim() || "sans-serif";
    this._mctx = document.createElement("canvas").getContext("2d");
    el.insertAdjacentHTML("beforeend",
      `<svg class="codex" width="100%" height="100%"
        style="display:block;position:absolute;inset:0;
               font-family:var(--font);user-select:none"><g></g></svg>`);
    this.svg = el.querySelector("svg.codex");
    this.g = this.svg.firstElementChild;
    this._bindPointer();
    // the explorer's hover speaks here too: a row hovered in
    // the tree rides the very same _hover — the spine, the
    // greying, the card — one hover language on both surfaces
    this._offTree = ctx.bus.on("tree:hover", ({ id }) => this._hover(id));
    // and the pane's connection nodes speak it as well: a
    // block hovered in the connections section drives the same
    // hover — every surface that names a node speaks one
    // language about it
    this._offPane =
      ctx.bus.on("pane:hover", ({ id }) => this._hover(id));
    new ResizeObserver(() => {
      // the pane resizes in flight (the detail panel opening,
      // the rail folding animate the grid). A reader-moved
      // camera is left exactly where the reader put it; one
      // resting at home — or owned by a selection — tracks
      // the pane. Two languages, by what owns the motion:
      //
      // a GLIDE in flight (a fresh selection's ride, a home
      // command) already targets the settled frame — let it
      // land, never retarget it mid-flight; the burst's tail
      // waits for the geometry to rest, then fits once (a
      // no-op when the glide framed the settled canvas).
      //
      // nothing in flight: ride the live geometry DIRECTLY —
      // every event lands the fit on the frame the resize
      // just laid down, no tween at all. A tween here would
      // run its own 460ms curve BESIDE the grid's .3s and the
      // two would fight: the hub's screen path overshoots,
      // then bounces back. Lockstep with the grid's own
      // animation is the one smooth language — and the frame
      // the last event lands is the settled one
      if (!this._laid || !(this._focus || this._atHome())) return;
      if (this._gliding()) {
        clearTimeout(this._fitT);
        const tick = () => {
          this._fitT = null;
          // a fresh home command owns its window: a fit now
          // would drag the camera off the home it just took —
          // wait the window out, then fit (a no-op at home)
          if (this._homeAt &&
              performance.now() - this._homeAt < 800) {
            this._fitT = setTimeout(tick,
              820 - (performance.now() - this._homeAt));
            return;
          }
          if (this._gliding()) {   // still riding: land first
            this._fitT = setTimeout(tick, 120);
            return;
          }
          this.fit();
        };
        this._fitT = setTimeout(tick, 300);
        return;
      }
      this._track = true;
      try { this.fit(); } finally { this._track = false; }
    }).observe(el);
  },

  /** measured width of `text` at `size` px (weight + family as
   *  drawn — the no-overflow rule needs the real metrics) */
  mw(text, size, weight = "", family) {
    const font = `${weight ? weight + " " : ""}${size}px ${family || this.font}`;
    this._widths ||= new Map();
    let widths = this._widths.get(font);
    if (!widths) this._widths.set(font, widths = new Map());
    if (!widths.has(text)) {
      this._mctx.font = font;
      widths.set(text, this._mctx.measureText(text).width);
    }
    return widths.get(text);
  },

  /** greedy wrap by MEASURED width; overlong words are split.
   *  Returns lines that each fit maxW. */
  wrap(text, maxW, size, weight = "", family) {
    const out = [];
    for (const word of String(text).split(/\s+/)) {
      const last = out[out.length - 1];
      if (last !== undefined &&
          this.mw(last + " " + word, size, weight, family) <= maxW)
        out[out.length - 1] = last + " " + word;
      else {
        let w = word;
        while (this.mw(w, size, weight, family) > maxW) {   // unbreakable
          const room = Math.max(1, Math.floor(w.length * .8));  // grow node
          out.push(w.slice(0, room)); w = w.slice(room);
        }
        if (w) out.push(w);
      }
    }
    return out.length ? out : [""];
  },

  /** chip size of an attribute: circles are round */
  _chip(m, id) {
    const t = this.t, sh = t.nodeStyle(m, id).shape;
    return sh === "circle"
      ? { w: t.chip.thick + 2, h: t.chip.thick + 2 }
      : { w: t.chip.len, h: t.chip.thick };
  },

  /** legend: one row per kind actually in view */
  _legend(inView) {
    const t = this.t, P = t.profile;
    const sw = (body) =>
      `<svg width="30" height="18" viewBox="-15 -9 30 18">${body}</svg>`;
    const shape = (ns, w, h) => {
      const rx = ns.shape === "square" ? 0
        : ns.shape === "rect" ? t.box.radius : h / 2;
      return `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}"
        rx="${rx}" fill="${ns.kc.fill}"/>`;
    };
    const kinds = [...inView.kind.values()].map(ns => {
      if (ns.kc.label === "research") {   // strands: the defined ramp
        const R = t.profile.family.ramp;
        return `<li>${sw(`<defs><linearGradient id="fgrad" x1="0" y1="0"
          x2="1" y2="0">${R.map((c, i) =>
          `<stop offset="${+(i / (R.length - 1)).toFixed(3)}"
            stop-color="${c}"/>`).join("")}</linearGradient></defs>
          <rect x="-13" y="-9" width="26" height="18" rx="3"
          fill="url(#fgrad)"/>`)}research strands</li>`;
      }
      const round = ns.shape === "circle";
      return `<li>${sw(shape(ns, round ? 13 : 24, 13))}${esc(ns.kc.label)}</li>`;
    });
    // the legend shows kinds only
    return `<section><h4>Kind</h4><ul>${kinds.join("")}</ul></section>`;
  },

  supportsLayout() { return false; },   // positions: Layouter slot
  managesLayout: true,                 // update measures before placing
  applyPositions() {},
  runLayout() { this._geometry = null; this._widths = null; },

  update(state, { visible }) {
    const m = state.model, t = this.t;
    this._frame = this.el.getBoundingClientRect();
    // the ACTIVE world's hub — the home's own is the goal; a
    // graph tab's hub is its opened node, wearing the reach
    // mark above its own title
    const hubId = state.viewRoot || m.rootId();
    const previous = this._geometry;
    const reuse = previous && previous.model === m && previous.theme === t &&
      previous.order === state.order && previous.hub === hubId &&
      previous.visible.size === visible.size &&
      [...visible].every(id => previous.visible.has(id));
    // pre-measure every visible box: the layout must budget ring
    // room for each node AND its attribute satellites, so it needs
    // real sizes before placing anything (same metrics as pass 1)
    if (!reuse) {
      const sizes = new Map();
      const depth = new Map([[hubId, 0]]);
      const stack = [hubId];
      while (stack.length) {
        const cur = stack.pop();
        for (const c of m.children(cur))
          if (!depth.has(c)) { depth.set(c, depth.get(cur) + 1); stack.push(c); }
      }
      const lay = this.ctx.app.registry.resolve("Layouter");
      for (const id of visible) {
        const n = m.get(id);
        if (!n || id === hubId) continue;
        if (lay.isAttribute(m, id)) {
          sizes.set(id, this._chip(m, id));
          continue;
        }
        const folded = m.hasChildren(id) &&
          !m.children(id).some(c => visible.has(c));
        const d = depth.get(id) || 2;
        const size = d === 1 ? t.label.branch : d === 2 ? t.label.mid
          : t.label.size;
        const fw = d === 1 ? [t.label.branchFont, t.label.branchWeight]
          : [t.label.deepFont, t.label.deepWeight];
        const lines = this.wrap(n.title + (folded ? " +" : ""),
          d === 1 ? t.label.branchWidth : t.box.maxWidth,
          size, fw[1], fw[0]);
        const lw = Math.max(...lines.map(l => this.mw(l, size, fw[1], fw[0])));
        sizes.set(id, { w: lw + 2 * t.box.padX,
          h: lines.length * size * t.box.lineGap + 2 * t.box.padY });
      }
      this.layout = this.ctx.app.registry.resolve("Layouter")
        .compute(m, state, { visible, options: t.radial, sizes, gap: t.label.gap });
    }
    const P = this.layout.nodes;
    // strand tint: every research node carries its FAMILY's hue,
    // from the defined interval — pink -> lavender -> periwinkle
    // -> teal — covered in full at ANY family count, in the
    // orderer's arrangement (theta = (rank + 1/2)/n), so related
    // strands get neighboring colors. With enough strands the
    // ramp is FOLDED over the circle, t = 1 - |1 - 2*theta|:
    // adjacent strands stay color-close anywhere on the circle
    // (no seam), and the stretch lands the outermost families
    // on the very ends — eight strands walk the whole interval
    // out and back (the research graph rides this branch, its
    // colors unchanged from the original system). With few
    // strands the fold collapses onto the two ends and skips
    // the middle (four strands wear only pink and teal) — so
    // there the interval walks the DIAMETRIC way instead: end
    // strands opposite each other on the circle, each side
    // filling the middle toward the end it sits heuristically
    // nearer (see below). Deeper nodes inherit their family's
    // tint; attributes keep their kind colors (fill = kind
    // stays true for chips).
    const famTint = reuse ? previous.famTint : new Map();
    if (!reuse) {
      // the strands are the VIEW's first ring: at home the
      // goal's children, in a world the hub's — every world
      // distributes its own children over the whole color
      // interval again, and its hub wears the common ink (the
      // center node's own face), never a strand color
      const root = hubId;
      const fams = (state.order && state.order.get(root))
        || m.children(root);
      const famText = t.familyText;
      const n = fams.length;
      const fold = n >= 8;
      // centered families only reach u in [1/n, 1 - 1/n] of the
      // ramp; stretch so the outermost families land on the very
      // purple and the very blue end of the range
      const span = n > 2 ? n / (n - 2) : 1;
      // few strands: the diametric walk. The strand at rank 0
      // and its diametric opposite (rank mid = floor(n/2)) sit
      // on the interval's two ends — exact opposites, never
      // adjacent; each side walks the interval between them in
      // (mid+1)-ths, the strand heuristically closer to an end
      // taking the position nearer it, and every opposing pair
      // landing on u and 1-u. Four strands hit the four ramp
      // anchors exactly: pink, lavender, teal, periwinkle.
      const mid = Math.floor(n / 2);
      fams.forEach((fid, r) => {
        const th = (r + .5) / n;
        let fill;
        if (fold) {
          fill = t.familyColor(
            Math.max(0, Math.min(1,
              .5 + ((1 - Math.abs(1 - 2 * th)) - .5) * span)), th);
        } else {
          const u = r === 0 ? 0
            : r === mid ? 1
            : r < mid ? r / (mid + 1)
            : 1 - (n - r) / (mid + 1);
          fill = t.familyColor(u);
        }
        famTint.set(fid, {
          fill, text: famText(fill),
          label: t.kindColor("direction").label,
        });
      });
      for (const id of Object.keys(P)) {
        const q = P[id];
        if (!q || q.sat || !q.depth) continue;
        let cur = id, d = q.depth;
        while (d > 1) {
          cur = m.parent(cur);
          if (!cur) break;
          d = (P[cur] && P[cur].depth) || 0;
        }
        if (d === 1 && famTint.has(cur)) famTint.set(id, famTint.get(cur));
      }
      // the hub itself carries NO strand here: it is this
      // graph's root, not a member of any family. Every
      // surface gives the root its own voice — the canvas's
      // bare ink stack, the pane's ink-mixed rows, the tree's
      // root-colored dot — never the research kind blue, never
      // the strand it wore inside another graph
    }
    // the panel reads it to draw every connection in the very
    // color its node wears here — one source of truth
    state.famTint = famTint;
    // selection emphasis: the LIT SPINE — the chosen node, its
    // whole path up to the root, and its subtree down to the
    // leaves — keeps its colors while everything else greys out
    // to a ghost of itself (the same language the deep rings
    // speak). A satellite rides its owner: lit owner, lit chip.
    // And a literature bundle stands FOR its owner: the canvas
    // reads its selection as the research node's — same spine,
    // same emphasis ring, same turn, same camera.
    // BUT while a live search owns the stage, the selection's
    // paint is SILENT — no chain, no rim, no turn, no lifted
    // badges, no baked arcs: the query is the canvas's ONE
    // language, and a pick under it connects the pane without
    // painting a word. The connection speaks again the moment
    // the search dies. A search with no hits is no stage at
    // all — there the chain speaks as ever
    const sStage = state.search && state.search.hits &&
      state.search.hits.size;
    const selN = sStage ? null : this._litOwner(state.selection);
    const DIM = .15;
    const lit = new Set();
    // the surfaced CROSS-REFERENCES: their nodes light with the
    // selection — box, badges, label — but never their tree
    // edges. The reference is the ARC's statement; a lit path to
    // the far node's parent would claim a lineage it does not have
    const xlit = new Set();
    if (selN) {
      lit.add(selN);
      for (const id of m.subtree(selN)) lit.add(id);
      for (const a of m.ancestors(selN)) lit.add(a);
      // the chain runs to the VIEW's root as much as the
      // model's — the hub anchors any stage, its own paint,
      // never dim, in every world alike
      lit.add(m.rootId());
      lit.add(hubId);
      for (const e of m.incident(selN, { tree: false })) {
        if (e.from === selN) xlit.add(e.to);
        else if (e.to === selN) xlit.add(e.from);
      }
      for (const id of lit) xlit.delete(id);   // the spine wins
    }
    // the lit stage carries TWO languages, and each declares
    // what it lights. The CHAIN — the selection's spine —
    // lights node and edge alike: the edge is the chain's own
    // claim of lineage. The QUERY — a search's hits — lights
    // its NODES alone: a hit is where a word landed, never a
    // lineage, so the ring tells it and the edge into it
    // stays a ghost. Two sets, two dimmers — a language states
    // its reach instead of borrowing the chain's paint
    const sHits = (state.search && state.search.hits) || null;
    const sCur = state.search && state.search.cur;
    const chain = lit;
    const query = sHits;
    const staged = chain.size || (query && query.size);
    const dimOf = (id) => {
      if (!staged) return 1;             // no stage at all: no dim
      if (chain.has(id) || (query && query.has(id))) return 1;
      const p = P[id];
      if (p && p.sat && p.owner != null &&
          (chain.has(p.owner) ||
            (query && query.has(p.owner)))) return 1;
      return DIM;
    };
    // the edge speaks the CHAIN alone — never the query
    const edgeOf = (id) => {
      if (!staged) return 1;
      if (chain.has(id)) return 1;
      const p = P[id];
      if (p && p.sat && p.owner != null && chain.has(p.owner)) return 1;
      return DIM;
    };
    // a node's own strength: the spine OR a surfaced reference —
    // its tree edge takes dimOf alone, so a referenced node
    // lights while the path into it stays a ghost
    const dimNodeOf = (id) => {
      if (dimOf(id) === 1) return 1;
      if (xlit.has(id)) return 1;
      const p = P[id];
      if (p && p.sat && p.owner != null && xlit.has(p.owner)) return 1;
      return DIM;
    };
    // no depth fade: the camera is the reader's, every ring is
    // theirs to roam, so all of them wear full strength. The
    // hover spine keeps its live dim
    const opStr = (id, dimF = dimOf) => {
      const d = dimF(id);
      return d < 1 ? ` opacity="${+d.toFixed(3)}"` : "";
    };
    // the hover spine works LIVE, without a redraw: every drawn
    // element carries both of its possible strengths — the
    // full lit-spine one and the off-spine ghost — so a pointer
    // pass can flip them while the baked (selection) opacities
    // sleep underneath, untouched, and clear back to them
    const fullOf = (id) => 1;
    const ghostOf = (id) => +DIM.toFixed(3);
    if (reuse) {
      this._paintStage({ selN, sHits, sCur, dimNodeOf, edgeOf, dimOf });
      return;
    }
    this.extentAt = {};

    // ---- the hub first: its radius feeds the fit and the trunks ----
    const hub = this._hub(m, P, selN, hubId);
    this.hubR = hub.r;
    const cross = [], tree = [], boxes = [];
    this.extent = hub.r + t.label.gap;

    // ---- pass 1: measure every node; boxes grow to fit the text ----
    const dims = new Map();
    const sats = [];             // attributes: placed as a group (pass 1b)
    for (const [id, p] of Object.entries(P)) {
      if (p.depth === 0) continue;
      const n = m.get(id);
      const folded = m.hasChildren(id) &&
        !m.children(id).some(c => visible.has(c));
      const sel = selN === id;
      const size = p.depth === 1 ? t.label.branch
        : p.depth === 2 ? t.label.mid : t.label.size;
      const maxW = p.depth === 1 ? t.label.branchWidth : t.box.maxWidth;
      const kc = t.kindColor(n.kind);   // colors live in the profile
      const fw = p.depth === 1
        ? [t.label.branchFont, t.label.branchWeight]
        : [t.label.deepFont, t.label.deepWeight];
      let lines = this.wrap(n.title + (folded ? " +" : ""),
        maxW, size, fw[1], fw[0]);
      if (lines.length > t.box.maxLines) {          // cut with "…", then
        lines = lines.slice(0, t.box.maxLines);      // re-fit the last line
        let last = lines[lines.length - 1];
        while (last.length > 1 &&
               this.mw(last + "…", size, fw[1], fw[0]) > maxW)
          last = last.slice(0, -1);
        lines[lines.length - 1] = last + "…";
      }
      const lw = Math.max(...lines.map(l => this.mw(l, size, fw[1], fw[0])));
      const w = lw + 2 * t.box.padX;                // radial length
      const h = lines.length * size * t.box.lineGap + 2 * t.box.padY;
      // attributes are placed as a GROUP after this loop: the group
      // is centered on the parent's angle, which needs every
      // attribute's measured length before the first can be placed
      if (p.sat) {
        const cz = this._chip(m, id);
        sats.push({ id, p, n, w: cz.w, h: cz.h,
          lines: [], sel, kc, size, chip: true });
        continue;
      }
      // never render text upside down: readings flip at the vertical
      let deg = p.a * 180 / Math.PI - 90;
      while (deg > 180) deg -= 360;
      while (deg < -180) deg += 360;
      if (deg > 90) deg -= 180;
      if (deg < -90) deg += 180;
      this.extent = Math.max(this.extent,
        p.r + w / 2 + t.label.gap,
        Math.hypot(Math.abs(p.x) + h / 2, Math.abs(p.y) + h / 2) + 6);
      this.extentAt[p.depth] = Math.max(this.extentAt[p.depth] || 0,
        p.r + w / 2 + t.label.gap);
      dims.set(id, { n, p, lines, w, h, deg, sel, kc, size });
    }

    // ---- pass 1b: the attribute layer is the node's own ring. The
    // radial direction is research layer to research layer; the
    // direction into a node's attributes runs AROUND the ring.
    // Each attribute is orthogonal (reads along the ring) and sits
    // CENTERED NEXT TO its node — same radius, a measured gap along
    // the ring from its side; further attributes continue down the
    // ring beside it. All measured ----
    {
      // chip grid beside the owner: rows centered on the owner's
      // radius, columns running counterclockwise from its side
      const byOwner = new Map();
      for (const s of sats) {
        const q = s.p.owner;
        if (!byOwner.has(q)) byOwner.set(q, []);
        byOwner.get(q).push(s);
      }
      const g = t.label.gap, cg = t.radial.chipGap ?? 4;
      for (const [pid, group] of byOwner) {
        const pa = P[pid], pd = dims.get(pid);
        const ha = pd ? pd.h : 24;
        // literature rides its owner: a badge DOT at the node's
        // top edge, in the node's own reading frame — a
        // superscript, no edge. (Other attribute kinds keep
        // the ring grid until they migrate the same way.) The
        // badge's P is only the camera's anchor — the dot itself
        // is drawn inside the owner's group
        let grid = group;
        if (pd && group.some(s => s.n.kind === "literature")) {
          const badges = group.filter(s => s.n.kind === "literature");
          pd.badges = badges;
          grid = group.filter(s => s.n.kind !== "literature");
          // the top edge in the reading frame: outward for nodes
          // that read upright, inward for flipped ones
          let raw = pa.a * 180 / Math.PI - 90;
          while (raw > 180) raw -= 360;
          while (raw < -180) raw += 360;
          const out = Math.abs(raw) <= 90 ? 1 : -1;
          for (const s of badges) {
            const p = s.p;
            p.r = pa.r + out * (ha / 2 + 18);
            p.a = pa.a;
            p.x = p.r * Math.sin(p.a);
            p.y = -p.r * Math.cos(p.a);
          }
          if (out > 0) this.extent = Math.max(this.extent,
            pa.r + ha / 2 + 34);
        }
        const rows = pa.grid ? pa.grid.rows : 1;
        grid.forEach((s, i) => {
          const p = s.p;
          const col = Math.floor(i / rows), row = i % rows;
          const off = ha / 2 + g + col * (s.w + cg) + s.w / 2;
          p.a = pa.a - off / Math.max(pa.r, 200);
          p.r = pa.r + (row - (rows - 1) / 2) * (s.h + cg);
          p.x = p.r * Math.sin(p.a);
          p.y = -p.r * Math.cos(p.a);
          let deg = p.a * 180 / Math.PI;             // orthogonal
          while (deg > 180) deg -= 360;
          while (deg < -180) deg += 360;
          if (deg > 90) deg -= 180;
          if (deg < -90) deg += 180;
          this.extent = Math.max(this.extent, p.r + s.h / 2 + g);
          this.extentAt[pa.depth] = Math.max(this.extentAt[pa.depth] || 0,
            p.r + s.h / 2 + g);
          dims.set(s.id, { n: s.n, p, lines: s.lines, w: s.w, h: s.h,
            deg, sel: s.sel, kc: s.kc, size: s.size, chip: true });
        });
      }
    }

    // ---- the selection turn: the whole graph rotates about the
    // hub — clockwise or counter-clockwise, whichever way is
    // CLOSER — until the chosen node sits exactly on the
    // horizontal through the hub, on its EAST end: the root to
    // the node's LEFT. The hub's own stack counter-rotates so
    // the root stays upright.
    // The turn is STICKY: a deselect (or selecting the hub)
    // keeps it. Unwinding it would spin the whole picture under
    // the reader the moment a pane closes — the orientation is
    // part of the view, and only the double-click home (the one
    // explicit home command) resets it
    {
      const sp = selN && P[selN];
      // the hub itself never turns: it IS the pivot — a
      // rotation about the hub cannot bring the hub onto the
      // axis. (The layout still assigns the root a polar
      // angle — the mid-angle of its children's sector, for
      // its box math — and turning by that would spin the
      // ring arbitrarily.)
      if (sp && sp.a != null && sp.depth !== 0) {
        const norm = (x) => { while (x <= -Math.PI) x += 2 * Math.PI;
          while (x > Math.PI) x -= 2 * Math.PI; return x; };
        this.rot = norm(Math.PI / 2 - sp.a);
      }
    }

    // ---- pass 2: edges attach tip-to-tip: they leave the parent's
    // outer end and arrive at the child's inner end; each node sits
    // at the end of its path ----
    for (const e of m.edges()) {
      const a = P[e.from], b = P[e.to];
      if (!a || !b) continue;
      if (e.type === "contains") {
        const da = dims.get(e.from), db = dims.get(e.to);
        if (b.sat && a.sat) continue;   // inside a chip grid
        if (b.sat && m.get(e.to).kind === "literature")
          continue;   // a literature badge rides its owner — no edge
        if (b.sat) {
          // attribute link: leaves the node's very CENTER and runs
          // AROUND the ring into the attribute's near tip — a
          // ring-hugging sigmoid, tangential at both ends
          const ta = [Math.cos(a.a), Math.sin(a.a)];
          const tb = [Math.cos(b.a), Math.sin(b.a)];
          const L = db ? db.w : 120;
          // which side of the node the attribute sits on
          let d = (b.a - a.a) % (2 * Math.PI);
          if (d > Math.PI) d -= 2 * Math.PI;
          if (d < -Math.PI) d += 2 * Math.PI;
          const sg = d < 0 ? -1 : 1;
          const arm = t.link.minSwing;
          const p0 = [a.x, a.y];
          const c0 = [p0[0] + ta[0] * sg * arm, p0[1] + ta[1] * sg * arm];
          const p1 = [b.x - tb[0] * sg * (L / 2 + 2),
                      b.y - tb[1] * sg * (L / 2 + 2)];
          const c1 = [p1[0] - tb[0] * sg * arm, p1[1] - tb[1] * sg * arm];
          tree.push(`<path d="M${f(p0[0])},${f(p0[1])}C${f(c0[0])},${f(c0[1])} ` +
            `${f(c1[0])},${f(c1[1])} ${f(p1[0])},${f(p1[1])}"` +
            ` stroke="${t.link.color}" data-to="${esc(e.to)}"` +
            ` data-full="${fullOf(e.to)}" data-ghost="${ghostOf(e.to)}"` +
            `${opStr(e.to)}/>`);
          continue;
        }
        // trunks leave the hub rim at a twisted angle (a swirl);
        // every other link — satellites included — leaves its
        // parent's outer tip, then swings into the child's inner tip.
        // The link wears the family STRAND TINT of the subtree it
        // feeds — the same hue those nodes carry on the graph
        const tint = famTint.get(e.to);
        const aOut = a.r ? a.r + (da ? da.w : 0) / 2 : hub.r;
        const bIn = b.r - (db ? db.w : 0) / 2;
        const a0 = a.r ? a.a : b.a - t.link.twist;
        const p0 = pol(a0, aOut);
        const p1 = pol(b.a, bIn);
        let dA = b.a - a0;
        while (dA > Math.PI) dA -= 2 * Math.PI;
        while (dA < -Math.PI) dA += 2 * Math.PI;
        let c0, c1;
        if (bIn - aOut < t.link.minSwing && Math.abs(dA) > .2) {
          // degenerate hop: a wide parent's outer edge already
          // reaches past its child's inner edge, and the child is
          // flung wide — no radial gap, all swing. The long radial
          // arms would fold the link back through the parent, a
          // kink. Instead: a short straight stub out of the
          // parent, one swing across, and a short straight entry
          // into the child along the line of approach — in the
          // extreme the swing bends back behind its own start
          const stub = t.link.minSwing;
          c0 = pol(a0, aOut + stub);
          const dx = p1[0] - c0[0], dy = p1[1] - c0[1];
          const dl = Math.hypot(dx, dy) || 1;
          c1 = [p1[0] - dx / dl * stub, p1[1] - dy / dl * stub];
        } else {
          // sigmoid: radial control arms at both ends; short hops
          // (satellites) keep a visible minimum bend. Nearly
          // radial degenerate hops (dense graphs) land here too —
          // the bulge reads as a straight link
          const sw = Math.max((bIn - aOut) * t.link.swing, t.link.minSwing);
          c0 = pol(a0, aOut + sw);
          c1 = pol(b.a, bIn - sw);
        }
        tree.push(`<path d="M${f(p0[0])},${f(p0[1])}C${f(c0[0])},${f(c0[1])} ` +
          `${f(c1[0])},${f(c1[1])} ${f(p1[0])},${f(p1[1])}"` +
          ` stroke="${tint ? tint.fill : t.link.color}" data-to="${esc(e.to)}"` +
          ` data-full="${fullOf(e.to)}" data-ghost="${ghostOf(e.to)}"` +
          `${opStr(e.to, edgeOf)}/>`);
      } else {
        const q = 1 - t.link.crossPull;
        // cross arcs SLEEP HIDDEN — the resting picture stays
        // clean; the dotted web never smears it. They surface on
        // demand: baked here for the SELECTION (the arcs of the
        // chosen node, its referenced nodes kept lit), and live
        // for the hover in _hover. Never a ghost: an arc is
        // either shown or simply not there
        const inSel = selN && (e.from === selN || e.to === selN);
        cross.push(`<g data-a="${esc(e.from)}" data-b="${esc(e.to)}"` +
          ` data-full="1" data-ghost="0"${inSel ? "" : ` opacity="0"`}>` +
          `<path d="M${f(a.x)},${f(a.y)}Q` +
          `${f((a.x + b.x) / 2 * q)},${f((a.y + b.y) / 2 * q)} ` +
          `${f(b.x)},${f(b.y)}"/></g>`);
      }
    }

    // ---- pass 3: draw the boxes at the ends of their paths ----
    // fill = kind, shape = kind
    const inView = { kind: new Map() };
    const theta = (this.rot || 0) * 180 / Math.PI;   // the turn, degrees
    const labs = [];   // label writer's source: base angle + spot of
    //                    every box, so the turn's flip can be
    //                    replayed per frame while the graph glides
    for (const pd of dims.values()) {
      const { n, p, lines, w, h, deg, sel, size } = pd;
      const ns = t.nodeStyle(m, n.id);
      const kc = famTint.get(n.id) || ns.kc;
      inView.kind.set(kc.label, ns);
      // the graph has TURNED for the selection — a node whose
      // label would go past the vertical on screen flips around:
      // the box is symmetric, so it keeps its exact footprint
      // (the strands still meet it), and the text reads upright
      let rdeg = deg;
      for (let a = deg + theta; a > 90; a -= 180) rdeg -= 180;
      for (let a = deg + theta; a <= -90; a += 180) rdeg += 180;
      const lh = size * t.box.lineGap;
      const y0 = -(lines.length - 1) / 2 * lh;
      const rx = ns.shape === "square" ? 0
        : ns.shape === "rect" ? t.box.radius : h / 2;
      const op = opStr(n.id, dimNodeOf);
      labs.push({ id: n.id, x: p.x, y: p.y, deg });
      // the owner's literature badges ride inside its group, at
      // the top edge of its reading frame: the dot scales about
      // its own center (transform-origin), so the lift and grow
      // the pointer pass toggles stay purely visual
      const badges = (pd.badges || []).map(s => {
        const ns2 = t.nodeStyle(m, s.id);
        inView.kind.set(ns2.kc.label, ns2);
        // the lift survives selection: the selected node's badges
        // (or the selected badge itself) stay presented as long
        // as the selection lasts — baked, not a hover fling
        const lifted = sel || selN === s.id;
        return `<g data-id="${esc(s.id)}"` +
          ` class="badge${dimNodeOf(s.id) < 1 ? " dim" : ""}${lifted ? " lift" : ""}">` +
          // no <title> child: the native grey tooltip is banned
          // app-wide — the badge's own lift speaks for it
          `<g transform="translate(0,${f(-h / 2)})">` +
          // the stem: an invisible corridor from the node's crown
          // up into the halo's underside — the pointer never
          // falls into dead air moving between the node and its
          // lifted badge; the whole corridor reads as the badge
          `<rect class="badge-stem" x="-9.5" y="-21" width="19" height="21"/>` +
          `<g class="badge-dot">` +
          // the bar: a soft chrome halo around the lifted dot —
          // the strip the traffic lights sit on. Sized in the
          // dot's own units (it rides the grow scale); widens
          // when further kinds join as dots. It is the badge's
          // own hit envelope — hover and click land on the dot
          // through it
          `<rect class="badge-bar" x="-9.5" y="-9.5" width="19" height="19" rx="9.5"/>` +
          `<circle r="${f(t.chip.thick / 2 + 1)}" fill="${ns2.kc.fill}"/>` +
          `</g></g></g>`;
      }).join("");
      boxes.push(`<g data-id="${esc(n.id)}"` +
        ` data-full="${fullOf(n.id)}" data-ghost="${ghostOf(n.id)}"` +
        `${dimNodeOf(n.id) < 1
          ? ' class="dim"' : ""}
        transform="translate(${f(p.x)},${f(p.y)}) rotate(${f(rdeg)})"${op}>
        ${"" /* no <title> child: the native grey tooltip is
               banned app-wide — the hover card speaks instead */}
        ${sHits && sHits.has(n.id)
          ? `<rect class="hit-ring${sCur === n.id ? " cur" : ""}"
              x="${f(-w / 2 - 5)}" y="${f(-h / 2 - 5)}"
              width="${f(w + 10)}" height="${f(h + 10)}"
              rx="${f(rx + 5)}"/>` : ""}
        <rect x="${f(-w / 2)}" y="${f(-h / 2)}" width="${f(w)}" height="${f(h)}"
          rx="${f(rx)}" fill="${kc.fill}"${sel
          ? ` stroke="${kc.text}" stroke-width="2.6"` : ""}/>
        <text text-anchor="middle" fill="${kc.text}"
          font-weight="${f(p.depth === 1 ? t.label.branchWeight
            : t.label.deepWeight)}"
          font-family="${esc(p.depth === 1
            ? t.label.branchFont : t.label.deepFont)}"
          font-size="${f(size)}">${lines.map((l, i) =>
          `<tspan x="0" y="${f(y0 + i * lh + size * .35)}">${esc(l)}</tspan>`
        ).join("")}</text>${badges}</g>`);
    }
    // the legend is the codex-legend sidebar widget — the
    // renderer owns its content because it knows what is in view
    const leg = this.ctx.app.registry.widgets()
      .find(w => w.meta && w.meta.name === "codex-legend");
    leg?.setContent(this._legend(inView));

    // Resolve the camera while the old/empty SVG is still in place.
    // Reading the container after inserting a large unculled drawing
    // makes WebKit lay out the entire offscreen corpus before first paint.
    this.fit();
    this.g.innerHTML =
      `<g fill="none" pointer-events="none" stroke="${t.link.crossColor}"
        stroke-width="${t.link.crossWidth}"
        stroke-dasharray="${t.link.crossDash}"
        stroke-linecap="round"
        opacity="${t.link.crossOpacity}">${cross.join("")}</g>
       <g fill="none" pointer-events="none" stroke-width="${t.link.width}"
        opacity="${t.link.opacity}">${tree.join("")}</g>
       <g style="cursor:pointer">${boxes.join("")}</g>
       <g data-hub transform="rotate(${f(-(this.rot || 0) * 180 / Math.PI)})">${hub.svg}</g>`;

    // resolve the label writer's element refs (only now, after
    // innerHTML) — the turn's per-frame flip needs each box's
    // <g> at hand, and the hub's counter-rotation group too
    {
      const byId = new Map();
      for (const el of this.g.querySelectorAll("g[data-id]"))
        byId.set(el.getAttribute("data-id"), el);
      this._labs = labs.map(L => ({ ...L, el: byId.get(L.id) }));
      this._labelsR = null;
      this._hubG = this.g.querySelector("[data-hub]");
      this._nodeEls = [...byId].map(([id, el]) => ({
        id, el, badge: el.classList.contains("badge"),
        box: dims.has(id) ? el.querySelector(":scope > rect:not(.hit-ring)") : null,
        ring: dims.has(id) ? el.querySelector(":scope > .hit-ring") : null,
        dims: dims.get(id),
      }));
      this._treeEls = [...this.g.querySelectorAll("path[data-to]")];
      this._crossEls = [...this.g.querySelectorAll("g[data-a]")];
      this._badgeEls = this._nodeEls.filter(n => n.badge);
      this._cullNodes = this._nodeEls.filter(n => n.dims).map(n => {
        const d = n.dims;
        const radius = Math.max(Math.hypot(d.w, d.h) / 2, d.h / 2 + 65) + 8;
        return { el: n.el, bounds: [d.p.x - radius, d.p.y - radius,
          d.p.x + radius, d.p.y + radius] };
      });
      this._cullNodes.push({ el: this._hubG,
        bounds: [-this.hubR, -this.hubR, this.hubR, this.hubR] });
      const boundsOf = el => {
        const path = el.hasAttribute("data-a") ? el.firstElementChild : el;
        const numbers = path.getAttribute("d").match(/-?\d+(?:\.\d+)?/g).map(Number);
        if (el.hasAttribute("data-a")) el._curve = numbers;
        const xs = [], ys = [];
        for (let i = 0; i < numbers.length; i += 2) {
          xs.push(numbers[i]); ys.push(numbers[i + 1]);
        }
        // A Bezier curve stays within its control-point hull.
        return [Math.min(...xs) - 4, Math.min(...ys) - 4,
          Math.max(...xs) + 4, Math.max(...ys) + 4];
      };
      this._cullPaths = [...this._treeEls, ...this._crossEls]
        .map(el => ({ el, cross: el.hasAttribute("data-a"), bounds: boundsOf(el) }));
      this._cullEnabled = this._cullNodes.length > 300;
    }

    this._geometry = { model: m, theme: t, order: state.order,
      hub: hubId, visible: new Set(visible), famTint };
    this._visN = Object.keys(P).length;
    this._key = [...visible].sort().join("|");
    this._hovId = null;   // the overlay's elements died with the
    //                        redraw; the next pointerover re-lights
    this._selId = selN || null;   // the hover pass
    //        must never unlift the selection's presented badges
    this._cull(this._pv || { ...this.view, r: this.rot || 0 });
    this._laid = true;
  },

  /** Rendering only: retain the complete model, layout and SVG, but do
   * not ask the browser to rasterize/hit-test things outside the window.
   * The generous margin includes badges, strokes and approaching nodes.
   * Camera paints update this synchronously, before the next frame. */
  _cull(view) {
    if (!this._cullEnabled || !this._frame) return;
    const c = Math.cos(view.r || 0), s = Math.sin(view.r || 0);
    const ac = Math.abs(c), as = Math.abs(s), k = view.k;
    const { width, height } = this._frame;
    const margin = 160, now = performance.now();
    const outside = b => {
      const x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2;
      const hx = (b[2] - b[0]) / 2, hy = (b[3] - b[1]) / 2;
      const sx = view.x + k * (c * x - s * y);
      const sy = view.y + k * (s * x + c * y);
      const dx = k * (ac * hx + as * hy), dy = k * (as * hx + ac * hy);
      return sx + dx < -margin || sy + dy < -margin ||
        sx - dx > width + margin || sy - dy > height + margin;
    };
    const show = (el, hidden) => {
      const display = hidden ? "none" : "";
      if (el.style.display !== display) el.style.display = display;
    };
    for (const n of this._cullNodes) show(n.el, outside(n.bounds));
    for (const p of this._cullPaths) {
      const asleep = p.cross && !+p.el.style.opacity &&
        p.el.getAttribute("opacity") === "0" && !(p.el._fadeUntil > now);
      let hidden = asleep || outside(p.bounds);
      if (p.cross && !hidden) hidden = !this._clipCross(p.el, view, width, height,
        Math.max(8, this.t.link.crossWidth * k + 2));
      show(p.el, hidden);
    }
  },

  /** Draw only the on-window pieces of a dashed reference. WebKit
   * otherwise tessellates the whole long curve on every pinch frame,
   * even when its giant middle section lies entirely offscreen. Dash
   * offsets use the original curve's arc length, so clipping never
   * restarts or slides the visible pattern. Opacity lives on the group:
   * both pieces retain the same existing hover/selection transition. */
  _clipCross(el, view, width, height, margin) {
    const curve = el._curve;
    const intervals = quadraticViewport(curve, view, width, height, margin);
    if (!intervals.length) return false;
    const dash = String(this.t.link.crossDash || "").split(/[ ,]+/).map(Number);
    const period = dash.reduce((sum, n) => sum + n, 0) * (dash.length % 2 ? 2 : 1);
    const precise = n => +n.toFixed(6);
    intervals.forEach(([lo, hi], i) => {
      let path = el.children[i];
      if (!path) {
        path = document.createElementNS(this.svg.namespaceURI, "path");
        el.appendChild(path);
      }
      if (path.style.display) path.style.display = "";
      if (path._lo === lo && path._hi === hi) return;
      const p = quadraticSlice(curve, lo, hi).map(precise);
      attr(path, "d", `M${p[0]},${p[1]}Q${p[2]},${p[3]} ${p[4]},${p[5]}`);
      attr(path, "stroke-dashoffset", lo && period
        ? precise(quadraticLength(curve, lo) % period) : null);
      path._lo = lo; path._hi = hi;
    });
    for (let i = intervals.length; i < el.children.length; i++)
      el.children[i].style.display = "none";
    return true;
  },

  /** Paint-only update. Geometry, labels, badge anchors and paths are
   * unchanged by a selection or query. Keep their elements alive and
   * change the same attributes the full builder would have emitted. */
  _paintStage({ selN, sHits, sCur, dimNodeOf, edgeOf, dimOf }) {
    const P = this.layout.nodes;
    const sp = selN && P[selN];
    if (sp && sp.a != null && sp.depth !== 0) {
      let r = Math.PI / 2 - sp.a;
      while (r <= -Math.PI) r += 2 * Math.PI;
      while (r > Math.PI) r -= 2 * Math.PI;
      this.rot = r;
    }
    for (const item of this._nodeEls) {
      const { id, el, badge, box, dims: d } = item;
      // A redraw used to discard the hover overlay. Drop it here too,
      // restoring the baked selection/query state without DOM churn.
      if (el.style.opacity) el.style.opacity = "";
      if (!d && !badge) continue;       // the hub has no baked dimmer
      const opacity = dimNodeOf(id);
      if (d || badge) el.classList.toggle("dim", opacity < 1);
      if (!badge) {
        attr(el, "opacity", opacity < 1 ? opacity : null);
      } else {
        el.classList.toggle("lift", el.parentNode.getAttribute("data-id") === selN || id === selN);
      }
      if (!box) continue;
      if (id === selN) {
        const kc = this._geometry.famTint.get(id) || this.t.nodeStyle(this._geometry.model, id).kc;
        attr(box, "stroke", kc.text);
        attr(box, "stroke-width", "2.6");
      } else {
        attr(box, "stroke", null);
        attr(box, "stroke-width", null);
      }
      let ring = item.ring;
      if (sHits && sHits.has(id)) {
        if (!ring) {
          ring = document.createElementNS(this.svg.namespaceURI, "rect");
          const ns = this.t.nodeStyle(this._geometry.model, id);
          const rx = ns.shape === "square" ? 0
            : ns.shape === "rect" ? this.t.box.radius : d.h / 2;
          for (const [key, value] of Object.entries({
            x: f(-d.w / 2 - 5), y: f(-d.h / 2 - 5),
            width: f(d.w + 10), height: f(d.h + 10), rx: f(rx + 5),
          })) ring.setAttribute(key, value);
          el.insertBefore(ring, box);
          item.ring = ring;
        }
        attr(ring, "class", `hit-ring${sCur === id ? " cur" : ""}`);
      } else if (ring) { ring.remove(); item.ring = null; }
    }
    for (const el of this._treeEls) {
      if (el.style.opacity) el.style.opacity = "";
      // Attribute-grid links use the node dimmer; research links
      // use the chain alone, exactly like the full builder.
      const id = el.dataset.to;
      const opacity = P[id].sat ? dimOf(id) : edgeOf(id);
      attr(el, "opacity", opacity < 1 ? opacity : null);
    }
    for (const el of this._crossEls) {
      el._fadeUntil = 0;
      if (el.style.opacity) el.style.opacity = "";
      if (selN && (el.dataset.a === selN || el.dataset.b === selN))
        attr(el, "opacity", null);
      else attr(el, "opacity", "0");
    }
    this._hovId = null;
    this._selId = selN || null;
    // Replaced SVG elements used to land their baked opacities and
    // badge lifts immediately; only hover transitions animate. Keeping
    // elements must not accidentally animate a selection/search change.
    for (const animation of this.svg.getAnimations({ subtree: true }))
      if ("transitionProperty" in animation) animation.finish();
    this._setLabels(this.rot || 0);
    this.fit();
  },

  _setLabels(r) {
    if (this._labelsR === r) return;
    this._labelsR = r;
    const th = r * 180 / Math.PI;
    for (const L of this._labs || []) {
      let rd = L.deg;
      for (let a = L.deg + th; a > 90; a -= 180) rd -= 180;
      for (let a = L.deg + th; a <= -90; a += 180) rd += 180;
      // Most labels never cross the vertical during a turn. Panning
      // and zooming change none at all: avoid thousands of identical
      // SVG attribute writes on every animation frame.
      if (L.rd !== rd) {
        L.el?.setAttribute("transform",
          `translate(${f(L.x)},${f(L.y)}) rotate(${f(rd)})`);
        L.rd = rd;
      }
    }
    const tf = `rotate(${f(-th)})`;
    if (this._hubG?.getAttribute("transform") !== tf)
      this._hubG?.setAttribute("transform", tf);
  },

  /** The view's hub: a bare stack — the reach mark centered
   *  ABOVE the hub node's title (the goal's at home, the
   *  opened node's in every other world), no disc around
   *  either. The hub "radius" is the stack's extent plus the
   *  small gap the edges keep from the text; trunks leave
   *  exactly there. */
  _hub(m, P, sel, hubId) {
    const t = this.t, root = m.get(hubId || m.rootId());
    const lh = t.label.rootSize * 1.25;
    const lines = this.wrap(root.title, t.label.rootWidth,
      t.label.rootSize, t.label.rootWeight, t.label.rootFont);
    const tw = Math.max(...lines.map(
      l => this.mw(l, t.label.rootSize, t.label.rootWeight, t.label.rootFont)));
    const th = lines.length * lh;
    const markR = t.hub.markR, gap = t.label.gap;
    const stackH = 2 * markR + gap + th;      // mark on top, then title
    const top = -stackH / 2;
    const markCY = top + markR;
    const titleCY = top + 2 * markR + gap + th / 2;
    const r = Math.max(                       // stack extent + edge gap
      Math.hypot(markR, Math.abs(markCY) + markR),
      Math.hypot(tw / 2, Math.abs(titleCY) + th / 2))
      + (t.hub.edgeGap ?? 8);
    const PETALS = [
      "M0 0L49.93 3.25C63.79 4.16 85.55 7.65 100.69 14.87A16.48 16.48 0 0 0 107.78 16.48C114.12 16.48 118 10.22 118 0C118 -10.22 114.12 -16.48 107.78 -16.48A16.48 16.48 0 0 0 100.69 -14.87C85.55 -7.65 63.79 -4.16 49.93 -3.25Z",
      "M0 0L21.8 1.42C27.85 1.81 37.35 3.34 43.96 6.49A7.19 7.19 0 0 0 47.06 7.19C49.82 7.19 51.52 4.46 51.52 0C51.52 -4.46 49.82 -7.19 47.06 -7.19A7.19 7.19 0 0 0 43.96 -6.49C37.35 -3.34 27.85 -1.81 21.8 -1.42Z",
      "M0 0L34.69 2.26C44.33 2.89 59.45 5.32 69.97 10.34A11.45 11.45 0 0 0 74.9 11.45C79.3 11.45 82 7.1 82 0C82 -7.1 79.3 -11.45 74.9 -11.45A11.45 11.45 0 0 0 69.97 -10.34C59.45 -5.32 44.33 -2.89 34.69 -2.26Z",
    ];   // big, small, medium (website/assets/reach-mark.svg)
    let petals = "";
    for (let k = 0; k < 16; k++)
      petals += `<path d="${PETALS[[0, 1, 2, 1][k % 4]]}"
        transform="rotate(${k * 22.5})"/>`;
    const sc = markR / 118;
    // the hub is ONE hit surface: a circle around the mark (its
    // petals are mostly gaps) and a pane from the mark down
    // through the title — no dead air between logo and text.
    // Fill nothing, hit all: the badge corridor's language
    const hw = Math.max(tw / 2, markR) + 4;
    const svg = `<g data-id="${esc(root.id)}" style="cursor:pointer">
      <circle class="hub-hit" cx="0" cy="${f(markCY)}" r="${f(markR + 4)}"
        fill="none" pointer-events="all"/>
      <rect class="hub-hit" x="${f(-hw)}" y="${f(markCY)}"
        width="${f(2 * hw)}" height="${f(titleCY + th / 2 + 4 - markCY)}"
        fill="none" pointer-events="all"/>
      <text text-anchor="middle" font-weight="${f(t.label.rootWeight)}"
        font-family="${esc(t.label.rootFont)}"
        font-size="${t.label.rootSize}" fill="${t.hub.text}">${lines.map((l, i) =>
        `<tspan x="0" y="${f(titleCY + (i - (lines.length - 1) / 2) * lh
          + t.label.rootSize * .32)}">${esc(l)}</tspan>`).join("")}</text>
      <g fill="${t.hub.mark}"
        transform="translate(0,${f(markCY)}) scale(${sc.toFixed(4)})">
        ${petals}</g></g>`;
    return { r, svg };
  },

  fit() {
    // a (re)fit means the world moved without the pointer: the
    // hover card lays down — the lit view's card dies with its
    // re-render the same way
    this._cardKill();
    // the FIXED framing: built once around the hub + the framed
    // ring's outer edge, plus ghost room beyond it. The camera
    // never moves on its own — the only motion is the selection
    // pan (focusNode): same zoom, translated so the selected
    // node sits centered in the canvas that remains beside the
    // open detail panel.
    const { width: w, height: h } = this.el.getBoundingClientRect();
    this._frame = { width: w, height: h };
    if (!w || !h) return;
    // the boot's snap is armed for TWO fits: focusNode's own
    // (the node centered) and the select redraw's refit — by
    // then the graph has TURNED about the hub for the
    // selection, and that framing must land in place too, or
    // the boot still spins into place. Each fit consumes one
    const snap = this._snap > 0;
    // tracking fits never consume the boot's snap tokens —
    // they are the resize's own lockstep landing, not one of
    // the two armed boot fits
    if (snap && !this._track) this._snap--;
    const t = this.t, fx = t.fixed || {};
    const fl = Math.max(1, fx.fitLayer || 1);
    const slack = ((t.radial && t.radial.ringGap) || 200)
      * (fx.fitSlack ?? .6);
    const fitR = Math.max(this.extentAt[fl] || 0, this.hubR * 2.2)
      + slack;
    this._fitR = fitR;
    const k = Math.min(w, h) / (2 * fitR);
    // the free camera's zoom-out floor lives in _floor() —
    // computed LIVE at the wheel tick, from the canvas that is
    // actually on screen. See there
    const p = this._focus && this.layout?.nodes?.[this._focus];
    if (p) {
      // a reader's deeper camera is KEPT — a selection centers,
      // it never zooms back out
      const kk = (this._laid && this.view.k > k) ? this.view.k : k;
      // the graph has TURNED about the hub for the selection —
      // center the node where it actually sits after the turn
      const c = Math.cos(this.rot || 0), s = Math.sin(this.rot || 0);
      const rx = p.x * c - p.y * s, ry = p.x * s + p.y * c;
      // the canvas the node centers in is the one the pane's
      // opening settles to: one ride from wherever the camera
      // rests to the node's mark — never a two-leg trip through
      // the center of a canvas that is already gone
      const cw = this._settleW();
      return this._setView(
        { k: kk, x: cw / 2 - kk * rx, y: h / 2 - kk * ry },
        !snap);
    }
    if (this._focus) {
      // focus set but the node is not placed yet (a collapsed
      // subtree just expanded): keep the stored zoom, hub center,
      // until the next layout places the node — never clobber _k
      return this._setView(
        { k: this._k || k, x: w / 2, y: h / 2 }, !snap);
    }
    const home = this._atHome();
    // the home lands where the geometry will REST — the same
    // settled canvas the selection's own fit targets — so a
    // home commanded mid-pane-animation is one glide to the
    // true frame, never a land and a correcting slide after
    const hw = this._settleW();
    const kh = Math.min(hw, h) / (2 * fitR);
    this._k = kh;
    this._home = { k: kh, x: hw / 2, y: h / 2 };
    // the reader's camera is never recentered: a background
    // click (the deselect) keeps zoom, pan, AND turn exactly
    // where they are. The boot, a resize while at home, and the
    // explicit dblclick home (which unwinds the turn to zero)
    // still frame the hub fit
    if (!this._laid || home || this._homeNow)
      this._setView({ k: kh, x: hw / 2, y: h / 2 });
    else
      this._setView({ k: this.view.k, x: this.view.x,
        y: this.view.y });
  },

  /** the view stays FIXED — no user pan or zoom — but a selection
   *  pans the whole graph (the hub framing's zoom, translation
   *  only) so the node sits centered in the canvas left of the
   *  open detail panel; deselecting returns the hub framing. */
  /** A literature node stands for the research node it belongs
   *  to: a selected bundle (or a paper inside it) reads on the
   *  canvas as its owner being selected — spine, emphasis ring,
   *  turn and camera all land on the research node, while the
   *  panel keeps showing the page that was actually opened. */
  _litOwner(id) {
    if (!id) return id;
    const app = this.ctx.app;
    const m = app && app.state.model;
    if (!m) return id;
    const P = (this.layout && this.layout.nodes) || {};
    for (let i = 0; i < 3 && (m.get(id) || {}).kind === "literature"; i++) {
      const q = P[id];
      const next = q && q.sat && q.owner != null
        ? q.owner : m.parent(id);
      if (!next || next === id) break;
      id = next;
    }
    return id;
  },

  /** the canvas column's width once the pane's animated opening
   *  has settled. The live width mid-open is a lie a selection
   *  must not center on: the node would land mid-screen under
   *  the arriving pane — a beat toward the center — then ride a
   *  second leg once the geometry rests. An offstage twin of
   *  the main grid — same classes (the grid's columns live
   *  there), no children, no transition to answer for — reads
   *  the settled columns straight off. Falls back to the live
   *  width whenever the grid refuses to speak */
  _settleW() {
    const live = this.el.getBoundingClientRect().width;
    // tracking rides the LIVE frame — every event lands on the
    // geometry the resize just laid down
    if (this._track) return live;
    const main = document.getElementById("app-main");
    if (!main || !main.parentNode) return live;
    let probe = null;
    try {
      probe = main.cloneNode(false);
      probe.style.cssText =
        "position:fixed;left:-99999px;top:0;visibility:hidden;" +
        "pointer-events:none;width:" +
        main.getBoundingClientRect().width + "px;height:1px;";
      main.parentNode.appendChild(probe);
      const w = parseFloat(
        (getComputedStyle(probe).gridTemplateColumns || "")
          .split(/\s+/)[1]);
      return isFinite(w) && w > 0 ? w : live;
    } catch (e) { return live; }
    finally { if (probe) probe.remove(); }
  },

  /** true while a glide is still painting — the committed view
   *  and the painted one differ. The resize tracker must never
   *  fight a live tween: that glide already owns the motion */
  _gliding() {
    const pv = this._pv, v = this.view;
    if (!pv || !v) return false;
    return Math.abs(pv.x - v.x) > .5 ||
      Math.abs(pv.y - v.y) > .5 ||
      Math.abs(pv.k - v.k) > .01 ||
      Math.abs((pv.r || 0) - (this.rot || 0)) > .01;
  },

  focusNode(id, opts) {
    this._focus = this._litOwner(id) || null;
    // snap: land the camera with no glide — the boot's deep
    // link opens SETTLED. Armed for two fits (focusNode's own
    // pan plus the select redraw's refit, which re-centers
    // after the hub turn); a hash pasted later still glides,
    // the Go button it is
    this._snap = opts && opts.snap ? 2 : 0;
    this.fit();
  },

  /** is the camera resting at the hub fit it was last given?
   *  (the fit's own committed frame, recorded at the hub branch —
   *  stable through the pane's animated resizes, unlike a
   *  live w/2 reading) */
  _atHome() {
    const h = this._home;
    return !!(h && Math.abs(this.view.k - h.k) < 1e-6 &&
      Math.abs(this.view.x - h.x) < 1e-6 &&
      Math.abs(this.view.y - h.y) < 1e-6);
  },

  /** the pinch, shared by the wheel ticks (Chrome/Firefox send
   *  ctrl+wheel) and Safari's gesture stream: the fit zoom the
   *  floor, 4× the ceiling, and — unprojected through the turn,
   *  rot included — the point under the pointer stays under
   *  the pointer. mult > 1 zooms in */
  _pinchAt(sx, sy, mult) {
    // while a node is selected the zoom anchors to THE NODE,
    // not the pointer: the view is turned to the selection —
    // the node centered in the canvas beside the open pane —
    // and a pointer-anchored pinch would drag the node off its
    // mark. The pinch rides the node's own screen position, so
    // it stays exactly where it sits while the world scales
    // around it. (An unplaced focus falls back to the pointer.)
    const fp = this._focus && this.layout?.nodes?.[this._focus];
    if (fp) {
      const c0 = Math.cos(this.rot || 0), s0 = Math.sin(this.rot || 0);
      sx = this.view.x + this.view.k * (fp.x * c0 - fp.y * s0);
      sy = this.view.y + this.view.k * (fp.x * s0 + fp.y * c0);
    }
    const k0 = this.view.k;
    // the whole-graph fit the floor, 4× the boot fit the
    // ceiling — the reader may roam out to every ring and in
    // to the boot framing's own magnification. The floor is
    // the LIVE canvas's own (_floor): one remembered from
    // another geometry — a floor cached beside an open pane —
    // would either stop the reader short of fitting the graph
    // into the pane-open window, or let them zoom out past the
    // max once the pane closes. And the floor never zooms IN:
    // a reader already deeper than it (the pane-open fit,
    // pane since closed) keeps their camera exactly — only a
    // further zoom-OUT is stopped, at the fresh-page max
    const floor = this._floor();
    let k2 = Math.min(this._k * 4, k0 * mult);
    if (mult < 1 && k2 < floor) k2 = Math.min(k0, floor);
    if (Math.abs(k2 - k0) < 1e-9) return;
    // reaching the whole-graph floor simply stops the zoom there
    // — no recentering beat: zooming out is not a home command,
    // and the reader's pan stays theirs
    const r = this.rot || 0, c = Math.cos(r), s = Math.sin(r);
    const dx = (sx - this.view.x) / k0, dy = (sy - this.view.y) / k0;
    const gx = c * dx + s * dy, gy = -s * dx + c * dy;
    // the same clamp the pan rides: a pinch around an outer node
    // must never land outside the pan bound (the next wheel tick
    // would snap the view back — the back-and-forth twitch)
    const { x, y } = this._clampXY(
      sx - k2 * (c * gx - s * gy), sy - k2 * (s * gx + c * gy), k2);
    this._setView({ k: k2, x, y }, false);
  },

  /** the free camera's zoom-out floor: the WHOLE drawn graph —
   *  every ring the layout placed — fits the window that is
   *  actually on screen, plus air. Computed LIVE, at the wheel
   *  tick: the canvas beside an open pane is narrower, and
   *  fitting the whole graph into THAT window means zooming a
   *  beat deeper — legitimate, exactly as a fresh page's floor
   *  is legitimate with the pane closed. A floor remembered
   *  from another geometry is the bug: cached while the pane
   *  stood open it would let a reader zoom out past the
   *  fresh-page max after the pane closes; cached wide it
   *  would stop them short of fitting the graph beside the
   *  pane. The floor is read, never remembered */
  _floor() {
    const { width: w, height: h } =
      this.el.getBoundingClientRect();
    return Math.min(w, h) /
      (2 * ((this.extent || this._fitR * 3) + 40));
  },

  /** the pan bound, ONE language for every free-camera move: the
   *  picture's edge may travel to the canvas center + 40px — an
   *  outer node can be panned to the middle of the window. The
   *  old cover-the-viewport shrink (edge stops at the border)
   *  pinned the outer rings at the window's rim; and the pinch
   *  ignored it entirely, so a pinch that shoved the view past
   *  the bound snapped back on the next wheel tick — a twitch.
   *  Pan and pinch now ride the same clamp and never fight */
  _clampXY(x, y, k) {
    const { width: w, height: h } = this.el.getBoundingClientRect();
    const m = (this.extent || this._fitR || 0) * k + 40;
    return {
      x: Math.max(w / 2 - m, Math.min(w / 2 + m, x)),
      y: Math.max(h / 2 - m, Math.min(h / 2 + m, y))
    };
  },

  /** pan by screen pixels, clamped to the WHOLE drawn extent —
   *  every ring the layout placed, not just the framed one (the
   *  fit radius would trap the reader on the first layer) */
  _panView(dx, dy) {
    const { x, y } = this._clampXY(this.view.x + dx,
      this.view.y + dy, this.view.k);
    this._setView({ k: this.view.k, x, y }, false);
  },

  _setView(v, glide = true) {
    // resize tracking lands instantly: the camera rides the
    // live geometry frame by frame, in lockstep with the
    // grid's own animation — never a tween beside it
    if (this._track) glide = false;
    this._busyUntil = performance.now() + (glide ? 500 : 160);
    // the framing eases over instead of cutting: a selection
    // (and the turn it takes) GLIDES — the graph reads as one
    // continuous place. this.view keeps the committed framing
    // (geometry, probes); the tween only paints the ride.
    // glide=false is the reader's wheel camera: every tick
    // lands instantly, no tween ever stacks.
    this.view = v;
    const D2R = 180 / Math.PI;
    const to = { x: v.x, y: v.y, k: v.k, r: this.rot || 0 };
    const tf = (s) => {
      this._cull(s);
      this.g.setAttribute("transform",
        `translate(${f(s.x)},${f(s.y)}) scale(${s.k.toFixed(4)})` +
        ` rotate(${f(s.r * D2R)})`);
      // every camera paint re-anchors the match window to its
      // node: the window rides the dot through the glide, the
      // pinch, and the reader's own pans — never left standing
      // on a screen the view has moved away from (the lit
      // findwin's own law)
      const pl = this.ctx.app && this.ctx.app._gWinPlace;
      if (pl) pl();
    };
    // the turn painted per frame: each label flips at the exact
    // screen-vertical it crosses (never a beat early), and the
    // hub's stack counter-rotates in step
    const setLabels = (r) => this._setLabels(r);
    cancelAnimationFrame(this._tw);
    const from = this._pv || to;
    if (!glide) {
      // an instant land is FINAL: any glide still in flight
      // dies here. The rAF is canceled above; the generation
      // bump retires its timer fallback too — or the
      // straggler would keep painting and drag the camera off
      // the frame that just landed (a graph switch restoring
      // a world's saved camera, then visibly "settling" onto
      // the fit's target instead of standing on it)
      this._twGen = (this._twGen || 0) + 1;
      this._pv = to; tf(to); return;
    }
    let dr = to.r - from.r;
    while (dr > Math.PI) dr -= 2 * Math.PI;
    while (dr < -Math.PI) dr += 2 * Math.PI;
    const ride = this._laid &&
      (Math.abs(to.x - from.x) > .5 || Math.abs(to.y - from.y) > .5 ||
        Math.abs(to.k - from.k) > .01 || Math.abs(dr) > .01);
    if (!ride) { this._pv = to; tf(to); return; }
    // one generation per tween: retargeting cancels every driver
    // of the previous one — the rAF AND its timer fallback
    const gen = this._twGen = (this._twGen || 0) + 1;    const drive = (cb) => {
      let fired = false;
      const run = () => { if (fired || gen !== this._twGen) return;
        fired = true; cb(); };
      requestAnimationFrame(run);          // the real ride, 60fps
      setTimeout(run, 32);   // headless has no frames: timers
    };                        // carry the glide there (probes)
    const t0 = performance.now(), DUR = 460;
    const step = () => {
      // performance.now, not the rAF timestamp: the timer
      // fallback drives steps with no argument
      const u = Math.min(1, (performance.now() - t0) / DUR);
      const e = u < .5 ? 4 * u * u * u
        : 1 - Math.pow(-2 * u + 2, 3) / 2;   // ease in-out, cubic
      const s = { x: from.x + (to.x - from.x) * e,
        y: from.y + (to.y - from.y) * e,
        k: from.k + (to.k - from.k) * e, r: from.r + dr * e };
      this._pv = s;
      tf(s);
      setLabels(s.r);
      if (u < 1) drive(step);
    };
    drive(step);
  },

  /** Hovering previews the selection's language without any of
   * its consequences: the hovered node's spine (path to the root,
   * subtree to the leaves, satellites riding lit owners) keeps
   * its colors while everything else greys to its ghost — and
   * the SELECTED node itself rides along, never its chain:
   * the reader's pick stays lit through any hover while the
   * world — the pick's own spine included — greys around it.
   * Purely an overlay — the baked opacities (hub view, or the
   * active selection's spine) sleep underneath, and clearing
   * the hover restores them without a redraw. */
  _hover(id) {
    const app = this.ctx.app;
    // while a search lives the stage belongs to it: no spine,
    // no chain, no arcs, no lifted badges, no tree-row
    // transfer. ONE hover voice survives, and only for the
    // hits: the card — so a hit tells its story at a glance
    // while the query owns the stage. A badge resolves to its
    // owner before the gate, so a hit's own badge speaks its
    // owner's card
    const searchLive = !!(app && app.state.search);
    if (searchLive) {
      const S = app.state.search;
      const m0 = app.state.model;
      const PP0 = (this.layout && this.layout.nodes) || {};
      if (id && PP0[id] && PP0[id].sat &&
          (m0.get(id) || {}).kind === "literature")
        id = PP0[id].owner != null ? PP0[id].owner : id;
      id = id && S.hits && S.hits.has(id) ? id : null;
    }
    if (this._hovId === id) return;
    this._hovId = id;
    if (!app) return;
    const m = app.state.model;
    const PP = (this.layout && this.layout.nodes) || {};
    // hovering a literature badge feels like hovering its owner
    if (id && PP[id] && PP[id].sat &&
        (m.get(id) || {}).kind === "literature")
      id = PP[id].owner != null ? PP[id].owner : id;
    // the hover card rides the same resolution the lit language
    // settled: a badge tells its owner's story, a node its own
    this._cardShow(id);
    const spine = new Set();
    if (id && !searchLive) {
      spine.add(id);
      for (const x of m.subtree(id)) spine.add(x);
      for (const a of m.ancestors(id)) spine.add(a);
      spine.add(m.rootId());
      // the spine anchors on the world's own hub as much as the
      // model's — the hub keeps its paint in every world
      spine.add(app.hubId());
    }
    // the pick survives any hover — the node ALONE, never its
    // chain: hovering another chain greys the world to it, and
    // the picked node stays lit on that stage while its own
    // spine greys with the world. It rides only while a hover
    // is live — a cleared pointer hands the stage back to the
    // baked state, where the selection's full chain is lit
    const selId = this._selId;
    const pick = new Set();
    if (id && selId) pick.add(selId);
    // the hovered node's cross-references ride along: their arcs
    // surface and their far ends stay lit, so a hover reads the
    // node's connections without a click
    const xr = new Set();
    if (id && !searchLive)
      for (const el of this._crossEls || []) {
        if (el.dataset.a === id) xr.add(el.dataset.b);
        else if (el.dataset.b === id) xr.add(el.dataset.a);
      }
    // the search's hits survive any hover too — the query is
    // the reader's stage, standing beside the pick: the world
    // greys to a hover but the hits hold their light
    const sh = app.state.search && app.state.search.hits;
    const P = PP;
    const onSpine = (x) => spine.has(x) || pick.has(x) || xr.has(x) ||
      (sh && sh.has(x)) ||
      (P[x] && P[x].sat && P[x].owner != null &&
        (spine.has(P[x].owner) || xr.has(P[x].owner) ||
          (sh && sh.has(P[x].owner))));
    // a tree edge lights on the spine ALONE: a surfaced
    // cross-reference lights its node, never the path into it —
    // the arc states the reference, not a claimed lineage
    const onTree = (x) => spine.has(x) ||
      (P[x] && P[x].sat && P[x].owner != null && spine.has(P[x].owner));
    for (const { el, id: nodeId, badge } of this._nodeEls || []) {
      // badges ride inside their owner's group — its opacity
      // already covers them (their own would double-dim)
      if (badge) continue;
      const opacity = !spine.size ? ""
        : onSpine(nodeId) ? el.dataset.full || "" : el.dataset.ghost || "";
      if (el.style.opacity !== opacity) el.style.opacity = opacity;
    }
    for (const el of this._treeEls || []) {
      const opacity = !spine.size ? ""
        : onTree(el.dataset.to) ? el.dataset.full || "" : el.dataset.ghost || "";
      if (el.style.opacity !== opacity) el.style.opacity = opacity;
    }
    let reveal = null;
    if (this._cullEnabled) for (const el of this._crossEls || []) {
      if (!searchLive && id && (el.dataset.a === id || el.dataset.b === id) &&
          el.style.display === "none") {
        el.style.display = "";
        reveal = el;
      }
    }
    // Newly surfaced arcs start at their baked opacity, preserving the
    // existing hover fade rather than snapping in after display:none.
    if (reveal) getComputedStyle(reveal).opacity;
    for (const el of this._crossEls || []) {
      // an arc surfaces when the hovered node is one of its
      // ends; every other arc falls back to its baked state —
      // hidden at rest, or the selection's own
      const hit = !searchLive && id &&
        (el.dataset.a === id || el.dataset.b === id);
      const opacity = hit ? el.dataset.full || "" : "";
      if (el.style.opacity !== opacity) {
        el._fadeUntil = performance.now() + 480;
        el.style.opacity = opacity;
      }
    }
    this._cull(this._pv || { ...this.view, r: this.rot || 0 });
    clearTimeout(this._cullT);
    this._cullT = setTimeout(() =>
      this._cull(this._pv || { ...this.view, r: this.rot || 0 }), 500);
    // the hovered node's badges grow and rise — and the
    // SELECTION's stay presented: the baked lift survives any
    // hover flutter (its owner, or the badge itself, selected)
    for (const { el } of this._badgeEls || []) {
      const oid = el.parentNode.getAttribute("data-id");
      el.classList.toggle("lift", oid === selId ||
        el.getAttribute("data-id") === selId ||
        (!!id && !searchLive && oid === id));
    }
    // the hover crosses surfaces: the explorer's row takes the
    // same breath — the tree highlights the hovered node's
    // line, exactly as its own :hover would, and drops it when
    // the pointer moves on. The tree only listens; its rows
    // never echo back, so the transfer cannot loop. A search
    // keeps its hits' hovers to the card alone — the tree has
    // no part in the query's stage
    this.ctx.bus.emit("canvas:hover",
      { id: searchLive ? null : (id || null) });
  },

  /** The hover card: the hovered node's whole self in a breath —
   *  the title in the family serif, the summary's start as a
   *  hint below. The lit view's paper card, the same language:
   *  it parks at the canvas's bottom-left corner with the lit
   *  card's own margins, never under the cursor (it would
   *  cover the very things the hover lights), never takes the
   *  pointer, and a leave or a redraw lays it down */
  _cardKill() {
    if (this._card) this._card.remove();
    this._card = null;
    this._cardId = null;
  },
  _cardShow(id) {
    if (this._cardId === id) return;
    this._cardKill();
    const app = this.ctx.app;
    const n = id && app && app.state.model.get(id);
    if (!n) return;
    const card = document.createElement("div");
    card.className = "lit-card";
    // a paper — a row inside a literature bundle — tells the
    // story the lit graph's own hover card tells: the paper's
    // full name in the family serif, who wrote it and where,
    // the abstract clamped to a hint. The lit view's exact
    // build, so hovering the row on the left and the dot on
    // the literature page speak one card
    if (n.kind === "literature" && /\/_literature\//.test(id)) {
      const who = [];
      if (n.authors && n.authors.length)
        who.push(n.authors.join(", "));
      const venue =
        [n.venue, n.year].filter(Boolean).join(", ");
      if (venue) who.push(venue);
      const abs = (n.abstract || "").replace(/\s+/g, " ")
        .trim();
      card.innerHTML =
        `<div class="lit-card-t">` +
        `${esc(n.paperTitle || n.title)}</div>` +
        (who.length
          ? `<div class="lit-card-a">` +
            `${esc(who.join(" — "))}</div>` : "") +
        (abs
          ? `<div class="lit-card-s">` +
            `${md(abs, { inline: true })}</div>` : "");
    } else {
      // the summary's start as a hint: its headings drop (the
      // title above already names the node — a leading RUN of
      // them, not just the first), whitespace folds, a long
      // document ends at an ellipsis — the card is a breath,
      // the pane keeps the whole story
      const raw = (n.docText || "")
        .replace(/^(?:#[^\n]*\n+)+/, "").replace(/\s+/g, " ").trim();
      const sum = raw.length > 300 ? raw.slice(0, 300) + " …" : raw;
      // the hint renders its markdown — fat, italic, code, the
      // math — the same language the pane speaks; a `**` never
      // reaches a reader's eyes. Inline only: a clamped breath
      // carries no blocks, and display math settles to inline
      card.innerHTML = `<div class="lit-card-t">${esc(n.title)}</div>` +
        (sum ? `<div class="lit-card-s">${md(sum, { inline: true })}</div>` : "");
    }
    document.body.appendChild(card);
    // the clamp's edge is measured, not assumed: the fit sizes
    // the card's clip to its real fifth line, so no visible
    // line ever arrives half-cut
    fitClamp(card.querySelector(".lit-card-s"));
    this._card = card;
    this._cardId = id;
    // the card parks at the canvas's bottom corner, LEFT —
    // outside the rail, on the graph's own ground — with the
    // VERY margins the lit view's card keeps to its corner:
    // 14px off the graph's edge, plus the pane's own side
    // inset beyond it (the lit graph rides that padding), the
    // bottom keeping the very same margin — the lit card's
    // diagonal rule, mirrored. The canvas's edge is read live,
    // so the card clears the rail and follows the pane opening
    // and folding; the pane's padding is read live, so both
    // cards follow one design constant
    const pad = parseFloat(getComputedStyle(
      document.getElementById("app-detail") || document.body)
      .paddingLeft) || 26;
    const m = 14 + pad;
    const cv = document.getElementById("app-canvas");
    const left = (cv ? cv.getBoundingClientRect().left : 0) + m;
    const ch = card.offsetHeight;
    card.style.left = left + "px";
    card.style.top = Math.max(8, window.innerHeight - ch - m) + "px";
  },

  /** A camera move's re-resolution: the wheel moved the graph
   *  under a still pointer, and the move's redraw laid the
   *  card down — the re-resolve must raise it again EVEN when
   *  the node beneath the pointer never changed, where
   *  _hover's own early return would leave the story dead */
  _rehover(id) {
    if (id != null && id === this._hovId && !this._card)
      this._hover(null);
    this._hover(id);
  },

  _bindPointer() {
    // the FIXED view: clicks only. No wheel, no drag, no double
    // click — the camera never moves. A click selects (detail
    // panel); the background deselects — but a DOUBLE click is
    // the home command, not two background clicks, so the
    // deselect waits out the double-click window and the
    // dblclick handler cancels it. A home is MORE than a
    // deselect: it unwinds the orientation too — and the
    // orientation and the rim are one law (a connected node
    // is turned horizontal), so the home breaks the
    // CONNECTION with them. The pane survives it — the pair's
    // split, not the reader's page
    const svg = this.svg, bus = this.ctx.bus;
    svg.addEventListener("click", (ev) => {
      const hit = document.elementFromPoint(ev.clientX, ev.clientY);
      const el = hit && hit.closest && hit.closest("[data-id]");
      clearTimeout(this._bgT);
      // while a search lives, a hit is more than a pick:
      // clicking it lands the walk on it — the index jumps to
      // its place, the rose ring and the match window move
      // there at once, the camera holds (the reader is already
      // looking at it), and nothing is picked. A node without
      // a hit selects as ever — the lit search's own law
      const S = this.ctx.app && this.ctx.app.state.search;
      const cid = el && el.getAttribute("data-id");
      if (S && S.hits && cid && S.hits.has(cid)) {
        this._bgT = null;
        this.ctx.app._searchJump(cid);
        return;
      }
      if (!el) {
        this._bgT = setTimeout(() => {
          this._bgT = null;
          bus.emit("canvas:background-click", {});
        }, 400);
        return;
      }
      this._bgT = null;
      bus.emit("node:selected", { id: cid });
    });
    // the reader's camera — the literature view's language:
    // ctrl+wheel pinches around the pointer (the whole-graph fit
    // the floor, 4× the fit the ceiling) — while a node is
    // selected the pinch rides the node instead, keeping it on
    // its centered mark — a plain wheel pans at any zoom, and a
    // double click glides back to the hub framing
    svg.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const b = this.el.getBoundingClientRect();
      const sx = ev.clientX - b.left, sy = ev.clientY - b.top;
      if (ev.ctrlKey) {
        this._pinchAt(sx, sy, Math.exp(-ev.deltaY * .01));
      } else {
        // a plain wheel pans at any zoom — from the boot framing
        // down to the whole-graph floor alike — but NOT while a
        // node is selected: the view is turned to the selection,
        // and roaming away would unmoor it. Zoom stays free; only
        // the roam is anchored
        if (this._focus) return;
        this._panView(-ev.deltaX, -ev.deltaY);
      }
      // the camera moved the graph under a still pointer: the
      // hover — card and lit spine together — re-resolves what
      // sits beneath it now, laid down on empty graph. The lit
      // view's language
      const hit = document.elementFromPoint(ev.clientX, ev.clientY);
      const hov = hit && hit.closest && hit.closest("[data-id]");
      this._rehover(hov ? hov.getAttribute("data-id") : null);
    }, { passive: false });
    // Safari's trackpad pinch never becomes a wheel with
    // ctrlKey — it speaks its OWN gesture events, each change
    // carrying the cumulative scale. Ride them as the ratio to
    // the last scale: the very pinch language of the wheel
    // ticks, and preventDefault keeps Safari's page zoom out
    svg.addEventListener("gesturestart", (ev) => {
      ev.preventDefault();
      this._gs = ev.scale;
    });
    svg.addEventListener("gesturechange", (ev) => {
      ev.preventDefault();
      const b = this.el.getBoundingClientRect();
      this._pinchAt(ev.clientX - b.left, ev.clientY - b.top,
        ev.scale / (this._gs || ev.scale || 1));
      this._gs = ev.scale;
      // the pinch moved the graph too: the same re-resolve
      const hit = document.elementFromPoint(ev.clientX, ev.clientY);
      const hov = hit && hit.closest && hit.closest("[data-id]");
      this._rehover(hov ? hov.getAttribute("data-id") : null);
    });
    svg.addEventListener("gestureend", () => { this._gs = 1; });
    svg.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      // this gesture's two clicks queued a background deselect —
      // the home speaks its own: the timer dies here, the
      // home's own deselect says it below
      clearTimeout(this._bgT);
      this._bgT = null;
      // the home breaks the CONNECTION: the rim and the turn
      // are one law, and a home unwinds the turn — so the pair
      // goes with it. The deselect comes FIRST: its own fit
      // keeps the reader's view (no _homeNow yet, nothing
      // moves), the rim is gone, and the pane keeps its page —
      // the locate button re-pairs when asked
      this.ctx.app.select(null);
      // the WHOLE-graph fit. This is an explicit home command:
      // the reader's keep-view must yield (a background click
      // keeps the camera, a double click homes it) — and home
      // means the orientation too: the turn unwinds to zero
      // along the shortest way, riding the same 460ms glide as
      // the framing — ONE movement of the camera, the graph
      // rotating with it, in step, never a rotation that
      // finishes first and a translation that follows. It is
      // the ONE reset of the orientation; a deselect keeps it
      // (closing a pane must never spin the picture under the
      // reader)
      //
      // the pane-opening burst behind this dblclick still has a
      // settle fit pending — the explicit home supersedes it:
      // cancel the pending fit and stamp the epoch the observer
      // honors
      clearTimeout(this._fitT); this._fitT = null;
      this._homeAt = performance.now();
      this._homeNow = true;
      this.rot = 0;
      this.fit();
      this._homeNow = false;
    });
    // the hover spine: pointerover resolves on every element
    // boundary, so moving within one node is a no-op and moving
    // to an edge or the background clears
    svg.addEventListener("pointerover", (ev) => {
      const el = ev.target && ev.target.closest &&
        ev.target.closest("[data-id]");
      this._hover(el ? el.getAttribute("data-id") : null);
    });
    svg.addEventListener("pointerleave", () => this._hover(null));
    // right-click a node: its context menu — the node as a new
    // IN-APP tab in the pane's strip, the same language the
    // pane's links speak. Middle-click goes straight there, and
    // the native menu never mixes with ours: the graph owns
    // right-click everywhere, background included
    svg.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      const el = ev.target.closest && ev.target.closest("[data-id]");
      if (!el) return this._menuClose();
      this._menu(el, el.getAttribute("data-id"));
    });
    svg.addEventListener("auxclick", (ev) => {
      if (ev.button !== 1) return;
      const el = ev.target.closest && ev.target.closest("[data-id]");
      if (el) this._newTab(el.getAttribute("data-id"));
    });
    document.addEventListener("pointerdown", (ev) => {
      if (this._menuEl && !this._menuEl.contains(ev.target))
        this._menuClose();
    });
    document.addEventListener("keydown", (ev) => {
      if (this._menuEl && ev.key === "Escape") this._menuClose();
    });
  },

  /** the node as a new IN-APP tab: the pane's strip, the same
   *  language its links speak. The kernel routes the event into
   *  the detail panel's tab model — the graph follows with its
   *  selection, like any other visit */
  _newTab(id) {
    this.ctx.bus.emit("node:newtab", { id });
  },

  _menu(anchor, id) {
    this._menuClose();
    const menu = document.createElement("div");
    menu.className = "ctx-menu";
    const item = document.createElement("button");
    item.textContent = "open in new tab";
    item.addEventListener("click", () => {
      this._menuClose();
      this._newTab(id);
    });
    menu.appendChild(item);
    // the node's WORLD — every node is a potential hub: the
    // same menu everywhere, one more voice. Leaves and the
    // literature never carry one — the item only speaks where
    // a world exists
    if (this.ctx.app.graphable(id)) {
      const gitem = document.createElement("button");
      gitem.textContent = "open graph";
      gitem.addEventListener("click", () => {
        this._menuClose();
        this.ctx.bus.emit("node:graph", { id });
      });
      menu.appendChild(gitem);
    }
    // the canvas's menu rides the canvas's own space, never
    // the window's: under browser zoom (and Safari's pinch)
    // window-anchored fixed placement drifts away from the
    // click entirely. Node and host measure in one space,
    // and the menu parks under the node's card
    this.el.appendChild(menu);
    const ar = anchor.getBoundingClientRect();
    const pr = this.el.getBoundingClientRect();
    const r = menu.getBoundingClientRect();
    menu.style.left =
      Math.max(8, Math.min(ar.left - pr.left,
        this.el.clientWidth - r.width - 8)) + "px";
    menu.style.top =
      Math.max(8, Math.min(ar.bottom - pr.top + 8,
        this.el.clientHeight - r.height - 8)) + "px";
    this._menuEl = menu;
  },

  _menuClose() {
    if (this._menuEl) { this._menuEl.remove(); this._menuEl = null; }
  },

  getGeometry() {
    const b = this.el.getBoundingClientRect();
    return { overlaps: this.layout && this.layout.overlaps,
      diag: this.layout && this.layout.diag,
      zoom: this.view.k, pan: { x: this.view.x, y: this.view.y },
      rot: this.rot || 0,
      container: { w: b.width, h: b.height },
      radius: this.layout && this.layout.radius,
      extent: this.extent, visible: this._visN, hubR: this.hubR };
  },

  destroy() {
    this._offTree && this._offTree();
    this._offPane && this._offPane();
    this.svg && this.svg.remove();
  },
};
