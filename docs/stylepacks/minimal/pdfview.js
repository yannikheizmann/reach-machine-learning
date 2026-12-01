/**
 * stylepacks/minimal — PdfView: the in-app paper reader. The
 * pdf renders page by page to canvases (PDF.js), the bar carries
 * zoom in/out and a text search that highlights every
 * occurrence and walks hit to hit. Documents are shared per
 * url, so re-opening a paper is instant.
 */

// ---- documents and their texts are shared per url, across
// every view and every search: parse once, read forever ----
const docs = new Map();    // url -> loading promise
const texts = new Map();   // url -> { pages: [text per page] }

function getDoc(u) {
  const lib = window.pdfjsLib;
  if (!docs.has(u)) docs.set(u, lib.getDocument(u).promise);
  return docs.get(u);
}

/** a pdf's full text, page by page — the bundle search reads
 *  through it without mounting a view */
export async function pdfTextOf(u) {
  if (texts.has(u)) return texts.get(u);
  const t = (async () => {
    try {
      const doc = await getDoc(u);
      const pages = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        let out = "";
        for (const it of tc.items) if (it.str) out += it.str + " ";
        pages.push(out);
      }
      return { pages };
    } catch {
      return { pages: [] };
    }
  })();
  texts.set(u, t);
  return t;
}

