/**
 * stylepacks/classic — Widgets: search, tree explorer, type
 * filter, legend, goal charter, focus toggle. Each is an
 * independent Widget module implementing the kernel contract.
 */
import { md } from "../../kernel/md.js";

const esc = (s) => String(s).replace(/[&<>"]/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const SearchWidget = {
  meta: { name: "classic/search", kind: "Widget" },

  mount(el, ctx) {
    el.insertAdjacentHTML("beforeend",
      `<div class="panel">
        <input id="rv-search" type="search"
          placeholder='search — press "/"  (⏎ selects top hit)'
          autocomplete="off">
        <div id="rv-search-results"></div>
      </div>`);
    this.input = el.querySelector("#rv-search");
    this.results = el.querySelector("#rv-search-results");
    this.input.addEventListener("input", () => this._run(ctx));
    this.input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        const first = this.results.querySelector(".hit");
        if (first) { ctx.select(first.dataset.id); this._run(ctx); }
      }
      if (ev.key === "Escape") { this.input.value = ""; this._run(ctx); }
    });
    this._off = ctx.bus.on("app:keydown", ({ key, target }) => {
      if (key === "/" && target !== this.input) {
        this.input.focus();
        this.input.select();
      }
    });
    this._off2 = ctx.bus.on("app:keydown", ({ key, target }) => {
      if (key === "Escape" && target === this.input) {
        this.input.value = ""; this._run(ctx); this.input.blur();
      }
    });
  },

  _run(ctx) {
    const q = this.input.value;
    const m = ctx.getState().model;
    if (!m) return;
    const hits = m.search(q, 12);
    this.results.innerHTML = hits.map(n =>
      `<div class="hit" data-id="${n.id}">
        <span class="hit-title">${n.title}</span>
        <span class="hit-sub">${n.id}</span></div>`).join("");
    this.results.querySelectorAll(".hit").forEach(h =>
      h.addEventListener("click", () => ctx.select(h.dataset.id)));
  },

  destroy() { this._off(); this._off2(); },
};

