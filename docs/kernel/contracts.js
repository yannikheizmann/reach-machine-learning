/**
 * research-visualization — kernel contracts (v1).
 *
 * The ENFORCED STRUCTURE lives in two places:
 *   1. the project format on disk (FORMAT.md) and its parsed form,
 *      the GraphData document, validated by core/model.js;
 *   2. these interface definitions, which every visualization-side
 *      module must satisfy to be registrable.
 *
 * This file contains NO implementation and NO styling. A "style
 * pack" is a coherent set of implementations for these interfaces;
 * the shipped one is stylepacks/classic/. Swap any module via
 * config.js without touching the kernel or the core model.
 *
 * Conformance is checked at registration time: every module must
 * carry `meta` ({name, kind}) and the methods its kind requires
 * (see KINDS). Deviations throw with a precise message.
 */

export const KINDS = {
  /** Loads a GraphData document.
   *  Required: load() -> Promise<GraphData> (see core/model.js for
   *  the document schema; validateGraphData() is the authority). */
  DataSource: ["load"],

  /** Owns the graph canvas. Renders the (filtered) model, handles
   *  pointer interaction, reports user intent upward via the
   *  kernel event bus, and honors kernel commands (selection,
   *  focus, positions).
   *  Required:
   *    mount(el, ctx)                 — attach once
   *    update(state)                  — re-render from kernel state
   *    focusNode(id, opts?)           — bring node into view
   *    destroy()                       — detach cleanly
   *  Optional:
   *    supportsLayout() -> string|false — name of native layout, if any
   *    runLayout(name?, opts?)         — (re)compute layout
   *    managesLayout: true            — update() owns measured placement;
   *                                     skip the kernel's unmeasured boot pass
   *  Emitted events (ctx.bus): "node:selected", "node:open",
   *  "node:toggle-collapse", "canvas:background-click". */
  Renderer: ["mount", "update", "focusNode", "destroy"],

  /** Computes node positions independent of any renderer, for
   *  renderers without native layouts.
   *  Required: compute(model, state, {visible, options}?) ->
   *  positions per node id (shape is the layouter's own; e.g.
   *  layouts/radial.js adds polar coordinates). `options` come
   *  from the Theme, so a theme can reshape the layout. */
  Layouter: ["compute", "isAttribute"],

  /** Chooses the order of every node's children (which branches sit
   *  next to which), independent of geometry and renderer. Computed
   *  once at boot on the full tree, so folding never reshuffles.
   *  Required: order(model, options) -> Map<id, childIds[]>
   *  (options come from the Theme's tokens().order).
   *  Optional: orderAsync(model, options) -> Promise<Map>, the same
   *  result computed without blocking the UI thread. */
  Orderer: ["order"],

  /** Renders the content of the currently selected node.
   *  Required: mount(el, ctx); show(node); hide(). */
  DetailPanel: ["mount", "show", "fold"],

  /** A token set consumed by renderers/panels/widgets. Pure data.
   *  Required: tokens -> {bg, fg, accent, node:{typeColor},
   *  edge:{typeColor}, ...} */
  Theme: ["tokens"],

  /** Any additional UI element (search box, filters, legend,
   *  toolbar buttons, goal charter view, ...).
   *  Required: mount(el, ctx); destroy().
   *  Optional: update(state) — called on every state change. */
  Widget: ["mount", "destroy"],
};

/** Validate `mod` against the contract for `kind`.
 *  Throws a precise Error on any violation. */
export function assertContract(kind, mod) {
  const K = KINDS[kind];
  if (!K) throw new Error(`contracts: unknown kind "${kind}"`);
  if (!mod || typeof mod !== "object")
    throw new Error(`contracts: ${kind} module must be an object`);
  if (!mod.meta || typeof mod.meta.name !== "string")
    throw new Error(
      `contracts: ${kind} module needs meta:{name:String}`);
  for (const m of K) {
    if (typeof mod[m] !== "function")
      throw new Error(
        `contracts: ${kind} "${mod.meta.name}" missing required ` +
        `method "${m}"`);
  }
}

/** The kernel event bus contract (implemented by kernel/app.js):
 *  emit(type, payload), on(type, fn) -> unsubscribe. */
