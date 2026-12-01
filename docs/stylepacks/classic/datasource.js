/**
 * stylepacks/classic — DataSource: embedded / fetched GraphData.
 *
 * Prefers the crawler-embedded window.GRAPH_DATA (works from
 * file://), falls back to fetching data/graph.json (works when
 * served over http).
 */
export const DataSource = {
  meta: { name: "classic/embedded", kind: "DataSource" },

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
