/**
 * stylepacks/minimal — Renderer: cytoscape on a white plane.
 * Nodes: black boxes sized to their labels, white text inside.
 * Tree edges: quiet gray lines. Cross-edges: slightly darker.
 */
export const Renderer = {
  meta: { name: "minimal/cytoscape", kind: "Renderer" },

  mount(el, ctx) {
    this.ctx = ctx;
    this.el = el;
    this.cy = window.cytoscape({
      container: el,
      wheelSensitivity: 0.25,
      style: [
        { selector: "node", style: {
          "shape": "round-rectangle",
          "width": "label", "height": "label",
          "padding": "12px",
          "background-color": "data(color)",
          "border-width": 0,
          "label": "data(label)",
          "color": "#ffffff",
          "font-size": 12,
          "text-valign": "center", "text-halign": "center",
          "text-wrap": "wrap", "text-max-width": 160,
        } },
        { selector: "node[dim]", style: { "opacity": .15 } },
        { selector: "node[selected]", style: {
          "border-width": 2, "border-color": "#ffffff" } },
        { selector: "node[hidden]", style: { "display": "none" } },
        { selector: "edge", style: {
          "width": 1.5,
          "line-color": "data(color)",
          "curve-style": "bezier",
          "opacity": .8,
        } },
        { selector: "edge[hidden]", style: { "display": "none" } },
        { selector: "edge[dim]", style: { "opacity": .08 } },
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
  },

  supportsLayout() { return "cose"; },

  runLayout(name = "cose", opts = {}) {
    if (!this.cy) return;
    const layout = this.cy.layout(Object.assign({
      name, animate: false, padding: 60,
      idealEdgeLength: 90, nodeRepulsion: 8000,
    }, opts));
    layout.run();
    this.cy.resize();     // re-read container size (grid may have
                          // changed after mount)
    this.cy.maxZoom(1.2); // fit may zoom OUT freely, never absurdly in
    this.cy.fit(80);   // never leave the graph off-viewport
  },

  update(state, { visible }) {
    const m = state.model;
    if (!this._built) this._buildAll(m);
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
        n.toggleClass("dim", focusIds ? !focusIds.has(id) : false);
        n.toggleClass("selected", state.selection === id);
        n.data("label", folded && m.hasChildren(id)
          ? n.data("title") + " +" : n.data("title"));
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
    const kindsReg = this.ctx.app.kinds;
    const t = this.ctx.app.registry.resolve("Theme").tokens();
    const els = { nodes: [], edges: [] };
    for (const n of m.nodes()) {
      // color by registered kind: only the root stays black
      const color = (kindsReg.get(n.kind) || {}).color || "#000000";
      els.nodes.push({
        data: {
          id: n.id, label: n.title, title: n.title,
          color,
        } });
    }
    for (const e of m.edges()) {
      els.edges.push({
        data: {
          id: e.from + "->" + e.to + ":" + e.type,
          source: e.from, target: e.to,
          color: t.edge.typeColor(e.type),
        } });
    }
    this.cy.add(els);
    this._built = true;
  },

  focusNode(id, { zoom } = {}) {
    if (!this.cy) return;
    if (!id) { this.cy.animate({ fit: { padding: 60 } }); return; }
    const n = this.cy.getElementById(id);
    if (!n || n.empty()) return;
    this.cy.animate({ center: { eles: n },
      zoom: zoom ? 1.0 : undefined }, { duration: 350 });
  },

  applyPositions() { /* native layout used */ },

  /** geometry report for the kernel's ?debug hook */
  getGeometry() {
    const cy = this.cy;
    const box = this._els_canvas = this.el;
    return {
      zoom: cy.zoom(),
      pan: cy.pan(),
      extent: cy.extent(),
      container: { w: box.clientWidth, h: box.clientHeight },
      nodes: cy.nodes().map(n => ({
        id: n.id(), pos: n.position(),
        bb: n.renderedBoundingBox(),
      })),
    };
  },

  destroy() { this.cy && this.cy.destroy(); },
};
