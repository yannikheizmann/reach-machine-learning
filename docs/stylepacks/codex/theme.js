/**
 * stylepacks/codex — Theme: the default look of the radial view.
 * Pure data. All COLORS come from a swappable color profile
 * (profiles.js); this file only binds the profile to the view's
 * structure (box metrics, fan geometry, connector swing, labels).
 */
import { reachWeb } from "./profiles.js";

const PROFILE = reachWeb;        // <- swap the color profile here

function distinctFills(samples) {
  const reserved = new Set(samples.map(s => s.fill)), used = new Set();
  return samples.map(s => {
    let fill = s.fill;
    if (used.has(fill)) {
      // With large sets, 8-bit rounding can collapse nearby wave samples.
      // Nudge only a collision, never a distinct existing palette color.
      const rgb = [1, 3, 5].map(i => parseInt(fill.slice(i, i + 2), 16));
      const preferred = Math.sin(2 * Math.PI * s.th) >= 0 ? 1 : -1;
      outer: for (let step = 1; step <= 255; step++) for (const sign of [preferred, -preferred]) {
        const candidate = '#' + rgb.map(v => Math.max(0, Math.min(255, v + sign * step))
          .toString(16).padStart(2, '0')).join('');
        if (!reserved.has(candidate) && !used.has(candidate)) { fill = candidate; break outer; }
      }
    }
    used.add(fill);
    return { ...s, fill };
  });
}

/** One sampler for the canvas and the color inspector. Small graphs
 * retain exact ramp anchors where unique; repeated ramp samples get
 * the same light/dark wave that already distinguishes folded pairs. */
export function sampleFamilies(tokens, count) {
  const fold = count >= 8, mid = Math.floor(count / 2);
  const span = count > 2 ? count / (count - 2) : 1;
  const samples = Array.from({ length: count }, (_, rank) => {
    const th = (rank + .5) / count;
    const u = fold ? Math.max(0, Math.min(1,
      .5 + ((1 - Math.abs(1 - 2 * th)) - .5) * span))
      : rank === 0 ? 0 : rank === mid ? 1
      : rank < mid ? rank / (mid + 1) : 1 - (count - rank) / (mid + 1);
    return { u, th, fold };
  });
  if (fold) return distinctFills(samples.map(s => ({ ...s, wave: true, fill: tokens.familyColor(s.u, s.th) })));
  const counts = new Map();
  for (const s of samples) {
    s.fill = tokens.familyColor(s.u);
    counts.set(s.fill, (counts.get(s.fill) || 0) + 1);
  }
  return distinctFills(samples.map(s => {
    const wave = counts.get(s.fill) > 1;
    return { ...s, wave, fill: wave ? tokens.familyColor(s.u, s.th) : s.fill };
  }));
}

