/**
 * stylepacks/minimal — Theme: "minimal light".
 * A white plane. Nodes are black, text is white. No decoration;
 * color coding arrives only when the pack asks for it.
 */
export const Theme = {
  meta: { name: "minimal-light", kind: "Theme" },

  tokens() {
    return {
      name: "minimal-light",
      vars: {
        "--bg": "#ffffff",
        "--bg-panel": "#ffffff",
        "--bg-inset": "#f6f8fa",
        "--border": "#eaecef",
        "--fg": "#111111",
        "--fg-dim": "#6e7781",
        "--accent": "#111111",
        "--accent-2": "#444444",
        "--shadow": "0 6px 20px rgba(0,0,0,.10)",
        "--font": "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        "--mono": "ui-monospace, SFMono-Regular, Menlo, monospace",
      },
      node: {
        // one color: everything is black until the pack says otherwise
        typeColor: () => "#000000",
        typeColors: {},
        sizeByDepth: () => null, // nodes size to their labels
      },
      edge: {
        typeColor: () => "#c8ccd0",
        typeColors: {},
      },
      status: {
        match: () => null, // no status coloring in the minimal pack
      },
    };
  },
};
