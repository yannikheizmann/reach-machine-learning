/**
 * stylepacks/minimal — DetailPanel: a reading surface with
 * browser-like navigation. A chrome bar at the top carries the
 * back/forward arrows and the open tabs, each with its own
 * history. Clicking a link (or a canvas node) navigates the
 * active tab; right-clicking a link — or middle-clicking it —
 * opens it in a new tab. Papers open as tabs without moving
 * the fixed view; everything else also selects on the canvas
 * — except GOING to an older tab: the strip is the pane's own
 * surface, and standing on an existing page is pane-local —
 * no select, no pan (the chevron reopen's law, not the new
 * tab's).
 */
import { createPdfView, pdfTextOf } from "./pdfview.js";
import { md } from "../../kernel/md.js";
import { fitClamp } from "../../kernel/cardfit.js";

const esc = (s) => s.replace(/&/g, "&amp;")
  .replace(/</g, "&lt;").replace(/>/g, "&gt;");
// the lit labels' base size at the fit — every measure that
// sizes or cuts a paper name speaks this size
const LIT_FS = 11.5;

// a literature search the reader walks away from is not over:
// its query, its scopes and its walked hit wait in the
// bundle's own memory and rise again when the view comes back
const litSearchMem = new Map();

// the folds that stand OPEN on a fresh node: the summary, both
// connection lists, and the paper's pdf reader
const OPEN_BY_DEFAULT = new Set(["summary", "literature", "citations", "connections", "pdf"]);

