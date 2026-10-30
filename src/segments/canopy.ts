// Shared, approximate sunlight for a whole tank, like measuring how dense
// the canopy is. The tank is divided into coarse square patches. Each
// living segment spreads its area over the patches it passes through, using
// a few points along its length. A patch has a fixed amount of light: if the
// leaf area in it, from any creatures, is no more than the patch's own area,
// everything there gets full sun; if it is more, everything there gets a
// proportional share. Patches wrap around the tank's edges.

import { GrowingBody, Sunlight } from './growth';

export interface CanopyTank {
  width: number;
  height: number;
}

export const CANOPY_CELL = 0.5;

// Light absorbed by each segment (before its greenness), one map per body,
// keyed by module index.
export function canopyLight(
  bodies: GrowingBody[],
  tank: CanopyTank,
  sunlight: Sunlight,
  cell: number = CANOPY_CELL,
): Map<number, number>[] {
  const columns = Math.max(1, Math.round(tank.width / cell));
  const rows = Math.max(1, Math.round(tank.height / cell));
  const cellWidth = tank.width / columns;
  const cellHeight = tank.height / rows;
  const capacity = cellWidth * cellHeight;
  const cover = new Float64Array(columns * rows);
  const wrap = (i: number, n: number) => ((i % n) + n) % n;

  // Each segment's samples: which patch, and how much area it puts there.
  const samples: { body: number; index: number; patch: number; area: number }[] = [];
  bodies.forEach((body, b) => {
    if (!body.alive) {
      return;
    }
    for (const { index, segment } of body.worldSegments()) {
      const length = Math.hypot(segment.b.x - segment.a.x, segment.b.y - segment.a.y);
      const area = length * body.gene(body.modules[index]).width;
      if (area <= 0) {
        continue;
      }
      const n = Math.max(1, Math.ceil((2 * length) / Math.min(cellWidth, cellHeight)));
      for (let k = 0; k < n; k++) {
        const s = (k + 0.5) / n;
        const x = segment.a.x + (segment.b.x - segment.a.x) * s;
        const y = segment.a.y + (segment.b.y - segment.a.y) * s;
        const patch = wrap(Math.floor(y / cellHeight), rows) * columns + wrap(Math.floor(x / cellWidth), columns);
        cover[patch] += area / n;
        samples.push({ body: b, index, patch, area: area / n });
      }
    }
  });

  const light = bodies.map(() => new Map<number, number>());
  for (const { body, index, patch, area } of samples) {
    const share = Math.min(1, capacity / cover[patch]);
    const x = ((patch % columns) + 0.5) * cellWidth;
    const y = (Math.floor(patch / columns) + 0.5) * cellHeight;
    const map = light[body];
    map.set(index, (map.get(index) ?? 0) + area * share * sunlight(x, y));
  }
  return light;
}
