/**
 * research-visualization — node-kind registry (presentation side).
 *
 * The crawler assigns every node a structural `kind` (root,
 * direction, literature, …) from the same registration pattern.
 * Here each kind declares how it may be PRESENTED: display label
 * and any visual hints. Style packs read this registry for
 * coloring, filtering, and views — so a new kind becomes styleable
 * by registering it, with nothing hard-coded per project.
 *
 * `color: null` means "no hint yet — use the pack's default".
 * (The minimal pack currently renders everything black.)
 */
export class KindRegistry {
  constructor() { this._m = new Map(); }

  register(meta) {
    if (!meta || typeof meta.name !== "string")
      throw new Error("kinds: register() needs a name");
    this._m.set(meta.name, { color: null, shape: null, ...meta });
    return this;
  }

  get(name) { return this._m.get(name) || null; }

  all() { return [...this._m.values()]; }
}

export const kinds = new KindRegistry()
  .register({ name: "root", label: "Root", color: "#111111",
              description: "The research question everything traces back to." })
  .register({ name: "direction", label: "Direction", color: "#2563eb",
              description: "A research direction / subproblem." })
  .register({ name: "literature", label: "Literature", color: "#9333ea",
              description: "Background literature: one node per work." });
