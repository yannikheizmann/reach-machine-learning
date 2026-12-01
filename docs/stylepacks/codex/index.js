/**
 * stylepacks/codex — pack index.
 *
 * The radial view: root in the center, the tree fanned out around it
 * with swung connectors. Shape (Layouter), drawing (Renderer) and
 * look (Theme) are three separate modules; replace any one of them
 * in config.js without touching the others.
 */
import { DataSource } from "../minimal/datasource.js";
import { DetailPanel } from "../minimal/detail.js";
import { Layouter } from "../../layouts/radial.js";
import { Orderer } from "../../layouts/order.js";
import { Theme } from "./theme.js";
import { Renderer } from "./renderer.js";
import { Legend } from "./legend.js";
import { TreeWidget, GraphTabsWidget } from "../classic/widgets.js";

export const codexPack = {
  DataSource,
  Renderer,
  Layouter,
  Orderer,
  DetailPanel,
  Theme,
  // the legend is parked for now — the explorer owns the rail,
  // filling it and scrolling; it returns with one word. The
  // graph tabs stand ABOVE the tree — the rail's strip of
  // open worlds, the tree filling the column beneath them
  Widgets: [GraphTabsWidget, TreeWidget, /* Legend */],
};
