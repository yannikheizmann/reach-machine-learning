// Workers do not inherit the page's import map. The caller supplies
// exact, content-versioned module URLs, so the worker runs the same
// solver and model as the page, never a stale cached implementation.
self.onmessage = async ({ data }) => {
  try {
    const [{ computeOrder }, { GraphModel }] = await Promise.all([
      import(data.orderURL), import(data.modelURL),
    ]);
    const order = computeOrder(new GraphModel(data.graph), data.options);
    self.postMessage({ order });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
