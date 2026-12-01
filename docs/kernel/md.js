/** kernel/md — the app's one markdown voice. The pane's folds,
 *  the papers' abstracts, the hover cards' breaths: every
 *  research text is .md, and every surface renders it the way
 *  VS Code's preview would — marked for the structure (fat,
 *  italic, code, lists, tables, images), KaTeX for the math
 *  ($...$ inline, $$...$$ display), and nothing raw ever
 *  reaches a reader's eyes.
 *
 *  Inline mode is for the cards' hints: the block structures
 *  are meaningless in a clamped breath, so only the inline
 *  marks render — fat, italic, code, links, math — and
 *  display math settles down to inline so a card never breaks
 *  its clamp on a block.
 *
 *  No dependencies of its own: marked and katex arrive as
 *  vendor globals, and if either is missing the text degrades
 *  to escaped plain words — never markup, never broken. */

const escH = (s) => String(s).replace(/[&<>"]/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let markdownVendor = null, markdownParser = null;
function parser() {
  if (markdownVendor !== window.marked) {
    markdownVendor = window.marked;
    markdownParser = typeof markdownVendor.Marked === "function"
      ? new markdownVendor.Marked({ tokenizer: {
          // A single tilde is ordinary prose (~2000 regions, ~50 s),
          // not an opening/closing strike spanning the whole sentence.
          // Returning false delegates explicit ~~...~~ to Marked.
          del(src) { if (src.startsWith("~~")) return false; },
        } }) : markdownVendor;
  }
  return markdownParser;
}

// The same expressions recur across summaries, hover cards and search.
// KaTeX is deterministic for these fixed options; retain a bounded LRU
// of its exact HTML, independently for inline and display math.
const mathHTML = new Map();
let mathRenderer = null;
function renderMath(tex, displayMode) {
  const render = window.katex.renderToString;
  if (mathRenderer !== render) { mathHTML.clear(); mathRenderer = render; }
  const key = JSON.stringify([tex, displayMode]);
  if (mathHTML.has(key)) {
    const html = mathHTML.get(key);
    mathHTML.delete(key); mathHTML.set(key, html);
    return html;
  }
  const html = render.call(window.katex, tex, { displayMode, throwOnError: false });
  mathHTML.set(key, html);
  if (mathHTML.size > 512) mathHTML.delete(mathHTML.keys().next().value);
  return html;
}

/** Pull the math and the code out of the source: fenced code
 *  and code spans first (a `$` inside backticks is money, not
 *  math), then the math delimiters on what remains. Code comes
 *  back before marked parses (it must render the code); math
 *  rides through as a placeholder and becomes KaTeX after. */
function _extract(src) {
  const code = [];
  const math = [];
  let text = src.replace(
    /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`+[^`\n]*?`+/g,
    (m) => `%%C${code.push(m) - 1}%%`);
  const take = (tex, display) => {
    const t = tex.trim();
    if (!t) return " ";
    return `%%M${math.push({ tex: t, display }) - 1}%%`;
  };
  text = text
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => take(t, true))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => take(t, true))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => take(t, false))
    .replace(/\$([^\s$][^$\n]*?)\$/g, (_, t) => take(t, false));
  text = text.replace(/%%C(\d+)%%/g,
    (_, i) => code[+i]);
  return { text, math };
}

/** The inline face's block pass: inline mode speaks in clamped
 *  breaths, where block structure has no meaning — so the
 *  markers fall away and the words remain. Headings lose
 *  their #'s, lists their bullets, quotes their >, rules
 *  their lines; fences and table chrome open to content */
function _inlinePlain(s) {
  return s.split(/\n/).map((ln) => {
    if (/^\s*([-*_])\s*(?:\1\s*){2,}$/.test(ln)) return "";
    if (/^\s*\|?\s*:?-{2,}[\s:|-]*\|?\s*$/.test(ln)) return "";
    let t = ln
      .replace(/^\s*#{1,6}\s+/, "")
      .replace(/^\s*>\s?/, "")
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "");
    if (/^\s*\|/.test(t))
      t = t.replace(/^\s*\|/, "").replace(/\|\s*$/, "");
    return t;
  }).join("\n").replace(/```|~~~/g, "");
}

/** Render markdown to HTML. opts.inline: only the inline marks
 *  (cards' hints); opts.mode passthrough none — keep it two. */
export function md(src, opts) {
  const inline = !!(opts && opts.inline);
  if (src == null || src === "") return "";
  const s = String(src);
  if (!window.marked) return inline ? escH(s) : `<p>${escH(s)}</p>`;
  const { text, math } = _extract(s);
  let body = inline ? _inlinePlain(text) : text;
  const markdown = parser();
  let html = inline ? markdown.parseInline(body) : markdown.parse(body);
  if (math.length)
    html = html.replace(/%%M(\d+)%%/g, (m, i) => {
      const mm = math[+i];
      if (!window.katex) return escH(mm.tex);
      try {
        return renderMath(mm.tex,
          // a card's breath never carries a block: display
          // math settles to inline under the inline mode
          mm.display && !inline);
      } catch (e) { return escH(mm.tex); }
    });
  return html;
}

/** The same voice in plain text — for the surfaces that read
 *  text AS TEXT: search indexes and match windows slice
 *  sentences a reader reads, not the syntax that shaped them.
 *  One face of the one rendering: the marks render, then fall
 *  away, and the words remain */
export function mdText(src) {
  if (src == null || src === "") return "";
  const d = document.createElement("div");
  d.innerHTML = md(src, { inline: true });
  return (d.textContent || "").replace(/\s+/g, " ").trim();
}
