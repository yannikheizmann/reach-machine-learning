/**
 * research-visualization — kernel registry.
 *
 * A typed service locator: one registered implementation per
 * interface kind (plus multiple Widgets). Selection happens in
 * config.js; the kernel resolves by kind, never by name, so a
 * style pack is fully swappable.
 */
import { assertContract, KINDS } from "./contracts.js";

export class Registry {
  constructor() {
    this._slots = {};   // kind -> module (single implementation)
    this._widgets = []; // Widget modules in registration order
  }

  register(kind, mod) {
    assertContract(kind, mod);
    if (kind === "Widget") {
      this._widgets.push(mod);
    } else {
      if (this._slots[kind])
        console.warn(`registry: replacing ${kind} ` +
          `"${this._slots[kind].meta.name}" -> "${mod.meta.name}"`);
      this._slots[kind] = mod;
    }
    return this;
  }

  resolve(kind) {
    const mod = this._slots[kind];
    if (!mod)
      throw new Error(`registry: no implementation registered for ` +
        `"${kind}" (kinds: ${Object.keys(KINDS).join(", ")})`);
    return mod;
  }

  widgets() { return this._widgets.slice(); }

  /** Register every export of a style-pack module index object:
   *  registerPack({DataSource: {...}, Renderer: {...}, ...}) */
  registerPack(pack) {
    for (const [kind, mod] of Object.entries(pack))
      this.register(kind, mod);
    return this;
  }
}
