/** Quadratic Bezier helpers for viewport-only rendering. The curve and
 * its dash phase stay in graph coordinates; the camera never changes
 * the underlying graph or the shape of a connection. */
export function quadraticPoint(p, t) {
  const u = 1 - t;
  return [u * u * p[0] + 2 * u * t * p[2] + t * t * p[4],
    u * u * p[1] + 2 * u * t * p[3] + t * t * p[5]];
}

export function quadraticSlice(p, lo, hi) {
  const a = quadraticPoint(p, lo), b = quadraticPoint(p, hi), dt = hi - lo;
  return [a[0], a[1],
    a[0] + dt * ((1 - lo) * (p[2] - p[0]) + lo * (p[4] - p[2])),
    a[1] + dt * ((1 - lo) * (p[3] - p[1]) + lo * (p[5] - p[3])),
    b[0], b[1]];
}

/** Exact arc length from 0 to t: integral of |2(v + tw)|. */
export function quadraticLength(p, t) {
  const vx = p[2] - p[0], vy = p[3] - p[1];
  const wx = p[0] - 2 * p[2] + p[4], wy = p[1] - 2 * p[3] + p[5];
  const a = wx * wx + wy * wy, c = vx * vx + vy * vy;
  if (a < 1e-20) return 2 * Math.sqrt(c) * t;
  if (a < c * 1e-10) {
    // Avoid subtracting two enormous, almost equal primitive values
    // for a nearly straight curve. Here Simpson's error is below
    // floating-point precision because |w|/|v| is less than 1e-5.
    return t / 3 * (Math.hypot(vx, vy) +
      4 * Math.hypot(vx + wx * t / 2, vy + wy * t / 2) +
      Math.hypot(vx + wx * t, vy + wy * t));
  }
  const vdotw = vx * wx + vy * wy, z0 = vdotw / a;
  // Cross product form avoids catastrophic cancellation for nearly
  // straight curves: c - (v.w)^2/a is the same nonnegative quantity.
  const cross = vx * wy - vy * wx, h = cross * cross / a;
  const root = Math.sqrt(a);
  const primitive = z => {
    if (h < 1e-20) return root * z * Math.abs(z);
    return z * Math.sqrt(a * z * z + h) + h / root * Math.asinh(root * z / Math.sqrt(h));
  };
  return Math.max(0, primitive(z0 + t) - primitive(z0));
}

/** Parameter intervals inside a screen rectangle. A curve can leave
 * and re-enter the viewport even when BOTH ends are onscreen; retaining
 * the span between them would still tessellate thousands of offscreen
 * dashes. Split those pieces, rather than just clipping a bounding box. */
export function quadraticViewport(p, view, width, height, margin = 160) {
  const c = Math.cos(view.r || 0), s = Math.sin(view.r || 0), k = view.k;
  const q = [];
  for (let i = 0; i < 6; i += 2) {
    q.push(view.x + k * (c * p[i] - s * p[i + 1]),
      view.y + k * (s * p[i] + c * p[i + 1]));
  }
  const cuts = [0, 1];
  const roots = (axis, edge) => {
    const a = q[axis] - 2 * q[axis + 2] + q[axis + 4];
    const b = 2 * (q[axis + 2] - q[axis]), cc = q[axis] - edge;
    const take = t => { if (t > 0 && t < 1) cuts.push(t); };
    if (Math.abs(a) < 1e-10) { if (b) take(-cc / b); return; }
    const d = b * b - 4 * a * cc;
    if (d < 0) return;
    const v = -.5 * (b + (b < 0 ? -1 : 1) * Math.sqrt(d));
    if (v) { take(v / a); take(cc / v); }
    else take(-b / (2 * a));
  };
  roots(0, -margin); roots(0, width + margin);
  roots(1, -margin); roots(1, height + margin);
  cuts.sort((a, b) => a - b);
  const result = [];
  for (let i = 1; i < cuts.length; i++) {
    const lo = cuts[i - 1], hi = cuts[i];
    if (hi - lo < 1e-12) continue;
    const [x, y] = quadraticPoint(q, (lo + hi) / 2);
    if (x < -margin || x > width + margin || y < -margin || y > height + margin) continue;
    const last = result[result.length - 1];
    if (last && Math.abs(last[1] - lo) < 1e-10) last[1] = hi;
    else result.push([lo, hi]);
  }
  return result;
}
