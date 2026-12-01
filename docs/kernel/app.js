/**
 * research-visualization — kernel application.
 *
 * Owns: the module registry, the lifecycle (boot sequence), the
 * shared state, and the event bus. Contains no project knowledge,
 * no rendering, and no styling — those belong to modules.
 *
 * State shape (single source of truth, passed to modules):
 * {
 *   ready, model, selection (node id|null),
 *   hidden: Set<id>  (filtered-out node ids),
 *   collapsed: Set<id> (subtrees folded away),
 *   focusMode: bool, focusRoot: id|null,
 *   lastEvent
 * }
 */

import { kinds } from "../core/kinds.js";
import { md, mdText } from "./md.js";
import { Loading } from "./loading.js";

export class EventBus {
  constructor() { this._subs = new Map(); }
  on(type, fn) {
    if (!this._subs.has(type)) this._subs.set(type, new Set());
    this._subs.get(type).add(fn);
    return () => this._subs.get(type).delete(fn);
  }
  emit(type, payload) {
    (this._subs.get(type) || []).forEach(fn => {
      try { fn(payload); } catch (e) { console.error(e); }
    });
  }
}

export class App {
  /** @param registry kernel/registry.js Registry, fully populated */
  constructor(registry) {
    this.registry = registry;
    this.kinds = kinds;          // node-kind presentation registry
    this.bus = new EventBus();
    this.state = {
      ready: false, model: null, selection: null,
      hidden: new Set(), collapsed: new Set(),
      focusMode: false, focusRoot: null, lastEvent: null,
      search: null,   // { q, hits, occ } — the live graph search
      // the open GRAPH TABS: the worlds the canvas can stand
      // in. Tab 0 is the home — the goal's whole graph, never
      // closed; every "open graph" pushes a world (the node
      // and all beneath it). viewRoot is the ACTIVE world's
      // hub (null = the home); world is the hub's subtree as
      // a Set — the world's membership, the closed door every
      // surface reads
      graphs: [{ root: null }], graph: 0, viewRoot: null,
      world: null,
    };
    this._els = {
      header: document.getElementById("app-header"),
      sidebar: document.getElementById("app-sidebar"),
      canvas: document.getElementById("app-canvas"),
      detail: document.getElementById("app-detail"),
    };
    this.ctx = {
      bus: this.bus, app: this,
      els: this._els, getState: () => this.state,
      select: (id, opts) => this.select(id, opts),
      focus: (id) => this.setFocus(id),
      toggleCollapse: (id) => this.toggleCollapse(id),
      toggleFocusMode: (rootId) => this.toggleFocusMode(rootId),
      setFilter: (ids, reason) => this.setFilter(ids, reason),
    };
  }

  async boot() {
    const reg = this.registry;
    // the whole boot lands without motion. The shell may have
    // painted already (the font await below yields to the
    // browser), so every class the boot flips — the rail's
    // fold, the pane's opening — must land as a settled frame,
    // never a transition the reader watches settle. Two frames
    // after the boot, the motion language returns (the rAF
    // pair at the end)
    document.body.classList.add("booting");
    document.title = "research-visualization";
    Loading.stage("Loading project…", 0);
    // 1. data
    const source = reg.resolve("DataSource");
    const data = await source.load();
    const { GraphModel } = await import("../core/model.js");
    this.state.model = new GraphModel(data);
    Loading.stage("Arranging branches…", 1);
    // folders the project asks to start folded (calmer first view)
    this.state.collapsed = new Set(
      this.state.model.meta().startCollapsed || []);
    this._warmSearch();
    document.title = this.state.model.meta().title || "research graph";
    // shell identity: the brand floats over the canvas's
    // corner — the reach mark + wordmark on a milk-glass chip,
    // no bar around them. Menus and view state may join it
    // there later; for now it is pure display
    const MARK = [
      "M0 0L49.93 3.25C63.79 4.16 85.55 7.65 100.69 14.87A16.48 16.48 0 0 0 107.78 16.48C114.12 16.48 118 10.22 118 0C118 -10.22 114.12 -16.48 107.78 -16.48A16.48 16.48 0 0 0 100.69 -14.87C85.55 -7.65 63.79 -4.16 49.93 -3.25Z",
      "M0 0L21.8 1.42C27.85 1.81 37.35 3.34 43.96 6.49A7.19 7.19 0 0 0 47.06 7.19C49.82 7.19 51.52 4.46 51.52 0C51.52 -4.46 49.82 -7.19 47.06 -7.19A7.19 7.19 0 0 0 43.96 -6.49C37.35 -3.34 27.85 -1.81 21.8 -1.42Z",
      "M0 0L34.69 2.26C44.33 2.89 59.45 5.32 69.97 10.34A11.45 11.45 0 0 0 74.9 11.45C79.3 11.45 82 7.1 82 0C82 -7.1 79.3 -11.45 74.9 -11.45A11.45 11.45 0 0 0 69.97 -10.34C59.45 -5.32 44.33 -2.89 34.69 -2.26Z",
    ];   // big, small, medium (website/assets/reach-mark.svg)
    let petals = "";
    for (let k = 0; k < 16; k++)
      petals += `<path d="${MARK[[0, 1, 2, 1][k % 4]]}"
        transform="rotate(${k * 22.5})"/>`;
    this._els.header.innerHTML =
      `<span class="hdr-brand">` +
      `<svg class="hdr-logo" viewBox="-118 -118 236 236">` +
      `${petals}</svg>` +
      `<span class="wordmark">reach</span></span>`;
    // the graph search rides the bar's other end: the lit
    // pages' find dialect — fields, query, count, the hit
    // walk, an x that ends it — speaking for the main canvas.
    // Typing lights the hits and greys the world to them;
    // Enter walks, gliding the camera to each hit in turn
    this._searchBuild();
    // the brand is the brand — pure display. The root's own
    // story lives on the canvas hub, not in the top bar
    this._els.main = document.getElementById("app-main");
    // 2. theme
    const theme = reg.resolve("Theme");
    this._applyTheme(theme);
    // 2b. branch order (optional slot): which siblings sit together
    const orderer = reg._slots["Orderer"];
    const order = orderer
      ? (orderer.orderAsync || orderer.order).call(orderer,
          this.state.model, theme.tokens().order || {}) : null;
    // 3. renderer — after every declared font face has loaded, so
    // text is measured with the real metrics (no-overflow rule)
    const fonts = Promise.all([...document.fonts].map(f => f.load()))
      .catch(() => {});
    [this.state.order] = await Promise.all([order, fonts]);
    Loading.stage("Preparing the view…", 2);
    await Loading.paint();
    this.renderer = reg.resolve("Renderer");
    this.renderer.mount(this._els.canvas, this.ctx);
    // 4. detail panel — ends in the same soft edge, on its left
    this.detail = reg.resolve("DetailPanel");
    this.detail.mount(this._els.detail, this.ctx);
    // the pane's empty state — its face when no tab is open:
    // the reach mark, dimmed, and where a pick lands. The
    // DetailPanel owns the pane-empty class that shows it; the
    // mark is the header's own petals, the same one
    this._els.detail.insertAdjacentHTML("beforeend",
      `<div class="detail-empty" aria-hidden="true">` +
      `<svg class="empty-mark" viewBox="-118 -118 236 236">` +
      `${petals}</svg>` +
      `<span class="empty-line">nothing open yet</span>` +
      `<span class="empty-hint">pick a node — its page opens ` +
      `here</span></div>`);
    this._els.detail.insertAdjacentHTML("beforeend",
      `<span class="edge-blur l" aria-hidden="true">` +
      `<i></i><i></i><i></i><i></i></span>`);
    // 5. widgets (search, filters, legend, goal view, ...)
    for (const w of reg.widgets()) w.mount(this._els.sidebar, this.ctx);
    // a pack with no widgets leaves a clean plane: no sidebar column
    if (!reg.widgets().length) {
      this._els.sidebar.style.display = "none";
      this._els.main.classList.add("no-sidebar");
    } else {
      // the sidebar ends in the same soft edge as the header, on
      // its right: no rule — a slight side shadow and a blur ramp
      // that dissolves the canvas content close under the panel
      this._els.sidebar.insertAdjacentHTML("beforeend",
        `<span class="edge-blur v" aria-hidden="true">` +
        `<i></i><i></i><i></i><i></i></span>`);
      // the rail starts as the reader left it — the URL keeps
      // the fold the very way #n= keeps the pane: #rail=1
      // restores an open rail across refreshes, no flag means
      // collapsed, the old default. The shell HTML ships the
      // class pre-set (no flash of an open rail before JS
      // runs), so this is a TOGGLE with force — it must be
      // able to take the shipped class AWAY, not only add it,
      // or the boot camera would frame a closed rail's
      // geometry and land settled on the wrong home
      const railOpen =
        /(?:^|&)rail=1(?:&|$)/.test(location.hash.slice(1));
      this._els.main.classList.toggle("rail-closed", !railOpen);
      // the fold speaks ONE language on both sides of the
      // canvas: a chevron at the canvas's edge OPENS its pane,
      // an ✕ inside CLOSES it. The chevrons hide once their
      // pane stands open; nothing on the canvas ever closes a
      // pane — only its own ✕ does
      const toggle = document.createElement("button");
      toggle.className = "rail-toggle";
      toggle.setAttribute("aria-expanded", String(railOpen));
      // the chevrons point INWARD, into the canvas — toward
      // the pane they will raise
      toggle.innerHTML = `<svg width="16" height="16" viewBox="0 0 8 8">` +
        `<path d="M2 1l4 3-4 3" fill="none" stroke="currentColor"` +
        ` stroke-width="1.4"/></svg>`;
      toggle.addEventListener("click", () => this.railFold(true));
      this._els.main.appendChild(toggle);
      // the rail's ✕ — the same close the right pane's chrome
      // carries, at the rail's own head
      const railX = document.createElement("button");
      railX.className = "rail-close";
      railX.setAttribute("aria-label", "close the rail");
      railX.innerHTML = "✕";
      railX.addEventListener("click", () => this.railFold(false));
      this._els.sidebar.appendChild(railX);
      // the right pane's own chevron: shown only while the pane
      // stands folded, it opens the pane on nothing at all —
      // the empty state — the same fold the pane's ✕ closes
      const paneT = document.createElement("button");
      paneT.className = "pane-toggle";
      paneT.setAttribute("aria-expanded", "false");
      paneT.innerHTML = `<svg width="16" height="16" viewBox="0 0 8 8">` +
        `<path d="M6 1L2 4l4 3" fill="none" stroke="currentColor"` +
        ` stroke-width="1.4"/></svg>`;
      paneT.addEventListener("click", () => this.paneFold(true));
      this._els.main.appendChild(paneT);
    }
    // 6. renderer without native layout -> Layouter positions
    const layouter = reg._slots["Layouter"];
    if (layouter && !this.renderer.managesLayout &&
        this.renderer.supportsLayout &&
        !this.renderer.supportsLayout())
      this.renderer.applyPositions(
        layouter.compute(this.state.model, this.state));
    // 7. interactions
    this.bus.on("node:selected", ({ id }) => this.select(id));
    this.bus.on("node:newtab",
      ({ id }) => this.detail.openTab(id));
    this.bus.on("node:graph", ({ id }) => this.graphOpen(id));
    this.bus.on("node:open", ({ id }) => {
      this.select(id);
      this.state.focusMode && this.setFocus(id);
    });
    this.bus.on("node:toggle-collapse", ({ id }) =>
      this.toggleCollapse(id));
    this.bus.on("canvas:background-click", () => this.select(null));
    Loading.stage("Drawing graph…", 3);
    await Loading.paint();
    this._update("boot");
    // the deep link: #n=<id> boots the view open on that node —
    // and a hash pasted later turns it too, like a Go button.
    // The boot opened SETTLED — booting was armed before any
    // class flipped — and two frames in, the motion language
    // returns
    this._applyHash(true);
    Loading.stage("Finishing…", 4);
    window.addEventListener("hashchange", () => this._applyHash());
    requestAnimationFrame(() => requestAnimationFrame(() =>
      document.body.classList.remove("booting")));
    this.state.ready = true;
    await Loading.ready();
    const params = new URLSearchParams(location.search);
    if (params.get("selftest")) this._selftest();
    if (params.get("debug")) this._debug();
    if (params.get("layout")) this._layoutDump();
    if (params.get("colors")) this._colorsDebug();
    return this;
  }

  /** ?layout=1 — the position index: every node stored by layer,
   *  position in that layer (angular order), ring radius, stagger
   *  sublevel, angle, parent, and children — not pixels on screen,
   *  but the structural coordinates, so questions like "which rings
   *  do the children of X sit on" can be answered immediately.
   *  Also exposed as window.__reachLayout for live console queries */
  _layoutDump() {
    const m = this.state.model;
    const lay = this.renderer && this.renderer.layout;
    if (!lay) return;
    const isA = (id) => this.registry.resolve("Layouter")
      .isAttribute(m, id);
    const rows = [];
    for (const [id, n] of Object.entries(lay.nodes)) {
      if (n.sat || !n.depth) continue;
      const kids = m.children(id) || [];
      rows.push({
        id,
        title: ((m.get(id) || {}).title || "").slice(0, 80),
        layer: n.depth,
        ring: Math.round(n.r || 0),
        sublevel: n.level || 0,
        angle: +(((n.a || 0) * 180 / Math.PI).toFixed(1)),
        parent: m.parent(id),
        researchChildren: kids.filter(c => !isA(c)),
        attributeChildren: kids.filter(isA),
      });
    }
    const layers = {};
    for (const row of rows) (layers[row.layer] ||= []).push(row);
    for (const arr of Object.values(layers)) {
      arr.sort((x, y) => x.angle - y.angle);
      arr.forEach((x, i) => { x.pos = i; });
    }
    // child-ring spread per node: the distinct rings its research
    // children occupy (layout contract: at most 2 = one layer's two
    // stagger sublevels)
    const childRings = {};
    for (const row of rows) {
      const rings = [...new Set(row.researchChildren
        .map(c => lay.nodes[c])
        .filter(n => n && !n.sat)
        .map(n => Math.round(n.r)))]
        .sort((a, b) => a - b);
      if (rings.length) childRings[row.id] = rings;
    }
    const dump = {
      radius: Math.round(lay.radius),
      overlaps: lay.overlaps,
      layers,
      childRings,
    };
    window.__reachLayout = dump;
    const pre = document.createElement("pre");
    pre.id = "layout-dump";
    pre.textContent = JSON.stringify(dump);
    document.body.appendChild(pre);
  }

