/** Actual boot stages, never a timer-based percentage. The static shell
 * is already showing the initial indicator while scripts/data download. */
export const Loading = {
  stage(message, completed) {
    const status = document.getElementById("reach-load-status");
    const meter = document.getElementById("reach-load-meter");
    if (status) status.textContent = message;
    if (meter && completed > 0) {
      meter.setAttribute("aria-valuenow", completed);
      meter.firstElementChild.style.width = `${completed * 20}%`;
    }
  },

  // Let the indicator paint BEFORE the next synchronous stage. The
  // fallback also permits a background-tab load to finish without rAF.
  paint() {
    return new Promise(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 100);
      requestAnimationFrame(() => setTimeout(done, 0));
    });
  },

  async ready() {
    this.stage("Ready", 5);
    await this.paint();
    const main = document.getElementById("app-main");
    main?.removeAttribute("inert");
    main?.setAttribute("aria-busy", "false");
    document.documentElement.classList.remove("reach-loading");
    document.getElementById("reach-loading")?.remove();
  },

  fail(error) {
    this.stage("Unable to load this graph", 0);
    const meter = document.getElementById("reach-load-meter");
    const detail = document.getElementById("reach-load-error");
    const retry = document.getElementById("reach-load-retry");
    if (meter) meter.hidden = true;
    if (detail) { detail.hidden = false; detail.textContent = String(error?.message || error); }
    if (retry) retry.hidden = false;
  },
};
