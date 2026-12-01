/**
 * stylepacks/classic — Renderer: Cytoscape.js canvas.
 *
 * One implementation of the kernel Renderer contract. All project
 * knowledge comes in through the model and state passed to
 * update(); all colors come from the Theme tokens (injected via
 * ctx.tokens at mount time).
 */
export const Renderer = {
  meta: { name: "classic/cytoscape", kind: "Renderer" },

  mount(el, ctx) {
    this.ctx = ctx;
    this.el = el;
    this.tokens = ctx.app.registry.resolve("Theme").tokens();
    this._sel = new Set(); // currently visible (post-filter) ids
    this.cy = window.cytoscape({
      container: el,
      wheelSensitivity: 0.25,
      style: [
        { selector: "node", style: {
          "label": "data(label)", "color": "#e6edf3",
          "font-size": 8, "text-valign": "bottom",
          "text-margin-y": 6, "text-wrap": "wrap",
          "text-max-width": 120,
          "background-color": "data(color)",
          "width": "data(size)", "height": "data(size)",
          "border-width": 2, "border-color": "data(border)",
          "border-opacity": .9 } },
        { selector: "node[hidden]", style: {
          "display": "none" } },
        { selector: "node[dim]", style: {
          "opacity": .18, "text-opacity": .18 } },
        { selector: "node[selected]", style: {
          "border-width": 4,
          "border-color": "#f5c518" } },
        { selector: "edge", style: {
          "width": "data(width)", "line-color": "data(color)",
          "curve-style": "haystack", "haystack-radius": .4,
          "opacity": .55, "arrow-scale": .6,
          "mid-target-arrow-shape": "data(arrow)" } },
        { selector: "edge[tree='1']", style: {
          "curve-style": "bezier", "opacity": .35,
          "line-style": "data(tstyle)" } },
        { selector: "edge[dim]", style: { "opacity": .06 } },
      ],
      elements: [],
    });
    const cy = this.cy;

    cy.on("tap", "node", (ev) => {
      const id = ev.target.id();
      if (this._lastClick && Date.now() - this._lastClick.at < 350 &&
          this._lastClick.id === id) {
        ctx.bus.emit("node:toggle-collapse", { id });
      } else {
        ctx.bus.emit("node:selected", { id });
      }
      this._lastClick = { id, at: Date.now() };
    });
    cy.on("tap", (ev) => {
      if (ev.target === cy) ctx.bus.emit("canvas:background-click", {});
    });
    cy.on("mouseover", "node", (ev) => {
      const n = ev.target;
      this._tip = this._tip || this._mkTip();
      this._tip.textContent = n.data("label");
      this._tip.style.opacity = 1;
    });
    cy.on("mouseout", "node", () => {
      if (this._tip) this._tip.style.opacity = 0;
    });
    // don't let single-click tap also pan
    cy.on("drag", "node", () => { /* free repositioning allowed */ });
  },

  _mkTip() {
    const d = document.createElement("div");
    d.className = "rv-tooltip";
    document.body.appendChild(d);
    return d;
  },

  supportsLayout() { return "cose"; },

  runLayout(name = "cose", opts = {}) {
    if (!this.cy) return;
    const layout = this.cy.layout(Object.assign({
      name, animate: true, animationDuration: 400,
      padding: 40,
      nodeRepulsion: () => 6500,
      idealEdgeLength: (e) =>
        e.data("tree") === "1" ? 60 : 110,
    }, opts));
    layout.run();
  },

  /** full build on first update; incremental visibility after */
  update(state, { visible }) {
    const m = state.model;
    if (!this._built) this._buildAll(m);
    this._sel = visible;
    const collapsed = state.collapsed;
    const focusIds = state.focusMode && state.focusRoot
      ? new Set([state.focusRoot, ...m.neighborhood(state.focusRoot, 1)])
      : null;

    this.cy.batch(() => {
      this.cy.nodes().forEach(n => {
        const id = n.id();
        const vis = visible.has(id);
        const folded = collapsed.has(id);
        n.toggleClass("hidden", !vis);
        n.data("collapsed", folded);
        n.data("label",
          folded && m.hasChildren(id)
            ? n.data("title") + "  ⌄" : n.data("title"));
        const dim = focusIds ? !focusIds.has(id) : false;
        n.toggleClass("dim", dim && vis);
        n.toggleClass("selected", state.selection === id);
      });
      this.cy.edges().forEach(e => {
        const on = visible.has(e.data("source")) &&
                   visible.has(e.data("target"));
        e.toggleClass("hidden", !on);
        const dim = focusIds &&
          (!focusIds.has(e.data("source")) ||
           !focusIds.has(e.data("target")));
        e.toggleClass("dim", dim && on);
      });
    });

    if (!this._laid) { this._laid = true; this.runLayout(); }
  },

  _buildAll(m) {
    const t = this.tokens;
    const els = { nodes: [], edges: [] };
    for (const n of m.nodes()) {
      const size = t.node.sizeByDepth(n.depth || 0);
      els.nodes.push({
        data: {
          id: n.id, label: n.title, title: n.title,
          size, color: t.node.typeColor(),
          border: "#30363d",
          kind: n.kind || "",
        } });
    }
    for (const e of m.edges()) {
      const tree = e.type === "contains";
      els.edges.push({
        data: {
          id: `${e.from}->${e.to}:${e.type}`,
          source: e.from, target: e.to,
          color: t.edge.typeColor(e.type),
          width: tree ? 1.4 : 2.2,
          tree: tree ? "1" : "0",
          tstyle: tree ? "dotted" : "solid",
          arrow: tree ? "none" : "triangle",
        } });
    }
    this.cy.add(els);
    this._built = true;
  },

  focusNode(id, { zoom } = {}) {
    if (!this.cy) return;
    if (!id) { this.cy.animate({ fit: { padding: 40 } }); return; }
    const n = this.cy.getElementById(id);
    if (!n || n.empty()) return;
    this.cy.animate({
      center: { eles: n },
      zoom: zoom ? 1.1 : undefined,
    }, { duration: 350 });
  },

  applyPositions() { /* classic uses native cytoscape layout */ },

  destroy() {
    this.cy && this.cy.destroy();
    this._tip && this._tip.remove();
  },
};
