import { mulberry32 } from '@bitemap/shared';
import streets from '../../../../server/seed/streets.json';
import type { GroundPoint, localFrame } from './coordinates';

export function seedFrom(text: string): number {
  let seed = 2166136261;
  for (const char of text) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return seed >>> 0;
}

type Segment = { start: GroundPoint; end: GroundPoint; clearance: number };

export function roadSegments(frame: ReturnType<typeof localFrame>): Segment[] {
  return streets.ways.flatMap((way) => {
    const points = way.coords.map(([lat, lng]) => frame.project({ lat: lat!, lng: lng! }));
    const clearance = ['primary', 'secondary'].includes(way.highway) ? 14 : 9;
    return points.slice(1).map((end, i) => ({ start: points[i]!, end, clearance }));
  });
}

function nearRoad(p: GroundPoint, { start, end, clearance }: Segment) {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const lengthSq = dx * dx + dz * dz;
  const t =
    lengthSq === 0
      ? 0
      : Math.max(0, Math.min(1, ((p.x - start.x) * dx + (p.z - start.z) * dz) / lengthSq));
  return Math.hypot(p.x - start.x - t * dx, p.z - start.z - t * dz) < clearance;
}

export interface ToyTree extends GroundPoint {
  shade: 0 | 1 | 2;
  size: number;
}

export function generateTrees(
  townKey: string,
  radius: number,
  places: readonly GroundPoint[],
  roads: readonly Segment[],
): ToyTree[] {
  const trees: ToyTree[] = [];
  const anchors = [...places].sort((a, b) => a.x - b.x || a.z - b.z);
  const random = mulberry32(
    seedFrom([townKey, radius, ...anchors.map((p) => [p.x, p.z].join(','))].join('|')),
  );
  const limit = 112;
  for (let attempt = 0; attempt < limit * 4 && trees.length < limit; attempt++) {
    const anchor = anchors[attempt % anchors.length];
    const nearPlace = anchor !== undefined && attempt % 3 !== 2;
    const angle = random() * 2 * Math.PI;
    const distance = nearPlace ? 12 + random() * 48 : Math.sqrt(random()) * radius;
    const cx = (nearPlace ? anchor.x : 0) + Math.cos(angle) * distance;
    const cz = (nearPlace ? anchor.z : 0) + Math.sin(angle) * distance;
    const count = 1 + Math.floor(random() * 3);
    for (let i = 0; i < count && trees.length < limit; i++) {
      const x = cx + (random() - 0.5) * 16;
      const z = cz + (random() - 0.5) * 16;
      if (
        Math.hypot(x, z) > radius ||
        anchors.some((p) => Math.hypot(p.x - x, p.z - z) < 8) ||
        trees.some((p) => Math.hypot(p.x - x, p.z - z) < 5) ||
        roads.some((s) => nearRoad({ x, z }, s))
      )
        continue;
      trees.push({
        x,
        z,
        shade: Math.floor(random() * 3) as ToyTree['shade'],
        size: 0.85 + random() * 0.4,
      });
    }
  }
  return trees;
}