  /** ?colors=1 — the strand color debug page: the defined
   *  interval and every family's place on it, with hexes — so
   *  the range can be judged and tuned with eyes, not guesses */
  _colorsDebug() {
    const m = this.state.model;
    const t = this.registry.resolve("Theme").tokens();
    const root = m.rootId();
    const fams = (this.state.order && this.state.order.get(root))
      || m.children(root);
    const n = fams.length;
    const samples = 40, bars = [];
    for (let i = 0; i < samples; i++)
      bars.push(`<span style="flex:1;background:${t.familyColor(i / (samples - 1))}"></span>`);
    const rows = fams.map((fid, r) => {
      const th = (r + .5) / n;
      const fold = n >= 8;
      let u;
      if (fold) {
        const span = n > 2 ? n / (n - 2) : 1;
        u = Math.max(0, Math.min(1,
          .5 + ((1 - Math.abs(1 - 2 * th)) - .5) * span));
      } else {
        const mid = Math.floor(n / 2);
        u = r === 0 ? 0
          : r === mid ? 1
          : r < mid ? r / (mid + 1)
          : 1 - (n - r) / (mid + 1);
      }
      const hex = t.familyColor(u, fold ? th : undefined),
        tx = t.familyText(hex);
      return `<div style="display:flex;align-items:center;gap:12px;margin:6px 0">
        <span style="width:34px;height:22px;border-radius:4px;background:${hex};
          color:${tx};display:inline-flex;align-items:center;
          justify-content:center;font-weight:600">Aa</span>
        <code style="color:${hex}">${hex}</code>
        <code style="color:${tx}">${tx}</code>
        <span style="opacity:.55;width:210px">rank ${r} · theta ${th.toFixed(3)} · u ${u.toFixed(3)}${fold ? " (folded)" : " (diametric)"}</span>
        <span style="flex:1">${((m.get(fid) || {}).title || fid).slice(0, 60)}</span>
      </div>`;
    }).join("");
    const el = document.createElement("div");
    el.id = "colors-debug";
    el.style.cssText = "position:fixed;inset:0;z-index:99;overflow:auto;" +
      "background:#14101E;color:#FFF7E0;padding:32px;font-size:13px";
    el.innerHTML = `<h2 style="margin:0 0 4px">family interval (the defined ramp)</h2>
      <p style="opacity:.6;margin:0 0 12px">${t.profile.family.ramp.join(" · ")} —
      covered in full at any family count</p>
      <div style="display:flex;height:34px;border-radius:6px;overflow:hidden">${bars.join("")}</div>
      <h2 style="margin:24px 0 4px">families (n=${n}, orderer arrangement)</h2>
      <p style="opacity:.6;margin:0 0 12px">theta = (rank + 1/2)/n;
      ${n >= 8
        ? "the fold walks the ramp out and back (adjacent strands color-close, opposite strands paired by the lightness wave) — this many strands cover the whole interval, so the original system stands"
        : "the diametric walk — the end strands (rank 0 and its opposite) sit on the interval's two ends, each side fills the middle toward the end it sits heuristically nearer; every opposing pair lands on u and 1-u"}</p>
      ${rows}
      <p style="opacity:.55;margin-top:20px">piecewise RGB between the anchors${n >= 8
        ? "; the lightness wave (lift = " + t.profile.family.lift + ") keeps the fold's mirrored pairs unique"
        : "; no fold, no lightness wave — with four strands every family lands on a ramp anchor exactly"}</p>`;
    document.body.appendChild(el);
  }