export const DetailPanel = {
  meta: { name: "minimal/sheet", kind: "DetailPanel" },

  mount(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.tabs = [];        // [{ hist: [node ids], pos }]
    this.active = -1;      // index into tabs
    this._menuEl = null;
    this._shownId = null;      // the node currently rendered
    // node id -> Map(fold label -> the visitor's last say, open
    // or closed). Labels without a say stand open
    this._foldState = new Map();
    el.innerHTML =
      `<div class="detail-chrome">
         <button class="nav-btn nav-back">‹</button>
         <button class="nav-btn nav-fwd">›</button>
         <button class="nav-btn detail-locate" aria-label="show in graph"
           disabled><svg width="12" height="12" viewBox="0 0 12 12">
           <circle cx="6" cy="6" r="3.1" fill="none"
             stroke="currentColor" stroke-width="1.4"/>
           <path d="M6 0v2.3M6 9.7V12M0 6h2.3M9.7 6H12"
             stroke="currentColor" stroke-width="1.4"/></svg></button>
         <div class="tab-strip"></div>
         <button class="detail-close">✕</button>
       </div>
       <div class="detail-inner">
         <h2 class="detail-title"></h2>
         <p class="detail-authors" hidden></p>
         <div class="detail-summary"></div>
         <div class="detail-sections"></div>
       </div>`;
    el.querySelector(".detail-close")
      .addEventListener("click", () => ctx.app.paneFold(false));
    this._backBtn = el.querySelector(".nav-back");
    this._fwdBtn = el.querySelector(".nav-fwd");
    this._locBtn = el.querySelector(".detail-locate");
    this._strip = el.querySelector(".tab-strip");
    this._backBtn.addEventListener("click", () => this._back());
    this._fwdBtn.addEventListener("click", () => this._fwd());
    this._locBtn.addEventListener("click", () => this._locate());
    // the button's own card, the strip's own patience: a
    // breath on it explains what the ⌖ does — the app's box,
    // never the platform's grey one (banned app-wide) —
    // parked under the button, and leaving lays it down
    this._locBtn.addEventListener("pointerenter", () => {
      this._tabCardKill();
      this._tabCardTimer = setTimeout(() => {
        this._tabCardTimer = null;
        this._locCard();
      }, 800);
    });
    this._locBtn.addEventListener("pointerleave",
      () => this._tabCardKill());
    this._locBtn.addEventListener("click", () => this._locate());
    this._sections = el.querySelector(".detail-sections");
    this._inner = el.querySelector(".detail-inner");
    // one delegated listener drives every fold rendered into
    // the sections (literature, connections, the pdf); every
    // fold remembers the visitor's last say per node, so
    // returning to a node restores it
    el.addEventListener("click", (ev) => {
      if (ev.target.closest(".pdf-act")) return;   // wired apart
      const h = ev.target.closest(".detail-fold-head");
      if (!h) return;
      const fold = h.closest(".detail-fold");
      const open = fold.classList.toggle("open");
      h.setAttribute("aria-expanded", String(open));
      // the reader inside a pdf fold renders only while shown
      if (this._foldView && fold.contains(this._foldView.el))
        this._foldView.show(open);
      if (!this._shownId ||
          !this._sections.contains(fold)) return;
      const label = h.querySelector("span").textContent;
      let s = this._foldState.get(this._shownId);
      if (!s) { s = new Map(); this._foldState.set(this._shownId, s); }
      s.set(label, open);
    });
    // right-click a link → its context menu; middle-click → new
    // tab. The title badges speak the same grammar: a
    // right-click on the green book is a right-click on the
    // page it opens
    el.addEventListener("contextmenu", (ev) => {
      const link = ev.target.closest(
        ".edge-link, .conn-block, .title-badge");
      if (!link) return;
      ev.preventDefault();
      this._menu(link, link.dataset.id);
    });
    el.addEventListener("auxclick", (ev) => {
      if (ev.button !== 1) return;
      const link = ev.target.closest(
        ".edge-link, .conn-block, .title-badge");
      if (!link) return;
      ev.preventDefault();
      this._open(link.dataset.id, true);
    });
    // the context menu closes on any click or Escape anywhere
    document.addEventListener("click", (ev) => {
      if (this._menuEl && !this._menuEl.contains(ev.target))
        this._menuClose();
    }, true);
    document.addEventListener("keydown", (ev) => {
      if (this._menuEl && ev.key === "Escape") {
        this._menuClose();
        ev.stopPropagation();
      }
    }, true);
  },

  /** the pane's navigation and a live search share one law:
   *  navigating to a node the query found keeps the search's
   *  stage — the pane connects, the canvas stays the query's,
   *  the pick raising the hit's window. Navigating ANYWHERE
   *  else — a plain node, a paper — ends the search: the
   *  reading moved on, and the usual connection language takes
   *  the canvas back, the view panning to the selected node as
   *  ever */
  _searchLeave(id) {
    const app = this.ctx.app;
    const s = app && app.state.search;
    if (s && s.hits && !s.hits.has(id)) app._searchKill();
  },

  /** the kernel's entry: a canvas selection navigates the active
   *  tab — a re-show of the node it is already on (back/forward,
   *  tab switch, canvas re-click) only repaints */
  show(node) {
    this.el.classList.add("open");
    this._nav(node.id, false);
    this._render(node);
  },

  /** the canvas speaks the strip's language too: a node menu's
   *  "open in new tab" pushes a fresh tab here, exactly like a
   *  pane link's middle-click */
  openTab(id) { this._open(id, true); },

  /** the locate button — the re-pair: the CONNECTION's own
   *  law says a rimmed, camera-owned node is the node whose
   *  page stands in the active tab. Background clicks, the
   *  pane's ✕, a closed active tab — they all split the pair
   *  and free the camera. This button asks for the page the
   *  reader is on: it selects the active tab's node, which
   *  pans the camera onto it and gives it back its rim. It
   *  rests greyed wherever the graph has nothing to say —
   *  no tab standing, or a page the main graph does not
   *  carry (a paper). A literature bundle stands FOR its
   *  owner: its tab locates the owner's node, and takes the
   *  jump's voice when the owner carries a live search's
   *  hit */
  _locate() {
    const tb = this.tabs[this.active];
    if (!tb) return;
    const { model } = this.ctx.getState();
    const id = tb.hist[tb.pos];
    const n = id && model.get(id);
    const kids = n && model.children(id);
    // a paper is no graph node — nothing to focus. But a
    // literature bundle stands FOR its owner: its tab
    // locates the owner, the canvas reading the bundle's
    // selection as the owner's own
    const bundle = n && n.kind === "literature" && kids && kids.length;
    if (!n || (n.kind === "literature" && !bundle)) return;
    const own = bundle ? id.replace(/\/_literature$/, "") : id;
    this._searchLeave(own);   // the leave-law speaks the owner's name
    this.ctx.select(id);   // the active tab already shows it —
                           // the select re-shows, no push
    // a hit under the STANDING search takes the jump's own
    // voice too: the index moves to this node's first
    // landing, the rose ring follows it, the count tells it
    // — the locate re-pairs the connection without ever
    // displacing the query's stage. The bundle speaks its
    // owner's name here too
    const app = this.ctx.app;
    const s = app && app.state.search;
    if (s && s.hits && s.hits.has(own)) app._searchJump(own);
  },

  /** the pane's own fold — the reader's, exactly the rail's:
   *  the ✕ in the chrome closes it, the canvas-edge chevron
   *  opens it, and a canvas pick opens it too. Closing breaks
   *  the CONNECTION — the app deselects on it (the rim is
   *  gone, the camera holds its view but goes free) — while
   *  the fold itself never unloads anything: the tabs keep
   *  their history, and reopening stands on the tab it left
   *  without re-selecting (the locate button re-pairs the two).
   *  A pane opened on nothing stands at its empty state */
  fold(open) {
    if (open) {
      this.el.classList.add("open");
      this._renderTabs();   // the strip decides the empty state
    } else {
      this.el.classList.remove("open");
      // the floats the view raised on the body — the search's
      // hit window, the hover cards, the scope menu — point into
      // THIS pane; a closed pane orphans them. The search itself
      // is not over: its memory (litSearchMem) rises the view
      // back with its window when the bundle returns
      for (const el of document.querySelectorAll(
        ".lit-card, .lit-findwin, .lit-find-menu"))
        el.remove();
    }
  },

  /* ---------------- worlds: a session per graph tab --------
   * The pane is a browser, and every world carries its own:
   * its strip, its histories, its own pair with the canvas.
   * Standing in another world swaps the whole reader; coming
   * back restores it exactly as it stood. A world never
   * visited arrives standing on its hub's own page — the
   * connection's own moment, the world already read at its
   * center. The app owns the sessions (they ride the graph
   * entries); the pane only applies one when it lands */
  sessionApply(entry) {
    const saved = entry && entry.pane;
    if (saved) {
      this.tabs = saved.tabs;
      this.active = saved.active;
    } else if (entry && entry.root) {
      // a fresh world: one tab, one page — the hub's own
      this.tabs = [{ hist: [entry.root], pos: 0 }];
      this.active = 0;
    } else {
      // the home, never yet left: the boot's own empty pane
      this.tabs = [];
      this.active = -1;
    }
    this._shownId = null;
    this._renderTabs();
    const { model } = this.ctx.getState();
    const tb = this.tabs[this.active];
    const n = tb && model.get(tb.hist[tb.pos]);
    if (n) this._render(n);
  },

  /* ---------------- tab + history model ---------------- */

  /** record a visit: the active tab navigates (its forward
   *  history dies, like in a browser); newTab pushes a fresh tab */
  _nav(id, newTab) {
    if (newTab || !this.tabs.length) {
      this.tabs.push({ hist: [id], pos: 0 });
      this.active = this.tabs.length - 1;
    } else {
      const tb = this.tabs[this.active];
      if (tb.hist[tb.pos] !== id) {
        tb.hist = tb.hist.slice(0, tb.pos + 1);
        tb.hist.push(id);
        tb.pos = tb.hist.length - 1;
      }
    }
    this._renderTabs();
  },

  _open(id, newTab) {
    const { model } = this.ctx.getState();
    const n = model.get(id);
    if (!n) return;
    // the world's door: the pane of a closed graph never steps
    // outside it — the link was never there
    if (!this.ctx.app.inWorld(id)) return;
    // the pane's navigation speaks the search's leave-law first:
    // a destination the query did not find ends the search
    // before the pick paints
    this._searchLeave(id);
    const kids = model.children(id);
    const paper = n.kind === "literature" && !(kids && kids.length);
    // tab bookkeeping first: the select below re-shows the node,
    // and that re-show must land on the tab that already holds it
    this._nav(id, newTab);
    if (paper)
      this._render(n);          // papers never move the fixed view
    else
      this.ctx.select(id);      // select re-shows → no double push
  },

  _goto(id) {
    const { model } = this.ctx.getState();
    // the world's door — history and tab switches are in-world
    // by construction, but the door holds for every voice
    if (!this.ctx.app.inWorld(id)) return;
    // the leave-law rides every history and tab navigation: a
    // destination the query did not find ends the search
    this._searchLeave(id);
    this._renderTabs();
    const n = model.get(id);
    if (!n) return;
    const kids = model.children(id);
    const paper = n.kind === "literature" && !(kids && kids.length);
    this._renderTabs();
    if (paper)
      this._render(n);
    else
      this.ctx.select(id);      // pan: the canvas follows history
  },

  _back() {
    const tb = this.tabs[this.active];
    if (tb && tb.pos > 0) {
      tb.pos--;
      this._goto(tb.hist[tb.pos]);
    }
  },

  _fwd() {
    const tb = this.tabs[this.active];
    if (tb && tb.pos < tb.hist.length - 1) {
      tb.pos++;
      this._goto(tb.hist[tb.pos]);
    }
  },

  _switchTab(i) {
    if (i === this.active || !this.tabs[i]) return;
    // GOING to an older tab is the pane's own act — the
    // chevron reopen's law, not the new tab's: the strip
    // stands on its page and the canvas keeps its own —
    // nothing selects, nothing pans, no highlight rises on
    // the node behind the tab. Only a NEW tab owns the
    // connection moment; an older tab's page never re-claims
    // it (the locate button re-pairs, when the reader asks)
    this.active = i;
    const tb = this.tabs[i];
    const { model } = this.ctx.getState();
    const n = model.get(tb.hist[tb.pos]);
    this._renderTabs();
    if (n) this._render(n);
  },

  _closeTab(i) {
    if (!this.tabs[i]) return;
    // the CONNECTION's law at the strip: only the reader's own
    // NAVIGATIONS keep the pair — a link, the history buttons,
    // a new tab. Closing the tab the reader stands on is
    // the SYSTEM's focus change: the neighbor takes the strip's
    // focus and its page renders, but the canvas selects
    // nothing and pans nowhere — the pair stays split until
    // the reader asks for it (the locate button). A background
    // tab's close changes no focus at all
    const wasActive = i === this.active;
    this.tabs.splice(i, 1);
    if (!this.tabs.length) {
      this.active = -1;
      // the last tab's close is not the pane's: the empty state
      // stands in — the ✕ alone folds the pane
      this._renderTabs();
      if (wasActive) this.ctx.select(null);
      return;
    }
    if (this.active >= this.tabs.length)
      this.active = this.tabs.length - 1;
    else if (i < this.active)
      this.active--;            // keep the same tab focused
    const tb = this.tabs[this.active];
    this._renderTabs();
    if (wasActive) {
      // the connection drops: the rim is gone, the camera
      // keeps the view it held and goes free — and the
      // neighbor's page stands in the pane, unselected
      this.ctx.select(null);
      const { model } = this.ctx.getState();
      const n = model.get(tb.hist[tb.pos]);
      if (n) this._render(n);
    }
  },

  _renderTabs() {
    const { model } = this.ctx.getState();
    this._tabCardKill();
    // the pane's empty state follows the strip alone: a pane
    // standing open with no tab shows its empty face — the
    // fresh one a chevron raises, and the one left after the
    // last tab closes
    this.el.classList.toggle("pane-empty", !this.tabs.length);
    const tb = this.tabs[this.active];
    this._backBtn.disabled = !tb || tb.pos === 0;
    this._fwdBtn.disabled = !tb || tb.pos >= tb.hist.length - 1;
    this._strip.innerHTML = this.tabs.map((t, i) => {
      const n = model.get(t.hist[t.pos]);
      let title = n ? (n.paperTitle || n.title) : "·";
      let lit = false;
      // a literature bundle is its owner's reading list — every
      // one of them is called "Literature", so the tab names
      // the research it belongs to, the green disc marking what
      // kind of view it is
      if (n && n.id.endsWith("/_literature")) {
        const owner =
          model.get(n.id.replace(/\/_literature$/, ""));
        if (owner) { title = owner.title; lit = true; }
      }
      return `<div class="tab${i === this.active ? " active" : ""}${lit ? " lit" : ""}"` +
        ` data-i="${i}"><span class="tab-title${lit ? " t-lit" : ""}">` +
        `${esc(title)}</span>` +
        `<button class="tab-x" data-i="${i}">✕</button></div>`;
    }).join("");
    this._strip.querySelectorAll(".tab").forEach(t =>
      t.addEventListener("click", (ev) => {
        if (ev.target.closest(".tab-x")) return;
        this._switchTab(+t.dataset.i);
      }));
    this._strip.querySelectorAll(".tab-x").forEach(x =>
      x.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this._closeTab(+x.dataset.i);
      }));
    // the locate button's grey state rides the strip: it can
    // pan onto the page the reader stands on when that page
    // is a node the main graph carries. A literature bundle
    // stands FOR its owner, so its tab locates the owner's
    // node. No tab standing, or a page the graph truly does
    // not carry (a paper), leaves it greyed — "not
    // applicable right now"
    const ltb = this.tabs[this.active];
    const lid = ltb && ltb.hist[ltb.pos];
    const ln = lid && model.get(lid);
    const lkids = ln && model.children(ln.id);
    // ...and the page's node must live INSIDE the active world:
    // a graph tab shows one subtree, and the focus button can
    // only pan onto what the view carries
    const inView = lid && this.ctx.app.visibleIds().has(lid);
    this._locBtn.disabled = !ln ||
      (ln.kind === "literature" && !(lkids && lkids.length)) ||
      !inView;
    // the tab's own card: when the strip cuts a name short,
    // hovering its tab tells the whole of it — the app's card,
    // white on its shadow, the title in the family serif —
    // ours where the platform's grey box once spoke. It waits
    // a breath on the tab before speaking (the native boxes'
    // own patience — a quick pass stays silent), then parks
    // under the tab, never under the cursor, never takes the
    // pointer; leaving the tab lays it down
    this._strip.querySelectorAll(".tab").forEach(t => {
      const span = t.querySelector(".tab-title");
      t.addEventListener("pointerenter", () => {
        if (span.scrollWidth <= span.clientWidth) return;
        this._tabCardKill();
        this._tabCardTimer = setTimeout(() => {
          this._tabCardTimer = null;
          // a menu speaking under the strip keeps the name
          // silent — one voice under a mark at a time
          if (!this._menuEl) this._nameCard(t, span.textContent);
        }, 800);
      });
      t.addEventListener("pointerleave",
        () => this._tabCardKill());
    });
  },

  /* the hover name-card: the app's own info box — white on
     its shadow, the name in the family serif, hugging its
     wrapped text, parked under its anchor, never under the
     cursor, and it never takes the pointer. The tab strip
     speaks it for a name the strip cut short; the title
     badges speak it for the special pages they carry */
  _nameCard(anchor, text, kind) {
    this._tabCardKill();
    const card = document.createElement("div");
    // a special page's card wears its kind's tone — plain
    // white for a tab's cut-off name, the kind's color for a
    // badge's page
    card.className = "lit-card lit-tabname" +
      (kind ? " tone-" + kind : "");
    card.innerHTML =
      `<div class="lit-card-t">${esc(text)}</div>`;
    // the card rides the pane's own coordinate space, not
    // the window's: under browser zoom (and Safari's
    // pinch) fixed elements and element rects drift
    // apart, and a window-anchored card landed somewhere
    // else entirely. Both rects measured in one space,
    // against one anchor — the card can never drift
    // from its anchor
    card.style.position = "absolute";
    this.el.appendChild(card);
    this._tabCard = card;
    // the card is only as wide as its name NEEDS — never a
    // fixed slab. Shrink-to-fit alone can't do this: it
    // measures the UNWRAPPED name, then just caps it at
    // the max, leaving a full-width card around two short
    // lines. So: count the lines the max allows, then
    // binary-search the tightest width that still holds
    // that count — the card hugs its wrapped text. The
    // height rides the lines and the padding is
    // symmetric, so the name sits centered both ways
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
      // the widest unbreakable word sets the floor: a
      // lone compound can overflow any width the search
      // would settle on, so the card never narrows below
      // the word it must carry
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
          this.el.appendChild(probe);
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
        // settle at the tightest width the lines and the
        // widest word both allow
        lines(Math.max(hi, floor));
      } else card.style.width = "";
    }
    const hr = this.el.getBoundingClientRect();
    const r = anchor.getBoundingClientRect();
    card.style.left = Math.max(14,
      Math.min(r.left - hr.left,
        this.el.clientWidth - card.offsetWidth - 14)) + "px";
    card.style.top = (r.bottom - hr.top + 10) + "px";
  },

  _tabCardKill() {
    if (this._tabCardTimer) {
      clearTimeout(this._tabCardTimer);
      this._tabCardTimer = null;
    }
    if (this._tabCard) this._tabCard.remove();
    this._tabCard = null;
  },

  /** the locate button's own hover card — the name-card's
   *  companion voice, for a button instead of a name: one
   *  short line in the app's own box, parked under the
   *  button, never under the cursor, never taking the
   *  pointer. It speaks only while the button is armed —
   *  a disabled control is silent, the platform's own
   *  language for "not now" */
  _locCard() {
    this._tabCardKill();
    const card = document.createElement("div");
    card.className = "lit-card lit-tabname";
    card.innerHTML =
      `<div class="lit-card-t">focus this tab's node</div>`;
    card.style.position = "absolute";
    this.el.appendChild(card);
    this._tabCard = card;
    const hr = this.el.getBoundingClientRect();
    const r = this._locBtn.getBoundingClientRect();
    card.style.left = Math.max(14,
      Math.min(r.left - hr.left,
        this.el.clientWidth - card.offsetWidth - 14)) + "px";
    card.style.top = (r.bottom - hr.top + 10) + "px";
  },

  /* ---------------- the context menu ---------------- */

  _menu(anchor, id) {
    this._menuClose();
    // the menu supersedes the hover card: the badge's
    // underside speaks one voice at a time — a pending card
    // is laid down with any showing one, so the two never
    // share a position
    this._tabCardKill();
    const menu = document.createElement("div");
    menu.className = "ctx-menu";
    const item = document.createElement("button");
    item.textContent = "open in new tab";
    item.addEventListener("click", () => {
      this._menuClose();
      this._open(id, true);
    });
    menu.appendChild(item);
    // the link's WORLD, the same voice every "open in new tab"
    // menu speaks — offered only where a world exists: leaves
    // and the literature never carry one
    if (this.ctx.app.graphable(id)) {
      const gitem = document.createElement("button");
      gitem.textContent = "open graph";
      gitem.addEventListener("click", () => {
        this._menuClose();
        this.ctx.app.graphOpen(id);
      });
      menu.appendChild(gitem);
    }
    // the menu rides the pane's own coordinate space, never
    // the window's: under browser zoom (and Safari's pinch)
    // window-anchored fixed placement drifts away from the
    // click entirely. Anchor and pane measure in one space,
    // and the menu parks under its mark — the hover cards'
    // own language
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

  /* ---------------- rendering ---------------- */

  _render(node) {
    this._killPdfViews();
    for (const c of document.querySelectorAll(".lit-card"))
      c.remove();
    const { model } = this.ctx.getState();
    const kids = model.children(node.id);
    // a literature PAPER (a leaf — bundles have children) opens
    // as its own tab in the panel, not as the selected node
    if (node.kind === "literature" && !(kids && kids.length))
      return this._renderPaper(node);
    this._shownId = node.id;
    const el = this.el;
    const title = el.querySelector(".detail-title");
    title.textContent = node.title;
    // a literature bundle wears its green — the same dot the
    // canvas badges speak
    title.classList.toggle("t-lit", node.kind === "literature");
    // the node's special pages ride beneath its title: today
    // the literature bundle's green book — later every special
    // page the node owns, side by side, each a door to its page
    // in this tab. The list folds literature in prose below;
    // the badge is the way back to the graph
    {
      const stale = el.querySelector(".title-badges");
      if (stale) stale.remove();
      // a hover card speaking for a badge this page just
      // retired dies with it — its anchor is gone
      this._tabCardKill();
      const badges = document.createElement("span");
      badges.className = "title-badges";
      for (const id of (kids || [])) {
        const k = model.get(id);
        if (!k || k.kind !== "literature" ||
            !(model.children(id) || []).length) continue;
        const b = document.createElement("button");
        b.className = "title-badge t-lit";
        b.dataset.id = id;
        b.setAttribute("aria-label", "literature");
        b.addEventListener("click", () => {
          this._tabCardKill();
          this._open(id, false);
        });
        // hovering tells whose page the mark opens — the
        // special node's own name, after the same breath
        // the tab card waits; a quick pass stays silent
        b.addEventListener("pointerenter", () => {
          this._tabCardKill();
          const name = (model.get(id) || {}).title || "";
          this._tabCardTimer = setTimeout(() => {
            this._tabCardTimer = null;
            // the menu's rise laid this card down; while a
            // menu speaks under the badge, the card stays
            // down — they never share a position
            if (!this._menuEl) this._nameCard(b, name, k.kind);
          }, 800);
        });
        b.addEventListener("pointerleave",
          () => this._tabCardKill());
        badges.appendChild(b);
      }
      if (badges.childElementCount)
        title.insertAdjacentElement("afterend", badges);
    }
    const abs = el.querySelector(".detail-summary");
    // the abstract renders its markdown — the pane speaks the
    // same .md language everywhere a reader meets the text
    abs.innerHTML = md(this._documentBody(node));
    abs.hidden = !abs.textContent;
    el.querySelector(".detail-authors").hidden = true;
    this._sections.innerHTML = this._connections(node, false);
    this._restoreFolds();
    this._bindLinks();
    this._inner.scrollTop = 0;
  },

  /** a paper's tab: the real title from the bib entry, the
   *  authors underneath it, and below that the summary — the
   *  note's text when one exists, else the fetched abstract */
  _renderPaper(node) {
    this._shownId = node.id;
    const el = this.el;
    el.querySelector(".detail-title").classList.remove("t-lit");
    // a node page's special-page row never rides a paper's tab,
    // and neither does the hover card that spoke for it
    const stale = el.querySelector(".title-badges");
    if (stale) stale.remove();
    this._tabCardKill();
    el.querySelector(".detail-title").textContent =
      node.paperTitle || node.title;
    const au = el.querySelector(".detail-authors");
    const who = [];
    if (node.authors && node.authors.length)
      who.push(node.authors.join(", "));
    const venue = [node.venue, node.year].filter(Boolean).join(", ");
    if (venue) who.push(venue);
    au.textContent = who.join(" — ");
    au.hidden = !who.length;
    const abs = el.querySelector(".detail-summary");
    // the paper's abstract renders its markdown — fat, italic,
    // the math — the same language as every other surface
    abs.innerHTML = md(node.abstract);
    abs.hidden = !abs.textContent;
    let html = this._pdfFold(node);    // every paper page carries it
    html += this._connections(node, true);
    this._sections.innerHTML = html;
    this._restoreFolds();
    this._bindLinks();
    if (node.pdf)
      this._probePdf(node);            // a claimed source: ask
    else
      this._pdfUnavailable(node);      // none claimed at all
    this._inner.scrollTop = 0;
  },

  /** the pdf dropdown under the abstract: mounted greyed while
   *  the server is asked whether the paper is servable — a real
   *  viewer (and the way out to the browser) only appears on a
   *  200; a 404 greys it out with 'no pdf available', never a
   *  broken viewer */
  _pdfFold(node) {
    return `<div class="detail-fold pdf-wait">` +
      `<button class="detail-fold-head" aria-expanded="false">` +
      `<svg class="detail-fold-chv" width="9" height="9"` +
      ` viewBox="0 0 8 8"><path d="M2 1l4 3-4 3" fill="none"` +
      ` stroke="currentColor" stroke-width="1.4"/></svg>` +
      `<span>pdf</span></button>` +
      `<div class="detail-fold-body"><div class="pdf-slot"></div>` +
      `</div></div>`;
  },

  /** where a paper's pdf can be read: reach's own server route
   *  first (local files, cached arXiv copies); where that route
   *  does not exist, as on a static host, arXiv itself, which
   *  lets browsers fetch its pdfs from any site. Resolved once
   *  per paper; null when neither has it */
  _pdfSource(node) {
    this._pdfSrc = this._pdfSrc || new Map();
    if (this._pdfSrc.has(node.id)) return this._pdfSrc.get(node.id);
    const local = "pdf/" + encodeURIComponent(node.id);
    const remote = node.arxiv
      ? "https://arxiv.org/pdf/" + encodeURIComponent(node.arxiv) : null;
    const src = fetch(local, { method: "HEAD" })
      .then(r => (r.ok ? local : remote), () => remote);
    this._pdfSrc.set(node.id, src);
    return src;
  },

  _probePdf(node) {
    this._pdfSource(node)
      .then(url => {
        const fold = this._sections.querySelector(".pdf-wait");
        if (!fold || this._shownId !== node.id) return;
        if (!url)
          return this._pdfUnavailable(node);
        fold.classList.remove("pdf-wait");
        const head = fold.querySelector(".detail-fold-head");
        const acts = document.createElement("span");
        acts.className = "pdf-actions";
        acts.innerHTML =
          `<span class="pdf-act" data-act="browser">browser ↗</span>`;
        head.appendChild(acts);
        acts.querySelector(".pdf-act").addEventListener("click", () =>
          window.open(url, "_blank"));
        // the in-app reader: zoom + text search, no iframe
        const slot = fold.querySelector(".pdf-slot");
        slot.innerHTML = `<div class="pdf-frame"></div>`;
        this._foldView = createPdfView(slot.firstChild);
        this._foldView.load(url);
        // it may still be hidden inside a closed fold — the
        // fold toggle tells it when it is on screen
        this._foldView.show(fold.classList.contains("open"));
      })
      .catch(() => this._pdfUnavailable(node));
  },

  /** grey the dropdown out with its reason — a paper with no
   *  claimed source lands here directly, a failed probe here
   *  after the ask */
  _pdfUnavailable(node) {
    const fold = this._sections.querySelector(".pdf-wait");
    if (!fold || this._shownId !== node.id) return;
    fold.classList.remove("pdf-wait");
    fold.classList.add("pdf-none");
    const note = document.createElement("span");
    note.className = "pdf-none-note";
    note.textContent = "— no pdf available";
    const head = fold.querySelector(".detail-fold-head");
    head.appendChild(note);
    // the pdf can't be read here, but the paper still has a home:
    // its page at the publisher, or its DOI
    if (node.link) {
      const acts = document.createElement("span");
      acts.className = "pdf-actions";
      acts.innerHTML =
        `<span class="pdf-act" data-act="page">paper page ↗</span>`;
      head.appendChild(acts);
      acts.querySelector(".pdf-act").addEventListener("click", () =>
        window.open(node.link, "_blank", "noopener"));
    }
  },

  /** the previous render's reader is gone with its dom —
   *  tell it to stop observing before it's wiped */
  _killPdfViews() {
    if (this._foldView) { this._foldView.destroy(); this._foldView = null; }
  },

  /** connections html: literature folds away into its own
   *  dropdown directly under the summary, connections run
   *  beneath it — a bundle never appears itself, its papers
   *  are the entries; a paper reached directly (cites) is its
   *  own entry */
  _connections(node, excludeParent) {
    const { model } = this.ctx.getState();
    // the world's door: a world is a closed graph, and every
    // edge to a node outside it is FORGOTTEN — never a row,
    // never a link, never a page. The hub's own parent falls
    // here too: in its world a node has no above
    const inW = (id) => this.ctx.app.inWorld(id);
    const outs = model.incident(node.id).filter(e => e.from === node.id);
    const ins = model.incident(node.id).filter(e => e.to === node.id);
    const lit = [], rest = [];
    const bundle = node.kind === "literature" &&
      (model.children(node.id) || []).length > 0;
    for (const [e, dir] of [...outs.map(e => [e, "out"]),
                            ...ins.map(e => [e, "in"])]) {
      const oid = dir === "out" ? e.to : e.from;
      // a paper's own bundle is its shelf, not a connection;
      // a bundle's parent is its core — drawn in the middle
      // of its literature, clickable — not a connection either
      if ((excludeParent || bundle) && oid === node.parent) continue;
      if (!inW(oid)) continue;   // outside the world: forgotten
      const other = model.get(oid);
      (other && other.kind === "literature" ? lit : rest).push([e, dir]);
    }
    const seen = new Set(), entries = [];
    for (const [e, dir] of lit) {
      const oid = dir === "out" ? e.to : e.from;
      const kids = model.children(oid);
      for (const id of (kids && kids.length) ? kids : [oid])
        if (!seen.has(id)) { seen.add(id); entries.push(id); }
    }
    const litRow = (id) => {
      const n = model.get(id);
      return `<div class="edge-row lit-row">` +
        `<span class="lit-dot">•</span>` +
        `<span class="edge-link" data-id="${id}">` +
        `${n ? (n.paperTitle || n.title) : id}</span></div>`;
    };
    const fold = (label, rows) =>
      `<div class="detail-fold"><button class="detail-fold-head"` +
      ` aria-expanded="false"><svg class="detail-fold-chv" width="9"` +
      ` height="9" viewBox="0 0 8 8"><path d="M2 1l4 3-4 3"` +
      ` fill="none" stroke="currentColor" stroke-width="1.4"/></svg>` +
      `<span>${label}</span></button>` +
      `<div class="detail-fold-body"><div>${rows}</div></div></div>`;

    let html = "";
    if (entries.length) {
      if (bundle) {
        // the bundle's literature IS the page: the graph rides
        // bare, not behind a fold — nothing to open
        html += this._litGraph(node)
          || entries.map(litRow).join("");
      } else {
        // a research node's literature stays a fold of rows;
        // a paper (also kind literature) keeps its cited rows —
        // its own voice: what it cites, named as citations
        html += fold(node.kind === "literature"
          ? "citations" : "literature",
          entries.map(litRow).join(""));
      }
    }
    if (rest.length)
      html += fold("connections", this._connViz(rest, node.id));
    return html;
  },

  /** a literature bundle's papers as a SUBGRAPH, grouped by what
   *  the papers are ABOUT: the author's own bib keywords when
   *  the entries carry them (sharpest, weight 4), then the
   *  titles (the claim, 2), plus the id's own slug (the
   *  identity, 2) — tf-idf scored inside the bundle, so terms
   *  rare among THESE papers weigh most and a precise research
   *  node's literature sorts itself.
   *  Each group rides the rings as a run: its keyword hangs
   *  inside the head of a green bracket spanning its papers —
   *  the cluster structure, drawn — with the papers in year
   *  order; the runs flow around the node the bundle belongs
   *  to — drawn as its chip in the middle, the bundle's one
   *  connection — in one
   *  continuous spiral, ORDERED by topic affinity — related
   *  topics sit together — and a dotted strand ties each topic
   *  to its closest relative whenever the feeling is mutual, or
   *  when the spiral pulled a strongly related pair apart. Citations run dashed on top, wherever
   *  they land — statements, the canvas grammar — citer ->
   *  cited, an arrowhead at the cited dot. Hovering a
   *  keyword greys everything but its run — the canvas's
   *  ghost, with its timing. Every width is
   *  measured with the real fonts. */
  _litGraph(node) {
    const { model } = this.ctx.getState();
    // the bundle's papers: bib-backed nodes only — the author's
    // own .md notes stay in the rows, out of the graph
    const papers = (model.children(node.id) || []).filter(p => {
      const n = model.get(p);
      return n && (n.paperTitle || n.pdf);
    });
    if (!papers.length) return "";
    const inside = new Set(papers);
    // the bundle's cross-citations (each edge lives at both
    // endpoints' incident lists — keep one copy)
    const seenE = new Set(), cites = [];
    for (const p of papers)
      for (const e of model.incident(p)) {
        if (e.type !== "cites" || !inside.has(e.from) ||
            !inside.has(e.to) || e.from === e.to) continue;
        const k = e.from + ">" + e.to;
        if (!seenE.has(k)) { seenE.add(k); cites.push([e.from, e.to]); }
      }
    // real-font measurement for true fits
    const css = getComputedStyle(document.documentElement);
    const mctx = document.createElement("canvas").getContext("2d");
    const ui = css.getPropertyValue("--ui") || "sans-serif";
    // the paper labels speak in the node-name font — the
    // shared token — and their measures must speak it too
    const nodeFace =
      css.getPropertyValue("--node-face") || "Georgia, serif";
    const nodeW =
      parseInt(css.getPropertyValue("--node-weight")) || 700;
    const yearOf = (p) => {
      const y = model.get(p).year;
      if (y) return +y;
      const m = p.split("/").pop().match(/[12]\d{3}/);
      return m ? +m[0] : 9999;
    };
    // ---- grouping: what the papers are about ----
    const STOP = new Set(("a an the of for and or to in on with " +
      "without via under over between within by from as at is are " +
      "be been we us our show shows showing that this these those " +
      "it its their there then than can could may might will would " +
      "shall should not no nor also using used use uses based both " +
      "each other more most such some any how what which who whom " +
      "when where while during through into onto about across per " +
      "but if thus hence however moreover furthermore finally " +
      "first second third new novel metadata provenance rebuild " +
      "fetched fetch litnote establishes companion verbatim " +
      "recorded placeholder captured far significant add yes them " +
      "part name typically descriptively nearly effort exist " +
      "needed title description wave analysis example study " +
      "approach framework survey overview introduction problem " +
      "result").split(" "));
    const fold = (w) => w.length > 3 && w.endsWith("s") &&
      !w.endsWith("ss") ? w.slice(0, -1) : w;
    // a recorded name beats a placeholder; placeholder marks
    // themselves never reach the terms
    const scrub = (t) => {
      const m = (t || "").match(/recorded as\s+"([^"]*)"/);
      if (m) return m[1];
      return (t || "").replace(/\[[^\]]*\]/g, " ")
        .replace(/\([^)]*(recorded|captured)[^)]*\)/gi, " ");
    };
    // the id's own slug is the paper's identity (author-year-slug
    // shape): its terms speak when the title is a placeholder
    const slug = (p) => p.split("/").pop().replace(/\.md$/, "")
      .split("-").filter(t => t && !/^[12]\d{3}$/.test(t));
    const words = (s) => (s.toLowerCase()
      .replace(/\$|\\[a-zA-Z]+|[{}_%*]/g, " ")
      .match(/[a-z][a-z-]{2,}/g) || [])
      .map(w => w.replace(/-+$/, ""))
      // the stop check covers the folded form too — a generic
      // plural ("examples") must not slip through as its stem
      .filter(w => !STOP.has(w) && !STOP.has(fold(w))).map(fold);
    const docs = new Map();          // paper -> term counts
    const titleW = new Map();        // paper -> its TITLE terms
    const kwPh = new Map();          // paper -> author keyword phrases
    for (const p of papers) {
      const n = model.get(p);
      const tw = words(scrub(n.paperTitle || n.title));
      titleW.set(p, tw.length >= 2 ? new Set(tw) : new Set());
      const ph = (n.keywords || [])
        .map(k => k.toLowerCase().trim()).filter(Boolean);
      kwPh.set(p, ph);
      const tf = new Map();
      const bump = (w, k) => tf.set(w, (tf.get(w) || 0) + k);
      // the author's own keywords are the sharpest claim, then
      // the title; a placeholder title defers to the slug.
      // Abstracts were measured too noisy for the vectors —
      // they merged papers over boilerplate, not topics
      for (const k of ph) for (const w of words(k)) bump(w, 4);
      if (tw.length >= 2) for (const w of tw) bump(w, 2);
      for (const w of slug(p)) bump(w, 2);
      docs.set(p, tf);
    }
    const N = papers.length;
    const df = new Map();
    for (const [, tf] of docs)
      for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1);
    const idf = (w) => Math.log(1 + N / (df.get(w) || 1));
    const vec = new Map();
    for (const [p, tf] of docs) {
      const v = new Map(); let n2 = 0;
      for (const [w, c] of tf) {
        const x = (1 + Math.log(c)) * idf(w);
        v.set(w, x); n2 += x * x;
      }
      vec.set(p, { v, n: Math.sqrt(n2) });
    }
    const simCache = new Map();
    const sim = (a, b) => {
      const k = a + "|" + b;
      if (simCache.has(k)) return simCache.get(k);
      const A = vec.get(a), B = vec.get(b);
      let s = 0;
      if (A.n && B.n) {
        const [sm, bg] = A.v.size <= B.v.size ? [A, B] : [B, A];
        for (const [w, x] of sm.v) {
          const y = bg.v.get(w); if (y) s += x * y;
        }
        s /= A.n * B.n;
      }
      simCache.set(k, s);
      return s;
    };
    // complete-link merge on cosine similarity: every paper in a
    // group resembles every other — no drifting chains
    const TAU = 0.08;
    let cl = papers.map(p => [p]);
    for (;;) {
      let bi = -1, bj = -1, bs = TAU;
      for (let i = 0; i < cl.length; i++)
        for (let j = i + 1; j < cl.length; j++) {
          let s = 1;
          for (const a of cl[i]) for (const b of cl[j])
            s = Math.min(s, sim(a, b));
          if (s > bs) { bs = s; bi = i; bj = j; }
        }
      if (bi < 0) break;
      cl[bi] = cl[bi].concat(cl[bj]);
      cl.splice(bj, 1);
    }
    // a group is named by its most characteristic term: common
    // inside the group, rare across the bundle. The author's
    // own keywords come first — when the group shares one, it
    // beats anything we could derive — then title terms; the
    // slug is identity, not topic
    const name = (ps) => {
      const ph = new Map();
      for (const p of ps)
        for (const k of kwPh.get(p) || []) {
          const ws = words(k);
          if (!ws.length) continue;
          const e = ph.get(k) || { k: 0, sc: 0 };
          e.k++; e.sc += ws.reduce((a, w) => a + idf(w), 0) / ws.length;
          ph.set(k, e);
        }
      let best = "", bw = -1;
      for (const [k, e] of ph) {
        if (e.k < 2 && ps.length >= 2) continue;
        const sc = (e.k / ps.length) * (e.sc / e.k);
        if (sc > bw) { bw = sc; best = k; }
      }
      if (best) return best;
      const cnt = new Map();
      for (const p of ps)
        for (const w of titleW.get(p))
          cnt.set(w, (cnt.get(w) || 0) + 1);
      bw = -1;
      for (const [w, k] of cnt) {
        const sc = (k / ps.length) * idf(w);
        if (sc > bw) { bw = sc; best = w; }
      }
      if (best) return best;
      // no shared title term: the group's slugs speak instead
      let fb = "", fw = -1;
      for (const p of ps)
        for (const w of slug(p)) {
          const sc = idf(w) || 0;
          if (sc > fw) { fw = sc; fb = w; }
        }
      return fb || "papers";
    };
    const groups = cl.filter(c => c.length >= 2)
      .map(c => ({ ps: c.slice()
        .sort((a, b) => yearOf(a) - yearOf(b) || (a < b ? -1 : 1)),
        kw: name(c) }))
      .sort((a, b) => b.ps.length - a.ps.length ||
        (a.kw < b.kw ? -1 : 1));
    const singles = cl.filter(c => c.length === 1).map(c => c[0])
      .sort((a, b) => yearOf(a) - yearOf(b) || (a < b ? -1 : 1));
    // ---- topics have relatives: the average resemblance
    // between the groups' papers. The runs ride the spiral
    // ordered by it — related topics sit together — and each
    // topic's closest relative, when the spiral keeps them
    // apart, is tied to it by a dotted strand
    const aff = (g, h) => {
      let s = 0;
      for (const a of g.ps) for (const b of h.ps) s += sim(a, b);
      return s / (g.ps.length * h.ps.length);
    };
    const chain = [];
    if (groups.length) {
      chain.push(groups[0]);
      const pool = groups.slice(1);
      while (pool.length) {
        const cur = chain[chain.length - 1];
        pool.sort((x, y) => aff(cur, y) - aff(cur, x) ||
          y.ps.length - x.ps.length || (x.kw < y.kw ? -1 : 1));
        chain.push(pool.shift());
      }
    }
    const posIn = new Map(chain.map((g, i) => [g, i]));
    const rel = [];
    {
      // each topic's closest relative earns a strand whenever
      // the feeling is mutual — or when the spiral pulled a
      // strongly related pair apart. No absolute bar: a
      // homogeneous bundle speaks softly throughout, its
      // strongest pairs still deserve their strands
      const bf = new Map(), bA = new Map();
      for (const g of chain) {
        let f = null, s = 0;
        for (const h of chain) {
          if (h === g) continue;
          const A = aff(g, h);
          if (A > s) { s = A; f = h; }
        }
        if (f) { bf.set(g, f); bA.set(g, s); }
      }
      let maxA = 0;
      for (const s of bA.values()) if (s > maxA) maxA = s;
      const seen = new Set();
      for (const g of bf.keys()) {
        const f = bf.get(g), A = bA.get(g);
        const mutual = bf.get(f) === g;
        const adjacent = Math.abs(posIn.get(g) - posIn.get(f)) <= 1;
        if (!(mutual || (!adjacent && A > .5 * maxA))) continue;
        const key = g.kw < f.kw ? g.kw + "|" + f.kw
          : f.kw + "|" + g.kw;
        if (seen.has(key)) continue;
        seen.add(key);
        rel.push([g, f]);
      }
    }
    // ---- the run: groups as inline section headers, their
    // papers in year order behind them, singletons trailing ----
    mctx.font = `${nodeW} ${LIT_FS}px ${nodeFace}`;
    // each paper's label: the opening of its title, cut to fit
    const TITLE_W = 136;
    const wordsOf = new Map();       // paper -> its full scrubbed
                                     // words: the zoom reveals them
    const shortTitle = (p) => {
      // the cut is measured in the label's own font, EVERY time
      // — the slot sized from this string must be the string
      // that renders (an ambient font here once cut a label one
      // word earlier than the slot it was measured for)
      mctx.font = `${nodeW} ${LIT_FS}px ${nodeFace}`;
      const n = model.get(p);
      const ws = scrub(n.paperTitle || n.title)
        .replace(/\$|\\[a-zA-Z]+|[{}_%]/g, " ").trim()
        .split(/\s+/).filter(w => w && !/^(a|an|the)$/i.test(w));
      wordsOf.set(p, ws);
      let s = "";
      for (const w of ws) {
        const t = s ? s + " " + w : w;
        if (s && mctx.measureText(t).width > TITLE_W) return s + " …";
        s = t;
      }
      if (!s) s = slug(p).join(" ") || p.split("/").pop();
      return s;
    };
    const LW = new Map();
    for (const p of papers)
      LW.set(p, Math.max(30, mctx.measureText(shortTitle(p)).width + 4));
    mctx.font = `600 11px ${ui}`;
    const KW_GAP = 44;               // a section break before each
    const kwW = new Map();            // keyword
    for (const g of groups)
      kwW.set(g, Math.max(30, mctx.measureText(g.kw).width + 4));
    const GAP = 20;
    const seq = [];
    for (const g of chain) {
      seq.push({ g, w: kwW.get(g) + KW_GAP });
      for (const p of g.ps) seq.push({ p, w: LW.get(p) });
    }
    for (const p of singles) seq.push({ p, w: LW.get(p) });
    // the spiral: rings fill from the west clockwise, each one
    // CLOSING its circle — its seam meets the next ring's start,
    // the chain stepping outward at the west. Breathes with
    // air: the rings stand wide apart and the gaps are real,
    // the camera (below) closes in for the reading
    const R0 = 165, DR = 80, CAP = 2 * Math.PI - .12;
    const ringsIt = [];
    {
      let cur = [], rr = R0, used = 0;
      for (const it of seq) {
        const w = (it.w + GAP) / rr;
        if (cur.length && used + w > CAP) {
          ringsIt.push({ items: cur, r: rr });
          cur = []; rr += DR; used = 0;
        }
        cur.push(it);
        used += (it.w + GAP) / rr;
      }
      if (cur.length) ringsIt.push({ items: cur, r: rr });
    }
    const ang = new Map(), rad = new Map();
    for (const ring of ringsIt) {
      // close the ring: the packing's leftover wedge spreads
      // into the gaps, so every ring completes its circle — no
      // corridor opens where the rings "don't go through". The
      // seam of each ring meets the next ring's start at the
      // west, the chain stepping outward there. The spread can
      // only widen gaps, never tighten them: the packing's CAP
      // keeps the base GAP a floor
      const n = ring.items.length;
      const packed = ring.items.reduce(
        (s, it) => s + (it.w + GAP) / ring.r, 0);
      const slack = n ? (2 * Math.PI - packed) / n : 0;
      let a = -Math.PI / 2;
      for (const it of ring.items) {
        const w = (it.w + GAP) / ring.r + slack;
        ang.set(it.p || it.g, a + w / 2);
        rad.set(it.p || it.g, ring.r);
        a += w;
      }
    }
    const pol = (a, r) => [r * Math.sin(a), -r * Math.cos(a)];
    const pos = (k) => pol(ang.get(k), rad.get(k));
    // each group's territory: a green bracket riding just inside
    // the ring, from its keyword to its last paper — the cluster
    // structure, drawn. A run that wraps the spiral continues on
    // the next ring; ungrouped papers claim no bracket
    const grpIx = new Map();
    for (const g of groups) grpIx.set(g, grpIx.size);
    const groupOf = new Map();
    for (const g of groups) for (const p of g.ps) groupOf.set(p, g);
    // the groups a paper TRULY belongs to: its own cluster, and
    // every group whose keyword the paper itself claims — one of
    // its author phrases, or a word from its title. A paper may
    // sit in one run and still speak several topics; the lens
    // hovering it lights these brackets
    const ownsOf = new Map();
    for (const p of papers) {
      const s = new Set();
      const own = groupOf.get(p);
      if (own) s.add(own);
      const claims = new Set(kwPh.get(p) || []);
      for (const w of titleW.get(p) || []) claims.add(w);
      for (const g of groups) if (claims.has(g.kw)) s.add(g);
      ownsOf.set(p, [...s].map(g => grpIx.get(g)).sort((a, b) => a - b));
    }
    const arcs = [];
    for (const ring of ringsIt) {
      const r = ring.r, ra = r - 11;
      let seg = null;               // { g, a0, aLast, wLast }
      // a keyword marker's shadow, as an angle from its slot
      // center: the marker's edges are STRAIGHT lines, so the
      // arc's circle cuts into them — the arc may only start
      // (or stop) where it has LEFT the marker's radial band.
      // A narrow marker needs no clearance at all: the arc
      // rides outside its outer edge by construction
      const kwEdge = (g) => {
        const a = ang.get(g), half = kwW.get(g) / 2 + 4;
        const bot = Math.cos(a) < 0;
        const ro = r - (bot ? 16.5 : 24);  // the marker's origin
        const O = ro + (bot ? 3.5 : 10.5); // its outer edge
        const I = ro - (bot ? 10.5 : 3.5); // its inner edge
        const qi = ra - .75;   // the stroke's innermost reach
        const aIn = Math.acos(Math.min(1, O / qi));
        const aOut = Math.acos(Math.max(-1, I / qi));
        const aT = Math.asin(Math.min(1, half / qi));
        const leave = Math.min(aT, aOut);
        // past the band exit — or, when the arc rides outside the
        // marker entirely, past its leading OUTER corner (the
        // corner sits at radius hypot(O, half), not O)
        const aC = Math.atan2(half, O);
        return (leave > aIn ? leave : aC) + 3 / qi;
      };
      const close = (aWrap, aLim) => {
        if (!seg) return;
        // no papers on this ring: the keyword's run wrapped —
        // stub the bracket to the ring's end, where the spiral
        // (and the run) continues on the next ring. A following
        // keyword clamps the end short of ITS marker's corner
        const a1 = seg.aLast != null
          ? Math.min(seg.aLast + (seg.wLast / 2 + 4) / r,
            aLim ?? Infinity)
          : aWrap;
        if (a1 != null && a1 - seg.a0 >= .02) {
          const [x0, y0] = pol(seg.a0, ra), [x1, y1] = pol(a1, ra);
          const large = a1 - seg.a0 > Math.PI ? 1 : 0;
          arcs.push(`<path class="lit-arc" data-grp="${grpIx.get(seg.g)}"` +
            ` d="M${x0.toFixed(1)},${y0.toFixed(1)}` +
            `A${ra.toFixed(1)} ${ra.toFixed(1)} 0 ${large} 1` +
            ` ${x1.toFixed(1)},${y1.toFixed(1)}"/>`);
        }
        seg = null;
      };
      for (const it of ring.items) {
        const a = ang.get(it.p || it.g);
        if (it.g) {                  // the head opens its bracket
          close(undefined, a - kwEdge(it.g));
          seg = { g: it.g, a0: a + kwEdge(it.g) };
          continue;
        }
        const g = groupOf.get(it.p) || null;
        if (g !== (seg && seg.g)) {  // a wrapped run continues, or
          close();                   // an ungrouped single passes
          if (g) seg = { g, a0: a - (LW.get(it.p) / 2 + 4) / r };
        }
        if (seg) { seg.aLast = a; seg.wLast = LW.get(it.p); }
      }
      // the ring's consumed end, for a wrapped run's stub
      const last = ring.items[ring.items.length - 1];
      close(ang.get(last.p || last.g) + (last.w + GAP) / (2 * r));
    }
    // a label riding the ring tangent, turning with the circle
    // like the canvas ring does: its extent is purely
    // tangential (the packing budgets exactly that), its radial
    // sliver sits outside the dot — it can never reach the core,
    // its own dot, or a neighboring ring. The bottom half reads
    // upright, glyphs riding just inside the offset instead.
    // Inward labels ride the band just INSIDE the ring — also
    // empty by construction (the previous ring's labels end 33px
    // in, the dots start 5px out) — where the group keywords
    // hang, inside their brackets.
    const labelAt = (a, text, cls, inward) => {
      const bottom = Math.cos(a) < 0;
      const deg = ((bottom ? a - Math.PI : a) * 180 / Math.PI)
        .toFixed(1);
      const off = inward ? (bottom ? -14 : -20)
        : (bottom ? 26 : 19);
      const ox = Math.sin(a) * off, oy = -Math.cos(a) * off;
      const xf = `translate(${ox.toFixed(1)},${oy.toFixed(1)})` +
        ` rotate(${deg})`;
      // the hover rides the whole thing: the name's line box,
      // not just its glyph ink, and the corridor down to the
      // dot — one hoverable paper, dot and name together
      mctx.font = `${nodeW} ${LIT_FS}px ${nodeFace}`;
      const w = mctx.measureText(text).width;
      const y0 = bottom ? -(off + 6) : -12.5;
      const y1 = bottom ? 4.5 : off + 7;
      return `<rect class="lit-hit" transform="${xf}"` +
        ` x="${(-w / 2 - 9).toFixed(1)}" y="${y0.toFixed(1)}"` +
        ` width="${(w + 18).toFixed(1)}"` +
        ` height="${(y1 - y0).toFixed(1)}"/>` +
        `<text class="${cls}" transform="${xf}"` +
        ` text-anchor="middle">${esc(text)}</text>`;
    };
    const strands = [];
    for (const [a, b] of cites) {
      const [x0, y0] = pos(a), [x1, y1] = pos(b);
      const cx = (x0 + x1) / 2 * .6, cy = (y0 + y1) / 2 * .6;
      // the strand stops just outside the cited dot, its
      // arrowhead landing there and pointing at it — the
      // direction citer -> cited reads without a legend
      const dx = x1 - cx, dy = y1 - cy, dl = Math.hypot(dx, dy) || 1;
      const ex = x1 - dx / dl * 7, ey = y1 - dy / dl * 7;
      strands.push(`<path class="lit-cite" data-a="${esc(a)}"` +
        ` data-b="${esc(b)}" marker-end="url(#lit-arrow)"` +
        ` d="M${x0.toFixed(1)},${y0.toFixed(1)}` +
        `Q${cx.toFixed(1)},${cy.toFixed(1)}` +
        ` ${ex.toFixed(1)},${ey.toFixed(1)}"/>`);
    }
    // the affinity strands: keyword to keyword, dotted green —
    // each attaches where its keyword pill rides, inside the
    // bands, disappearing under it
    const kwAt = (gr) => {
      const a = ang.get(gr);
      return pol(a, rad.get(gr) - 22);
    };
    const affs = [];
    for (const [g, h] of rel) {
      const [x0, y0] = kwAt(g), [x1, y1] = kwAt(h);
      affs.push(`<path class="lit-aff" data-ka="${esc(g.kw)}"` +
        ` data-kb="${esc(h.kw)}"` +
        ` d="M${x0.toFixed(1)},${y0.toFixed(1)}` +
        `Q${((x0 + x1) / 2 * .6).toFixed(1)},` +
        `${((y0 + y1) / 2 * .6).toFixed(1)}` +
        ` ${x1.toFixed(1)},${y1.toFixed(1)}"/>`);
    }
    const items = [];
    for (const it of seq) {
      const k = it.p || it.g, a = ang.get(k);
      const [x, y] = pos(k);
      if (it.g) {         // the group's keyword hangs inside
        // its bracket's head — green text on a rectangular
        // marker, a transparent hue of its own color, so the
        // topics pop against the ink. Top-half glyphs reach
        // OUTWARD from their baseline, bottom-half inward, so
        // the two offsets differ: the marker's outer edge must
        // clear the bracket line (ring - 11, stroke +- .75)
        // on both halves
        const w = kwW.get(it.g);
        const bottom = Math.cos(a) < 0;
        const deg = ((bottom ? a - Math.PI : a) * 180 / Math.PI)
          .toFixed(1);
        const off = bottom ? -16.5 : -24;
        const ox = (Math.sin(a) * off).toFixed(1),
              oy = (-Math.cos(a) * off).toFixed(1);
        items.push(`<g class="lit-kwg" data-grp="${grpIx.get(it.g)}"` +
          ` transform="translate(${x.toFixed(1)},` +
          `${y.toFixed(1)})">` +
          `<g transform="translate(${ox},${oy}) rotate(${deg})">` +
          `<rect class="lit-kwm" x="${(-w / 2 - 4).toFixed(1)}"` +
          ` y="-10.5" width="${(w + 8).toFixed(1)}" height="14"/>` +
          `<text class="lit-kw" text-anchor="middle">${esc(it.g.kw)}</text>` +
          `</g></g>`);
        continue;
      }
      const n = model.get(it.p);
      const gp = groupOf.get(it.p);
      // no <title> child: the native grey tooltip would speak
      // over the hover card. The full name rides as data and
      // the label instead
      const full = n.paperTitle || n.title;
      items.push(`<g class="lit-g edge-link"` +
        ` data-grp="${gp ? grpIx.get(gp) : ""}" data-id="${esc(it.p)}"` +
        ` data-kws="${esc(ownsOf.get(it.p).join(","))}"` +
        ` data-lw="${LW.get(it.p)}"` +
        ` data-words="${esc(wordsOf.get(it.p).join(" "))}"` +
        ` data-title="${esc(full)}" aria-label="${esc(full)}"` +
        ` transform="translate(${x.toFixed(1)},${y.toFixed(1)})">` +
        `<circle r="5"/>` + labelAt(a, shortTitle(it.p), "lit-t") +
        `</g>`);
    }
    // the core: the node this bundle belongs to, drawn as a
    // node — the same rounded chip the connections speak, in
    // the fill it wears on the canvas. A bundle's one
    // connection, riding in the middle of its literature
    let core = "";
    const owner = model.parent(node.id);
    if (owner && model.get(owner)) {
      const { famTint, viewRoot } = this.ctx.getState();
      const fam = famTint && famTint.get(owner);
      // the CENTER's own chip — the goal's bundle at home, the
      // hub's in every opened world — speaks the very voice
      // its row wears in every connections section of any of
      // its children: the ink-mixed fill, the ink name, the
      // ink's dark hover. One voice, every surface — never a
      // strand fill, never the grey a strandless node falls to
      const isHub = owner === (viewRoot || model.rootId());
      // measure in the font the name will wear — the shared
      // node-name token, the same voice the chip's CSS speaks,
      // or the wrap lies
      const fat = css.getPropertyValue("--node-face")
        || "Georgia, serif";
      const fatW = parseInt(css.getPropertyValue("--node-weight"))
        || 700;
      mctx.font = `${fatW} 13px ${fat}`;
      const mw = (s) => mctx.measureText(s).width;
      // the chip stays COMPACT: a long name wraps to short
      // lines instead of one long bar across the middle — the
      // first ring sits far out now, but the chip keeps its
      // proven 105-unit wrap regardless
      const lineW = 105;
      const t = model.get(owner).title;
      const cut = (s) => {
        let x = s;
        while (mw(x + "…") > lineW && x.length > 1)
          x = x.slice(0, -1);
        return x === s ? s : x + "…";
      };
      // greedy word wrap at half the clear span; a word too
      // long for a line rides alone and takes the ellipsis.
      // Three lines is the ceiling — the rest is cut away
      let lines = [], cur = "";
      for (const wd of t.split(/\s+/)) {
        const nx = cur ? cur + " " + wd : wd;
        if (mw(nx) <= lineW || !cur) cur = nx;
        else { lines.push(cur); cur = wd; }
      }
      lines.push(cur);
      if (lines.length > 3)
        lines = [lines[0], lines[1],
          cut(lines.slice(2).join(" "))];
      lines = lines.map(l => mw(l) > lineW ? cut(l) : l);
      const w = Math.max(...lines.map(mw)) + 16;
      const lh = 18;
      const h = 30 + (lines.length - 1) * lh;
      // the VISIBLE ink centers in the rect: each line's real
      // glyph reach — ascenders up, descenders down — measured
      // from the font, and the whole ink block's middle lands
      // on the chip's middle
      const mid = (lines.length - 1) / 2;
      let top = 1 / 0, bot = -1 / 0;
      lines.forEach((l, i) => {
        const mt = mctx.measureText(l);
        const asc = mt.actualBoundingBoxAscent || 9;
        const desc = mt.actualBoundingBoxDescent || 3;
        top = Math.min(top, (i - mid) * lh - asc);
        bot = Math.max(bot, (i - mid) * lh + desc);
      });
      const base = -(top + bot) / 2;
      const dy = lines.map((_, i) => (i - mid) * lh + base);
      core = `<g class="lit-core edge-link" data-id="${esc(owner)}"` +
        ` style="--core-fill:${fam ? fam.fill :
          isHub ? "color-mix(in srgb, var(--fg) 14%, var(--bg))"
            : "#555"}${isHub ? ";--core-hi:rgba(42, 0, 0, .45)" : ""}">` +
        `<rect class="lit-coreb" x="${(-w / 2).toFixed(1)}"` +
        ` y="${-h / 2}" width="${w.toFixed(1)}" height="${h}"` +
        ` rx="8"/>` +
        lines.map((l, i) =>
          `<text class="lit-core-t" text-anchor="middle"` +
          ` fill="${fam ? fam.text : "var(--fg)"}"` +
          ` y="${dy[i]}">${esc(l)}</text>`).join("") +
        `</g>`;
    }
    const rMax = ringsIt.length ? ringsIt[ringsIt.length - 1].r : R0;
    // the outer margin covers the labels riding outward — and
    // their stacked lines, when the camera goes deep
    const E = Math.ceil(rMax + 54);
    const defs = `<defs><marker id="lit-arrow" viewBox="0 0 10 10"` +
      ` refX="10" refY="5" markerWidth="6.5" markerHeight="6.5"` +
      ` orient="auto"><path d="M0,0L10,5L0,10z"` +
      ` fill="rgba(42, 0, 0, .28)"/></marker></defs>`;
    return `<svg class="lit-graph" viewBox="${-E} ${-E} ${2 * E} ${2 * E}">` +
      `${defs}${strands.join("")}${affs.join("")}${arcs.join("")}` +
      `${items.join("")}${core}</svg>`;
  },

  /** the connections overview: a dot for the node we are on in
   *  the MIDDLE — wearing that node's own graph color — what it
   *  leads to on the right, what leads to it (parents, other
   *  nodes' edges pointing here) on the left — a sigmoid strand
   *  (the graph's own style) running to each connection's node,
   *  the strand wearing the color of the node it reaches and
   *  speaking the canvas's edge grammar: structure solid,
   *  semantic connections dashed like the graph's cross arcs.
   *  Each connection's node is a rounded rectangle in the fill
   *  it wears on the main graph, near edges aligned to face
   *  the dot. Every width is MEASURED with the real
   *  label font, so nothing ever overflows: a name wraps to a
   *  second line, and only when two lines still can't hold it
   *  does it cut off with an ellipsis; nodes stay inside the
   *  page on both sides, text stays inside its node. The
   *  viewBox is pinned at 620 so the type never shrinks. The
   *  whole node is one button — hover it, click it, anywhere
   *  on it; hover darkens the node's own color, nothing else */
  _connViz(rest, nid) {
    const { model, famTint, viewRoot } = this.ctx.getState();
    const PADX = 12, GAP = 12;      // side air, row gap
    const RH1 = 30, RH2 = 44, PITCH = 16;   // node heights, line pitch
    const W = 620, SIDE = 48, EDGE = 16;     // viewBox, strand run, margin
    const MARKR = 8;   // the reach mark's petal reach, from center
    const ROOM = W / 2 - SIDE - EDGE;       // a side's whole row budget
    const LINEW = ROOM - 2 * PADX;         // ... minus the node's air
    // measure with the real fonts, so the fits are true
    const css = getComputedStyle(document.documentElement);
    const mctx = document.createElement("canvas").getContext("2d");
    const fontOf = (v, size, w = 400) =>
      `${w} ${size}px ${css.getPropertyValue(v) || "Georgia, serif"}`;
    // the node-name voice: THE shared token — the same face
    // and weight every node rectangle speaks, canvas included
    const nodeW =
      parseInt(css.getPropertyValue("--node-weight")) || 700;
    const tw = (s) => (mctx.font = fontOf("--node-face", 13, nodeW),
      mctx.measureText(s).width);
    const twNote = (s) => (mctx.font = fontOf("--ui", 9.5),
      mctx.measureText(s).width);
    // wrap to one line, or two balanced lines; only when two
    // lines can't hold it, cut off with an ellipsis
    const greedyPx = (words, maxw) => {
      const out = [];
      let cur = "";
      for (const w of words) {
        const t = cur ? cur + " " + w : w;
        if (cur && tw(t) > maxw) { out.push(cur); cur = w; }
        else cur = t;
      }
      if (cur) out.push(cur);
      return out;
    };
    const wrap2 = (s) => {
      if (tw(s) <= LINEW) return [s];
      const words = s.split(/\s+/);
      let lo = tw(s) / 2, hi = LINEW;
      while (lo < hi) {
        const mid = (lo + hi) / 2;
        if (greedyPx(words, mid).length <= 2) hi = mid;
        else lo = mid + .5;
      }
      const two = greedyPx(words, lo);
      if (two.length <= 2) return two;
      // too long for two lines: fill the first, cut the second
      const l1 = greedyPx(words, LINEW)[0];
      let rest = s.slice(l1.length).trim();
      while (tw(rest + "…") > LINEW && rest.length > 1)
        rest = rest.slice(0, -1);
      return [l1, rest + "…"];
    };
    // nodes that ride no family hue (papers and other chips)
    // carry their kind color on the graph — take it from there
    const theme = this.ctx.app.registry.resolve("Theme").tokens();
    const kindColor = theme.kindColor;
    // the hover twin: the node's own pastel, DARKENED — the
    // Theme's emphasis voice, the same darker() the canvas's
    // selection rim speaks, so emphasis means one thing
    // everywhere
    const darker = theme.darker;
    // what we lead to goes right; what leads to us goes left
    const mk = ([e, dir]) => {
      const oid = dir === "out" ? e.to : e.from;
      const o = model.get(oid);
      const full = (o && o.title) || oid;
      const lines = wrap2(full);
      // an edge note rides inline only when the name took one
      // line by itself and the note truly fits beside it. The
      // TYPE stays dark everywhere: the agent still declares it
      // in the data, but the view speaks pure membership — an
      // also-in row never reads as an anonymous strand
      const note = e.note || "";
      const cap = note;
      const room = LINEW - tw(full) - 6;
      const inline = lines.length === 1 && cap &&
        twNote(cap) <= room;
      return { id: oid, dir, full, lines, cap: inline ? cap : "",
        note, cross: e.type !== "contains" };
    };
    const right = rest.filter(([, d]) => d === "out").map(mk);
    const left = rest.filter(([, d]) => d === "in").map(mk);
    const wOf = (r) => Math.max(...r.lines.map(tw)) +
      (r.cap ? twNote(r.cap) + 6 : 0) + 2 * PADX;
    const hOf = (r) => r.lines.length === 1 ? RH1 : RH2;
    // the middle dot's identity, decided before the geometry
    // needs it: the VIEW's root wears the reach mark — the
    // goal at home, a world's hub in its world
    const onode = model.get(nid);
    const isRootNid = nid === (viewRoot || model.rootId());
    // the ROOT's connections run one way — everything it
    // reaches, nothing reaching back — so at mid-fold its mark
    // would strand in a blank left half. The drawn assembly
    // centers instead: mark and rows slide left together.
    // Every other node keeps the dot mid-fold — its parent
    // always rides the left, the in/out symmetry is the picture
    let cx = W / 2;
    if (isRootNid && !left.length && right.length)
      cx = (W + MARKR - SIDE - Math.max(...right.map(wOf))) / 2;
    const stackH = (items) => items.reduce((s, r) => s + hOf(r), 0) +
      Math.max(0, items.length - 1) * GAP;
    const H = Math.max(stackH(left), stackH(right)) + 24;
    const cy = H / 2;
    // each side stacks its rows, centered on the dot's height
    const stack = (items) => {
      let y = cy - stackH(items) / 2;
      return items.map(r => { const ry = y + hOf(r) / 2;
        y += hOf(r) + GAP; return ry; });
    };
    const rysL = stack(left), rysR = stack(right);
    const own = isRootNid ? null
      : (famTint && famTint.get(nid))
      || (onode && kindColor(onode.kind));
    let inner;
    if (isRootNid) {
      // the reach mark (website/assets/reach-mark.svg): sixteen
      // petals about the center — big, small, medium, small...
      const PETALS = [
        "M0 0L49.93 3.25C63.79 4.16 85.55 7.65 100.69 14.87A16.48 16.48 0 0 0 107.78 16.48C114.12 16.48 118 10.22 118 0C118 -10.22 114.12 -16.48 107.78 -16.48A16.48 16.48 0 0 0 100.69 -14.87C85.55 -7.65 63.79 -4.16 49.93 -3.25Z",
        "M0 0L21.8 1.42C27.85 1.81 37.35 3.34 43.96 6.49A7.19 7.19 0 0 0 47.06 7.19C49.82 7.19 51.52 4.46 51.52 0C51.52 -4.46 49.82 -7.19 47.06 -7.19A7.19 7.19 0 0 0 43.96 -6.49C37.35 -3.34 27.85 -1.81 21.8 -1.42Z",
        "M0 0L34.69 2.26C44.33 2.89 59.45 5.32 69.97 10.34A11.45 11.45 0 0 0 74.9 11.45C79.3 11.45 82 7.1 82 0C82 -7.1 79.3 -11.45 74.9 -11.45A11.45 11.45 0 0 0 69.97 -10.34C59.45 -5.32 44.33 -2.89 34.69 -2.26Z",
      ];
      let petals = "";
      for (let k = 0; k < 16; k++)
        petals += `<path d="${PETALS[[0, 1, 2, 1][k % 4]]}"
          transform="rotate(${k * 22.5})"/>`;
      // the petals are mostly gaps, so the mark reads lighter
      // than a solid dot — it sits at twice the dot's girth
      const sc = MARKR / 118;
      inner = `<g class="conn-root"
        transform="translate(${cx},${cy}) scale(${sc})">${petals}</g>`;
    } else {
      inner = `<circle class="conn-root" cx="${cx}" cy="${cy}" r="4"` +
        `${own ? ` style="--own:${own.fill}"` : ""}/>`;
    }
    // strands ride their own layer UNDER the nodes — a strand
    // is the connection itself, a pure drawing: it never joins
    // its node's button (no hover, no click, no pointer at all)
    const strandLayer = [], blocks = [];
    // side "r": rows sit right of the dot and face left;
    // side "l": rows sit left of it and face right
    const emit = (r, ry, side) => {
      const w = wOf(r);
      const x = side === "r" ? cx + SIDE : cx - SIDE - w;
      const mx = side === "r" ? (cx + x) / 2 : (cx + x + w) / 2;
      const fam = famTint && famTint.get(r.id);
      // the CENTER's own row: the goal at home, and the hub of
      // the ACTIVE world in every opened graph — one and the
      // same voice everywhere, the ink the sidepane chevrons
      // and the search bars speak, never a family fill, never
      // a research kind color
      const isRoot = r.id === (viewRoot || model.rootId());
      const kc = !fam && !isRoot &&
        kindColor((model.get(r.id) || {}).kind);
      // the hub is the app's own chrome: the search bar's
      // light brownish at rest, the cross-edge dark on hover —
      // the same brown the sidepane chevrons and the search
      // bars' buttons speak, never a grey wash
      const hi = fam ? darker(fam.fill)
        : isRoot ? "rgba(42, 0, 0, .45)"
        : darker(kc.fill);
      const frameStyle = fam
        ? `--frame:${fam.fill}`
        : isRoot
          ? `--frame:color-mix(in srgb, var(--fg) 14%, var(--bg))`
          : `--frame:color-mix(in srgb, ${kc.fill} 15%, transparent)`;
      // the strand starts clear of whatever sits mid-fold: the
      // dot (radius 4) gets its 2 units of air, the mark's
      // petals (out to MARKR) get the same — no strand ever
      // strikes the flower
      const clear = (isRootNid ? MARKR : 4) + 2;
      const strand = side === "r"
        ? `M ${cx + clear},${cy} C ${mx},${cy} ${mx},${ry} ${x - 6},${ry}`
        : `M ${cx - clear},${cy} C ${mx},${cy} ${mx},${ry} ${x + w + 6},${ry}`;
      // the strand wears the very color its node wears on the
      // main graph — the canvas's own grammar: the tree's
      // strands carry the child's family fill, solid, so
      // crossings overpaint clean; semantic connections — the
      // canvas's dashed cross arcs — stay dashed here too,
      // structure stays solid
      const strandC = fam ? fam.fill : (kc ? kc.fill : null);
      strandLayer.push(`<path class="conn-strand${r.cross ? " conn-cross" : ""}"` +
        ` d="${strand}"${strandC ? ` style="--strand:${strandC}"` : ""}/>`);
      let g = `<rect class="conn-frame"` +
        ` x="${x}" y="${ry - hOf(r) / 2}" width="${w}"` +
        ` height="${hOf(r)}" rx="5" style="${frameStyle}"/>`;
      // every line centers in the node, both ways
      const dy = r.lines.length === 1 ? [0] : [-PITCH / 2, PITCH / 2];
      r.lines.forEach((line, j) => {
        g += `<text class="edge-link" data-id="${r.id}"` +
          ` x="${x + w / 2}" y="${ry + dy[j]}"` +
          ` text-anchor="middle" dominant-baseline="central">` +
          esc(line) +
          (j === 0 && r.cap
            ? `<tspan class="conn-note" dx="6">${esc(r.cap)}</tspan>`
            : "") +
          `</text>`;
      });
      blocks.push(`<g class="conn-block" data-id="${r.id}"` +
        ` style="--hi:${hi}">` +
        // no <title> child: the native grey tooltip is banned
        // app-wide — the row's own caption speaks
        `${g}</g>`);
    };
    left.forEach((r, i) => emit(r, rysL[i], "l"));
    right.forEach((r, i) => emit(r, rysR[i], "r"));
    const svg = [inner, ...strandLayer, ...blocks].join("");
    return `<svg class="conn-viz" viewBox="0 0 ${W} ${H}">${svg}</svg>`;
  },

  /** re-open the folds this node's view was left with — the
   *  dropdowns survive navigation instead of collapsing */
  _restoreFolds() {
    const s = this._foldState.get(this._shownId);
    // every fold of the shown node: the visitor's last say when
    // there is one, else the default — they all stand open
    const folds = [...this._sections.querySelectorAll(".detail-fold")];
    folds.forEach(f => {
      const label = f.querySelector(".detail-fold-head span").textContent;
      const open = s && s.has(label) ? s.get(label)
        : OPEN_BY_DEFAULT.has(label);
      f.classList.toggle("open", open);
      f.querySelector(".detail-fold-head")
        .setAttribute("aria-expanded", String(open));
    });
  },

  /** links route by what they lead to: a paper opens the next
   *  tab right here in the panel; anything else also selects */
  _bindLinks() {
    this._sections.querySelectorAll(".edge-link").forEach(s => {
      // a connection node is one button already — its text
      // doesn't need a binding of its own
      if (s.closest(".conn-viz")) return;
      s.addEventListener("click", () => this._open(s.dataset.id, false));
    });
    // the whole connection node navigates: rect, name, strand
    this._sections.querySelectorAll(".conn-block").forEach(b =>
      b.addEventListener("click", () => this._open(b.dataset.id, false)));
    // a connection node's hover crosses surfaces, exactly the
    // rail tree's own transfer: the pointer resting on a block
    // drives the canvas's hover — the spine, the greying, the
    // card — and leaving lays it down. The canvas echoes the
    // hover back to the tree rows, the pair's own language
    this._sections.querySelectorAll(".conn-block").forEach(b => {
      b.addEventListener("pointerenter", () =>
        this.ctx.bus.emit("pane:hover", { id: b.dataset.id }));
      b.addEventListener("pointerleave", () =>
        this.ctx.bus.emit("pane:hover", { id: null }));
    });
    // the lit subgraph's topic spine: hovering a keyword keeps
    // its run — papers, brackets, the citations touching it,
    // its affinity strands — at full strength while the rest
    // greys to a ghost, the same language the canvas hover
    // speaks, with its timing
    const svg = this._sections.querySelector("svg.lit-graph");
    if (!svg) return;
    // a graph without keyword groups (a single paper, or papers
    // that share no topic) still gets everything below: the
    // hover cards, the camera, the bundle search. Only the
    // keyword lens has nothing to light
    const kws = [...svg.querySelectorAll("g.lit-kwg")];
    const papers = [...svg.querySelectorAll("g.lit-g")];
    const arcs = [...svg.querySelectorAll("path.lit-arc")];
    const cites = [...svg.querySelectorAll("path.lit-cite")];
    const affs = [...svg.querySelectorAll("path.lit-aff")];
    const grpOf = new Map(papers.map(g => [g.dataset.id, g.dataset.grp]));
    const GHOST = .15;              // the canvas's dim
    // the bundle search repaints over the lens: a hover paints
    // its own spine, the leave wipes — the hook restamps the
    // search's rings and ghosts once the hover lets go
    let searchPaintHook = null;
    const spine = (kwg) => {
      const gi = kwg.dataset.grp;
      const kt = kwg.querySelector("text").textContent;
      // the strand partners stay readable — the close
      // relatives the hover is there to reveal
      const partners = new Set();
      for (const el of affs)
        if (el.dataset.ka === kt || el.dataset.kb === kt)
          partners.add(el.dataset.ka === kt ? el.dataset.kb
            : el.dataset.ka);
      // the run lights — and with it the papers that CLAIM this
      // keyword while sitting elsewhere: membership flows both
      // ways, the lens is the paper lens's mirror
      for (const el of papers)
        el.style.opacity = el.dataset.grp === gi ||
          (el.dataset.kws || "").split(",").includes(gi)
          ? "" : GHOST;
      for (const el of kws)
        el.style.opacity = el === kwg ? "" :
          partners.has(el.querySelector("text").textContent)
            ? .5 : GHOST;
      for (const el of arcs)
        el.style.opacity = el.dataset.grp === gi ? "" : GHOST;
      // only the citations INSIDE the run stay lit — a strand
      // leaving it would light the far side of the circle
      for (const el of cites)
        el.style.opacity =
          grpOf.get(el.dataset.a) === gi &&
          grpOf.get(el.dataset.b) === gi ? "" : GHOST;
      for (const el of affs)
        el.style.opacity =
          el.dataset.ka === kt || el.dataset.kb === kt ? "" : GHOST;
    };
    const clear = () => {
      for (const el of [...papers, ...kws, ...arcs, ...cites, ...affs])
        el.style.opacity = "";
      if (searchPaintHook) searchPaintHook();
    };
    for (const k of kws) {
      k.addEventListener("pointerenter", () => spine(k));
      k.addEventListener("pointerleave", clear);
    }
    // the paper lens: hovering a paper keeps itself, the papers
    // it cites and the ones citing it, and the keywords it
    // itself claims — their brackets drawn, their affinity
    // strands with them, close relatives at half — while
    // everything else greys to the ghost, run-mates included:
    // the lens answers where this paper sits and who it talks to
    const pspine = (pg) => {
      const pid = pg.dataset.id;
      const mine = new Set((pg.dataset.kws || "")
        .split(",").filter(Boolean));
      const linked = new Set([pid]);
      for (const el of cites) {
        if (el.dataset.a === pid) linked.add(el.dataset.b);
        else if (el.dataset.b === pid) linked.add(el.dataset.a);
      }
      const myTexts = new Set(kws
        .filter(k => mine.has(k.dataset.grp))
        .map(k => k.querySelector("text").textContent));
      const partners = new Set();
      for (const el of affs)
        if (myTexts.has(el.dataset.ka)) partners.add(el.dataset.kb);
        else if (myTexts.has(el.dataset.kb)) partners.add(el.dataset.ka);
      for (const el of papers)
        el.style.opacity = linked.has(el.dataset.id) ? "" : GHOST;
      for (const el of kws)
        el.style.opacity = mine.has(el.dataset.grp) ? "" :
          partners.has(el.querySelector("text").textContent)
            ? .5 : GHOST;
      for (const el of arcs)
        el.style.opacity = mine.has(el.dataset.grp) ? "" : GHOST;
      for (const el of cites)
        el.style.opacity =
          el.dataset.a === pid || el.dataset.b === pid ? "" : GHOST;
      for (const el of affs)
        el.style.opacity = myTexts.has(el.dataset.ka) ||
          myTexts.has(el.dataset.kb) ? "" : GHOST;
    };
    for (const g of papers) {
      g.addEventListener("pointerenter", () => pspine(g));
      g.addEventListener("pointerleave", clear);
    }
    // the graphs grow — the wheel is the camera: a pinch
    // (ctrl+wheel on the trackpad) zooms around the pointer, a
    // plain scroll pans. The fit is home — a double-click
    // returns to it — and the floor sits a breath below: the
    // reader may zoom out a little past the fit, to see the
    // graph small; 4x the fit is the ceiling. The wheel never
    // scrolls the panel from over the graph: a plain wheel pans
    // at every zoom, and at the fit it rides the base's margin
    // of air — the graph slides inside its slack, no further
    const cam = {};                // the search flies this camera
    {
      const bv = svg.viewBox.baseVal;
      const base = { x: bv.x, y: bv.y, w: bv.width, h: bv.height };
      const cx0 = base.x + base.w / 2, cy0 = base.y + base.h / 2;
      const kFloor = .8;           // a little past the fit
      const M = 40;                 // the window may hang a bit
      let k = 1, px = 0, py = 0;    // scale, pan of the center
      cam.k = () => k;
      // the camera's whole self, and a way to land without a
      // flight — a view brought back from the bundle's memory
      // returns exactly where it was left, not re-fitted and
      // flown in again
      cam.state = () => ({ k, px, py });
      cam.set = (k2, px2, py2) => {
        k = k2; px = px2; py = py2; apply();
      };
      // flyTo: the search's glide to a hit — the one animated
      // move the graph speaks, in the house's single timing
      // language: 460ms, in-out. Ticks on timeouts, not rAF
      // (the headless probe never fires a frame). The tick
      // callback rides along every step, the done lands
      cam.flyTo = (x, y, kk, done, tick) => {
        const k0 = k, px0 = px, py0 = py, t0 = performance.now();
        const step = () => {
          const t = (performance.now() - t0) / 460;
          if (t >= 1) {
            k = Math.max(kFloor, Math.min(4, kk));
            px = x; py = y; apply();
            if (tick) tick();
            if (done) done(); return;
          }
          const e = t < .5 ? 4 * t * t * t :
            1 - Math.pow(-2 * t + 2, 3) / 2;
          k = k0 + (Math.max(kFloor, Math.min(4, kk)) - k0) * e;
          px = px0 + (x - px0) * e;
          py = py0 + (y - py0) * e;
          apply();
          if (tick) tick();
          setTimeout(step, 16);
        };
        step();
      };
      // the labels reveal as the camera closes in: they shrink
      // in the graph's own units (their screen size holds) and
      // may then spend their own slot's worth of width on more
      // of their title — never past the slot, so neighbours
      // can never collide. At the fit the original cut returns
      const lFat = getComputedStyle(document.documentElement)
        .getPropertyValue("--node-face") || "Georgia, serif";
      const lW = parseInt(getComputedStyle(document.documentElement)
        .getPropertyValue("--node-weight")) || 700;
      const lmc = document.createElement("canvas").getContext("2d");
      const labels = [...svg.querySelectorAll("g.lit-g")].flatMap(g => {
        const t = g.querySelector("text");
        const lw = +g.dataset.lw;
        const words = (g.dataset.words || "").split(" ")
          .filter(Boolean);
        if (!t || !words.length) return [];
        // the lines stack AWAY from the dots: which local way is
        // outward depends on the label's rotation — read it off
        // the label's own ride (its translate) turned by its
        // rotation
        const m = t.getAttribute("transform").match(
          /translate\(([-\d.]+),([-\d.]+)\) rotate\(([-\d.]+)\)/);
        const dir = m
          ? Math.sign(-Math.sin(+m[3] * Math.PI / 180) * +m[1] +
              Math.cos(+m[3] * Math.PI / 180) * +m[2]) || 1
          : 1;
        return [{ t, lw, words, dir, orig: t.textContent }];
      });
      const reveal = () => {
        // the font counter-scales with the zoom so labels do
        // not swamp the graph — but never below a readable
        // floor; past the floor the line breaks do the
        // revealing instead
        const fs = Math.max(8, LIT_FS * Math.pow(k, -.7));
        svg.style.setProperty("--litz", fs.toFixed(2) + "px");
        if (k === 1) {
          for (const l of labels)
            if (l.t.textContent !== l.orig) l.t.textContent = l.orig;
          return;
        }
        // lines unlock in stages with the depth — one below
        // 1.6x, two below 2.6x, three past that. Every cut is
        // measured at the size that will render, every line
        // fits its slot, and a name too long for its lines
        // keeps its ellipsis
        const rows = k < 1.6 ? 1 : k < 2.6 ? 2 : 3;
        const lh = fs * 1.35;
        lmc.font = `${lW} ${fs.toFixed(2)}px ${lFat}`;
        for (const l of labels) {
          const out = [];
          let s = "", capped = false;
          for (const w of l.words) {
            if (s && lmc.measureText(s + " " + w).width > l.lw) {
              out.push(s);
              if (out.length === rows) { capped = true; break; }
              s = "";
            }
            // a word too wide for a line of its own breaks
            // mid-word, the way the fit cut does — and nothing
            // follows it
            if (lmc.measureText(w).width > l.lw) {
              let c = w;
              while (c.length > 1 &&
                  lmc.measureText(c + " …").width > l.lw)
                c = c.slice(0, -1);
              if (s) { out.push(s); s = ""; }
              if (out.length === rows) { capped = true; break; }
              out.push(c + " …");
              capped = true;
              break;
            }
            s = s ? s + " " + w : w;
          }
          if (!capped && s) out.push(s);
          if (capped && out.length &&
              !out[out.length - 1].endsWith("…")) {
            let last = out[out.length - 1];
            while (last &&
                lmc.measureText(last + " …").width > l.lw)
              last = last.split(" ").slice(0, -1).join(" ");
            out[out.length - 1] =
              last ? last + " …" : out[out.length - 1];
          }
          if (out.length === 1) {
            if (l.t.textContent !== out[0]) l.t.textContent = out[0];
          } else {
            // reading order steps down the label's local frame —
            // the first words always read first, top to bottom.
            // The block rides outward of the dot either way:
            // for the bottom half the first line sits at the
            // anchor, for the top half the LAST line does
            const d0 = l.dir < 0 ? -(out.length - 1) * lh : 0;
            const cur = l.t.querySelectorAll("tspan");
            const same2 = cur.length === out.length &&
              [...cur].every((ts, i) => ts.textContent === out[i] &&
                +ts.getAttribute("dy") === (i ? lh : d0));
            if (!same2)
              l.t.innerHTML = out.map((r, i) =>
                `<tspan x="0" dy="${i ? lh : d0}">` +
                `${esc(r)}</tspan>`).join("");
          }
        }
      };
      const apply = () => {
        const w = base.w / k, h = base.h / k;
        const lim = (half, whole) => whole / 2 - half + M;
        const mx = lim(w / 2, base.w), my = lim(h / 2, base.h);
        px = Math.max(Math.min(px, mx), -mx);
        py = Math.max(Math.min(py, my), -my);
        svg.setAttribute("viewBox",
          `${cx0 + px - w / 2} ${cy0 + py - h / 2} ${w} ${h}`);
        reveal();
        // the search's memory rides the camera: wherever it
        // settles — a zoom, a pan, a flight's end — is where
        // a returning reader finds it
        if (cam.onChange) cam.onChange();
      };
      // the pinch, shared by the wheel ticks and Safari's
      // gesture stream: the anchor's pull on the center keeps
      // the point under the pointer under the pointer
      // the dblclick home speaks the canvas's own glide
      // language — the same 460ms ease the graph's home
      // rides — one continuous movement to the fit, never an
      // instant cut. Reader input (a wheel tick, a pinch)
      // cancels the flight and owns the camera again
      const flight = { gen: 0 };
      const killFlight = () => { flight.gen++; };
      const glideHome = () => {
        flight.gen++;
        const gen = flight.gen;
        const from = { k, px, py };
        const t0 = performance.now(), DUR = 460;
        const drive = (cb) => { let fired = false;
          const run = () => { if (fired || gen !== flight.gen) return;
            fired = true; cb(); };
          requestAnimationFrame(run);
          setTimeout(run, 32);   // headless has no frames
        };
        const step = () => {
          const u = Math.min(1, (performance.now() - t0) / DUR);
          const e = u < .5 ? 4 * u * u * u
            : 1 - Math.pow(-2 * u + 2, 3) / 2;
          k = from.k + (1 - from.k) * e;
          px = from.px * (1 - e);
          py = from.py * (1 - e);
          apply();
          if (u < 1) drive(step);
        };
        drive(step);
      };
      const zoomAt = (cx, cy, mult) => {
        killFlight();
        const A = new DOMPoint(cx, cy)
          .matrixTransform(svg.getScreenCTM().inverse());
        const k2 = Math.max(kFloor, Math.min(4, k * mult));
        if (k2 === k) return;
        const r = k / k2;          // the anchor's pull on the center
        px = A.x - cx0 - (A.x - cx0 - px) * r;
        py = A.y - cy0 - (A.y - cy0 - py) * r;
        k = k2;
        apply();
      };
      svg.addEventListener("wheel", (ev) => {
        if (ev.ctrlKey) {
          ev.preventDefault();
          zoomAt(ev.clientX, ev.clientY, Math.exp(-ev.deltaY * .01));
        } else {
          // a plain wheel pans at ANY zoom — the canvas's one
          // camera language — and never falls through to the
          // panel: a scroll there would carry the search bar
          // away over the graph, and the reader scrolls the
          // graph, never the page it lives in. At the fit the
          // pan rides the base's own margin of air, so the
          // graph slides inside its slack
          ev.preventDefault();
          killFlight();
          const s = (base.w / k) / svg.getBoundingClientRect().width;
          px += ev.deltaX * s;
          py += ev.deltaY * s;
          apply();
        }
      }, { passive: false });
      // Safari's trackpad pinch speaks gesture events, never
      // ctrl+wheel: ride the scale ratios, keep its page zoom
      // out of the graph
      let gs = 1;
      svg.addEventListener("gesturestart", (ev) => {
        ev.preventDefault(); gs = ev.scale;
      });
      svg.addEventListener("gesturechange", (ev) => {
        ev.preventDefault();
        zoomAt(ev.clientX, ev.clientY, ev.scale / (gs || ev.scale || 1));
        gs = ev.scale;
      });
      svg.addEventListener("dblclick", () => {
        glideHome();
      });
    }
    // the hover card: the paper's whole self, told plainly —
    // the full name in the family serif, who wrote it, where
    // and when underneath, the abstract clamped to a hint. It
    // never takes the pointer (the lens keeps it); a leave or
    // a re-render lays it down
    const { model } = this.ctx.getState();
    for (const el of document.querySelectorAll(
      ".lit-card, .lit-findwin, .lit-find-menu"))
      el.remove();
    let card = null, cardG = null;
    const cardKill = () => {
      if (card) { card.remove(); card = null; }
      cardG = null;
    };
    const cardShow = (g) => {
      if (cardG === g) return;
      cardKill();
      cardG = g;
      const n = model.get(g.dataset.id);
      if (!n) { cardG = null; return; }
      const who = [];
      if (n.authors && n.authors.length)
        who.push(n.authors.join(", "));
      const venue =
        [n.venue, n.year].filter(Boolean).join(", ");
      if (venue) who.push(venue);
      // the abstract rides along clamped — a hint, three
      // lines small; the paper's own page keeps the whole. It
      // renders its markdown inline — a `**` never shows raw,
      // display math settles to inline so the clamp holds
      const abs = (n.abstract || "").replace(/\s+/g, " ")
        .trim();
      card = document.createElement("div");
      card.className = "lit-card";
      card.innerHTML = `<div class="lit-card-t">` +
        `${esc(n.paperTitle || n.title)}</div>` +
        (who.length
          ? `<div class="lit-card-a">` +
            `${esc(who.join(" — "))}</div>` : "") +
        (abs
          ? `<div class="lit-card-s">` +
            `${md(abs, { inline: true })}</div>` : "");
      document.body.appendChild(card);
      // the clamp's edge is measured, not assumed: the fit
      // sizes the card's clip to its real fifth line — math
      // paints below its box, engines stride lines their own
      // way, and a guessed edge half-cuts the last line
      fitClamp(card.querySelector(".lit-card-s"));
      // the card parks at the screen's bottom corner, on the
      // side — never under the cursor, where it would cover
      // the very papers the lens lights for this one. Its
      // spot never moves with the paper hovered: the margin
      // to the screen's bottom is the very margin it keeps
      // to the screen's right
      const band = svg.getBoundingClientRect();
      const cw = card.offsetWidth, ch = card.offsetHeight;
      const right =
        Math.min(band.right, window.innerWidth) - 14;
      const m = window.innerWidth - right;
      const top = Math.max(8, window.innerHeight - ch - m);
      card.style.left = (right - cw) + "px";
      card.style.top = top + "px";
    };
    for (const g of papers) {
      g.addEventListener("pointerenter", () => cardShow(g));
      g.addEventListener("pointerleave", cardKill);
    }
    // the camera moves the graph under a still pointer: the
    // card re-resolves whatever paper sits beneath it now —
    // laid down when the pointer lands on empty graph. It
    // runs after the camera's own wheel, so it resolves
    // against the moved graph
    svg.addEventListener("wheel", (ev) => {
      const el =
        document.elementFromPoint(ev.clientX, ev.clientY);
      const hit = el && el.closest("g.lit-g");
      if (hit) cardShow(hit); else cardKill();
    }, { passive: true });

    // ---- the bundle search: a bar over the graph. Type a word
    //      and the papers carrying it wear a yellow ring while
    //      the rest ghosts; the hits walk ‹ › like the pdf's
    //      find, each step gliding the camera to its paper
    //      and opening a window beside the dot that shows
    //      where the word was found. What is searched is a
    //      toggle: the titles, the abstracts, or the pdfs'
    //      full text ----
    const bar = document.createElement("div");
    bar.className = "lit-find";
    bar.innerHTML =
      `<button class="pdf-btn lit-find-scope">title</button>` +
      `<span class="lit-find-sp"></span>` +
      `<input class="lit-find-q" placeholder="search the papers"` +
      ` spellcheck="false" />` +
      `<span class="lit-find-n"></span>` +
      `<button class="pdf-btn lit-find-prev">‹</button>` +
      `<button class="pdf-btn lit-find-next">›</button>` +
      `<button class="pdf-btn lit-find-x">×</button>`;
    svg.parentNode.insertBefore(bar, svg);
    const qEl = bar.querySelector(".lit-find-q");
    const cnt = bar.querySelector(".lit-find-n");
    // where the words are sought — a checkbox list, so any
    // combination of the paper's bodies may be searched: the
    // title, the abstract, the summary note, the pdf's full
    // text; "all" ticks the lot. At least one stays on
    const SCOPES = ["title", "abstract", "summary", "pdf"];
    const scopes = new Set(["title"]);
    let hits = [];                 // one entry per occurrence
    let hi = -1;                   // the walk's finger
    let stok = 0;                  // async runs: last one wins
    let fwin = null;               // the window beside the dot
    let restoring = false;         // a view rising from memory:
                                   // no flights, land where left

    const findIn = (text, q) => {
      const hay = text.toLowerCase(), res = [];
      let at = hay.indexOf(q);
      while (at >= 0) {
        res.push([at, at + q.length]);
        at = hay.indexOf(q, at + q.length);
      }
      return res;
    };
    // the rings and the ghosts — also re-stamped by the lens
    // whenever a hover lets go (searchPaintHook above)
    const paint = () => {
      const lit = new Set(hits.map(h => h.g));
      for (const g of papers)
        g.style.opacity = lit.has(g) ? "" : GHOST;
      for (const el of [...kws, ...arcs, ...cites, ...affs])
        el.style.opacity = hits.length ? GHOST : "";
      for (const g of papers) {
        const want = lit.has(g);
        const halo = g.querySelector(".lit-found");
        if (want && !halo) {
          // the halo: a white barrier behind the dot, the
          // ring drawn just past it — cream for a find,
          // rose for the walked hit
          const h = document.createElementNS(
            "http://www.w3.org/2000/svg", "g");
          h.setAttribute("class", "lit-found");
          const gap = document.createElementNS(
            "http://www.w3.org/2000/svg", "circle");
          gap.setAttribute("class", "lit-gap");
          gap.setAttribute("r", 8);
          const ring = document.createElementNS(
            "http://www.w3.org/2000/svg", "circle");
          ring.setAttribute("class", "lit-ring");
          ring.setAttribute("r", 9);
          h.appendChild(gap); h.appendChild(ring);
          g.insertBefore(h, g.firstChild);
        } else if (!want && halo) halo.remove();
      }
    };
    const findKill = () => {
      hits = []; hi = -1; stok++;
      searchPaintHook = null;       // no search: nothing to re-stamp
      // a search laid down by hand stays down — the x and
      // Escape end it for good, wandering does not
      litSearchMem.delete(this._shownId);
      cnt.textContent = "";
      for (const g of papers) {
        const ring = g.querySelector(".lit-found");
        if (ring) ring.remove();
      }
      for (const el of [...papers, ...kws, ...arcs,
        ...cites, ...affs]) el.style.opacity = "";
      if (fwin) { fwin.remove(); fwin = null; }
    };
    // whatever the search is right now goes into the bundle's
    // memory: the query in the field, the scopes ticked, where
    // the walk stands — and where the camera sits, for a view
    // brought back returns to the very place it was left
    const saveMem = () => {
      if (this._shownId == null) return;
      if (!qEl.value.trim()) return;   // nothing sought: nothing to hold
      litSearchMem.set(this._shownId,
        { q: qEl.value, scopes: [...scopes], hi,
          cam: cam.state() });
    };
    // the camera writes itself in as it moves — zooms, pans,
    // the ends of flights — so the memory always holds where
    // the reader is actually looking
    cam.onChange = saveMem;
    // the window beside the dot: which field, and the word in
    // its own sentence — the match keeps its true case. Built
    // the moment the walk steps, then placed — and re-placed
    // on every flight tick, so it rides the dot instead of
    // lingering on the hit before it
    const winPlace = (h) => {
      if (!fwin) return;
      const cw = fwin.offsetWidth, ch = fwin.offsetHeight;
      const dot = h.g.querySelector("circle")
        .getBoundingClientRect();
      // dot and pane measure in one space — the window never
      // drifts from its dot, whatever the zoom does to the
      // window's own coordinates
      const pr = this.el.getBoundingClientRect();
      let left = dot.right + 14 - pr.left;
      if (left + cw > this.el.clientWidth - 8)
        // neither side of the dot may fit: then the pane's
        // right edge — still beside the dot — beats its left
        left = Math.max(dot.left - cw - 14 - pr.left,
          this.el.clientWidth - cw - 8);
      const top = Math.max(8, Math.min(dot.top - 24 - pr.top,
        this.el.clientHeight - ch - 8));
      fwin.style.left = Math.max(8, left) + "px";
      fwin.style.top = top + "px";
    };
    const winShow = (h) => {
      if (fwin) fwin.remove();
      fwin = document.createElement("div");
      fwin.className = "lit-card lit-findwin";
      // the paper's own tally at the top right — how many
      // hits this node carries, the number alone. The way
      // into the paper rides the window's foot, in the
      // reader's link language
      const mine = hits.filter(x => x.g === h.g).length;
      const pre = h.text.slice(Math.max(0, h.s - 60), h.s);
      const post = h.text.slice(h.e, h.e + 90);
      fwin.innerHTML =
        `<div class="lit-findwin-h">` +
        `<span class="lit-card-a">in ${esc(h.label)}</span>` +
        `<span class="lit-findwin-c">${mine} hit` +
        `${mine === 1 ? "" : "s"}</span>` +
        `</div>` +
        `<div class="lit-findwin-t">` +
        (h.s > 60 ? "… " : "") + esc(pre) +
        `<mark>${esc(h.text.slice(h.s, h.e))}</mark>` +
        esc(post) +
        (h.e + 90 < h.text.length ? " …" : "") +
        `</div>` +
        `<span class="lit-findwin-open">paper ↗</span>`;
      const lnk = fwin.querySelector(".lit-findwin-open");
      lnk.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this._open(h.g.dataset.id, false);
      });
      // the link speaks the house right-click: the same menu
      // every other link in the panel raises, offering the
      // paper in a new tab — and the middle click that goes
      // straight there
      fwin.addEventListener("contextmenu", (ev) => {
        const open = ev.target.closest(".lit-findwin-open");
        if (!open) return;
        ev.preventDefault();
        this._menu(open, h.g.dataset.id);
      });
      fwin.addEventListener("auxclick", (ev) => {
        if (ev.button !== 1 ||
            !ev.target.closest(".lit-findwin-open")) return;
        ev.preventDefault();
        this._open(h.g.dataset.id, true);
      });
      // the window rides the pane's space with the menus and
      // the cards — window-anchored placement drifts under
      // browser zoom and Safari's pinch
      this.el.appendChild(fwin);
      winPlace(h);
    };
    const showHit = (fly = true) => {
      const h = hits[hi];
      if (!h) return;
      for (const g of papers) {
        const ring = g.querySelector(".lit-found");
        if (ring) ring.classList.toggle("cur", g === h.g);
      }
      // a clicked carrier skips the flight — the reader is
      // already looking at its dot; the window simply
      // appears beside it. A view rising from memory holds
      // the camera too: it landed where it was left
      if (!fly || restoring) { winShow(h); return; }
      // the window shows the stepped hit at once and rides
      // the dot through the glide — never lingering on the
      // hit before it
      const m = h.g.getAttribute("transform")
        .match(/translate\(([-\d.]+)[, ]+([-\d.]+)\)/);
      if (m) {
        winShow(h);
        cam.flyTo(+m[1], +m[2], Math.max(cam.k(), 2.4),
          () => winPlace(h), () => winPlace(h));
      } else winShow(h);
    };
    const runSearch = async () => {
      const q = qEl.value.trim().toLowerCase();
      const t = ++stok;
      if (!q) { findKill(); return; }
      const srcs = [];
      let pdfDone = 0;
      const wantsPdf = scopes.has("pdf");
      for (const g of papers) {
        const n = model.get(g.dataset.id);
        for (const sc of SCOPES) {
          if (!scopes.has(sc)) continue;
          if (sc === "title") {
            srcs.push({ g, label: "Title",
              texts: [(g.dataset.title || "")] });
          } else if (sc === "abstract") {
            srcs.push({ g, label: "Abstract",
              texts: [((n && n.abstract) || "")
                .replace(/\s+/g, " ")] });
          } else if (sc === "summary") {
            // the note as it reads: link labels stay, their
            // urls go — the search follows the visible words
            srcs.push({ g, label: "Summary",
              texts: [((n && n.docText) || "")
                .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
                .replace(/\s+/g, " ")] });
          } else {
            // the pdfs read whole, page by page — parsed once,
            // cached forever (the reader shares the cache)
            if (wantsPdf)
              cnt.textContent = "reading " + (++pdfDone) +
                "/" + papers.length + "…";
            const src = n && await this._pdfSource(n);
            if (t !== stok) return;
            if (!src) continue;
            const r = await pdfTextOf(src);
            if (t !== stok) return;
            srcs.push({ g, label: "PDF",
              texts: r.pages.map(p => p.replace(/\s+/g, " ")) });
          }
        }
      }
      hits = [];
      for (const src of srcs)
        src.texts.forEach((txt, pi) => {
          for (const [s, e] of findIn(txt, q))
            hits.push({ g: src.g,
              label: src.label === "PDF"
                ? `PDF p.${pi + 1}` : src.label,
              text: txt, s, e });
        });
      searchPaintHook = paint;      // armed while the query lives
      paint();
      hi = hits.length ? 0 : -1;
      cnt.textContent = hits.length
        ? (hi + 1) + "/" + hits.length : "none";
      saveMem();
      if (hits.length) showHit();
      else if (fwin) { fwin.remove(); fwin = null; }
    };
    let deb = null;
    qEl.addEventListener("input", () => {
      clearTimeout(deb);
      deb = setTimeout(runSearch, 250);
    });
    qEl.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        walk(ev.shiftKey ? -1 : 1);
      } else if (ev.key === "Escape") {
        qEl.value = ""; findKill(); menuClose();
      }
    });
    const walk = (d) => {
      if (!hits.length) return;
      hi = (hi + d + hits.length) % hits.length;
      cnt.textContent = (hi + 1) + "/" + hits.length;
      saveMem();
      showHit();
    };
    bar.querySelector(".lit-find-prev")
      .addEventListener("click", () => walk(-1));
    bar.querySelector(".lit-find-next")
      .addEventListener("click", () => walk(1));
    // while a search lives, a carrier's dot is more than a
    // jump: clicking it lands the walk on that paper — the
    // index jumps to its first hit, the rose ring and the
    // window move there, and the camera holds, the reader
    // already looking at it. A paper without a hit opens as
    // ever — capture takes the click before the node's own
    // binding can navigate
    svg.addEventListener("click", (ev) => {
      if (!hits.length) return;
      const g = ev.target.closest("g.lit-g");
      if (!g || !papers.includes(g)) return;
      const k = hits.findIndex(h => h.g === g);
      if (k < 0) return;
      ev.stopPropagation();
      hi = k;
      cnt.textContent = (hi + 1) + "/" + hits.length;
      saveMem();
      showHit(false);
    }, true);
    // the x lays the whole search down and hands the keyboard
    // back — the fastest way to a clean graph
    bar.querySelector(".lit-find-x")
      .addEventListener("click", () => {
        qEl.value = ""; findKill(); qEl.focus();
      });
    // the scope menu: a checkbox list — any combination of the
    // paper's bodies, "all" ticks the lot. It stays open while
    // boxes are ticked, closes on a click outside or Escape,
    // and any change re-runs the live query. The last box
    // never comes off — something is always sought
    const sBtn = bar.querySelector(".lit-find-scope");
    const scopeLabel = () => {
      if (scopes.size === SCOPES.length) return "all";
      // three of four named by the one missing — shorter than
      // the chain, and the button keeps its fixed width
      if (scopes.size === SCOPES.length - 1)
        return "all but " + SCOPES.find(s => !scopes.has(s));
      return SCOPES.filter(s => scopes.has(s)).join("+");
    };
    let smenu = null;
    const menuClose = () => {
      if (smenu) { smenu.remove(); smenu = null; }
    };
    const menuPaint = () => {
      const mk = (key, name, on) => {
        const b = document.createElement("button");
        b.className = "lit-find-opt";
        b.dataset.scope = key;
        b.innerHTML = `<span class="lit-find-cb` +
          (on ? " on" : "") + `"></span>` + name;
        b.addEventListener("click", () => {
          if (key === "all") {
            if (scopes.size === SCOPES.length) {
              scopes.clear(); scopes.add("title");
            } else SCOPES.forEach(s => scopes.add(s));
          } else if (scopes.has(key)) {
            if (scopes.size > 1) scopes.delete(key);
          } else scopes.add(key);
          sBtn.textContent = scopeLabel();
          menuPaint();
          if (qEl.value.trim()) runSearch();
        });
        return b;
      };
      smenu.replaceChildren(
        mk("all", "all", scopes.size === SCOPES.length),
        ...SCOPES.map(s => mk(s, s, scopes.has(s))));
    };
    const menuOpen = () => {
      menuClose();
      smenu = document.createElement("div");
      smenu.className = "ctx-menu lit-find-menu";
      menuPaint();
      // the scope menu rides the pane's space with every other
      // popover — window-anchored placement drifts under
      // browser zoom and Safari's pinch
      this.el.appendChild(smenu);
      const r = sBtn.getBoundingClientRect();
      const pr = this.el.getBoundingClientRect();
      smenu.style.left = Math.max(8, Math.min(r.left - pr.left,
        this.el.clientWidth - smenu.offsetWidth - 8)) + "px";
      smenu.style.top = Math.min(r.bottom + 6 - pr.top,
        this.el.clientHeight - smenu.offsetHeight - 8) + "px";
    };
    sBtn.addEventListener("click", () =>
      smenu ? menuClose() : menuOpen());
    document.addEventListener("pointerdown", (ev) => {
      if (smenu && !smenu.contains(ev.target) &&
        !sBtn.contains(ev.target)) menuClose();
    });
    // the camera moves under the window too: it stays beside
    // its dot through pinches, pans and re-fits
    const rewin = () => {
      if (fwin && hits[hi]) winPlace(hits[hi]);
    };
    svg.addEventListener("wheel", rewin, { passive: true });
    svg.addEventListener("dblclick", rewin);

    // and what was left behind rises again: a search the
    // reader wandered away from comes back with the view —
    // its query in the field, its scopes ticked, its walked
    // hit and its window — and the camera returns in one
    // step, landing exactly where it was left instead of
    // re-fitting and flying in. Only the x and Escape end a
    // search for good
    {
      const mem = litSearchMem.get(this._shownId);
      if (mem && mem.q) {
        qEl.value = mem.q;
        scopes.clear();
        mem.scopes.forEach(s => scopes.add(s));
        sBtn.textContent = scopeLabel();
        const wantHi = mem.hi;
        if (mem.cam) cam.set(mem.cam.k, mem.cam.px, mem.cam.py);
        // the remembered view lands as remembered: the
        // ghosting takes no slow fade while it rises — the
        // class comes off the moment the state is down
        svg.classList.add("lit-instant");
        restoring = true;
        runSearch().then(() => {
          restoring = false;
          svg.classList.remove("lit-instant");
          // a query typed over the rising one wins — the
          // memory does not drag the walk back
          if (qEl.value.trim() !== mem.q) return;
          if (wantHi >= 0 && wantHi < hits.length) {
            hi = wantHi;
            cnt.textContent = (hi + 1) + "/" + hits.length;
            showHit(false);
            saveMem();
          }
        });
      }
    }
  },

  /** The detail pane reads the whole node document. Only the
   *  leading title is redundant; section headings and everything
   *  after them remain part of the authored content. */
  _documentBody(node) {
    return (node.docText || "")
      .replace(/^#[^\n]*\n+/, "").trim();
  },
};
