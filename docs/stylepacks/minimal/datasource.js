/**
 * stylepacks/minimal — DataSource: embedded / fetched GraphData.
 * Same contract as classic; kept per-pack so packs stay swappable
 * and self-contained.
 */
export const DataSource = {
  meta: { name: "minimal/embedded", kind: "DataSource" },

  async load() {
    if (typeof window !== "undefined" && window.GRAPH_DATA)
      return window.GRAPH_DATA;
    const res = await fetch("data/graph.json");
    if (!res.ok)
      throw new Error(
        "No graph data found. Run:  python3 crawler.py <project> " +
        "-o <this webapp dir>  (see README)");
    return res.json();
  },
};