  /** Headless smoke suite (?selftest=1): exercises the booted
   *  pipeline end-to-end and reports results into the DOM so a
   *  headless browser (or a human) can verify. Kernel-level only:
   *  no project knowledge, no renderer internals. */
  async _selftest() {
    const m = this.state.model;
    const t = (name, ok, extra) => ({ name, ok: !!ok,
      extra: extra === undefined ? "" : String(extra) });
    const checks = [];
    // a check that cannot apply to this graph (no branch to
    // open, no literature, …) is skipped, not failed: the suite
    // tests the app's behavior on whatever graph it is given
    const skipped = [];
    const skip = (name, why) => skipped.push({ name, why });
    const vis0 = this.visibleIds();
    const isAttr = (id) =>
      this.registry.resolve("Layouter").isAttribute(m, id);
    checks.push(t("ready", this.state.ready));
    checks.push(t("model nodes > 0", m.nodes().length > 0,
      m.nodes().length));
    checks.push(t("model edges > 0 when >1 node",
      m.nodes().length === 1 || m.edges().length > 0,
      m.edges().length));
    checks.push(t("header shows brand",
      this._els.header.textContent.includes("reach")));
    // regression guard: the brand must be a row — a sized logo and
    // the wordmark to its right, on the floating chip. (A 425b4a3
    // patch once deleted these rules; nothing caught it.)
    checks.push(t("header brand in a row", (() => {
      const b = this._els.header.querySelector(".hdr-brand");
      const s = b?.querySelector("svg"), w = b?.querySelector(".wordmark");
      if (!b || !s || !w) return false;
      const sb = s.getBoundingClientRect(), wb = w.getBoundingClientRect();
      return getComputedStyle(b).display === "flex" &&
        Math.round(sb.height) <= 64 && wb.left > sb.right - 1;
    })()));
    // the brand is the brand — pure display: its click opens
    // nothing (the root's own story lives on the canvas hub)
    {
      const sel0 = this.state.selection;
      this._els.header.querySelector(".hdr-brand").click();
      checks.push(t("the brand is inert",
        this.state.selection === sel0 &&
          !this._els.main.classList.contains("detail-open"),
        this.state.selection));
    }
    checks.push(t("canvas mounted",
      !!(this.renderer.g && this.renderer.g.ownerSVGElement)));
    // the native grey tooltip is banned app-wide: the browser's
    // own hover box never speaks — where a hint helps, the app
    // tells it its own way (the node card, the badge lift)
    checks.push(t("no native tooltip anywhere",
      !document.querySelector("svg title") &&
        !document.querySelector("[title]"),
      document.querySelector("[title]") ?
        "a title attribute lives" : "clean"));
    // Safari's own grey box: it speaks the full text of
    // ellipsis-truncated elements on hover — every truncated
    // element must carry the empty block child that gags it
    // (Chrome never shows the box; Safari always would)
    checks.push(t("no safari truncation box",
      [...document.querySelectorAll("*")]
        .filter(e => getComputedStyle(e).textOverflow === "ellipsis")
        .every(e => {
          const a = getComputedStyle(e, "::after");
          return a.display === "block" && a.content !== "none";
        }),
      "an ellipsis element lacks the gag"));
    checks.push(t("startCollapsed applied",
      (m.meta().startCollapsed || [])
        .every(p => this.state.collapsed.has(p)),
      [...this.state.collapsed].join(",")));
    checks.push(t("collapsed subtrees hidden",
      [...this.state.collapsed].every(c =>
        m.subtree(c).every(id => vis0.has(id)
          ? (m.parent(id) === c && isAttr(id) && !isAttr(c))
          : true))));;
    // the probe node is chosen by what the checks need, never by
    // its place in the data: a topic (papers and bundles are not
    // canvas nodes), not the root, drawn right now, with a
    // searchable first word. The middle of those keeps the pick
    // deterministic on any graph
    const probeable = [...this.visibleIds()].map(id => m.get(id))
      .filter(n => n && n.kind !== "literature" && n.id !== m.rootId() &&
        !this.registry.resolve("Layouter").isAttribute(m, n.id) &&
        ((n.title || "").split(/\s+/)[0] || "").length > 2);
    const someId = (probeable[Math.floor(probeable.length / 2)] ||
      m.nodes()[Math.floor(m.nodes().length / 2)]).id;
    this.select(someId);
    const docEl = this._els.detail.querySelector(".detail-doc");
    const secsEl = this._els.detail.querySelector(".detail-sections");
    checks.push(t("select → detail open",
      this._els.detail.classList.contains("open")));
    checks.push(t("select → detail has content",
      ((docEl && docEl.textContent) ||
       (secsEl && secsEl.textContent) || "").trim().length > 0));
    checks.push(t("selection recorded",
      this.state.selection === someId, someId));
    // the URL mirrors the selection: #n= deep-links the node —
    // the link a new tab re-opens on — with the rail's own
    // word riding along when the reader keeps it open
    const someHash = "#n=" + encodeURIComponent(someId);
    checks.push(t("selection mirrored in the hash",
      location.hash === someHash ||
        location.hash === someHash + "&rail=1",
      location.hash));
    // the selection must PAN the fixed view off the hub center:
    // the selected node centered, not the hub (regression guard
    // for the focusNode pan)
    checks.push(t("select pans the view to the node", (() => {
      const c = this._els.canvas, v = this.renderer.view;
      return !!v && Math.abs(v.x - c.clientWidth / 2) +
        Math.abs(v.y - c.clientHeight / 2) > 1;
    })()));
    // browser-like panel navigation: back/forward return through
    // the visited history (regression guard for the tab system)
    {
      const dEl = this._els.detail;
      const firstId = this.state.selection;
      const firstTitle =
        dEl.querySelector(".detail-title").textContent;
      const secondId = [...this.visibleIds()].find(id =>
        id !== firstId && m.get(id).kind !== "literature");
      this.select(secondId);
      const secondTitle =
        dEl.querySelector(".detail-title").textContent;
      dEl.querySelector(".nav-back").click();
      const backTitle =
        dEl.querySelector(".detail-title").textContent;
      dEl.querySelector(".nav-fwd").click();
      const fwdTitle =
        dEl.querySelector(".detail-title").textContent;
      checks.push(t("tab back/forward navigate",
        backTitle === firstTitle && fwdTitle === secondTitle &&
        secondTitle !== firstTitle,
        backTitle + " | " + fwdTitle));
      // the canvas's node menu speaks the strip's language too:
      // "open in new tab" pushes a fresh IN-APP tab, and closing
      // it puts the strip back — never a browser tab
      {
        const strip = this._els.detail.querySelector(".tab-strip");
        const n0 = strip.querySelectorAll(".tab").length;
        const id3 = [...this.visibleIds()].find(id =>
          m.get(id).kind !== "literature" &&
          id !== this.state.selection &&
          this._els.canvas
            .querySelector(`g[data-id="${CSS.escape(id)}"]`));
        if (id3) {
          this.detail.openTab(id3);
          const tabs = strip.querySelectorAll(".tab");
          const want3 = m.get(id3).paperTitle || m.get(id3).title;
          checks.push(t("the menu opens an in-app tab",
            tabs.length === n0 + 1 &&
              this.state.selection === id3 &&
              (strip.querySelector(".tab.active .tab-title")
                || {}).textContent === want3,
            `${tabs.length} tabs (was ${n0})`));
          strip.querySelector(".tab.active .tab-x").click();
          checks.push(t("closing the tab restores the strip",
            strip.querySelectorAll(".tab").length === n0,
            strip.querySelectorAll(".tab").length + " tabs"));
        }
      }
    }
    // folds stand OPEN by default and remember a manual say:
    // close this one, navigate away and back — it must have
    // been open first and stayed closed after (regression guard)
    {
      let foldId = null;
      for (const id of [...this.visibleIds()].slice(0, 30)) {
        if (m.get(id).kind === "literature") continue;
        this.select(id);
        if (this._els.detail.querySelector(
            ".detail-sections .detail-fold")) { foldId = id; break; }
      }
      if (foldId) {
        const fold0 = this._els.detail.querySelector(
          ".detail-sections .detail-fold");
        const wasOpen = fold0.classList.contains("open");
        fold0.querySelector(".detail-fold-head").click();
        const otherId = [...this.visibleIds()].find(
          id => id !== foldId && m.get(id).kind !== "literature");
        this.select(otherId);
        this.select(foldId);
        const fold = this._els.detail.querySelector(
          ".detail-sections .detail-fold");
        checks.push(t("folds open by default and remember a close",
          wasOpen && !!fold && !fold.classList.contains("open"), foldId));
      }
    }
    // navigate into a collapsed subtree from outside
    if (this.state.collapsed.size) {
      const c = [...this.state.collapsed][0];
      const leaf = m.subtree(c)[0];
      if (leaf) {
        this.select(leaf);
        checks.push(t("nav into collapsed expands",
          this.visibleIds().has(leaf), leaf));
        this.toggleCollapse(c); // restore fold for tidiness
      }
    }
    const probe = m.nodes().find(n => (n.title || "").trim()) || m.get(someId);
    const hits = m.search(probe.title.split(" ")[0], 3);
    checks.push(t("search works", hits.length > 0, hits.length));
    // the graph search: the bar lights its hits and greys the
    // world to them — no selection needed, the query is its own
    // stage — and Enter walks, each hit an ordinary pick
    {
      const qEl = this._els.canvas.querySelector(".gfind-q");
      const word = (m.get(someId).title || "").split(/\s+/)[0];
      if (qEl && word && word.length > 2) {
        this.select(null);
        qEl.value = word;
        this._searchRun();
        const s = this.state.search;
        const mine = this._els.canvas.querySelector(
          `g[data-id="${CSS.escape(someId)}"]`);
        checks.push(t("search lights its hits",
          !!s && s.hits.has(someId) && !!mine &&
            !mine.classList.contains("dim") &&
            !!mine.querySelector(".hit-ring"),
          `${word} → ${s ? s.hits.size : 0} hits, ring on`));
        // the world greys to the hits — but the hub anchors any
        // stage (its own paint, never dim), and a hit's
        // satellites ride their owner's light
        const lay = this.registry.resolve("Layouter");
        const ownerOf = (id) => {
          let cur = id;
          while (cur && lay.isAttribute(m, cur)) cur = m.parent(cur);
          return cur;
        };
        const off = [...this.visibleIds()].find(id =>
          id !== m.rootId() && !s.hits.has(id) &&
          !(lay.isAttribute(m, id) && s.hits.has(ownerOf(id))) &&
          this._els.canvas
            .querySelector(`g[data-id="${CSS.escape(id)}"]`));
        const og = off && this._els.canvas
          .querySelector(`g[data-id="${CSS.escape(off)}"]`);
        if (og) checks.push(t("search greys the world to them",
          og.classList.contains("dim"), off));
        else skip("search greys the world to them",
          "the probe query matches every drawn non-hub node");
        // the two lit languages: the chain lights its path,
        // the query lights its landings — a hit's NODE alone,
        // never the edge into it
        {
          const hit = [...s.hits].find(h =>
            this._els.canvas.querySelector(
              `path[data-to="${CSS.escape(h)}"]`));
          if (hit) {
            const g = this._els.canvas
              .querySelector(`g[data-id="${CSS.escape(hit)}"]`);
            const edge = this._els.canvas
              .querySelector(`path[data-to="${CSS.escape(hit)}"]`);
            checks.push(t("a hit lights its node, not its edge",
              g && !g.classList.contains("dim") && edge &&
                edge.getAttribute("opacity") !== null &&
                +edge.getAttribute("opacity") < 1,
              hit));
          }
        }
        this._searchWalk(1);
        // the walk never picks: the camera glides, the rose
        // ring moves — the selection stays untouched, the pick
        // belongs to the window's page navigator alone
        checks.push(t("the walk visits without picking",
          this.state.selection === null && !!s.cur &&
            s.hits.has(s.cur) && (() => {
              const g = this._els.canvas
                .querySelector(`g[data-id="${CSS.escape(s.cur)}"]`);
              // The hub is a bare mark/title, never a boxed node
              // with a hit ring (the same rule on every project).
              return !g || s.cur === this.hubId() ||
                !!g.querySelector(".hit-ring.cur");
            })(),
          s.cur));
        // the match window belongs to the walked hit alone, the
        // lit search's law: hovering another hit never raises
        // it — the pick does, arming it at the camera's landing.
        // And the hits keep ONE hover voice under a live
        // search: the card alone — the stage stands exactly as
        // the query baked it (no spine, no lifted badges, no
        // surfaced arcs), while the card tells the hit's story
        {
          const visHit = [...s.hits].find(h =>
            this._els.canvas
              .querySelector(`g[data-id="${CSS.escape(h)}"]`));
          this.renderer._hover(visHit);
          const winOnHover = !!this._els.canvas
            .querySelector(".lit-findwin");
          // the card parks in the body, at the canvas's corner
          // — outside the canvas's own DOM
          const cardOnHover = !!document
            .querySelector("body > .lit-card:not(.lit-findwin)");
          const stageStood = [...this._els.canvas
            .querySelectorAll("g[data-id]")]
            .every(el => el.classList.contains("badge") ||
              el.style.opacity === "");
          this.renderer._hover(null);
          this._searchWinKill();
          this.select(visHit);
          const armed = !!(this._gWinT || this._gWin);
          checks.push(t("the window rides the pick, not the hover",
            !winOnHover && armed, visHit));
          checks.push(t("a hit's hover keeps only its card",
            cardOnHover && stageStood, visHit));
          this._searchWinKill();
        }
        // the jump: a hit clicked under a live search lands the
        // walk on it — the index and count move to its place,
        // the window rises at once, and the selection is left
        // exactly as it was (the click never picks)
        {
          const list = [...s.hits];
          const rend = list
            .map(h => ({ h }))
            .filter(({ h }) => this._els.canvas
              .querySelector(`g[data-id="${CSS.escape(h)}"]`));
          if (rend.length) {
            const target = rend[rend.length - 1].h;
            // the jump lands on the node's FIRST landing — the
            // count is the landing's own index in the walk
            const oi = s.occ.findIndex(o => o.id === target);
            const selBefore = this.state.selection;
            this._searchJump(target);
            checks.push(t("a clicked hit jumps the walk",
              this.state.selection === selBefore &&
                s.cur === target &&
                this._gCnt.textContent ===
                  (oi + 1) + "/" + s.occ.length &&
                !!(this._gWinT || this._gWin) &&
                this.renderer._focus === target,
              target));
            this._searchWinKill();
          }
        }
        // the window rides the camera: a pan moves the world,
        // and the window keeps its station beside its node —
        // never left standing on a screen the view has left.
        // (The camera is landed first — a sync context leaves
        // the walk's glide armed, its view committed but never
        // painted; measuring from the painted screen would
        // span the landing itself)
        {
          const s3 = this.state.search;
          const o3 = s3 && s3.occ &&
            s3.occ.find(x => x.id === s3.cur);
          this._searchWinShow(o3);
          const w = this._els.canvas.querySelector(".lit-findwin");
          const g = this._els.canvas
            .querySelector(`g[data-id="${CSS.escape(s3.cur)}"]`);
          const rel = () => {
            const a = w.getBoundingClientRect(),
              b = g.getBoundingClientRect();
            return Math.round(a.left - b.left) + ":" +
              Math.round(a.top - b.top);
          };
          const R = this.renderer, keep = { ...R.view };
          R._setView(keep, false);        // land where the walk headed
          const cv = this._els.canvas.getBoundingClientRect();
          // the window rides its node only where it has room beside
          // it; at the canvas's edge it parks. Place the node near
          // the left edge, where its window fits to its right even
          // after the pan, so the check measures the riding and not
          // the edge, on any graph and any node. A canvas too narrow
          // for a node and its window has nothing to measure
          const gb = g.getBoundingClientRect(), toward = 60;
          const room = 20 + toward + gb.width + 14 + w.offsetWidth + 8;
          if (room > cv.width) {
            skip("the window rides the camera",
              "the canvas is too narrow for a node and its window");
          } else {
            const home = { k: keep.k,
              x: keep.x + (cv.left + 20) - gb.left,
              y: keep.y + (cv.top + cv.height / 2) - (gb.top + gb.height / 2) };
            R._setView(home, false);
            const wL0 = w.getBoundingClientRect().left;
            const before = rel();
            R._setView({ k: home.k, x: home.x + toward,
              y: home.y }, false);
            const after = rel();
            const dw = w.getBoundingClientRect().left - wL0;
            checks.push(t("the window rides the camera",
              !!w && !!g && before === after &&
                Math.abs(dw - toward) < 2,
              before + " → " + after + ", Δ" + Math.round(dw)));
          }
          R._setView(keep, false);
          // the window lives WITH its node, on the main canvas
          // alone: scrolled fully off-screen, the card goes
          // with it — hidden, never stranded clamped at an
          // edge — and scrolls back with it
          R._setView({ k: keep.k, x: keep.x - 9000,
            y: keep.y }, false);
          const gone = w.style.display === "none";
          R._setView(keep, false);
          const back = w.style.display !== "none" &&
            w.getBoundingClientRect().width > 0;
          checks.push(t("the window leaves with its node",
            gone && back, ""));
          this._searchWinKill();
        }
        // the window tells the node's OWN tally — how many
        // times the query lands in its fields, never the
        // graph-wide count of hit nodes (the lit findwin's
        // own number: "how many hits this node carries")
        {
          this._searchFields.clear();
          this._searchFields.add("title");
          this._searchFields.add("summary");
          const m = this.state.model;
          let found = null;
          for (const n of m.nodes()) {
            if (n.kind === "literature") continue;
            const title = (n.paperTitle || n.title || "")
              .toLowerCase();
            for (const wd of title.split(/[^a-z-]+/)) {
              if (wd.length < 4) continue;
              const c = this._searchTally(n, wd);
              if (c >= 2) { found = { wd, id: n.id, c }; break; }
            }
            if (found) break;
          }
          if (found) {
            this._gqEl.value = found.wd;
            this._searchRun();
            const s2 = this.state.search;
            const o2 = s2 && s2.occ.find(x => x.id === found.id);
            this._searchWinShow(o2);
            const tally = this._els.canvas
              .querySelector(".lit-findwin-c");
            const want = found.c + " hit" +
              (found.c === 1 ? "" : "s");
            checks.push(t("the window tells the node's own tally",
              !!tally && tally.textContent === want &&
                s2.hits.has(found.id),
              tally ? tally.textContent + " (want " + want + ")"
                : "none"));
            this._searchWinKill();
          }
        }
        // a pick under a live search connects the pane, but the
        // canvas stays the query's ONE language: no chain, no
        // rim, no turn — and the walk after the pick keeps the
        // stage pure, nothing of the pick lingering on it
        {
          const s2 = this.state.search;
          const hit = s2 && [...s2.hits][0];
          if (hit) {
            const anc = [...(m.ancestors(hit) || [])]
              .find(a => a !== m.rootId() && !s2.hits.has(a));
            const rot0 = this.renderer.rot;
            this.select(hit);
            // the rim is the box rect's stroke — the hit-ring
            // rect comes first in the group, so skip it
            const rimOn = (id) => {
              const g = this._els.canvas
                .querySelector(`g[data-id="${CSS.escape(id)}"]`);
              const b = g && g.querySelector("rect:not(.hit-ring)");
              return !!b && b.getAttribute("stroke") !== null;
            };
            // the chain stays dark: an ancestor outside the
            // findings greys with the world — the pick lights
            // no "other nodes" (the chain's own members that
            // happen to be hits light as hits, never as chain)
            const ancG = anc && this._els.canvas
              .querySelector(`g[data-id="${CSS.escape(anc)}"]`);
            const chainQuiet = !anc ||
              ancG.classList.contains("dim");
            const pure = this.state.selection === hit &&
              !rimOn(hit) && chainQuiet &&
              this.renderer.rot === rot0;
            // the walk after the pick: the stage stays pure —
            // the camera follows the hits, the pick paints
            // nothing that lingers
            this._searchWalk(1);
            const walkedPure = this.state.search === s2 &&
              !rimOn(hit);
            checks.push(t("a pick under a live search keeps the stage pure",
              pure && walkedPure, hit));
            // pane navigation to a node OUTSIDE the findings
            // ends the search: the reading moved on, and the
            // usual connection language takes the canvas back —
            // the rim returns, the view pans to the node
            const away = m.nodes().find(n =>
              n.kind !== "literature" && !s2.hits.has(n.id) &&
              n.id !== m.rootId());
            if (away) {
              this.detail._goto(away.id);
              const ended = this.state.search === null;
              // the kill empties the bar itself: no killer
              // leaves the query's ghost over a dead stage
              const barCleared = this._gqEl.value === "";
              const usual = this.state.selection === away.id &&
                this.renderer._focus === away.id &&
                rimOn(away.id);
              checks.push(t("pane navigation away ends the search",
                ended && usual && barCleared, away.id));
            }
            // and navigating to a hit keeps the search alive:
            // the stage stands, the pick paints nothing
            this._gqEl.value = word;
            this._searchRun();
            const s3 = this.state.search;
            const otherHit = s3 && [...s3.hits]
              .find(h => h !== this.state.selection);
            if (s3 && otherHit) {
              this.detail._goto(otherHit);
              const stayed = this.state.search === s3 &&
                this.state.selection === otherHit &&
                !rimOn(otherHit);
              checks.push(t("pane navigation to a hit keeps the search",
                stayed, otherHit));
              // locate on a hit's tab re-pairs with the JUMP's
              // own voice: the index moves to the node's FIRST
              // landing, the count tells it, the rose ring
              // follows — the search stands
              this.detail._locate();
              const s4 = this.state.search;
              const hi4 = s4 ? s4.occ.findIndex(x => x.id === otherHit)
                : -1;
              checks.push(t("locate on a hit's tab takes the jump's voice",
                !!s4 && s4 === s3 && s4.cur === otherHit &&
                  this._searchHi === hi4 &&
                  this.state.selection === otherHit &&
                  this._gCnt.textContent ===
                    (hi4 + 1) + "/" + s4.occ.length,
                otherHit));
              // the navigator's RIGHT click opens the hit as its
              // OWN tab — the same context menu the graph's
              // nodes and the pane's links speak — and the
              // search stands: a hit destination keeps the stage
              const o3 = s3.occ.find(x => x.id === otherHit);
              this._searchWinShow(o3);
              const tabs0 = this.detail.tabs.length;
              const nav = this._els.canvas
                .querySelector(".lit-findwin-open");
              nav.dispatchEvent(new MouseEvent("contextmenu",
                { bubbles: true, cancelable: true }));
              const mi = this._els.canvas
                .querySelector(".ctx-menu button");
              const menuUp = !!mi &&
                mi.textContent === "open in new tab";
              if (mi) mi.click();
              checks.push(t("the navigator right-clicks into its own tab",
                menuUp && this.detail.tabs.length === tabs0 + 1 &&
                  this.state.selection === otherHit &&
                  this.state.search === s3,
                otherHit));
              this._searchWinKill();
              // the menu's tab folds back: the flow below
              // expects the single tab the earlier navigations
              // left standing
              this.detail._closeTab(this.detail.active);
            }
          }
        }
        qEl.value = "";
        this._searchKill();
      }
    }
    // selection greys everything off the lit spine: the chosen
    // node, its path to the root, its subtree to the leaves
    {
      const pick = [...this.visibleIds()].find(id =>
        id !== m.rootId() && (m.children(id) || []).length &&
        m.get(id).kind !== "literature");
      if (pick) {
        this.select(pick);
        const want = new Set([pick, m.rootId(),
          ...m.subtree(pick), ...m.ancestors(pick)]);
        const isAttr = this.registry.resolve("Layouter").isAttribute;
        for (const a of m.ancestors(pick))
          for (const c of m.children(a) || [])
            if (isAttr(m, c)) want.add(c);   // satellites ride lit owners
        // the selection's CROSS-REFERENCES stay lit with their
        // arcs: the nodes the chosen node references surface
        // instead of ghosting with the rest
        const crossOf = new Set();
        for (const e of m.edges())
          if (e.type !== "contains") {
            if (e.from === pick) { want.add(e.to); crossOf.add(e); }
            else if (e.to === pick) { want.add(e.from); crossOf.add(e); }
          }
        const gs = [...this._els.canvas.querySelectorAll("g[data-id]")];
        const litIds = gs.filter(g => !g.classList.contains("dim"))
          .map(g => g.getAttribute("data-id"));
        const dimIds = gs.filter(g => g.classList.contains("dim"))
          .map(g => g.getAttribute("data-id"));
        checks.push(t("selection greys the off-spine nodes",
          gs.length > 1 &&
          litIds.every(x => want.has(x)) &&
          dimIds.every(x => !want.has(x)) &&
          litIds.length + dimIds.length === gs.length, pick));
        // and the turn keeps every label readable: no text goes
        // past the vertical on screen (the hub counter-rotates
        // and stays upright by construction)
        if (this.renderer.rot) {
          const th = this.renderer.rot * 180 / Math.PI;
          const bad = gs
            .filter(g => g.getAttribute("data-id") !== m.rootId())
            .filter(g => g.getAttribute("transform"))   // badges ride owners
            .filter(g => {
              const r = parseFloat((g.getAttribute("transform")
                .match(/rotate\(([-\d.]+)\)/) || [0, 0])[1]);
              const a = r + th;
              return a > 90.01 || a <= -90.01;
            });
          checks.push(t("turn flips upside-down labels",
            bad.length === 0, bad.length));
        }
        // the dotted web SLEEPS at selection too: only the chosen
        // node's own arcs surface, and a reference lights the
        // NODE, never the tree edge into it. The pick may carry
        // no references of its own — walk to one that does
        // (after the turn check: the walk reselects, and the
        // turn must not be read mid-glide)
        {
          let pid = pick;
          if (!crossOf.size) {
            const xe = [...m.edges()].find(e =>
              e.type !== "contains" &&
              this._els.canvas
                .querySelector(`g[data-id="${CSS.escape(e.from)}"]`) &&
              this._els.canvas
                .querySelector(`g[data-id="${CSS.escape(e.to)}"]`));
            if (xe) { pid = xe.from; this.select(pid); }
          }
          const xp = [...this._els.canvas
            .querySelectorAll("[data-a][data-b]")];
          const opOf = (p) => +getComputedStyle(p).opacity;
          const mine = xp.filter(p => p.dataset.a === pid ||
            p.dataset.b === pid);
          if (mine.length) {
            checks.push(t("selection surfaces its cross arcs",
              mine.every(p => opOf(p) > 0) &&
              xp.filter(p => opOf(p) > 0).length === mine.length,
              `${mine.filter(p => opOf(p) > 0).length} of ` +
                `${mine.length}, ${xp.length} arcs`));
            // the reference lights the NODE alone: its box stays
            // lit while the tree edge into it stays a ghost —
            // the arc states the reference, never a lineage
            const spine0 = new Set([pid, m.rootId(),
              ...m.subtree(pid), ...m.ancestors(pid)]);
            const xe2 = mine.find(p => {
              const far = p.dataset.a === pid
                ? p.dataset.b : p.dataset.a;
              return !spine0.has(far) && this._els.canvas
                .querySelector(`g[data-id="${CSS.escape(far)}"]`);
            });
            if (xe2) {
              const far = xe2.dataset.a === pid
                ? xe2.dataset.b : xe2.dataset.a;
              const pe = this._els.canvas
                .querySelector(`path[data-to="${CSS.escape(far)}"]`);
              const gb = this._els.canvas
                .querySelector(`g[data-id="${CSS.escape(far)}"]`);
              checks.push(t("a reference lights the node, not its edge",
                !!pe && !!gb && !gb.classList.contains("dim") &&
                  opOf(pe) < .2,
                `edge ${pe && opOf(pe)}, box ` +
                  `${gb && !gb.classList.contains("dim")}`));
            }
          }
        }
      }
    }
    // the fold speaks ONE language on both sides of the canvas:
    // the edge chevron OPENS, the pane's own ✕ CLOSES — and
    // the rail's fold rides the URL (#rail=1)
    {
      const main = this._els.main;
      const wasClosed = main.classList.contains("rail-closed");
      main.querySelector(".rail-toggle").click();
      const opened = !main.classList.contains("rail-closed");
      const railWord = /(?:^|&)rail=1(?:&|$)/
        .test(location.hash.slice(1));
      main.querySelector(".rail-close").click();
      checks.push(t("rail: chevron opens, ✕ closes",
        wasClosed && opened && railWord &&
        main.classList.contains("rail-closed"), location.hash));
    }
    // the CONNECTION is the pair's law: a rimmed, camera-owned
    // node is the node whose page stands in the active tab.
    // The pane's ✕ closes the pane AND breaks the connection —
    // the rim is gone, the camera holds its view but goes
    // free; the chevron reopens on the tab it stood on WITHOUT
    // re-selecting; the locate button alone re-pairs the two.
    // A background click deselects but never touches the pane,
    // and the last tab's close leaves the empty state standing
    {
      const main = this._els.main, d = this._els.detail;
      this.select(someId);
      const view0 = { ...this.renderer.view };
      d.querySelector(".detail-close").click();
      const folded = !main.classList.contains("detail-open") &&
        !d.classList.contains("open") &&
        this.state.selection === null;
      const viewKept = JSON.stringify(view0) ===
        JSON.stringify(this.renderer.view);
      main.querySelector(".pane-toggle").click();
      const reopened = main.classList.contains("detail-open") &&
        d.classList.contains("open") &&
        !d.classList.contains("pane-empty");
      // reopening never re-selects: the pair stays split until
      // the reader asks for it
      const stayedSplit = this.state.selection === null;
      const loc = d.querySelector(".detail-locate");
      const locArmed = !!loc && !loc.disabled;
      loc.click();
      const resynced = this.state.selection === someId &&
        this.renderer._focus === someId;
      this.select(null);
      const kept = main.classList.contains("detail-open") &&
        d.classList.contains("open");
      checks.push(t("pane: ✕ breaks the connection, › reopens, ⌖ re-pairs",
        folded && viewKept && reopened && stayedSplit &&
          locArmed && resynced && kept, ""));
      d.querySelector(".tab.active .tab-x").click();
      checks.push(t("the last tab's ✕ leaves the empty state",
        d.classList.contains("pane-empty") &&
        main.classList.contains("detail-open") &&
        d.querySelector(".detail-locate").disabled, ""));
    }
    // the connection at the strip: closing the tab the reader
    // stands on is the SYSTEM's focus change — the neighbor
    // takes the strip and its page renders, but the canvas
    // selects nothing and pans nowhere. A background tab's
    // close changes no focus at all: the pair survives it
    {
      const d = this._els.detail, D = this.detail;
      this.select(someId);
      const other = m.nodes().find(n =>
        n.id !== someId && n.kind !== "literature");
      this.detail.openTab(other.id);
      const two = D.tabs.length === 2 && D.active === 1 &&
        this.state.selection === other.id;
      // GOING to an older tab is pane-local — the chevron
      // reopen's law, not the new tab's: the strip stands on
      // its page, the canvas keeps its own selection and
      // camera — nothing selects, nothing pans, no highlight
      // rises on the node behind the tab
      d.querySelector('.tab[data-i="0"]').click();
      const switched = D.active === 0 &&
        D._shownId === someId &&
        this.state.selection === other.id &&
        this.renderer._focus === other.id;
      d.querySelector('.tab[data-i="1"]').click();
      const backSel = D.active === 1 &&
        D._shownId === other.id &&
        this.state.selection === other.id;
      checks.push(t("going to an older tab never selects",
        two && switched && backSel, ""));
      // close the BACKGROUND tab: the pair with the active
      // page survives untouched
      d.querySelector('.tab[data-i="0"] .tab-x').click();
      const survived = this.state.selection === other.id &&
        D.tabs.length === 1 && D.active === 0;
      checks.push(t("a background tab's close keeps the pair",
        two && survived, ""));
      // re-open the first tab and stand on it, then close the
      // ACTIVE one: the neighbor takes the strip, the
      // connection drops, the camera holds and goes free —
      // and locate re-pairs it
      this.detail.openTab(someId);
      const stood = D.active === 1 && this.state.selection === someId;
      const view1 = { ...this.renderer.view };
      d.querySelector(".tab.active .tab-x").click();
      const dropped = this.state.selection === null &&
        D.tabs.length === 1 && D.active === 0 &&
        D.tabs[0].hist[D.tabs[0].pos] === other.id &&
        this.renderer._focus === null;
      const held = JSON.stringify(view1) ===
        JSON.stringify(this.renderer.view);
      const loc = d.querySelector(".detail-locate");
      loc.click();
      const paired = this.state.selection === other.id &&
        this.renderer._focus === other.id;
      checks.push(t("the active tab's ✕ drops the pair; ⌖ re-pairs",
        stood && dropped && held && paired, ""));
      d.querySelector(".tab.active .tab-x").click();
    }
    // the locate button greys where the graph has nothing to
    // say: a paper's page is pane reading, not a graph node
    {
      const paper = m.nodes().find(n =>
        n.kind === "literature" && !((m.children(n.id) || []).length));
      if (paper) {
        this.detail.openTab(paper.id);
        const loc = this._els.detail
          .querySelector(".detail-locate");
        const grey = !!loc && loc.disabled;
        this._els.detail.querySelector(".tab.active .tab-x").click();
        checks.push(t("locate greys on a paper's page",
          grey && !this.detail.tabs.length, paper.id));
      }
    }
    // a literature bundle stands FOR its owner: its tab's
    // locate is ARMED, and it locates the owner — the camera
    // pans onto the owner's node while the tab keeps the
    // bundle's own page
    {
      const bundle = m.nodes().find(n =>
        n.kind === "literature" && (m.children(n.id) || []).length);
      if (bundle) {
        const own = m.parent(bundle.id);
        const d = this._els.detail;
        this.detail.openTab(bundle.id);
        const loc = d.querySelector(".detail-locate");
        const armed = !!loc && !loc.disabled;
        loc.click();
        const tb = this.detail.tabs[this.detail.active];
        const located = this.state.selection === bundle.id &&
          this.renderer._litOwner(this.state.selection) === own &&
          this.renderer._focus === own &&
          tb && tb.hist[tb.pos] === bundle.id;
        d.querySelector(".tab.active .tab-x").click();
        checks.push(t("a bundle's locate speaks its owner's name",
          armed && located, bundle.id));
      }
    }
    // the locate button explains itself: hovering arms the
    // strip's own patience, and the card — the app's box,
    // never the platform's grey one — says what the ⌖ does,
    // parked under the button; leaving lays it down
    {
      const d = this._els.detail;
      const loc = d.querySelector(".detail-locate");
      this.select(someId);
      const armed = !loc.disabled;
      loc.dispatchEvent(new PointerEvent("pointerenter"));
      const patience = !!this.detail._tabCardTimer;
      this.detail._locCard();
      const card = d.querySelector(".lit-tabname");
      const says = !!card &&
        /focus this tab's node/.test(card.textContent);
      const under = !!card && card.getBoundingClientRect().top >=
        loc.getBoundingClientRect().bottom;
      loc.dispatchEvent(new PointerEvent("pointerleave"));
      const laid = !d.querySelector(".lit-tabname");
      checks.push(t("the locate button explains itself",
        armed && patience && says && under && laid, ""));
      this.select(null);
      const tx = d.querySelector(".tab.active .tab-x");
      if (tx) tx.click();
    }
    // the scope button explains itself: the FULL wording of a
    // label the squeezed canvas clips to an ellipsis, plus the
    // choice it opens — the app's own card, never the
    // platform's grey tooltip
    {
      const fb = this._gFieldsBtn;
      fb.dispatchEvent(new PointerEvent("pointerenter"));
      const sc = document.querySelector(".lit-card .lit-card-t");
      const says = sc && sc.textContent === fb.textContent;
      const under = sc && fb.getBoundingClientRect().bottom <=
        sc.getBoundingClientRect().top;
      fb.dispatchEvent(new PointerEvent("pointerleave"));
      const gone = !document.querySelector(".lit-card");
      checks.push(t("the scope button explains itself",
        !!(says && under && gone), ""));
    }
    // a double click is a home AND breaks the connection: the
    // rim and the turn are one law (a connected node is turned
    // horizontal) — the home unwinds the one, so it takes the
    // other; the pane keeps its page, the locate button
    // re-pairs
    {
      this.select(someId);
      // the GRAPH svg, never the brand chip's own mark: the
      // header floats inside the canvas now, and its logo is
      // an svg too — the first "svg" is no longer the graph
      const svg = this.renderer.g.ownerSVGElement;
      svg.dispatchEvent(new MouseEvent("dblclick",
        { bubbles: true, cancelable: true }));
      const broke = this.state.selection === null;
      const level = this.renderer.rot === 0;
      const paneKept =
        this._els.main.classList.contains("detail-open");
      const tabStood = !!this._els.detail
        .querySelector(".tab.active");
      checks.push(t("a double click homes and breaks the pair",
        broke && level && paneKept && tabStood, ""));
      const tx = this._els.detail
        .querySelector(".tab.active .tab-x");
      if (tx) tx.click();
    }
    // the pane's connection nodes speak the canvas's hover:
    // the pointer resting on a block drives the main graph's
    // own hover — the spine, the greying, the card — exactly
    // the rail tree's transfer, and leaving lays it down
    {
      let host = null;
      for (const n of m.nodes()) {
        if (n.kind === "literature") continue;
        const inc = m.incident(n.id) || [];
        const far = (e) => e.from === n.id ? e.to : e.from;
        if (inc.some(e =>
          (m.get(far(e)) || {}).kind !== "literature"))
          { host = n; break; }
      }
      if (host) {
        this.select(host.id);
        const blk = this._els.detail
          .querySelector(".conn-block");
        if (blk) {
          blk.dispatchEvent(new PointerEvent("pointerenter"));
          const hovOn = this.renderer._hovId === blk.dataset.id;
          const g = this._els.canvas.querySelector(
            `g[data-id="${CSS.escape(blk.dataset.id)}"]`);
          const lit = !!g &&
            g.style.opacity !== g.dataset.ghost;
          blk.dispatchEvent(new PointerEvent("pointerleave"));
          const hovOff = this.renderer._hovId === null;
          checks.push(t("pane connection hover drives the graph",
            hovOn && lit && hovOff, blk.dataset.id));
        }
        this.select(null);
        const tx = this._els.detail
          .querySelector(".tab.active .tab-x");
        if (tx) tx.click();
      }
    }
    // the hover card: hovering a node tells its story — the
    // title in the family serif, the summary's start as a hint
    // below, parked in the canvas's bottom corner (the lit
    // view's paper card, same language); leaving lays it down
    {
      const g = this._els.canvas.querySelector(
        'svg g[data-id]:not(.badge):not([data-id="."])');
      if (g) {
        const id = g.getAttribute("data-id");
        const title = (m.get(id) || {}).title;
        g.dispatchEvent(new PointerEvent("pointerover",
          { bubbles: true }));
        const card = document.querySelector(".lit-card");
        checks.push(t("hovering a node shows its card",
          !!card && card.textContent.includes(title),
          card ? card.textContent.slice(0, 44) : "no card"));
        this.renderer.g.ownerSVGElement
          .dispatchEvent(new PointerEvent("pointerleave",
            { bubbles: true }));
        checks.push(t("leaving lays the card down",
          !document.querySelector(".lit-card"), "still up"));
      }
    }
    // the .md language speaks everywhere a reader meets text:
    // the module renders fat, italic, and math the VS Code way,
    // and a live hover card never shows a raw **
    {
      const h = md("**fat** and *lean*, $x^2$ inline", { inline: true });
      checks.push(t("md renders fat, italic, math",
        h.includes("<strong>fat</strong>") &&
          h.includes("<em>lean</em>") && h.includes("katex"),
        h.slice(0, 60)));
      const hb = md("$$E = m c^2$$");
      checks.push(t("md renders display math",
        hb.includes("katex-display"), hb.slice(0, 40)));
      const sectionBody = this.detail._documentBody({
        docText: "# Document title\n\nOpening.\n\n## Section\n\nFinal paragraph."
      });
      checks.push(t("detail preserves the document after subheadings",
        !sectionBody.startsWith("# Document title") &&
          sectionBody.includes("## Section") &&
          sectionBody.endsWith("Final paragraph."), sectionBody));
      const sectionNode = m.nodes().find(n =>
        n.kind !== "literature" && /^##\s+\S/m.test(n.docText || ""));
      if (sectionNode) {
        this.detail.openTab(sectionNode.id);
        checks.push(t("detail renders authored section headings",
          !!this._els.detail.querySelector(".detail-summary h2"),
          sectionNode.id));
      } else skip("detail renders authored section headings",
        "no regular node has Markdown sections");
      // the one voice, both faces: inline mode consumes block
      // markers — a clamped breath never shows a raw # — and
      // mdText gives the plain wording every text-surface
      // (search index, match window) reads
      const hi = md("# Head\n\n> quote\n\n- item\n\n```js\ncode()\n```\n" +
        "some **fat** words", { inline: true });
      const hiPlain = hi.replace(/<[^>]+>/g, "");
      checks.push(t("inline md consumes block markers",
        !hiPlain.includes("#") && !hiPlain.includes("`") &&
          !hiPlain.includes("- item") &&
          !hiPlain.includes("> quote") &&
          hi.includes("<strong>fat</strong>") &&
          hiPlain.includes("Head") && hiPlain.includes("code()"),
        hiPlain.slice(0, 60)));
      const tx = mdText("# Backtranslation\n\nTurning monolingual text " +
        "**synthetic-parallel** — a trick `reused`.");
      checks.push(t("mdText speaks the rendered words alone",
        tx === "Backtranslation Turning monolingual text " +
          "synthetic-parallel — a trick reused.",
        tx.slice(0, 60)));
      // a regular node whose breath carries a real ** pair —
      // never a literature one (its group is a badge); a stray
      // unmatched ** is honest markup, not a rendering failure
      const breath = (n) => ((n.docText ||
        n.abstract || "")
        .replace(/^(?:#[^\n]*\n+)+/, "").replace(/\s+/g, " "))
        .slice(0, 300);
      const mdN = m.nodes().find(n =>
        n.kind !== "literature" && /\*\*[^*]+\*\*/.test(breath(n)));
      if (mdN) {
        const g = this._els.canvas.querySelector(
          `svg g[data-id="${CSS.escape(mdN.id)}"]:not(.badge)`);
        if (g && g.getBoundingClientRect().width > 0) {
          g.dispatchEvent(new PointerEvent("pointerover",
            { bubbles: true }));
          const card = document.querySelector(".lit-card .lit-card-s");
          checks.push(t("the hover card renders its markdown",
            !!card && !!card.querySelector("strong") &&
              !/\*\*[^*]+\*\*/.test(card.textContent),
            card ? card.textContent.slice(0, 44) : "no card"));
          this.renderer.g.ownerSVGElement
            .dispatchEvent(new PointerEvent("pointerleave",
              { bubbles: true }));
        }
      }
    }
    // the tab's own card: a name the strip cut short is told
    // whole on hover — the app's card, never the platform's
    // grey box; an uncut name stays silent, leaving lays it
    // down
    {
      // a tab to speak for: none stands yet, so a pick raises
      // one — the pane opens with it
      if (!this._els.detail.querySelector(".tab"))
        this.select(someId);
      const tab = this._els.detail.querySelector(".tab");
      if (tab) {
        const span = tab.querySelector(".tab-title");
        const enter = () => tab.dispatchEvent(new PointerEvent(
          "pointerenter", { bubbles: true }));
        const cut = span.scrollWidth > span.clientWidth;
        enter();
        checks.push(t("the card speaks only for cut names",
          cut || !document.querySelector(".lit-card"),
          cut ? "already cut" : "silent"));
        if (!cut) span.style.width = "10px";
        // force the wrap case: the name must wrap inside the
        // card — and the card must stay only as wide as its
        // wrapped lines need
        const realName = span.textContent;
        span.textContent = "A deliberately long node title " +
          "that outgrows the card's cap and must wrap while " +
          "the card hugs it tightly around its lines";
        enter();
        // the breath: the card never speaks at once — a quick
        // pass over the tab stays silent, the native boxes'
        // own patience
        checks.push(t("the card waits its breath",
          !document.querySelector(".lit-card"),
          "spoke at once"));
        await new Promise(r => setTimeout(r, 950));
        const tc = document.querySelector(".lit-card");
        checks.push(t("hovering a cut tab shows its card",
          !!tc && tc.textContent.includes(span.textContent),
          tc ? tc.textContent.slice(0, 44) : "no card"));
        if (tc) {
          const ccs = getComputedStyle(tc);
          const tcd = tc.querySelector(".lit-card-t");
          const lcs = getComputedStyle(tcd);
          const lh = parseFloat(lcs.lineHeight) ||
            1.3 * parseFloat(lcs.fontSize);
          const nL = Math.round(
            tcd.getBoundingClientRect().height / lh);
          const cap = parseFloat(ccs.maxWidth) || 300;
          checks.push(t("the tab card hugs its centered name",
            ccs.textAlign === "center" && nL > 1 &&
              tc.getBoundingClientRect().width < cap + 1,
            `align ${ccs.textAlign}, ${nL} lines, cap ${cap}`));
        }
        tab.dispatchEvent(new PointerEvent("pointerleave",
          { bubbles: true }));
        checks.push(t("leaving the tab lays the card down",
          !document.querySelector(".lit-card"), "still up"));
        span.style.width = "";
        span.textContent = realName;
      }
    }
    // the pick survives any hover — the node ALONE, never its
    // chain: hovering another chain greys the world to that
    // chain, the picked node stays lit on its stage while its
    // own spine greys with the world; the pointer never erases
    // the pick
    {
      const sel = this.state.selection;
      const selG = sel && this._els.canvas.querySelector(
        `g[data-id="${CSS.escape(sel)}"]:not(.badge)`);
      const chain = sel ? [...m.ancestors(sel), ...m.subtree(sel)]
        .filter(x => x !== sel && x !== m.rootId()) : [];
      const chainIds = new Set(chain);
      const vis = (g) => g.getBoundingClientRect().width > 0;
      const anc = (id) => new Set(m.ancestors(id));
      // the hover target: a node from a DIFFERENT branch — its
      // chain shares no member with the pick's (the root aside),
      // so the pick's spine greys unless the hover's own
      // references light a member legitimately
      const other = selG && [...this._els.canvas.querySelectorAll(
          "g[data-id]:not(.badge):not(.dim)")]
        .find(g => {
          if (g === selG || g.closest("[data-hub]") || !vis(g))
            return false;
          const oid = g.getAttribute("data-id");
          return !chainIds.has(oid) &&
            ![...anc(oid)].some(a => chainIds.has(a));
        });
      if (selG && other) {
        // the pick's chain members the hover cannot light: not
        // on its spine (different branch), not its references'
        // far ends — these MUST grey; one that lights despite
        // both is the chain riding along
        const oid = other.getAttribute("data-id");
        const oSub = new Set(m.subtree(oid));
        const oXr = new Set();
        for (const e of m.edges())
          if (e.type !== "contains") {
            if (e.from === oid) oXr.add(e.to);
            else if (e.to === oid) oXr.add(e.from);
          }
        const witIds = chain.filter(x => !anc(oid).has(x) &&
          !oSub.has(x) && !oXr.has(x));
        const wits = witIds.map(x => this._els.canvas.querySelector(
            `g[data-id="${CSS.escape(x)}"]:not(.badge)`))
          .filter(g => g && vis(g));
        other.dispatchEvent(new PointerEvent("pointerover",
          { bubbles: true }));
        const ghosted = [...this._els.canvas.querySelectorAll(
            "g[data-id]:not(.badge)")]
          .some(g => vis(g) && g.style.opacity === g.dataset.ghost);
        const grey = wits.filter(g =>
          g.style.opacity === (g.dataset.ghost || ""));
        checks.push(t("the pick survives a hover — the node alone",
          selG.style.opacity === (selG.dataset.full || "") &&
            ghosted && (!wits.length || grey.length === wits.length),
          `sel ${selG.style.opacity}/${selG.dataset.full}, ` +
            `chain grey ${grey.length}/${wits.length}`));
        this.renderer.g.ownerSVGElement
          .dispatchEvent(new PointerEvent("pointerleave",
            { bubbles: true }));
        // the cleared pointer hands the stage back to the bake:
        // the selection's full chain lights again underneath
        checks.push(t("clearing the hover restores the chain",
          !wits.length ||
            wits.every(g => g.style.opacity === "" ||
              g.style.opacity === (g.dataset.full || "")),
          `restored ${wits.filter(g => g.style.opacity === "" ||
            g.style.opacity === (g.dataset.full || "")).length}` +
            `/${wits.length}`));
      }
    }
    // ---- the graph tabs: every node is a potential hub ----
    {
      const sel0 = this.state.selection;
      // a world to open: any research node with children,
      // standing visible on the canvas
      const cand = [...vis0].find(id =>
        id !== m.rootId() && !isAttr(id) &&
        (m.children(id) || []).some(c => !isAttr(c)) &&
        this._els.canvas
          .querySelector(`g[data-id="${CSS.escape(id)}"]`));
      if (cand) {
        // turn the home first, so the world's fresh orientation
        // is proven against a carried-over turn — each world
        // owns its orientation, and the lone branch below must
        // read perfectly horizontal whatever the home was left in
        const turner = [...vis0].find(id =>
          id !== cand && !isAttr(id) &&
          this._els.canvas
            .querySelector(`g[data-id="${CSS.escape(id)}"]`));
        if (turner) this.select(turner);
        // the home's reader as it stands when the world opens —
        // the turner's own pair included
        const homeSel = this.state.selection;
        const homeShown = this.detail._shownId;
        const rotBefore = this.renderer.rot;
        // the center node's own tree voice, captured at home
        const rootDot = document.querySelector(
          `.tree-row[data-id="${CSS.escape(m.rootId())}"] .tree-dot`);
        const rootBg = rootDot && rootDot.style.background;
        this.graphOpen(cand);
        const world = new Set([cand, ...m.subtree(cand)]);
        // a fresh world arrives standing on its hub's own page
        // — the new tab's own connection moment — and at its
        // own zero, no turn carried over from the view before
        const ltb0 = this.detail.tabs[this.detail.active];
        checks.push(t("a fresh world arrives on its hub's page",
          ltb0 && ltb0.hist[ltb0.pos] === cand &&
            this.state.selection === cand,
          this.state.selection));
        checks.push(t("a fresh world stands at its own zero",
          this.renderer.rot === 0,
          `was ${rotBefore.toFixed(3)}, now ` +
            `${this.renderer.rot.toFixed(3)}`));
        checks.push(t("open graph stands in its world",
          this.state.viewRoot === cand && this.state.graph === 1 &&
            this.visibleIds().has(cand) &&
            !this.visibleIds().has(m.rootId()),
          cand));
        // the hub wears the mark over the world's own name
        const hubG = this._els.canvas
          .querySelector(`g[data-id="${CSS.escape(cand)}"]`);
        checks.push(t("the world's hub wears its name",
          !!hubG && hubG.textContent
            .includes((m.get(cand).title || "").slice(0, 12)),
          hubG ? "hub stack" : "missing"));
        // the world paints only its own: every painted node and
        // every arc lives inside the subtree — the outside
        // (nodes and connections both) falls silent
        const gs = [...this._els.canvas
          .querySelectorAll("g[data-id]")];
        const arcs = [...this._els.canvas
          .querySelectorAll("[data-a][data-b]")];
        checks.push(t("the world paints only its own",
          gs.length > 1 &&
            gs.every(g => world.has(g.getAttribute("data-id"))) &&
            arcs.every(p => world.has(p.dataset.a) &&
              world.has(p.dataset.b)),
          `${gs.length} nodes, ${arcs.length} arcs`));
        // the world's own strands: its first ring spreads the
        // whole color interval again — the children stop
        // wearing the one strand they all descended from
        {
          const fills = m.children(cand)
            .filter(c => !isAttr(c))
            .map(c => (this.state.famTint.get(c) || {}).fill);
          checks.push(t("the world's children spread the interval",
            fills.length < 2 ||
              (fills.every(Boolean) && new Set(fills).size >= 2),
            `${new Set(fills).size}/${fills.length}`));
          // and the hub wears the center node's own ink, never a
          // strand color — the same face the goal's hub speaks
          const hubText = this._els.canvas.querySelector(
            `g[data-id="${CSS.escape(cand)}"] text`);
          checks.push(t("the world's hub wears the common ink",
            !!hubText &&
              hubText.getAttribute("fill") ===
                this.renderer.t.hub.text,
            hubText && hubText.getAttribute("fill")));
        }
        // the tree speaks the ACTIVE world's outline: its rows
        // never wander past the view the reader stands in
        {
          const trows = [...document.querySelectorAll(".tree-row")]
            .map(r => r.dataset.id);
          checks.push(t("the tree shows the world's outline",
            trows.includes(cand) &&
              trows.every(id => world.has(id)),
            trows.length));
          // the hub's row wears the CENTER NODE's own color —
          // the new root of a completely separate graph, never
          // the strand color it wore inside another graph
          const hubDot = document.querySelector(
            `.tree-row[data-id="${CSS.escape(cand)}"] .tree-dot`);
          checks.push(t("the hub's row wears the center's color",
            !!hubDot && !!rootBg &&
              hubDot.style.background === rootBg,
            hubDot && hubDot.style.background));
        }
        // the world is a CLOSED graph: every connection row and
        // every link the pane speaks lives inside it — the
        // hub's own parent above all, forgotten like any other
        // outside edge
        {
          const pids = [...document.querySelectorAll(
            "#app-detail .edge-link, #app-detail .conn-block")]
            .map(el => el.dataset.id).filter(Boolean);
          const outside = pids.filter(id => !world.has(id));
          checks.push(t("the pane forgets the world's outside",
            outside.length === 0 &&
              !pids.includes(m.parent(cand)),
            outside.length ? outside[0]
              : `${pids.length} links, all in-world`));
          // and the door holds: navigating out does nothing —
          // no tab, no history, no page
          const hist0 = JSON.stringify(this.detail.tabs);
          this.detail._open(m.rootId(), true);
          this.detail._goto(m.parent(cand));
          checks.push(t("the pane's door holds",
            this.detail._shownId === cand &&
              JSON.stringify(this.detail.tabs) === hist0,
            this.detail._shownId));
        }
        // the strip: home first and never closed, the world
        // beside it, the world's row active
        const rows = [...document.querySelectorAll(".graph-tab")];
        checks.push(t("the strip holds home and world",
          rows.length === 2 &&
            rows[0].querySelector(".graph-tab-x") === null &&
            !!rows[1].querySelector(".graph-tab-x") &&
            rows[1].classList.contains("sel"),
          rows.length));
        // a world opened on ONE child points it east — the
        // reading direction, the lone strand a sentence
        {
          const one = [...vis0].find(id =>
            id !== m.rootId() && !isAttr(id) &&
            (m.children(id) || [])
              .filter(c => !isAttr(c)).length === 1);
          if (one) {
            this.graphOpen(one);
            const kid = m.children(one)
              .find(c => !isAttr(c));
            const P = this.renderer.layout.nodes[kid];
            checks.push(t("a lone branch points east",
              P && P.x > 100 && Math.abs(P.y) < 1 &&
                this.renderer.rot === 0,
              P && `x ${P.x.toFixed(0)} y ${P.y.toFixed(0)}` +
                `, rot ${this.renderer.rot.toFixed(3)}`));
            this.graphClose(this.state.graph);
          }
        }
        // the search speaks its world alone
        const q = ((m.get(cand).title || "")
          .split(/\s+/)[0] || "").toLowerCase();
        if (q.length > 2) {
          this._gqEl.value = q;
          this._searchRun();
          const hits = this.state.search && this.state.search.hits;
          checks.push(t("the search speaks its world alone",
            !hits || [...hits].every(h => world.has(h)),
            hits ? hits.size : 0));
          this._searchKill();
        }
        // every world keeps its own reader: pick inside the
        // world — a DIRECT child, so its page draws the hub's
        // own row — stand back on the home (its own pair
        // returns), then come back — the world's pair, its
        // page, and its camera all stand exactly as left
        const inside = [...world]
          .find(id => m.parent(id) === cand && !isAttr(id) &&
            this._els.canvas
              .querySelector(`g[data-id="${CSS.escape(id)}"]`));
        if (inside) {
          this.select(inside);
          // the child's page draws the HUB's row (in-world, it
          // stays) — and its strand speaks the CENTER NODE's
          // own color there too, never the research kind blue
          // it wore inside another graph
          {
            const strands = [...document.querySelectorAll(
              "#app-detail .conn-strand")]
              .map(el => el.style.getPropertyValue("--strand"));
            const tk = this.registry.resolve("Theme").tokens();
            const blue = tk.kindColor("direction").fill;
            const hubRow = document.querySelector(
              `#app-detail .conn-block[data-id="${CSS.escape(cand)}"]`);
            const frame = hubRow &&
              hubRow.querySelector(".conn-frame");
            // the hub's row speaks the CENTER's own pane voice,
            // the very one the goal's row speaks at home: the
            // ink-mixed frame, the ink's dark hover — and never
            // a strand fill, never the research kind blue
            checks.push(t("the pane's hub row wears the root's voice",
              !!frame &&
                /var\(--fg\) 14%, var\(--bg\)/
                  .test(frame.getAttribute("style") || "") &&
                hubRow.style.getPropertyValue("--hi") ===
                  "rgba(42, 0, 0, .45)" &&
                !strands.includes(blue),
              frame && frame.getAttribute("style")));
          }
          const cam = { ...this.renderer.view };
          const rot = this.renderer.rot;
          this.graphSwitch(0);
          checks.push(t("the home keeps its own reader",
            this.state.selection === homeSel &&
              this.detail._shownId === homeShown,
            `${this.state.selection} / ${this.detail._shownId}`));
          this.graphSwitch(1);
          const ltb1 = this.detail.tabs[this.detail.active];
          const cv = this.renderer.view;
          checks.push(t("the world restores its reader exactly",
            this.state.selection === inside &&
              ltb1 && ltb1.hist[ltb1.pos] === inside &&
              Math.abs(cv.k - cam.k) < 1e-9 &&
              Math.abs(cv.x - cam.x) < 1e-9 &&
              Math.abs(cv.y - cam.y) < 1e-9 &&
              this.renderer.rot === rot,
            `${this.state.selection} k ${cv.k}`));
          // the camera lands INSTANTLY on the world's saved
          // frame: no glide settles after the switch — the
          // PAINTED transform is the committed view the very
          // moment the tab lands (a straggler tween would
          // show here: the paint drifting off the view)
          {
            const tr = this.renderer.g.getAttribute("transform") || "";
            const pk = parseFloat((tr.match(/scale\(([-\d.]+)/) ||
              [])[1]);
            checks.push(t("the switch lands the camera instantly",
              isFinite(pk) && Math.abs(pk - cv.k) < 1e-3,
              `${pk} vs ${cv.k}`));
          }
          this.graphClose(1);
          checks.push(t("closing the world lands on home",
            this.state.graphs.length === 1 &&
              this.state.viewRoot === null &&
              this.state.graph === 0 &&
              this.state.selection === homeSel,
            this.state.selection));
          // a hub carrying its own literature bundle: the lit
          // graph's center chip — the bundle stands FOR its
          // owner, and the owner is this world's CENTER —
          // speaks the center's own voice, the ink itself,
          // solid, its name in the paper cream. Never the grey
          // a strandless node falls to
          const litHub = [...vis0].find(id =>
            id !== m.rootId() && !isAttr(id) &&
            (m.children(id) || []).some(c => !isAttr(c)) &&
            (m.children(id) || []).some(c =>
              isAttr(c) && (m.get(c) || {}).kind === "literature"));
          if (litHub) {
            this.graphOpen(litHub);
            const lb = (m.children(litHub) || [])
              .find(c => isAttr(c) &&
                (m.get(c) || {}).kind === "literature");
            this.select(lb);
            const core = document.querySelector("#app-detail .lit-core");
            const cs = core && core.style;
            checks.push(t("the hub's lit chip wears its conn-row voice",
              !!cs &&
                cs.getPropertyValue("--core-fill") ===
                  "color-mix(in srgb, var(--fg) 14%, var(--bg))" &&
                cs.getPropertyValue("--core-hi") === "rgba(42, 0, 0, .45)",
              cs && cs.getPropertyValue("--core-fill")));
            const coreT = document.querySelector("#app-detail .lit-core-t");
            checks.push(t("the hub's lit chip's name speaks the ink",
              !!coreT && coreT.getAttribute("fill") === "var(--fg)",
              coreT && coreT.getAttribute("fill")));
            this.graphClose(1);
          }
          // a world with TWO first strands reads on one line:
          // left and right, the reading line's two ends —
          // never up and down
          const twoHub = [...vis0].find(id =>
            id !== m.rootId() && !isAttr(id) &&
            (m.children(id) || [])
              .filter(c => !isAttr(c)).length === 2);
          if (twoHub) {
            this.graphOpen(twoHub);
            const pos = id => {
              const g = this._els.canvas.querySelector(
                `g[data-id="${CSS.escape(id)}"]`);
              const mm = g && g.getAttribute("transform")
                .match(/translate\(([-\d.]+),([-\d.]+)\)/);
              return mm && { x: +mm[1], y: +mm[2] };
            };
            const cs = (m.children(twoHub) || [])
              .filter(c => !isAttr(c));
            const P = cs.map(pos);
            checks.push(t("two strands read left and right",
              P.length === 2 && P.every(p =>
                p && Math.abs(p.y) < 1e-6) &&
                P[0].x * P[1].x < 0,
              JSON.stringify(P)));
            this.graphClose(1);
          }
        } else this.graphClose(1);
        // the goal itself has no world to open — it IS the home
        this.graphOpen(m.rootId());
        checks.push(t("the goal is the home, never a world",
          this.state.graphs.length === 1));
        // special nodes never open: the literature — bundle or
        // paper — is a badge, not a hub
        const bundle = [...vis0]
          .find(id => isAttr(id) && (m.children(id) || []).length);
        if (bundle) {
          this.graphOpen(bundle);
          checks.push(t("special nodes never open",
            this.state.viewRoot === null &&
              this.state.graphs.length === 1,
            bundle));
        }
        // and a leaf carries no world: nothing research hangs
        // beneath it
        const leaf = [...vis0].find(id => !isAttr(id) &&
          !(m.children(id) || []).some(c => !isAttr(c)));
        if (leaf) {
          this.graphOpen(leaf);
          checks.push(t("leaves never open",
            this.state.viewRoot === null &&
              this.state.graphs.length === 1,
            leaf));
        }
      } else {
        skip("graph tabs", "no node in this graph has a branch to open");
      }
      // the tree's literature voice: the ENTRY — the bundle —
      // alone keeps the baked green disc with its book; a
      // PAPER within it carries the plain green dot, the very
      // size of every other node's dot — the book marks the
      // entry alone
      {
        let bundle = null;
        const scan = id => {
          const n = m.get(id);
          if (n && n.kind === "literature" &&
              (m.children(id) || []).length) {
            bundle = bundle || id;
            return;
          }
          for (const k of m.children(id) || []) scan(k);
        };
        scan(m.rootId());
        if (bundle) {
          // reveal the entry: every fold on the path down —
          // the root's own first — turns open (never toggling
          // one already open closed), and the papers appear
          // beneath the entry
          const chain = [];
          for (let cur = bundle; cur; cur = m.parent(cur))
            chain.unshift(cur);
          for (const id of chain) {
            const twb = document.querySelector(
              `.tree-row[data-id="${CSS.escape(id)}"] .tree-tw`);
            if (twb && !twb.classList.contains("open")) twb.click();
          }
          const entry = document.querySelector(
            `.tree-row[data-id="${CSS.escape(bundle)}"]`);
          const paper = (m.children(bundle) || [])[0];
          const prow = document.querySelector(
            `.tree-row[data-id="${CSS.escape(paper)}"]`);
          const green = this.registry.resolve("Theme").tokens()
            .kindColor("literature").fill;
          const norm = document.createElement("span");
          norm.style.background = green;
          const pdot = prow && prow.querySelector(".tree-dot");
          const rdot = document.querySelector(
            ".tree-row:not(.lit) .tree-dot");
          checks.push(t("the lit entry alone keeps the book",
            !!entry && !entry.querySelector(".tree-dot") &&
              !!entry.querySelector(".tree-name.t-lit"),
            bundle));
          checks.push(t("a paper wears the plain green dot",
            !!prow && !!pdot &&
              pdot.style.background === norm.style.background &&
              !prow.querySelector(".tree-name.t-lit"),
            pdot && pdot.style.background));
          checks.push(t("the paper's dot matches the others' size",
            !!pdot && !!rdot &&
              getComputedStyle(pdot).width ===
                getComputedStyle(rdot).width,
            pdot && getComputedStyle(pdot).width));
        }
      }
      if (sel0 && sel0 !== this.state.selection &&
        m.get(sel0)) this.select(sel0);
    }
    const pre = document.createElement("pre");
    pre.id = "selftest-result";
    const failed = checks.filter(c => !c.ok);
    pre.textContent = JSON.stringify({
      passed: checks.length - failed.length,
      total: checks.length,
      skipped,
      checks,
    }, null, 1);
    document.body.appendChild(pre);
    console.log("[selftest]", failed.length ?
      "FAILURES: " + failed.map(f => f.name).join("; ")
      : "all " + checks.length + " checks passed");
  }

  /** ?debug=1 — renderer geometry report (optional renderer API:
   *  getGeometry()); for diagnosing layout/fit issues headlessly. */
  _debug() {
    const main = this._els.main;
    const info = { layout: {
      mainClass: main.className,
      computedColumns: getComputedStyle(main).gridTemplateColumns,
      sidebar: { display: getComputedStyle(this._els.sidebar).display,
                 w: this._els.sidebar.clientWidth },
      canvas: { w: this._els.canvas.clientWidth,
                h: this._els.canvas.clientHeight,
                col: getComputedStyle(this._els.canvas).gridColumn },
      detail: { display: getComputedStyle(this._els.detail).display,
                w: this._els.detail.clientWidth,
                col: getComputedStyle(this._els.detail).gridColumn },
    } };
    const g = this.renderer && this.renderer.getGeometry &&
      this.renderer.getGeometry();
    if (g) Object.assign(info, g);
    const pre = document.createElement("pre");
    pre.id = "debug-result";
    pre.textContent = JSON.stringify(info);
    document.body.appendChild(pre);
  }

  _applyTheme(theme) {
    const t = theme.tokens();
    for (const [k, v] of Object.entries(t.vars || {}))
      document.documentElement.style.setProperty(k, v);
  }

  select(id, { fromRenderer = false, snap = false } = {}) {
    this.state.selection = id;
    const node = id && this.state.model.get(id);
    if (node) {
      // navigating into a collapsed subtree (search hit, edge link)
      // expands the path to it — never center on a hidden node
      if (!this.visibleIds().has(id)) {
        for (const a of this.state.model.ancestors(id))
          this.state.collapsed.delete(a);
        this.state.collapsed.delete(id);
      }
      this.detail.show(node);
      // a pick OPENS the pane — and from there the fold is the
      // reader's own: the chevron and the ✕ own it, and nothing
      // on the canvas ever closes it
      this.paneFold(true);
    }
    // a deselect (the background's single click — the double
    // click is a home, not a deselect) is the CANVAS's language
    // alone: the pane keeps its own fold, its tabs, and the
    // page it stands on. Its face between tabs is the empty
    // state, never a disappearance
    // the URL mirrors the reader's two panes — the selected
    // node AND the rail's fold — through the one writer, so
    // the two words never clobber each other
    this._writeHash();
    // pan BEFORE the redraw: update() refits at its end, and that
    // fit must not recompute the hub zoom on the narrower canvas
    // before the focus owns the camera (it would clobber the
    // stored zoom the pan keeps)
    if (!fromRenderer) this.renderer.focusNode(id, { snap: !!snap });
    this._update("select");
    // a hit picked under a live search tells its match too:
    // the window rises beside it once the camera lands — the
    // lit search's own click language. Hovering never raises
    // it; the walk and the pick do. The window keeps showing
    // the walked landing when the pick lands on its own node,
    // else the node's first
    const s = this.state.search;
    if (id && s && s.hits && s.hits.has(id)) {
      const o = (s.cur === id && s.occ[this._searchHi] &&
          s.occ[this._searchHi].id === id)
        ? s.occ[this._searchHi]
        : s.occ.find(x => x.id === id);
      if (o) this._searchWinShow(o, 700);
    }
  }

  /** the left rail's fold — the reader's: the canvas-edge
   *  chevron opens it, the ✕ at its head closes it, and the
   *  URL keeps the state across refreshes (#rail=1). The
   *  camera is never yanked: one resting at home tracks the
   *  geometry on its own (the resize observer); a moved one
   *  stays where it is — a double click re-fits */
  railFold(open) {
    this._els.main.classList.toggle("rail-closed", !open);
    const t = this._els.main.querySelector(".rail-toggle");
    if (t) t.setAttribute("aria-expanded", String(open));
    // the fold goes to the URL with everything else — the
    // reader's panes, both of them, survive a refresh
    this._writeHash();
  }

  /** the right pane's fold — the reader's, exactly the rail's:
   *  the canvas-edge chevron opens it (on nothing at all — the
   *  empty state), the ✕ in its chrome closes it, and a pick
   *  opens it too. The CONNECTION is the pair's law: a rimmed,
   *  camera-owned node is the node whose page stands in the
   *  active tab — so closing the pane ends the connection: the
   *  rim is gone, the camera KEEPS the view it held but goes
   *  free (focusNode(null) never moves a laid camera, it only
   *  hands the pan back). Reopening stands on the tab it left
   *  without re-selecting — the pane's locate button alone
   *  re-pairs the two. The fold never unloads anything: the
   *  tabs keep their history. Not the URL's business — tabs
   *  die with the page anyway, and #n= opens the pane
   *  whenever there is something to show */
  paneFold(open) {
    this._els.main.classList.toggle("detail-open", open);
    this.detail.fold(open);
    const t = this._els.main.querySelector(".pane-toggle");
    if (t) t.setAttribute("aria-expanded", String(open));
    if (!open) this.select(null);
  }

  /* ---------------- the graph search ---------------- */

  /** the bar at the canvas's crown — the lit find's own
   *  dialect, speaking for the main canvas. Typing lights the
   *  hits and greys the world to them (the selection's own
   *  dim language, a second voice); Enter walks, each hit
   *  landing as an ordinary pick — the camera's glide, the
   *  pane's page, the explorer's reveal */
  _searchBuild() {
    this._searchFields = new Set(["title", "summary"]);
    this._searchHi = -1;
    this._gMenu = null;
    this._gWinMenu = null;
    const bar = document.createElement("div");
    bar.className = "lit-find graph-find";
    bar.innerHTML =
      `<button class="pdf-btn lit-find-scope gfind-fields"></button>` +
      `<span class="lit-find-sp"></span>` +
      `<input class="lit-find-q gfind-q" placeholder="search the graph"` +
      ` spellcheck="false" />` +
      `<span class="lit-find-n gfind-n"></span>` +
      `<button class="pdf-btn gfind-prev">‹</button>` +
      `<button class="pdf-btn gfind-next">›</button>` +
      `<button class="pdf-btn gfind-x">×</button>`;
    // the bar floats at the canvas's crown — over the graph it
    // serves, inside the popovers' own space, so the pane and
    // rail move it with the canvas and never under it
    this._els.canvas.appendChild(bar);
    this._gqEl = bar.querySelector(".gfind-q");
    this._gCnt = bar.querySelector(".gfind-n");
    this._gFieldsBtn = bar.querySelector(".gfind-fields");
    this._searchFieldsLabel();
    let deb = null;
    this._gqEl.addEventListener("input", () => {
      clearTimeout(deb);
      deb = setTimeout(() => this._searchRun(), 250);
    });
    this._gqEl.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        this._searchWalk(ev.shiftKey ? -1 : 1);
      } else if (ev.key === "Escape") {
        this._searchKill();   // the kill empties the bar itself
        this._gqEl.blur();
      }
    });
    bar.querySelector(".gfind-prev")
      .addEventListener("click", () => this._searchWalk(-1));
    bar.querySelector(".gfind-next")
      .addEventListener("click", () => this._searchWalk(1));
    bar.querySelector(".gfind-x").addEventListener("click", () => {
      this._searchKill();   // the kill empties the bar itself
      this._gqEl.blur();
    });
    this._gFieldsBtn.addEventListener("click", () => {
      this._scopeCardKill();   // the menu replaces the card
      this._searchMenu(this._gFieldsBtn,
        () => this._searchFieldsPaint());
    });
    // the clipped label's own voice: on a squeezed canvas the
    // scope button's label yields to an ellipsis — hovering
    // raises the app's own card with the FULL wording, parked
    // under the button, the same language the locate button's
    // card speaks (the native grey tooltip is banned app-wide)
    this._gFieldsBtn.addEventListener("pointerenter",
      () => this._scopeCard());
    this._gFieldsBtn.addEventListener("pointerleave",
      () => this._scopeCardKill());
    // the menus' own closers: a press anywhere else, Escape —
    // the house language. Both menus answer to one press, and
    // one at a time stands (their openers fold each other)
    document.addEventListener("pointerdown", (ev) => {
      if (this._gMenu && !this._gMenu.contains(ev.target) &&
          !this._gFieldsBtn.contains(ev.target)) {
        this._gMenu.remove(); this._gMenu = null;
      }
      if (this._gWinMenu && !this._gWinMenu.contains(ev.target))
        this._winMenuClose();
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape") return;
      if (this._gMenu) { this._gMenu.remove(); this._gMenu = null; }
      this._winMenuClose();
    });
  }

  /** one menu for both buttons: the house card on its shadow,
   *  hanging under the bar; a second press on its own button
   *  lays it down. It stays open while boxes tick — any change
   *  re-runs the live query */
  _searchMenu(anchor, build) {
    this._winMenuClose();   // one menu at a time, the house law
    if (this._gMenu) {
      this._gMenu.remove(); this._gMenu = null;
      if (this._gMenuAnchor === anchor) return;
    }
    const menu = document.createElement("div");
    menu.className = "ctx-menu lit-find-menu";
    menu.replaceChildren(...build());
    // the menu hangs under the bar inside the canvas — the
    // popovers' own space, measured against it
    this._els.canvas.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    const h = this._els.canvas.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left - h.left,
      this._els.canvas.clientWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = (r.bottom - h.top + 6) + "px";
    this._gMenu = menu;
    this._gMenuAnchor = anchor;
  }

  /** a checkbox row — the lit scope menu's own box: filled
   *  with the tab bar's yellow when on, white under the cursor
   *  when off */
  _searchOpt(name, on, tick) {
    const b = document.createElement("button");
    b.className = "lit-find-opt";
    b.innerHTML =
      `<span class="lit-find-cb${on ? " on" : ""}"></span>${name}`;
    b.addEventListener("click", tick);
    return b;
  }

  /** where the words are sought: the node's title, its summary
   *  note, or the abstracts of its papers — a word in any of
   *  them lighting the node itself */
  _searchFieldsPaint() {
    const SCOPES = ["title", "summary", "abstract"];
    const rerun = () => {
      this._searchFieldsLabel();
      this._gMenu.replaceChildren(...this._searchFieldsPaint());
      if (this._gqEl.value.trim()) this._searchRun();
    };
    const all = this._searchOpt("all",
      this._searchFields.size === SCOPES.length, () => {
        if (this._searchFields.size === SCOPES.length) {
          this._searchFields.clear();
          this._searchFields.add("title");   // the last never comes off
        } else SCOPES.forEach(s => this._searchFields.add(s));
        rerun();
      });
    return [all, ...SCOPES.map(s => this._searchOpt(s,
      this._searchFields.has(s), () => {
        if (this._searchFields.has(s)) {
          if (this._searchFields.size > 1) this._searchFields.delete(s);
        } else this._searchFields.add(s);
        rerun();
      }))];
  }

  _searchFieldsLabel() {
    const SCOPES = ["title", "summary", "abstract"];
    const L = this._searchFields;
    this._gFieldsBtn.textContent =
      L.size === SCOPES.length ? "all"
      : L.size === SCOPES.length - 1
        ? "all but " + SCOPES.find(s => !L.has(s))
      : [...L].join("+");
  }

  /** the scope button's hover card: the FULL wording of a
   *  label the squeezed canvas may clip to an ellipsis, plus
   *  the choice the button opens. The app's own card language
   *  — never the platform's grey tooltip — parked under the
   *  button like the locate button's own */
  _scopeCard() {
    this._scopeCardKill();
    const card = document.createElement("div");
    card.className = "lit-card";
    card.innerHTML =
      `<div class="lit-card-t">${this._gFieldsBtn.textContent}</div>` +
      `<div class="lit-card-s">click to choose the fields the ` +
      `search reads</div>`;
    document.body.appendChild(card);
    const r = this._gFieldsBtn.getBoundingClientRect();
    card.style.left = r.left + "px";
    card.style.top = (r.bottom + 10) + "px";
    this._scopeCardEl = card;
  }

  _scopeCardKill() {
    if (this._scopeCardEl) {
      this._scopeCardEl.remove();
      this._scopeCardEl = null;
    }
  }

  _searchCandidate(n) {
    // papers and the bundles holding them live in the lit
    // pages — the graph search speaks for the nodes the graph
    // shows. A paper's abstract still speaks, for its owner
    return n.kind !== "literature";
  }

  /** the search reads the RENDERED voice — mdText, the same
   *  face of the one markdown rendering the whole page speaks.
   *  One helper for both ears: the match (what lights) and the
   *  window (what it says) hear the same wording, so the hit
   *  the reader sees is the hit the query found — and no raw
   *  marker ever rides the window's breath */
  _searchTexts(n) {
    const m = this.state.model;
    const fld = [];
    if (this._searchFields.has("title"))
      fld.push(["Title", this._searchText(n, "title",
        n.paperTitle || n.title || "")]);
    if (this._searchFields.has("summary"))
      fld.push(["Summary", this._searchText(n, "summary", n.docText || "")]);
    if (this._searchFields.has("abstract")) {
      const lit = (m.children(n.id) || [])
        .find(c => c.endsWith("/_literature"));
      if (lit) for (const p of m.children(lit) || []) {
        const pn = m.get(p);
        if (pn && pn.abstract)
          fld.push(["Abstract", this._searchText(pn, "abstract", pn.abstract)]);
      }
    }
    return fld;
  }

  /** Search and its match windows read identical rendered text. Parsing
   * the same markdown/KaTeX again on EVERY keystroke adds seconds on a
   * large corpus. Cache per node/field, checking the source and renderer
   * identities so edited content or newly available vendors cannot stale
   * the result. Weak keys let a replaced model be collected. */
  _searchText(node, field, source) {
    if (!this._searchTextCache || this._searchMarked !== window.marked ||
        this._searchKatex !== window.katex) {
      this._searchTextCache = new WeakMap();
      this._searchMarked = window.marked;
      this._searchKatex = window.katex;
    }
    let fields = this._searchTextCache.get(node);
    if (!fields) this._searchTextCache.set(node, fields = new Map());
    let value = fields.get(field);
    if (!value || value.source !== source) {
      value = { source, text: mdText(source) };
      fields.set(field, value);
    }
    return value.text;
  }

  /** Prepare the exact same search text during idle time, one field at
   * a time. Never delay boot or input, and never publish partial search
   * results. Visible nodes go first; hidden branches warm in the back. */
  _warmSearch() {
    const model = this.state.model, visible = this.visibleIds();
    const nodes = model.nodes().filter(n => this._searchCandidate(n));
    const app = this;
    function* fields() {
      for (const inView of [true, false]) for (const n of nodes) {
        if (visible.has(n.id) !== inView) continue;
        yield [n, "title", n.paperTitle || n.title || ""];
        yield [n, "summary", n.docText || ""];
      }
      // Abstracts are opt-in; prepare the default fields for the
      // entire corpus before spending idle time on that extra scope.
      for (const n of nodes) {
        const lit = model.children(n.id).find(c => c.endsWith("/_literature"));
        if (lit) for (const id of model.children(lit)) {
          const pn = model.get(id);
          if (pn?.abstract) yield [pn, "abstract", pn.abstract];
        }
      }
    }
    const pending = fields();
    const schedule = window.requestIdleCallback
      ? callback => requestIdleCallback(callback)
      : callback => setTimeout(() => callback({ timeRemaining: () => 4 }), 32);
    const tick = deadline => {
      if (app.state.model !== model) return;
      // Idle callbacks/timer fallbacks can still land between trackpad
      // events. Give camera input and its glide priority over indexing.
      const busy = (app.renderer?._busyUntil || 0) - performance.now();
      if (busy > 0) { setTimeout(() => schedule(tick), busy + 16); return; }
      const end = performance.now() + Math.min(6, deadline.timeRemaining());
      while (performance.now() < end) {
        const next = pending.next();
        if (next.done) return;
        app._searchText(...next.value);
      }
      schedule(tick);
    };
    schedule(tick);
  }

  _searchRun() {
    const m = this.state.model;
    if (!m) return;
    const q = this._gqEl.value.trim().toLowerCase();
    if (!q) return this._searchKill();
    // the lit search's own grain: a hit is ONE LANDING of the
    // query — a word in a field — not a node. The walk steps
    // landings (a node with two carries two steps, its window
    // showing each), while the rings and the dim speak nodes:
    // every node carrying a landing lights
    const hits = new Set();
    const occ = [];
    // the search speaks for the nodes the graph shows — the
    // ACTIVE world alone: a world's stage is its own
    const vis = this.visibleIds();
    for (const n of m.nodes()) {
      if (!vis.has(n.id) || !this._searchCandidate(n)) continue;
      let carried = 0;
      for (const [label, text] of this._searchTexts(n)) {
        const T = (text || "").toLowerCase();
        let i = T.indexOf(q);
        while (i >= 0) {
          occ.push({ id: n.id, label, text, s: i, e: i + q.length });
          carried++;
          i = T.indexOf(q, i + q.length);
        }
      }
      if (carried) hits.add(n.id);
    }
    this.state.search = { q, hits, occ, cur: null };
    // the search takes the stage: any live hover is laid down
    // with it — while a search lives the main graph's hover is
    // the card alone, and only for the hits
    this.renderer._hover(null);
    this._searchHi = -1;
    this._searchWinKill();
    this._gCnt.textContent = occ.length
      ? occ.length + (occ.length === 1 ? " hit" : " hits") : "none";
    this._update("search");
  }

  /** Enter steps the walk — the lit walk's own language, at
   *  the lit's own grain: each step is ONE LANDING of the
   *  query, so a node carrying the word twice is visited
   * twice, its window showing each landing. The camera glides
   * to the landing's node, the rose ring moves with it, and
   * the walk NEVER picks — the pick belongs to the window's
   * page navigator alone */
  _searchWalk(d) {
    const s = this.state.search;
    if (!s || !s.occ.length) return;
    this._searchHi =
      (this._searchHi + d + s.occ.length) % s.occ.length;
    this._gCnt.textContent =
      (this._searchHi + 1) + "/" + s.occ.length;
    const o = s.occ[this._searchHi];
    s.cur = o.id;
    this._searchVisit(o);
  }

  /** the landing both walkers share: the camera glides to the
   *  landing's node and the match window rises, showing THIS
   *  landing, once the camera lands */
  _searchVisit(o) {
    this.renderer.focusNode(o.id);
    this._searchWinShow(o, 700);
    this._update("search");
  }

  /** a hit clicked under a live search lands the walk on its
   *  FIRST landing — the lit search's jump: the index moves
   *  there, the count tells it, the rose ring moves, and the
   *  camera glides to it, the window rising at the landing.
   *  Nothing is picked: a node without a hit selects as
   *  ever */
  _searchJump(id) {
    const s = this.state.search;
    if (!s || !s.hits || !s.hits.has(id)) return;
    const hi = s.occ.findIndex(o => o.id === id);
    if (hi < 0) return;
    this._searchHi = hi;
    this._gCnt.textContent =
      (this._searchHi + 1) + "/" + s.occ.length;
    s.cur = id;
    this._searchVisit(s.occ[hi]);
  }

  _searchKill() {
    this.state.search = null;
    this._searchHi = -1;
    // every death empties the bar too: no killer — the ×,
    // Escape, an emptied field, the pane's navigation away —
    // leaves the query's ghost standing over a dead stage
    if (this._gqEl) this._gqEl.value = "";
    this._gCnt.textContent = "";
    this._searchWinKill();
    this._update("search");
  }

  /** where the query landed in this node: the first ticked
   *  field that carries it, with the word's exact spot */
  /** the node's OWN tally: how many times the query lands in
   *  its searched fields — the lit findwin's number ("how many
   *  hits this node carries"), never the graph-wide count of
   *  hit nodes */
  _searchTally(n, q) {
    return this._searchTexts(n).reduce((a, [, t]) => {
      const T = (t || "").toLowerCase();
      let i = 0, c = 0;
      while ((i = T.indexOf(q, i)) >= 0) { c++; i += q.length; }
      return a + c;
    }, 0);
  }

  /** the match window: the lit findwin's own dialect — the
   *  field the word was found in, the word in its sentence
   *  wearing the rose — parked BESIDE its node, never under
   *  the cursor, flipping to the node's left when the canvas's
   *  right edge leaves no room. It lives with its node on the
   *  MAIN CANVAS alone: scrolled fully off-screen it goes with
   *  it — hidden, never stranded at an edge — and never on a
   *  side panel. A walk lets it rise once the camera has
   *  landed; a hover raises it at once. Wandering never lays
   *  it down — the x and Escape end it, a new hit re-aims it
   *  (the lit findwin's law) */
  _searchWinShow(o, settle = 0) {
    this._searchWinKill();
    const s = this.state.search;
    const n = s && o && this.state.model.get(o.id);
    if (!s || !n || !o.text) return;
    const build = () => {
      const esc = (tx) => (tx || "").replace(/[&<>"]/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;",
          '"': "&quot;" }[c]));
      const win = document.createElement("div");
      win.className = "lit-card lit-findwin";
      // the node's own tally — how many landings it carries
      const mine =
        s.occ.reduce((a, x) => a + (x.id === o.id ? 1 : 0), 0);
      win.innerHTML =
        `<div class="lit-findwin-h">` +
        `<span class="lit-card-a">in ${esc(o.label)}</span>` +
        `<span class="lit-findwin-c">${mine} hit` +
        `${mine === 1 ? "" : "s"}</span></div>` +
        `<div class="lit-findwin-t">${o.s > 60 ? "… " : ""}` +
        `${esc(o.text.slice(Math.max(0, o.s - 60), o.s))}` +
        `<mark>${esc(o.text.slice(o.s, o.e))}</mark>` +
        `${esc(o.text.slice(o.e, o.e + 90))}` +
        `${o.e + 90 < o.text.length ? " …" : ""}</div>` +
        `<span class="lit-findwin-open">page ↗</span>`;
      this._els.canvas.appendChild(win);
      // the page navigator speaks the pane's whole tab
      // language: the left click walks the active tab to the
      // hit, the right click opens it as its OWN tab — the
      // same context menu the graph's nodes and the pane's
      // links already wear
      const nav = win.querySelector(".lit-findwin-open");
      nav.addEventListener("click", () => this.select(o.id));
      nav.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        this._winMenu(nav, o.id);
      });
      this._gWin = win;
      // the window never drifts from its node: the g is re-read
      // on every placement — repaints rebuild them all. The
      // place lives on the app so every camera motion and every
      // repaint can re-run it: the window rides its node
      // wherever the reader's camera goes, the lit findwin's
      // own law
      const place = () => {
        if (!this._gWin) return;
        const g = this._els.canvas
          .querySelector(`g[data-id="${CSS.escape(o.id)}"]`);
        if (!g) return this._searchWinKill();
        const pr = this._els.canvas.getBoundingClientRect();
        const dot = g.getBoundingClientRect();
        // the window lives WITH its node, on the main canvas
        // alone: scrolled fully off-screen, the card goes with
        // it — hidden, never stranded clamped at the canvas's
        // edge over a picture the node left — and both come
        // back together
        const off = dot.right <= pr.left || dot.left >= pr.right ||
          dot.bottom <= pr.top || dot.top >= pr.bottom;
        win.style.display = off ? "none" : "";
        // the window's menu goes with it: the node leaving the
        // screen takes the whole card, menu included
        if (off) return this._winMenuClose();
        const cw = win.offsetWidth, ch = win.offsetHeight;
        // beside the node on its right; where that runs past the
        // canvas, on its left; only where neither side has room,
        // parked at the canvas's right edge
        let left = dot.right + 14 - pr.left;
        if (left + cw > this._els.canvas.clientWidth - 8) {
          const flip = dot.left - cw - 14 - pr.left;
          left = flip >= 8 ? flip : this._els.canvas.clientWidth - cw - 8;
        }
        const top = Math.max(8, Math.min(dot.top - 24 - pr.top,
          this._els.canvas.clientHeight - ch - 8));
        win.style.left = Math.max(8, left) + "px";
        win.style.top = top + "px";
      };
      this._gWinPlace = place;
      place();
    };
    if (settle) this._gWinT = setTimeout(build, settle);
    else build();
  }

  _searchWinKill() {
    clearTimeout(this._gWinT);
    this._gWinT = null;
    this._gWinPlace = null;
    this._winMenuClose();
    if (this._gWin) { this._gWin.remove(); this._gWin = null; }
  }

  /** the match window's own context menu: the same face the
   *  graph's nodes and the pane's links wear — .ctx-menu, one
   *  item, open in new tab. It rides the canvas's space with
   *  the window (never the window's own body — zoom and pinch
   *  drift fixed placement), anchored under the navigator, and
   *  dies with any press away, Escape, or the window's death */
  _winMenu(anchor, id) {
    this._winMenuClose();
    // one menu at a time, the house language: the fields
    // menu folds when the navigator's opens
    if (this._gMenu) { this._gMenu.remove(); this._gMenu = null; }
    const menu = document.createElement("div");
    menu.className = "ctx-menu";
    const item = document.createElement("button");
    item.textContent = "open in new tab";
    item.addEventListener("click", () => {
      this._winMenuClose();
      this.detail.openTab(id);
    });
    menu.appendChild(item);
    // the hit's WORLD, the same voice every "open in new tab"
    // menu speaks — leaves never carry one
    if (this.graphable(id)) {
      const gitem = document.createElement("button");
      gitem.textContent = "open graph";
      gitem.addEventListener("click", () => {
        this._winMenuClose();
        this.graphOpen(id);
      });
      menu.appendChild(gitem);
    }
    this._els.canvas.appendChild(menu);
    const ar = anchor.getBoundingClientRect();
    const pr = this._els.canvas.getBoundingClientRect();
    const r = menu.getBoundingClientRect();
    menu.style.left =
      Math.max(8, Math.min(ar.left - pr.left,
        this._els.canvas.clientWidth - r.width - 8)) + "px";
    menu.style.top =
      Math.max(8, Math.min(ar.bottom - pr.top + 8,
        this._els.canvas.clientHeight - r.height - 8)) + "px";
    this._gWinMenu = menu;
  }

  _winMenuClose() {
    if (this._gWinMenu) {
      this._gWinMenu.remove(); this._gWinMenu = null;
    }
  }

  /** the URL mirrors the reader's two panes: #n=<id> the right
   *  one's node, #rail=1 the left rail's fold. One writer, so
   *  the words never clobber each other. replaceState, never
   *  push — walking the graph must not stack history — and the
   *  whole state re-applies at boot, so a refreshed page lands
   *  exactly where the reader left it. #n= alone remains the
   *  old deep link, rail closed. (file:// refuses replaceState;
   *  the app is served, but stay quiet anyway) */
  _writeHash() {
    const parts = [];
    if (this.state.selection)
      parts.push("n=" + encodeURIComponent(this.state.selection));
    // the active WORLD rides along: g=<hub id> — a shared link
    // opens the view the reader stood in. Absent = the home
    if (this.state.viewRoot)
      parts.push("g=" + encodeURIComponent(this.state.viewRoot));
    if (this._els.main &&
        !this._els.main.classList.contains("rail-closed"))
      parts.push("rail=1");
    const h = parts.length ? "#" + parts.join("&") : "";
    try {
      history.replaceState(null, "",
        location.pathname + location.search + h);
    } catch (e) { /* not served — the hash stays stale */ }
  }

  /** #n=<id> — the deep link: turns the view open on that node,
   *  the same select a click performs. New tabs open this URL,
   *  and it runs at boot so a shared link lands selected. At
   *  boot it passes snap: the refreshed page lands SETTLED —
   *  camera, pane, grid all in place, nothing riding in; a
   *  hash pasted LATER (the hashchange, a Go button) keeps
   *  the ordinary glide */
  _applyHash(snap) {
    // the grammar grew a second word: the parts split on & —
    // ids ride encodeURIComponent, so a raw & never sits
    // inside one. The rail aligns first (at boot it was laid
    // before the first layout; here it serves the hashchange —
    // a pasted link sets both panes like a Go button), then
    // the node selects
    const parts = location.hash.slice(1).split("&");
    const rail = parts.includes("rail=1");
    if (this._els.main &&
        this._els.main.classList.contains("rail-closed") === rail) {
      this._els.main.classList.toggle("rail-closed", !rail);
      const t = this._els.main.querySelector(".rail-toggle");
      if (t) t.setAttribute("aria-expanded", String(rail));
    }
    // the world first — the view must exist before anything
    // selects inside it. A hash with no g= is the home: a
    // pasted home link stands the reader back on the whole
    // graph
    const gPart = parts.find(s => s.startsWith("g="));
    if (gPart) {
      const gid = decodeURIComponent(gPart.slice(2));
      if (this.state.model.get(gid))
        this.graphOpen(gid);   // already-open worlds only focus
    } else if (this.state.viewRoot) this.graphSwitch(0);
    const nPart = parts.find(s => s.startsWith("n="));
    if (!nPart) return;
    const id = decodeURIComponent(nPart.slice(2));
    if (this.state.model.get(id) && id !== this.state.selection)
      this.select(id, { snap: !!snap });
  }

  toggleCollapse(id) {
    const s = this.state;
    if (s.collapsed.has(id)) s.collapsed.delete(id);
    else s.collapsed.add(id);
    this._update("collapse");
  }

  setFocus(id) {
    if (id) this.renderer.focusNode(id, { zoom: this.state.focusMode });
    this._update("focus");
  }

  toggleFocusMode(rootId) {
    const s = this.state;
    s.focusMode = !s.focusMode;
    s.focusRoot = s.focusMode
      ? (rootId || s.selection || s.model.rootId()) : null;
    this._update("focusmode");
  }

  /** called by widgets: set of node ids to HIDE (e.g. filters) */
  setFilter(hiddenIds, reason = "filter") {
    this.state.hidden = new Set(hiddenIds);
    this._update(reason);
  }

  /** ids currently visible under collapse + filters + focus */
  visibleIds() {
    const s = this.state, m = s.model;
    if (!m) return new Set();
    // ids hidden by collapsed ancestors — with one exception: the
    // ATTRIBUTES of a folded research node stay in view, sitting
    // beside it as satellites while its fan is folded. Attribute
    // nodes themselves keep their contents folded (their papers
    // open on explicit unfold, not by attachment)
    const isAttr = (id) =>
      this.registry.resolve("Layouter").isAttribute(m, id);
    const dead = new Set();
    for (const c of s.collapsed) {
      const open = !isAttr(c);   // research nodes disclose attributes
      for (const id of m.subtree(c))
        if (!(open && m.parent(id) === c && isAttr(id))) dead.add(id);
    }
    let ids = m.nodes().map(n => n.id).filter(
      id => !dead.has(id) && !s.hidden.has(id));
    // a graph tab holds ONE world: the hub's whole subtree.
    // The home tab (viewRoot null) is the whole graph — every
    // world opens as the same radial picture, its hub at the
    // center, the outside gone quiet
    if (s.viewRoot) {
      const keep = new Set([s.viewRoot, ...m.subtree(s.viewRoot)]);
      ids = ids.filter(id => keep.has(id));
    }
    if (s.focusMode && s.focusRoot) {
      const keep = new Set([s.focusRoot,
        ...m.neighborhood(s.focusRoot, 1)]);
      ids = ids.filter(id => keep.has(id));
    }
    return new Set(ids);
  }

  /** the hub the ACTIVE world roots from — the home's own hub
   *  is the goal; every other world's hub is its opened node */
  hubId() {
    return this.state.viewRoot || (this.state.model &&
      this.state.model.rootId());
  }

  /** recompute the world's membership set — called wherever
   *  viewRoot lands */
  _worldSet() {
    const s = this.state, m = s.model;
    s.world = s.viewRoot && m
      ? new Set([s.viewRoot, ...m.subtree(s.viewRoot)]) : null;
  }

  /** does this node live INSIDE the active world? A world is a
   *  CLOSED graph: everything outside it is forgotten — the
   *  canvas never paints it, the tree never lists it, the
   *  pane never reaches it, its edges never render. At home
   *  the whole corpus is the world */
  inWorld(id) {
    const s = this.state, m = s.model;
    if (!m || !m.get(id)) return false;
    return !s.world || s.world.has(id);
  }

  /** does this node carry a WORLD to open? Leaves carry none —
   *  nothing research hangs beneath them (a lone literature
   *  bundle is a badge, not a branch) — and special nodes
   *  (the literature: bundles and papers) are never hubs.
   *  The goal itself is the home, never a world */
  graphable(id) {
    const m = this.state.model;
    const n = id && m && m.get(id);
    if (!n || n.kind === "literature") return false;
    if (id === m.rootId()) return false;
    const lay = this.registry.resolve("Layouter");
    return (m.children(id) || [])
      .some(c => !lay.isAttribute(m, c));
  }

  /** every node is a potential hub: "open graph" opens the
   *  node's WORLD — itself and everything beneath it — as its
   *  own graph tab, the node wearing the reach mark at the
   *  center. Leaves and literature never open; a world
   *  already open is FOCUSED, never duplicated — the strip's
   *  own dedupe */
  graphOpen(id) {
    const m = this.state.model;
    if (!this.graphable(id)) return;
    let i = this.state.graphs.findIndex(g => g.root === id);
    if (i < 0) {
      this.state.graphs.push({ root: id });
      i = this.state.graphs.length - 1;
    }
    this.graphSwitch(i);
  }

  /** stand in another world: the whole reader swaps with it.
   *  Each world carries its own browser — its pane's strip and
   *  histories, its own pair with the canvas, its own camera —
   *  so leaving saves the reader exactly as it stood and coming
   *  back restores it. A live search dies with the view it
   *  searched: the stage speaks for its own world alone */
  graphSwitch(i) {
    const s = this.state;
    if (i === s.graph || !s.graphs[i]) return;
    // the world being left keeps the reader as it stands: its
    // pane's session, its pair, its camera — and its own TURN,
    // the orientation its picture was left in
    const from = s.graphs[s.graph];
    from.pane = { tabs: this.detail.tabs, active: this.detail.active };
    from.sel = s.selection;
    from.cam = { ...this.renderer.view };
    from.rot = this.renderer.rot;
    s.graph = i;
    s.viewRoot = s.graphs[i].root;
    this._worldSet();
    if (s.search) this._searchKill();
    this._graphApply();
  }

  /** the ACTIVE world's reader lands: its pane's session, its
   *  pair, its camera. A world never visited arrives standing
   *  on its hub's own page, the hub picked, the pane open —
   *  the new tab's own connection moment. A world visited
   *  before restores exactly as it stood */
  _graphApply() {
    const s = this.state;
    const to = s.graphs[s.graph];
    const saved = to && to.pane;
    s.selection = saved ? (to.sel ?? null) : (to && to.root) || null;
    // each world owns its orientation: a fresh world stands at
    // its own zero — the layout already orients it (a lone
    // branch reads east) — and a visited world lands back in
    // the very turn it was left in, so its saved camera speaks
    // the same frame. (A pair's own turn recomputes itself
    // below, to the same angle by construction)
    this.renderer.rot = saved && to.rot ? to.rot : 0;
    // the pair owns the camera again — later tracking fits
    // re-center on it
    this.renderer._focus = s.selection &&
      this.renderer._litOwner(s.selection) || null;
    if (s.selection) this.paneFold(true);
    this._update("graph");
    // the reader lands AFTER the repaint: the pane's pages
    // paint in this world's own colors, and famTint is the
    // renderer's — recomputed by the update above. A session
    // applied before it would paint the OLD world's strands
    // and stand stale until the next pick
    this.detail.sessionApply(to);
    // the camera lands where the world left it; a fresh world
    // keeps the hub's fresh fit the update just gave it
    if (saved && to.cam) this.renderer._setView(to.cam, false);
    this._writeHash();
  }

  /** a world closes by the pane's own strip law: the neighbor
   *  takes the focus — and with it the neighbor's reader. The
   *  home never closes — the whole graph is the ground the
   *  worlds stand on. A closing world's session dies with it;
   *  a background close touches no reader at all */
  graphClose(i) {
    const s = this.state;
    if (i <= 0 || !s.graphs[i]) return;
    const wasActive = i === s.graph;
    s.graphs.splice(i, 1);
    if (wasActive) s.graph = Math.min(i, s.graphs.length - 1);
    else if (i < s.graph) s.graph--;
    s.viewRoot = s.graphs[s.graph].root;
    this._worldSet();
    if (wasActive) {
      if (s.search) this._searchKill();
      this._graphApply();
    } else {
      this._update("graph");
      this._writeHash();
    }
  }

  _update(reason) {
    this.state.lastEvent = { reason, at: Date.now() };
    const visible = this.visibleIds();
    this.renderer.update(this.state, { visible });
    for (const w of this.registry.widgets())
      w.update && w.update(this.state, { visible, reason });
    // a repaint can move the nodes (a fold, a turn's rebuild):
    // the match window re-reads its node and follows
    if (this._gWinPlace) this._gWinPlace();
  }
}
