/**
 * stylepacks/classic — DetailPanel: markdown + structure view.
 *
 * Shows the selected node's identity (type/status badges,
 * summary), its rendered content doc, its file list, and its
 * incident edges as clickable jumps.
 */
import { md } from "../../kernel/md.js";

export const DetailPanel = {
  meta: { name: "classic/markdown-panel", kind: "DetailPanel" },

  mount(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    el.innerHTML =
      `<div class="detail-inner">
         <div class="detail-head">
           <button class="detail-close">✕</button>
           <div class="detail-badges"></div>
           <h2 class="detail-title"></h2>
           <p class="detail-summary"></p>
         </div>
         <div class="detail-sections"></div>
       </div>`;
    el.querySelector(".detail-close")
      .addEventListener("click", () => ctx.select(null));
    this._head = el.querySelector(".detail-head");
    this._sections = el.querySelector(".detail-sections");
  },

  show(node) {
    const { model } = this.ctx.getState();
    const el = this.el;
    el.classList.add("open");
    el.querySelector(".detail-title").textContent = node.title;
    const badges = el.querySelector(".detail-badges");
    const tokens = this.ctx.app.registry.resolve("Theme").tokens();
    badges.innerHTML = "";
    const badge = (text, color, cls) => {
      const b = document.createElement("span");
      b.className = "badge " + (cls || "");
      b.textContent = text;
      if (color) b.style.borderColor = color,
                    b.style.color = color;
      badges.appendChild(b);
      return b;
    };
    badge(node.kind || "node", null, "type");
    const depth = node.isFile ? "file node" :
      `depth ${node.depth}`;
    badge(depth, null, "meta");

    el.querySelector(".detail-summary").textContent =
      node.docText || "";

    // sections: content, edges, files
    let html = "";
    if (node.docText) {
      html += `<section><h3>content` +
        `${node.doc ? ` — ${node.doc}` : ""}</h3>` +
        `<div class="detail-doc">${
          md(node.docText)}</div></section>`;
    }
    const edges = model.incident(node.id, { tree: true });
    const link = (e, dir) =>
      `<span class="edge-link" data-id="${dir === "out" ? e.to : e.from}"
        >${(dir === "out" ? model.get(e.to) : model.get(e.from))?.title
          || (dir === "out" ? e.to : e.from)}</span>` +
      `<span class="edge-type" data-type="${e.type}">${e.type}</span>`;
    const outs = edges.filter(e => e.from === node.id);
    const ins = edges.filter(e => e.to === node.id);
    if (outs.length || ins.length) {
      html += `<section><h3>connections</h3>` +
        `<div class="edge-list">` +
        outs.map(e => `<div class="edge-row">→ ${link(e, "out")}` +
          `${e.note ? `<span class="edge-note">${e.note}</span>` : ""}</div>`).join("") +
        ins.map(e => `<div class="edge-row">← ${link(e, "in")}` +
          `${e.note ? `<span class="edge-note">${e.note}</span>` : ""}</div>`).join("") +
        `</div></section>`;
    }
    if (node.files && node.files.length) {
      html += `<section><h3>files (${node.files.length})</h3>` +
        `<div class="file-list">` +
        node.files.map(f => `<span class="file-chip">${f}</span>`)
          .join("") + `</div></section>`;
    }
    this._sections.innerHTML = html;
    this._sections.querySelectorAll(".edge-link").forEach(s =>
      s.addEventListener("click", () =>
        this.ctx.select(s.dataset.id)));
    this._sections.querySelectorAll(".edge-type").forEach(s => {
      s.style.color =
        tokens.edge.typeColor(s.dataset.type) || "";
    });
    this._sections.scrollTop = 0;
  },

  hide() { this.el.classList.remove("open"); },
};