export const TreeWidget = {
  meta: { name: "classic/tree", kind: "Widget" },

  mount(el, ctx) {
    this.ctx = ctx;
    this.open = new Set();       // the expanded ids — the
    this._revealed = null;       // explorer's remembered folds
    this._revealedSel = null;    // the pick its line was revealed for
    this._hovId = null;          // the canvas's live hover, mirrored
    // the hover crosses surfaces: a node hovered on the canvas
    // breathes here too — its row takes the same wash a native
    // :hover gives, and drops it when the pointer moves on.
    // The row only listens; it never echoes back, so the
    // transfer cannot loop
    this._offHov = ctx.bus.on("canvas:hover", ({ id }) => {
      this._hovId = id || null;
      const prev = this.el.querySelector(".tree-row.hov");
      if (prev) prev.classList.remove("hov");
      if (this._hovId) {
        const row = this.el.querySelector(
          `.tree-row[data-id="${esc(this._hovId)}"]`);
        if (row) row.classList.add("hov");
      }
    });
    el.insertAdjacentHTML("beforeend",
      `<div class="panel tree-panel">
         <h3>tree</h3>
         <div class="tree"></div>
       </div>`);
    this.el = el.querySelector(".tree");
    this.host = el;   // the sidebar — the rail's cards' and
                      // menu's own coordinate space
    // the menu's own closers: a press anywhere else, an
    // Escape — the canvas menu's language
    this._offDown = (() => {
      const f = (ev) => {
        if (this._menuEl && !this._menuEl.contains(ev.target))
          this._menuClose();
      };
      document.addEventListener("pointerdown", f);
      return () => document.removeEventListener("pointerdown", f);
    })();
    this._offKey = (() => {
      const f = (ev) => {
        if (ev.key === "Escape") this._menuClose();
      };
      document.addEventListener("keydown", f);
      return () => document.removeEventListener("keydown", f);
    })();
  },

  update(state) {
    this._state = state;         // a caret toggle repaints from
    const m = state.model;       // the same state it was given
    if (!m) return;
    // a repaint rebuilds every row — the name card and the
    // menu lose their anchors with them
    this._cardKill();
    this._menuClose();
    if (!this._init) {
      // the landing view: only the root stands open — the
      // families one caret-click down, the depth behind them
      this._init = true;
      this.open.add(m.rootId());
    }
    // a NEW selection reveals its line, the explorer's way:
    // every ancestor stands open so the picked row is
    // reachable. Only on the pick itself — the reader's folds
    // are never fought: collapsing a branch around a selection
    // keeps it closed through every repaint, and the next pick
    // opens its own line again
    const sel = state.selection;
    if (sel && m.get(sel) && sel !== this._revealedSel)
      for (const a of m.ancestors(sel) || []) this.open.add(a);
    this._revealedSel = sel;
    const ft = state.famTint;
    const t = this.ctx.app.registry.resolve("Theme").tokens();
    // the explorer follows the GRAPH's order — the Orderer's
    // own sequence, the same heuristic that seats siblings on
    // the canvas — never the alphabet. One house rule rides
    // above the heuristic: a node's special pages (its
    // literature bundle, and every attribute kind to come —
    // the kinds the pane seats beneath a title) stand DIRECTLY
    // beneath their parent, before the branch children
    const ord = state.order;
    const isAttr = (this.ctx.app.registry._slots["Layouter"] || {})
      .isAttribute;
    // the ACTIVE world's hub row wears the CENTER NODE's own
    // tree voice — the very dot the goal's row wears at home:
    // the hub IS this graph's root, never the strand color it
    // wore inside another graph
    const hubId = this.ctx.app.hubId();
    const rootKind = (m.get(m.rootId()) || {}).kind;
    const rows = [];
    const walk = (id, d) => {
      const n = m.get(id);
      if (!n) return;
      const own = m.children(id) || [];
      const branch = (ord && ord.get(id)) || own;
      const kids = !isAttr ? branch :
        [...own.filter(k => isAttr(m, k)),
         ...branch.filter(k => !isAttr(m, k))];
      const kc = (ft && ft.get(id)) ||
        t.kindColor(id === hubId ? rootKind : n.kind);
      const lit = n.kind === "literature";
      // the tree's literature voice: the ENTRY — the bundle
      // itself — keeps the baked green disc with its book; a
      // PAPER within it carries the plain green dot instead,
      // the very size of every other node's dot — the book
      // marks the entry alone
      const litEntry = lit && kids.length > 0;
      rows.push(
        `<div class="tree-row${sel === id ? " sel" : ""}` +
          `${this._hovId === id ? " hov" : ""}` +
          `${lit ? " lit" : ""}${kids.length ? "" : " leaf"}"` +
          ` data-id="${esc(id)}" style="--d:${d}">` +
        (kids.length ?
          `<button class="tree-tw${this.open.has(id) ? " open" : ""}"` +
            ` tabindex="-1">&#9656;</button>` : "") +
        (litEntry ? "" :
          `<span class="tree-dot"` +
            ` style="background:${kc.fill}"></span>`) +
        `<span class="tree-name${litEntry ? " t-lit" : ""}">` +
          `${esc(n.title)}</span>` +
        `</div>`);
      if (this.open.has(id)) for (const k of kids) walk(k, d + 1);
    };
    // the tree speaks the ACTIVE world's outline: at home the
    // whole corpus, in a world the hub's own subtree — the map
    // never wanders past the view the reader stands in
    walk(this.ctx.app.hubId() || m.rootId(), 0);
    const st = this.el.scrollTop;
    this.el.innerHTML = rows.join("");
    this.el.scrollTop = st;
    // the line UNDER the picked node: every visible descendant
    // row carries the selection's own column in --lead — the
    // rail the children hang from, drawn dark from the node
    // down, ending where the branch's last row does
    if (sel) {
      const selRow = this.el.querySelector(".tree-row.sel");
      if (selRow) {
        const sd = +selRow.style.getPropertyValue("--d");
        for (let r = selRow.nextElementSibling; r &&
             +r.style.getPropertyValue("--d") > sd;
             r = r.nextElementSibling) {
          r.classList.add("lead");
          r.style.setProperty("--lead", sd);
        }
      }
    }
    // the folds: a caret opens and closes its branch — the
    // row itself is a door to the node, the canvas's own click
    this.el.querySelectorAll(".tree-tw").forEach(b =>
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const id = b.parentElement.dataset.id;
        this.open.has(id) ? this.open.delete(id) : this.open.add(id);
        this.update(this._state);
      }));
    this.el.querySelectorAll(".tree-row").forEach(r =>
      r.addEventListener("click", () => this.ctx.select(r.dataset.id)));
    // a row's hover crosses surfaces too: the pointer resting
    // on a line drives the canvas's own hover — the spine, the
    // greying, the card — and leaving lays it down. The canvas
    // mirrors the id back; the row it lands on is already under
    // the pointer, so the echo changes nothing. And a name the
    // row cut short tells its whole after a breath — the tab
    // strip's own patience; a quick pass stays silent
    this.el.querySelectorAll(".tree-row").forEach(r => {
      r.addEventListener("pointerenter", () => {
        this.ctx.bus.emit("tree:hover", { id: r.dataset.id });
        // a paper's voice is the literature card — the one the
        // lit graph raises for the same dot — so the rail's
        // own name card stays silent for it: one voice under a
        // mark at a time
        if (/\/_literature\//.test(r.dataset.id)) return;
        const span = r.querySelector(".tree-name");
        if (span && span.scrollWidth > span.clientWidth) {
          this._cardKill();
          this._cardTimer = setTimeout(() => {
            this._cardTimer = null;
            // a menu speaking under the row keeps the name
            // silent — one voice under a mark at a time
            if (!this._menuEl) this._nameCard(r, span.textContent);
          }, 800);
        }
      });
      r.addEventListener("pointerleave", () => {
        this.ctx.bus.emit("tree:hover", { id: null });
        this._cardKill();
      });
      // right-click a row: its context menu — the node as a
      // new in-app tab in the pane's strip, the canvas's own
      // language; middle-click goes straight there, and the
      // native menu never mixes with ours
      r.addEventListener("contextmenu", (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        this._menu(r);
      });
      r.addEventListener("auxclick", (ev) => {
        if (ev.button !== 1) return;
        this.ctx.bus.emit("node:newtab", { id: r.dataset.id });
      });
    });
    // the selected row scrolls into view once per selection —
    // a repaint for any other reason keeps the reader's scroll
    if (sel && sel !== this._revealed) {
      const row = this.el.querySelector(`.tree-row[data-id="${esc(sel)}"]`);
      if (row) { row.scrollIntoView({ block: "nearest" });
        this._revealed = sel; }
      else this._revealed = sel;
    }
  },

  /** the hover name-card: the tab strip's own, spoken from the
   *  rail — when a row's name is cut short by its ellipsis,
   *  hovering it a breath tells the whole of it: the app's
   *  card, white on its shadow, hugging its wrapped text,
   *  parked under its row, never under the cursor, never
   *  taking the pointer */
  _nameCard(anchor, text) {
    this._cardKill();
    const card = document.createElement("div");
    card.className = "lit-card lit-tabname";
    card.innerHTML = `<div class="lit-card-t">${esc(text)}</div>`;
    // the card rides the sidebar's own coordinate space, not
    // the window's — the tab card's language
    card.style.position = "absolute";
    this.host.appendChild(card);
    this._card = card;
    // the card is only as wide as its name NEEDS — never a
    // fixed slab: count the lines the max allows, then
    // binary-search the tightest width that still holds that
    // count, never narrower than the widest word it carries
    {
      const ct = card.firstChild;
      const lcs = getComputedStyle(ct);
      const lh = parseFloat(lcs.lineHeight) ||
        1.3 * parseFloat(lcs.fontSize);
      const ccs = getComputedStyle(card);
      const cap = parseFloat(ccs.maxWidth) || 300;
      const padX = parseFloat(ccs.paddingLeft) +
        parseFloat(ccs.paddingRight);
      const lines = (w) => {
        card.style.width = w + "px";
        return Math.round(
          ct.getBoundingClientRect().height / lh);
      };
      let wordW = 0;
      {
        const probe = document.createElement("span");
        probe.style.cssText =
          "position:absolute;visibility:hidden;" +
          "white-space:nowrap";
        probe.style.fontFamily = lcs.fontFamily;
        probe.style.fontSize = lcs.fontSize;
        probe.style.fontWeight = lcs.fontWeight;
        probe.style.fontStyle = lcs.fontStyle;
        probe.style.letterSpacing = lcs.letterSpacing;
        for (const w of ct.textContent.split(/\s+/)) {
          probe.textContent = w;
          this.host.appendChild(probe);
          wordW = Math.max(wordW,
            probe.getBoundingClientRect().width);
        }
        probe.remove();
      }
      const floor = Math.min(wordW + padX, cap);
      const nMax = lines(cap);
      if (nMax > 1) {
        let lo = 0, hi = cap;
        while (hi - lo > 2) {
          const mid = (lo + hi) >> 1;
          if (lines(mid) <= nMax) hi = mid;
          else lo = mid;
        }
        lines(Math.max(hi, floor));
      } else card.style.width = "";
    }
    const hr = this.host.getBoundingClientRect();
    const r = anchor.getBoundingClientRect();
    card.style.left = Math.max(14,
      Math.min(r.left - hr.left,
        this.host.clientWidth - card.offsetWidth - 14)) + "px";
    card.style.top = (r.bottom - hr.top + 10) + "px";
  },

  _cardKill() {
    if (this._cardTimer) {
      clearTimeout(this._cardTimer);
      this._cardTimer = null;
    }
    if (this._card) { this._card.remove(); this._card = null; }
  },

  /** right-click a row: its context menu — the node as a new
   *  in-app tab in the pane's strip, the canvas's own menu in
   *  the rail's own space, parked under its row */
  _menu(row) {
    this._menuClose();
    // the menu supersedes the name card — one voice under a
    // mark at a time
    this._cardKill();
    const menu = document.createElement("div");
    menu.className = "ctx-menu";
    const item = document.createElement("button");
    item.textContent = "open in new tab";
    item.addEventListener("click", () => {
      this._menuClose();
      this.ctx.bus.emit("node:newtab", { id: row.dataset.id });
    });
    menu.appendChild(item);
    // the row's WORLD, the same voice every "open in new tab"
    // menu speaks — the node opens as its own graph, a new tab
    // in the strip above the tree it stands in. Leaves and the
    // literature never carry one
    if (this.ctx.app.graphable(row.dataset.id)) {
      const gitem = document.createElement("button");
      gitem.textContent = "open graph";
      gitem.addEventListener("click", () => {
        this._menuClose();
        this.ctx.bus.emit("node:graph", { id: row.dataset.id });
      });
      menu.appendChild(gitem);
    }
    this.host.appendChild(menu);
    const ar = row.getBoundingClientRect();
    const pr = this.host.getBoundingClientRect();
    const r = menu.getBoundingClientRect();
    menu.style.left =
      Math.max(8, Math.min(ar.left - pr.left,
        this.host.clientWidth - r.width - 8)) + "px";
    menu.style.top =
      Math.max(8, Math.min(ar.bottom - pr.top + 8,
        this.host.clientHeight - r.height - 8)) + "px";
    this._menuEl = menu;
  },

  _menuClose() {
    if (this._menuEl) { this._menuEl.remove(); this._menuEl = null; }
  },

  destroy() {
    this._offHov && this._offHov();
    this._offDown && this._offDown();
    this._offKey && this._offKey();
    this._cardKill();
    this._menuClose();
  },
};

