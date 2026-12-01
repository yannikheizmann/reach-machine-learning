/**
 * stylepacks/codex/profiles — color profiles.
 *
 * A profile is PURE DATA and fixes every color of the view: the
 * canvas vars, the hub (center), one entry per node kind, and the
 * link colors. Swapping the whole look of the visualization means
 * selecting a different profile in theme.js — one line, no renderer
 * changes. Add a new profile by adding an object here.
 *
 * reachWeb — the palette of the reach website (website/styles.css):
 *   ink #2A0000, cream #FFEAA5, cream-text #FFF7E0, rose #DA8C8C,
 *   mint #CAE9CA, mint-deep #2E6B46, mauve #B9A9A9, ink-3 #A39090;
 *   direction blue added for the graph view.
 */
export const reachWeb = {
  name: "reach-web",
  vars: {                       // page-level CSS variables
    "--bg": "#FFFFFF",          // paper
    "--bg-panel": "#FFFFFF",
    "--bg-inset": "#FFF7E0",    // cream-text, as an inset tint
    "--border": "#2A0000",      // ink rules, as on the website
    "--border-soft": "rgba(42, 0, 0, 0.16)",
    "--fg": "#2A0000",          // ink
    "--fg-2": "#6F5252",        // ink-2
    "--fg-dim": "#A39090",      // ink-3
    "--accent": "#2A0000",
    "--accent-2": "#6F5252",
    "--cream": "#FFEAA5",
    "--rose": "#DA8C8C",        // the reach accent (website --rose)
    "--signal": "#E5482D",      // the signal red (brand accent)
    "--shadow": "0 6px 20px rgba(42, 0, 0, .12)",
    "--shadow-side": "6px 0 24px rgba(42, 0, 0, .10)",
    "--shadow-side-l": "-6px 0 24px rgba(42, 0, 0, .10)",
    "--font": "Archivo, 'Helvetica Neue', Helvetica, Arial, sans-serif",
    "--ui": "-apple-system, BlinkMacSystemFont, 'Segoe UI', " +
            "Roboto, 'Helvetica Neue', Arial, sans-serif",
    "--fat": "'Abril Fatface', 'Bodoni 72', Georgia, serif",
    "--lmr": "'Latin Modern Roman', 'Bodoni 72', Georgia, serif",
    // THE node-name voice: every rectangle that IS a node —
    // the canvas rings, the connections fold, the literature
    // graph with its center chip and its cards — speaks this
    // face at this weight. One token, one change; every
    // surface follows, and the canvas can never drift from
    // the pane
    "--node-face": "'Latin Modern Roman', 'Bodoni 72', Georgia, serif",
    "--node-weight": "700",
    "--mono": "'DM Mono', ui-monospace, 'SF Mono', Menlo, monospace",
  },
  hub: {                        // the root: a bare stack — no disc.
                                // the reach mark centered ABOVE the
                                // goal text, edges start at the
                                // stack's extent + edgeGap
    text: "#2A0000",            // goal text in ink
    mark: "#2A0000",            // small dark red reach logo
    markR: 26,                  // logo radius in px (above the title)
    edgeGap: 10,                // margin the edges keep from the text
  },

  // research strands: the families' color voice — the defined
  // interval, pink -> lavender -> periwinkle -> teal, covered in
  // full at any family count: with enough strands the ramp is
  // FOLDED over the circle (adjacent strands color-close, the
  // lightness wave keeps mirrored pairs unique); with few
  // strands the interval walks the diametric way instead — end
  // strands opposite each other on the circle, each side
  // filling the middle toward the end it sits heuristically
  // nearer (see renderer's famTint)
  family: {
    ramp: ["#F2A9BC", "#CFA9EA", "#A9B4F0", "#93DED2"],
    textShade: .42,      // text = darker hue of the family fill
    lift: .09,           // lightness wave: opposite strands share a
                         // hue but not a lightness -> every color
                         // unique (a helix through color space)
  },

  // ---- the visual grammar: every channel carries one meaning ----
  // FILL = kind: what a node is
  kind: {
    direction:          { fill: "#A9C4E5", text: "#1F3B63", label: "research" },
    literature:         { fill: "#2E6B46", text: "#FFF7E0", label: "literature" },
    default:            { fill: "#A39090", text: "#2A0000", label: "other" },
  },
  // SHAPE = kind: rect (soft corners), circle
  shape: {
    direction: "rect", literature: "circle", default: "rect",
  },
  link: {
    color: "rgba(42, 0, 0, 0.28)",      // tree connectors
    crossColor: "rgba(42, 0, 0, 0.32)",
  },
};
