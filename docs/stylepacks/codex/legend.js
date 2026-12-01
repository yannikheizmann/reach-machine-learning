/**
 * stylepacks/codex/legend — the legend, as a sidebar widget.
 *
 * The widget owns the mount point in the sidebar (pinned to the
 * bottom by the shell); the content is pushed by the renderer,
 * which is the only one that knows which kinds are actually in
 * view. Contract: Widget (mount, destroy; optional update).
 */
export const Legend = {
  meta: { name: "codex-legend" },

  mount(el) {
    el.insertAdjacentHTML("beforeend", `<div class="codex-legend"></div>`);
    this.el = el.lastElementChild;
  },

  destroy() {
    this.el?.remove();
    this.el = null;
  },

  /** the renderer writes the rows here on every draw */
  setContent(html) { this.el.innerHTML = html; },
};