export const FocusWidget = {
  meta: { name: "classic/focus-toggle", kind: "Widget" },

  mount(el, ctx) {
    this.btn = document.createElement("button");
    this.btn.className = "focus-btn";
    this.btn.textContent = " ◎ local view";
    this.btn.title =
      "show only the selected node + its neighbors";
    this.btn.addEventListener("click", () =>
      ctx.toggleFocusMode());
    el.querySelector(".panel")?.after(this.btn);
    if (!el.contains(this.btn)) el.prepend(this.btn);
    ctx.bus.on("app:state", () => this._paint(ctx.getState()));
  },

  _paint(state) {
    this.btn.classList.toggle("active", state.focusMode);
    this.btn.textContent = state.focusMode
      ? " ◎ local view: ON" : " ◎ local view";
  },

  update(state) { this._paint(state); },
  destroy() { this.btn.remove(); },
};

export const GoalWidget = {
  meta: { name: "classic/goal-charter", kind: "Widget" },

  mount(el, ctx) {
    this.btn = document.createElement("button");
    this.btn.className = "goal-btn";
    this.btn.textContent = "★ the goal";
    el.prepend(this.btn);
    this.modal = document.createElement("div");
    this.modal.className = "goal-modal";
    this.modal.innerHTML =
      `<div class="goal-box">
         <button class="goal-close">✕</button>
         <h2>★ Goal</h2>
         <div class="goal-doc"></div>
       </div>`;
    document.body.appendChild(this.modal);
    this.modal.querySelector(".goal-close")
      .addEventListener("click", () => this._close());
    this.modal.addEventListener("click", (ev) => {
      if (ev.target === this.modal) this._close(); });
    this.btn.addEventListener("click", () => {
      const m = ctx.getState().model;
      this.modal.querySelector(".goal-doc").innerHTML =
        md(m.meta().goal || "_(no GOAL.md)_");
      this.modal.classList.add("open");
    });
  },
  _close() { this.modal.classList.remove("open"); },
  update() {},
  destroy() { this.modal.remove(); this.btn.remove(); },
};

