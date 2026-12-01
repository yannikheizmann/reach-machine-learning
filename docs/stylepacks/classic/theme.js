/**
 * stylepacks/classic — Theme: "classic dark".
 *
 * Pure data. Renders nothing. Provides CSS variables (applied by
 * the kernel to :root) and token maps consumed by the renderer,
 * the detail panel, and widgets. Adding a theme = adding a file
 * like this one + selecting it in config.js.
 */

const EDGE_COLORS = {
  contains: "#30363d",
  informs: "#7ee787",
  answers: "#3fb950",
  asks: "#ff7b72",
  amends: "#ffa657",
  contradicts: "#f85149",
  supersedes: "#f0883e",
  reuses: "#a5d6ff",
  limits: "#f85149",
  follows: "#8b949e",
  "same-family": "#79c0ff",
};

export const Theme = {
  meta: { name: "classic-dark", kind: "Theme" },

  tokens() {
    return {
      name: "classic-dark",
      vars: {
        "--bg": "#0d1117",
        "--bg-panel": "#161b22",
        "--bg-inset": "#21262d",
        "--border": "#30363d",
        "--fg": "#e6edf3",
        "--fg-dim": "#8b949e",
        "--accent": "#58a6ff",
        "--accent-2": "#d2a8ff",
        "--shadow": "0 8px 24px rgba(0,0,0,.45)",
        "--font":
          "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        "--mono":
          "ui-monospace, SFMono-Regular, Menlo, monospace",
      },
      node: {
        typeColor: () => "#8b949e",
        typeColors: {},
        sizeByDepth: (d) => Math.max(14, 40 - 6 * d),
      },
      edge: {
        typeColor: (t) =>
          EDGE_COLORS[t] || "#484f58",
        typeColors: EDGE_COLORS,
      },
    };
  },
};
