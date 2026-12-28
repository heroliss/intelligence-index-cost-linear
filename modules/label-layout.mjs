// SVG uses plot-space coordinates. Reserve enough space for the halo, full
// text ascent and point radius. Points are always retained, even if unlabeled.
const touches = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap
  && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

function cutsBox(line, box) {
  let low = 0, high = 1;
  for (const [p, d, min, max] of [
    [line.x1, line.x2 - line.x1, box.x - 1, box.x + box.w + 1],
    [line.y1, line.y2 - line.y1, box.y - 1, box.y + box.h + 1]
  ]) {
    if (!d) {
      if (p < min || p > max) return false;
      continue;
    }
    const a = (min - p) / d, b = (max - p) / d;
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
    if (low > high) return false;
  }
  return true;
}

export function placeLabels(points, frame, {obstacles = [], lines = [], smart = true, distance = 8} = {}) {
  const result = new Map();
  if (!points.length) return result;
  const width = frame.right - frame.left;
  const height = frame.bottom - frame.top;
  const area = width * height;
  const cap = smart ? Math.max(4, Math.floor(area / (width < 500 ? 20800 : 22800))) : points.length;
  const occupied = obstacles.slice();
  const families = new Set(), cells = new Map();
  const dots = points.map(p => ({x: p.x - 5.5, y: p.y - 5.5, w: 11, h: 11}));
  const order = [...points].sort((a,b) => b.priority - a.priority || a.y - b.y || a.x - b.x || String(a.id).localeCompare(String(b.id)));
  const offset = Math.max(6, distance);
  const radii = Array.from(new Set([offset, offset + 8, offset + 17]));
  const dirs = [[1,0],[-1,0],[0,-1],[0,1],[1,-1],[-1,-1],[1,1],[-1,1]];
  const crowded = smart && points.length > cap;
  // Prefer one representative per family and region on the first pass.
  for (let pass = 0; pass < (crowded ? 2 : 1) && result.size < cap; pass++) {
    for (const p of order) {
      if (result.has(p.id) || result.size >= cap) continue;
      const cell = Math.floor((p.x - frame.left) / 155) + ':' + Math.floor((p.y - frame.top) / 86);
      const count = cells.get(cell) || 0;
      if (crowded && p.priority < 3 && (count >= 1 + pass || (!pass && p.family && families.has(p.family)))) continue;
      const {w, h} = p;
      let best = null, min = Infinity;
      for (const radius of radii) {
        for (let i = 0; i < dirs.length; i++) {
          const [dx, dy] = dirs[i];
          const x = p.x + (dx > 0 ? radius : dx < 0 ? -radius - w : -w / 2);
          const y = p.y + (dy > 0 ? radius : dy < 0 ? -radius - h : -h / 2);
          const rect = {x, y, w, h};
          if (x < frame.left + 3 || x + w > frame.right - 3 || y < frame.top + 2 || y + h > frame.bottom - 2) continue;
          const collides = occupied.some(box => touches(box, rect, 4));
          const covers = dots.some(box => touches(box, rect, 0.5));
          if (smart && (collides || covers)) continue;
          const crossed = lines.some(line => cutsBox(line, rect));
          const penalty = radius + i * 0.65 + 30 * Number(crossed) + 200 * Number(covers) + 500 * Number(collides);
          if (penalty < min) { best = rect; min = penalty; }
        }
        if (min < radius + 8) break;
      }
      if (!best || (smart && p.priority < 2 && min >= offset + 30)) continue;
      occupied.push(best);
      families.add(p.family);
      cells.set(cell, count + 1);
      result.set(p.id, best);
    }
  }
  return result;
}