export const LegendWidget = {
  meta: { name: "classic/legend", kind: "Widget" },

  mount(el, ctx) {
    const p = document.createElement("div");
    p.className = "panel legend-panel";
    p.innerHTML = `<h3>legend</h3>
      <div class="legend-row"><span class="dot"
        style="background:#f5c518"></span>the root = the goal</div>
      <div class="legend-row"><span class="dot"
        style="background:#8b949e"></span>folders are nodes;
        dotted = hierarchy</div>
      <div class="legend-row">double-click a node →
        collapse / expand its subtree</div>`;
    el.appendChild(p);
  },
  update() {},
  destroy() {},
};

/** the open graphs — the rail's own strip, standing ABOVE the
 *  tree. The home tab (the goal's whole graph) stands first and
 *  never closes; every "open graph" pushes a WORLD — the node
 *  and everything beneath it — its hub's name on the row, the
 *  literature section's own dot enumerating it. One world is
 *  active at a time: its row wears the same "you are here"
 *  wash as the picked tree row. The others close by the pane's
 *  own strip law — the neighbor takes the focus */
export const GraphTabsWidget = {
  meta: { name: "classic/graph-tabs", kind: "Widget" },

  mount(el, ctx) {
    this.ctx = ctx;
    el.insertAdjacentHTML("beforeend",
      `<div class="panel graphs-panel">
         <h3>graphs</h3>
         <div class="graph-tabs"></div>
       </div>`);
    this.box = el.querySelector(".graph-tabs");
  },

  update(state) {
    const m = state.model;
    if (!m || !state.graphs || !this.box) return;
    this.box.innerHTML = state.graphs.map((g, i) => {
      const n = m.get(g.root || m.rootId());
      const title = n ? (n.title || n.id) : "·";
      const active = i === state.graph;
      // the literature section's own enumeration — one dot,
      // one voice, for every world the rail lists
      return `<div class="graph-tab${active ? " sel" : ""}"` +
        ` data-i="${i}">` +
        `<span class="lit-dot">•</span>` +
        `<span class="graph-tab-name">${esc(title)}</span>` +
        (i > 0 ? `<button class="tab-x graph-tab-x"` +
          ` data-i="${i}" aria-label="close graph">✕</button>` : ``) +
        `</div>`;
    }).join("");
    for (const t of this.box.querySelectorAll(".graph-tab"))
      t.addEventListener("click", (ev) => {
        if (ev.target.closest(".graph-tab-x")) return;
        this.ctx.app.graphSwitch(+t.dataset.i);
      });
    for (const x of this.box.querySelectorAll(".graph-tab-x"))
      x.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.ctx.app.graphClose(+x.dataset.i);
      });
  },

  destroy() {},
};