export const Theme = {
  meta: { name: "codex/" + PROFILE.name, kind: "Theme" },

  tokens() {
    // the node-name voice comes from the ONE shared token —
    // the same --node-face every pane-side node rectangle
    // speaks, so canvas and pane can never drift apart. The
    // hub alone keeps the reach face
    const cs = getComputedStyle(document.documentElement);
    const nodeFace = cs.getPropertyValue("--node-face").trim()
      || "'Latin Modern Roman', Georgia, serif";
    const nodeWeight =
      parseInt(cs.getPropertyValue("--node-weight").trim()) || 700;
    return {
      name: "codex-" + PROFILE.name,
      vars: PROFILE.vars,
      // color lookup for a node box, by kind
      kindColor: (kind) =>
        PROFILE.kind[kind] || PROFILE.kind.default,
      // the darker twin of any fill — same hue, same
      // saturation, less light, floored at .5 so pale fills
      // never collapse to mud. THE emphasis voice: the pane's
      // hover fills and the canvas's selection rim both speak
      // it, so a node means the same thing everywhere
      darker: (hex) => {
        const [r, g, b] = [1, 3, 5].map(i =>
          parseInt(hex.slice(i, i + 2), 16) / 255);
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b),
          d = mx - mn;
        let h = 0, s = 0, l = (mx + mn) / 2;
        if (d) {
          s = d / (1 - Math.abs(2 * l - 1));
          h = mx === r ? (g - b) / d + (g < b ? 6 : 0)
            : mx === g ? (b - r) / d + 2
            : (r - g) / d + 4;
          h /= 6;
        }
        l = Math.max(.5, l - .18);
        const a = s * Math.min(l, 1 - l);
        const ch = (nn) => {
          const k = (nn + h * 12) % 12;
          return Math.round(255 * (l - a
            * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
        };
        return "#" + [ch(0), ch(8), ch(4)]
          .map(v => v.toString(16).padStart(2, "0")).join("");
      },
      // the full visual of a node: fill/text from kind,
      // shape from kind, border + motion from status (bundles take
      // the most telling status of their contents)
      nodeStyle(model, id) {
        const n = model.get(id);
        const kc = PROFILE.kind[n.kind] || PROFILE.kind.default;
        return { kc,
          shape: PROFILE.shape[n.kind] || PROFILE.shape.default,
          stroke: kc.text };
      },
      profile: PROFILE,
      // the title color on a family fill: a darker hue of that
      // same color (each channel scaled toward black)
      familyText: (hex) => {
        const k = (PROFILE.family.textShade ?? .42);
        return "#" + [1, 3, 5].map(i =>
          Math.round(parseInt(hex.slice(i, i + 2), 16) * k)
            .toString(16).padStart(2, "0")).join("");
      },
      familySamples(count) { return sampleFamilies(this, count); },
      // u in [0,1] across the family ramp anchors (piecewise RGB);
      // th in [0,1) is the family's position on the circle. The
      // lightness wave lift*sin(2*pi*th) runs one full period
      // around it and closes on itself: opposite strands (which
      // the fold pairs on the same u) sit at opposite wave
      // phases -- same hue, different lightness, so every color
      // is unique while adjacency stays smooth. A helix through
      // color space: the only way off the doubled interval.
      familyColor: (u, th) => {
        const R = PROFILE.family.ramp;
        const hx = (c) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
        const seg = (R.length - 1) * Math.min(Math.max(u, 0), 1);
        const i = Math.min(Math.floor(seg), R.length - 2), k = seg - i;
        const rgb = hx(R[i])
          .map((v, j) => Math.round(v + (hx(R[i + 1])[j] - v) * k));
        if (th === undefined)
          return "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("");
        // rgb -> hsl
        const [r, g, b] = rgb.map(v => v / 255);
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
        let l = (mx + mn) / 2, h = 0, sat = 0;
        if (d) {
          sat = d / (1 - Math.abs(2 * l - 1));
          h = mx === r ? (g - b) / d + (g < b ? 6 : 0)
            : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
          h /= 6;
          l = Math.max(0, Math.min(1,
            l + (PROFILE.family.lift ?? .09) * Math.sin(2 * Math.PI * th)));
        }
        // hsl -> rgb
        const a = sat * Math.min(l, 1 - l);
        const ch = (n) => {
          const kk = (n + h * 12) % 12;
          return Math.max(0, Math.min(255, Math.round(255 * (l - a
            * Math.max(-1, Math.min(kk - 3, 9 - kk, 1))))));
        };
        return "#" + [ch(0), ch(8), ch(4)]
          .map(v => v.toString(16).padStart(2, "0")).join("");
      },
      hub: PROFILE.hub,
      chip: {                  // attribute satellites: small colored
        len: 20, thick: 9,     // chips, no text — the kind is read
        radius: 3,             // from the color (see the legend);
      },                       // the title shows on hover
      box: {
        radius: 4,             // corner rounding of "rect" boxes
        padX: 34, padY: 20,     // air between the text and the
                               // rectangle — generous, visible air;
                               // boxes grow and the ring rooms/
                               // loads follow (all measured)
        maxWidth: 240,          // px cap on a line: box length bound;
                               // the box always fits its measured text
        maxLines: 2,           // labels wrap; boxes point outward, so
        lineGap: 1.25,         //   lines stack across the thin side
      },
      // passed to the Orderer (see layouts/order.js DEFAULTS and
      // layouts/ORDERING.md); empty = the validated defaults
      order: {},
      // passed to the Layouter (see layouts/radial.js for the keys)
      radial: { leafAlign: "depth", leafSpacing: 6, innerRadius: 580,
        ringGap: 260, branchGap: 7.5, stagger: "auto", startAngle: 0,
        compact: true, badgeKinds: ["literature"] },
      // the boot framing: what the page opens on and what a
      // double click glides back to — the hub plus the first
      // ring. fitLayer: the deepest ring the frame is built
      // around; fitSlack: breathing room beyond it, in
      // fractions of ringGap. (No fixed view remains — the
      // camera is the reader's; every ring full strength)
      fixed: { fitLayer: 1, fitSlack: 0.62 },
      link: {
        color: PROFILE.link.color,   // neutral ink — attributes,
        //                              and anything without a family
        swing: 0.4,        // control-arm share of the span: small =
        //                  long straight ends, bend in the middle
        twist: 0.5,        // radians the trunks swirl out of the hub
        minSwing: 26,      // minimum sigmoid bend for short hops (px)
        width: 2.1, opacity: .75,   // family strands carry color now:
        //                           a touch more weight to show it
        crossWidth: 1.9, crossOpacity: .6,
        crossColor: PROFILE.link.crossColor,
        crossDash: "5 5",  // dashed marks the semantic edges: they
        //                   are statements, not structure — but they
        //                   must stay READABLE: strong enough ink to
        //                   trace, still clearly secondary to the tree
        crossPull: 0.35,   // how far cross-links bend to the center
      },
      label: {
        size: 15,         // deep rings
        mid: 17,          // ring 2
        branch: 22,       // ring 1 (families)
        branchWidth: 300,  // wider cap for family labels
        maxChars: 30,     // cap on chars per wrapped line = box length
        gap: 12,          // air between boxes along the ring
        rootSize: 30, rootWidth: 360,
        // one canvas voice: the node names speak --node-face,
        // the shared token; the hub alone speaks the reach face
        rootFont: "Abril Fatface", rootWeight: 400,
        branchFont: nodeFace, branchWeight: nodeWeight,
        deepFont: nodeFace, deepWeight: nodeWeight,
      },
      node: { typeColor: () => "#2A0000", typeColors: {},
        sizeByDepth: () => null },
      edge: { typeColor: () => PROFILE.link.color, typeColors: {} },
      status: { match: () => null },
    };
  },
};
