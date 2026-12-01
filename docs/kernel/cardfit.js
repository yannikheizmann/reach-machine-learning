/** The hover card's clamp, made honest by measurement.
 *
 * The CSS clamp cuts at five line-heights — arithmetic that
 * assumes every line box is exactly one line-height tall. Real
 * lines are not so polite: math paints below its box, a font's
 * own metrics can push a line box past its slot, engines stride
 * lines differently. The last visible line then arrives
 * half-cut — an ellipsis riding over clipped ink.
 *
 * So the card measures its own lines instead of trusting the
 * arithmetic: every painted box (text runs, images) is chained
 * into lines — a box joins the line being built while its top
 * sits within the ink already placed; the next line begins only
 * once a box clears that ink — and the clip is set just past the
 * last visible line's real bottom, never far enough down to
 * admit the next line's top. The CSS keeps the clamp's count
 * and its ellipsis; this height keeps the edge true.
 */
export function fitClamp(el, count = 5) {
  if (!el) return;
  const stride = parseFloat(getComputedStyle(el).lineHeight) || 16;
  // every painted box in the summary: text runs and images
  const boxes = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let tn; (tn = walk.nextNode()); ) {
    const rg = document.createRange();
    rg.selectNodeContents(tn);
    for (const r of rg.getClientRects())
      if (r.width > 0 && r.height > 0)
        boxes.push({ top: r.top, bottom: r.bottom });
  }
  for (const im of el.querySelectorAll("img")) {
    const r = im.getBoundingClientRect();
    if (r.width > 0 && r.height > 0)
      boxes.push({ top: r.top, bottom: r.bottom });
  }
  boxes.sort((a, b) => a.top - b.top);
  const lines = [];
  for (const r of boxes) {
    const L = lines[lines.length - 1];
    if (!L || r.top > L.bottom - 1) lines.push({ ...r });
    else if (r.bottom > L.bottom) L.bottom = r.bottom;
  }
  // nothing runs past the clamp's count: the CSS size holds
  if (lines.length <= count) { el.style.height = ""; return; }
  // the clip lands just past the last visible line's ink, and
  // never far enough down to admit the next line's top
  const top = el.getBoundingClientRect().top;
  const h = Math.min(lines[count - 1].bottom + 1.5,
                     lines[count].top - .5) - top;
  el.style.height = h >= stride ? h + "px" : "";
}
