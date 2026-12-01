/**
 * stylepacks/classic — pack index.
 *
 * The ONE style pack shipped with the framework: a coherent set of
 * implementations for every kernel contract. Selecting modules
 * here (or swapping individual files) is the intended way to restyle
 * the webapp — the kernel and core model never change.
 */
import { DataSource } from "./datasource.js";
import { Theme } from "./theme.js";
import { Renderer } from "./renderer.js";
import { DetailPanel } from "./detail.js";
import { SearchWidget, TreeWidget, FocusWidget,
         GoalWidget, LegendWidget } from "./widgets.js";

export const classicPack = {
  DataSource,
  Renderer,
  DetailPanel,
  Theme,
  Widgets: [SearchWidget, TreeWidget, FocusWidget,
            GoalWidget, LegendWidget],
};
