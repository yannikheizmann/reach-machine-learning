/**
 * stylepacks/minimal — pack index.
 *
 * The light, minimal implementation of the kernel contracts:
 * a white plane; black nodes with white text; no widgets yet —
 * features join the pack one at a time as the project grows.
 */
import { DataSource } from "./datasource.js";
import { Theme } from "./theme.js";
import { Renderer } from "./renderer.js";
import { DetailPanel } from "./detail.js";

export const minimalPack = {
  DataSource,
  Renderer,
  DetailPanel,
  Theme,
  Widgets: [],
};