export function createPdfView(el) {
  const lib = window.pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";

  el.classList.add("pdfview");
  el.innerHTML =
    `<div class="pdfview-bar">` +
    `<div class="pdfview-zoom">` +
    `<button class="pdf-btn pz-out">−</button>` +
    `<span class="pz-val">100%</span>` +
    `<button class="pdf-btn pz-in">+</button>` +
    `</div>` +
    `<div class="pdfview-find">` +
    `<button class="pdf-btn pf-prev">‹</button>` +
    `<span class="pf-count"></span>` +
    `<button class="pdf-btn pf-next">›</button>` +
    `<input class="pf-q" placeholder="search in pdf"` +
    ` spellcheck="false" />` +
    `</div>` +
    `</div>` +
    `<div class="pdfview-pages"></div>`;

  const cont = el.querySelector(".pdfview-pages");
  const val = el.querySelector(".pz-val");
  const count = el.querySelector(".pf-count");
  const input = el.querySelector(".pf-q");

  // the container itself: the panel reports fold visibility via
  // show() — a clipped-away viewer renders nothing until told
  let visible = null;   // unknown until the panel says
  const ro = new ResizeObserver(() => renderVisible());
  ro.observe(cont);

  let doc = null, url = null, token = 0;
  let scale = 1;
  let pages = [];          // { i, div, canvas, tl, tlBuilt, rendered, ... }
  let textIndex = null;    // per page: { text, items }
  let matches = [], mi = -1;
  let curPage = -1;       // the page carrying the red mark
  let io = null;

  const esc = (s) => s.replace(/&/g, "&amp;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // ---- documents are shared per url (the module-level cache
  // above): re-opening a paper is instant and the worker does
  // the parsing once ----

  async function load(u) {
    const t = ++token;
    url = u;
    cont.innerHTML = "";
    pages = []; textIndex = null; matches = []; mi = -1;
    count.textContent = ""; input.value = "";
    doc = await getDoc(u);
    if (t !== token) return;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      if (t !== token) return;
      const vp = page.getViewport({ scale: 1 });
      const div = document.createElement("div");
      div.className = "pdfview-pg";
      div.dataset.i = i;
      div.innerHTML = `<canvas></canvas>`;
      div.style.width = vp.width * scale + "px";
      div.style.height = vp.height * scale + "px";
      cont.appendChild(div);
      pages.push({ i, div, canvas: div.querySelector("canvas"),
                   tl: null, tlBuilt: false, rendered: false,
                   baseW: vp.width, baseH: vp.height, dirty: true });
    }
    if (io) io.disconnect();
    io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting && visible)
        renderPage(+e.target.dataset.i);
    }), { root: cont, rootMargin: "600px" });
    pages.forEach(p => io.observe(p.div));
    renderVisible();
  }

  function renderPage(i) {
    const p = pages[i - 1];
    if (!p || !p.dirty) return;
    p.dirty = false;
    const t = token;
    doc.getPage(i).then(page => {
      if (t !== token) return;     // a new load superseded
      // a pinch fires zooms faster than pages render: the
      // render still in flight is cancelled before the canvas
      // is touched — two renders sharing one canvas tear the
      // page, its y-flip included, bitmaps come out upside
      // down and half drawn
      if (p.task) { try { p.task.cancel(); } catch (e) {} }
      const vp = page.getViewport({ scale });
      const dpr = window.devicePixelRatio || 1;
      p.canvas.width = vp.width * dpr;
      p.canvas.height = vp.height * dpr;
      p.canvas.style.width = vp.width + "px";
      p.canvas.style.height = vp.height + "px";
      const ctx = p.canvas.getContext("2d");
      ctx.scale(dpr, dpr);
      p.task = page.render({ canvasContext: ctx, viewport: vp });
      p.task.promise.then(() => {
        p.task = null;
        p.rendered = true;
        if (matches.length) {
          ensureTl(i - 1);
          applyHl(i - 1);
        }
      }).catch(() => {});
    }).catch(() => {});
  }

  function renderVisible() {
    // render nothing until the panel confirms the view is shown
    if (!visible || !cont.clientHeight) return;
    const cr = cont.getBoundingClientRect();
    pages.forEach(p => {
      const r = p.div.getBoundingClientRect();
      if (r.bottom > cr.top - 600 && r.top < cr.bottom + 600)
        renderPage(p.i);
    });
  }

  // ---- zoom ----------------------------------------------------
  function setScale(s) {
    s = Math.max(0.4, Math.min(4, s));
    const frac = cont.scrollHeight > 0
      ? cont.scrollTop / cont.scrollHeight : 0;
    scale = s;
    val.textContent = Math.round(s * 100) + "%";
    pages.forEach(p => {
      p.dirty = true;
      p.rendered = false;
      p.div.style.width = p.baseW * scale + "px";
      p.div.style.height = p.baseH * scale + "px";
      // the old bitmap stretches to fill while the page
      // re-renders — no blank flash mid-pinch — and the text
      // layer is never torn down: built once at pdf scale, it
      // rides one uniform transform, so the marks track the
      // zoom live instead of drifting back in later
      p.canvas.style.width = p.baseW * scale + "px";
      p.canvas.style.height = p.baseH * scale + "px";
      if (p.tl) p.tl.style.transform = "scale(" + scale + ")";
    });
    renderVisible();
    cont.scrollTop = frac * cont.scrollHeight;
  }
  el.querySelector(".pz-out").addEventListener("click", () =>
    setScale(scale / 1.25));
  el.querySelector(".pz-in").addEventListener("click", () =>
    setScale(scale * 1.25));
  // the same camera the lit graph speaks: a pinch (ctrl+wheel
  // on the trackpad, Safari's gesture stream) over the pages
  // zooms around the pointer — the point beneath it stays
  // put, the same exponential per notch, the same 4x ceiling.
  // A plain wheel keeps scrolling the document
  const zoomAt = (cx, cy, mult) => {
    const ns = Math.max(.4, Math.min(4, scale * mult));
    if (ns === scale) return;
    const r = cont.getBoundingClientRect();
    const fx = cx - r.left, fy = cy - r.top;
    const ox = fx + cont.scrollLeft, oy = fy + cont.scrollTop;
    const old = scale;
    setScale(ns);
    cont.scrollLeft = ox * (ns / old) - fx;
    cont.scrollTop = oy * (ns / old) - fy;
  };
  cont.addEventListener("wheel", (ev) => {
    if (!ev.ctrlKey || !pages.length) return;
    ev.preventDefault();
    zoomAt(ev.clientX, ev.clientY, Math.exp(-ev.deltaY * .01));
  }, { passive: false });
  // Safari's trackpad pinch speaks gesture events, never
  // ctrl+wheel — the same ratios, its page zoom kept out
  {
    let gs = 1;
    cont.addEventListener("gesturestart", (ev) => {
      if (!pages.length) return;
      ev.preventDefault(); gs = ev.scale;
    });
    cont.addEventListener("gesturechange", (ev) => {
      if (!pages.length) return;
      ev.preventDefault();
      zoomAt(ev.clientX, ev.clientY, ev.scale / (gs || ev.scale || 1));
      gs = ev.scale;
    });
  }

  // ---- search -------------------------------------------------
  async function ensureIndex() {
    if (textIndex) return;
    textIndex = [];
    for (const p of pages) {
      const page = await doc.getPage(p.i);
      const tc = await page.getTextContent();
      let text = "", items = [];
      for (const it of tc.items) {
        if (!it.str) continue;
        items.push({ str: it.str, start: text.length,
                     x: it.transform[4], y: it.transform[5],
                     w: it.width, h: it.height });
        text += it.str + " ";
      }
      textIndex.push({ text, items });
    }
  }

  // ---- the highlight: a real text layer ---------------------
  // Each pdf text run becomes an invisible positioned span holding
  // the actual glyphs; every run is stretched to its true pdf
  // width. A match is wrapped in an inline element inside its
  // run — so the colour sits precisely behind the found words,
  // with the text showing through, not a rect painted over them.
  // The layer is built once at pdf-unit scale; zooms never touch
  // it again beyond the one uniform scale() on the layer itself,
  // so marks and glyphs can never fall out of step
  function ensureTl(pi) {
    const p = pages[pi];
    if (!p || p.tlBuilt || !textIndex) return;
    p.tlBuilt = true;
    const pg = textIndex[pi];
    const tl = document.createElement("div");
    tl.className = "pdfview-tl";
    tl.style.transformOrigin = "0 0";
    // the layer's box is one pdf page at unit scale — the zoom's
    // transform scales it to the page div, so the clip below 100%
    // is always the page itself, never a shrinking window into it
    tl.style.width = p.baseW + "px";
    tl.style.height = p.baseH + "px";
    tl.style.transform = "scale(" + scale + ")";
    p.tl = tl;
    const frag = document.createDocumentFragment();
    pg.items.forEach((it) => {
      const s = document.createElement("span");
      s.textContent = it.str;
      const fs = it.h;             // pdf units: the transform scales
      s.style.left = it.x + "px";
      s.style.top = (p.baseH - it.y - fs * .8) + "px";
      s.style.fontSize = fs + "px";
      frag.appendChild(s);
    });
    tl.appendChild(frag);
    p.div.appendChild(tl);
    // one reflow, then stretch each run to its true pdf width
    // — a ratio that no zoom can change, both sides scale alike
    pg.items.forEach((it, j) => {
      const s = tl.children[j];
      const m = s.getBoundingClientRect().width / scale;
      if (it.w > 0 && m > 0)
        s.style.transform = "scaleX(" + (it.w / m) + ")";
    });
  }

  // wrap the matches of one page into its runs
  function applyHl(pi) {
    const p = pages[pi];
    if (!p || !p.tlBuilt) return;
    const pg = textIndex[pi];
    const per = [];                // per item: [[from, to, cur, m]]
    matches.forEach((m, k) => {
      if (m.page !== pi) return;
      for (let j = 0; j < pg.items.length; j++) {
        const it = pg.items[j];
        const s = Math.max(m.start, it.start);
        const e = Math.min(m.end, it.start + it.str.length);
        if (e <= s) continue;
        (per[j] || (per[j] = [])).push([s - it.start, e - it.start,
                                        k === mi, k]);
      }
    });
    pg.items.forEach((it, j) => {
      const span = p.tl.children[j];
      const rs = per[j];
      if (!rs || !rs.length) { span.textContent = it.str; return; }
      rs.sort((a, b) => a[0] - b[0]);
      let html = "", at = 0;
      for (const [s, e, cur, k] of rs) {
        html += esc(it.str.slice(at, s)) +
          `<i class="hl${cur ? " cur" : ""}" data-m="${k}">` +
          esc(it.str.slice(s, e)) + "</i>";
        at = e;
      }
      span.innerHTML = html + esc(it.str.slice(at));
    });
  }

  // re-apply the wraps wherever a layer exists; matched pages
  // that are still blank get their layer when they render
  function applyHlAll() {
    pages.forEach((p, pi) => {
      if (!p.rendered) return;
      if (matches.some(m => m.page === pi)) {
        ensureTl(pi);
        applyHl(pi);
      } else if (p.tlBuilt) applyHl(pi);
    });
  }

  function gotoMatch(scroll = true) {
    if (mi < 0 || mi >= matches.length) return;
    const m = matches[mi];
    const p = pages[m.page];
    // re-wrap the page every time: the red mark must follow the
    // walk even within one page
    ensureTl(m.page);
    applyHl(m.page);
    // and lift it from the page we are leaving
    if (curPage >= 0 && curPage !== m.page &&
        pages[curPage].tlBuilt) applyHl(curPage);
    curPage = m.page;
    const cur = p.tl && p.tl.querySelector(".hl.cur");
    if (cur) {
      if (scroll) cur.scrollIntoView({ block: "center" });
      cur.classList.add("pulse");
      setTimeout(() => cur.classList.remove("pulse"), 900);
    }
  }

  let searchTimer = null;
  function doSearch() {
    const q = input.value.trim();
    clearTimeout(searchTimer);
    if (!q) {
      matches = []; mi = -1; curPage = -1; count.textContent = "";
      pages.forEach((p, pi) => { if (p.tlBuilt) applyHl(pi); });
      return;
    }
    searchTimer = setTimeout(async () => {
      await ensureIndex();
      const needle = q.toLowerCase();
      matches = [];
      textIndex.forEach((pg, pi) => {
        const hay = pg.text.toLowerCase();
        let at = hay.indexOf(needle);
        while (at >= 0) {
          matches.push({ page: pi, start: at, end: at + needle.length });
          at = hay.indexOf(needle, at + 1);
        }
      });
      mi = matches.length ? 0 : -1;
      curPage = -1;
      count.textContent = matches.length
        ? (mi + 1) + "/" + matches.length : "0";
      applyHlAll();
      if (mi >= 0) gotoMatch();
    }, 250);
  }

  input.addEventListener("input", doSearch);
  input.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" || !matches.length) return;
    ev.preventDefault();
    mi = ev.shiftKey
      ? (mi - 1 + matches.length) % matches.length
      : (mi + 1) % matches.length;
    count.textContent = (mi + 1) + "/" + matches.length;
    gotoMatch();
  });
  el.querySelector(".pf-prev").addEventListener("click", () => {
    input.dispatchEvent(new KeyboardEvent("keydown",
      { key: "Enter", shiftKey: true }));
  });
  el.querySelector(".pf-next").addEventListener("click", () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  });
  // a found word can be clicked where it lies: the yellow
  // becomes the red current one, and the counter above jumps
  // to that hit's index — no reeling scroll, the reader is
  // already looking at it
  cont.addEventListener("click", (ev) => {
    const hl = ev.target.closest("i.hl");
    if (!hl) return;
    const k = +hl.dataset.m;
    if (!(k >= 0) || k >= matches.length || k === mi) return;
    mi = k;
    count.textContent = (mi + 1) + "/" + matches.length;
    gotoMatch(false);
  });

  return {
    load, el,
    show(v) {
      visible = v;
      if (v) renderVisible();
    },
    destroy() {
      token++;
      if (io) io.disconnect();
      ro.disconnect();
    },
  };
}
