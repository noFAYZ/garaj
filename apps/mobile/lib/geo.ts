/** `[longitude, latitude]`, the map's and GeoJSON's order. */
export type LngLat = [number, number];

/** Metres between two points (haversine): plenty for a car's trace. */
export function metersBetween(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/**
 * A trace cut to at most `max` points, ends kept: the API takes 2,000, and a long drive at one fix
 * per ten metres is more. ponytail: every n-th point; Douglas–Peucker if bends start to cut.
 */
export function thinPath(path: readonly LngLat[], max = 1500): LngLat[] {
  if (path.length <= max) return [...path];
  const step = (path.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, index) => path[Math.round(index * step)]!);
}

/** `[west, south, east, north]` round some points, for fitting a map to them. */
export function boundsOf(points: readonly LngLat[]): [number, number, number, number] {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of points) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [west, south, east, north];
}

/** A trip drawn small: its line as an SVG path, and where it starts and ends, in a square. */
export interface Trace {
  d: string;
  start: [number, number];
  end: [number, number];
}

/**
 * A trip drawn as its row's mark: the trace — or, with only its two ends, a gentle arc between them
 * — laid flat (longitude narrowed by the latitude's cosine, so the shape is the one on the map) and
 * fitted, centred, to a `size` square inside `pad`. Null with nothing that has an extent to draw.
 */
export function traceOf(points: readonly LngLat[], size: number, pad: number): Trace | null {
  if (points.length < 2) return null;
  const cos = Math.cos(
    ((points.reduce((sum, point) => sum + point[1], 0) / points.length) * Math.PI) / 180,
  );
  const flat = points.map(([lng, lat]) => [lng * cos, -lat] as const);
  const [west, south, east, north] = boundsOf(flat.map(([x, y]) => [x, y]));
  const extent = Math.max(east - west, north - south);
  if (extent === 0) return null;
  const scale = (size - pad * 2) / extent;
  const left = (size - (east - west) * scale) / 2;
  const top = (size - (north - south) * scale) / 2;
  const drawn = flat.map(
    ([x, y]) =>
      [
        Number((left + (x - west) * scale).toFixed(1)),
        Number((top + (y - south) * scale).toFixed(1)),
      ] as [number, number],
  );
  const start = drawn[0]!;
  const end = drawn[drawn.length - 1]!;
  if (drawn.length === 2) {
    // Two ends only: bowed a little to the left of the way travelled, so it reads as a road.
    const bend = [
      (start[0] + end[0]) / 2 + (end[1] - start[1]) * 0.25,
      (start[1] + end[1]) / 2 - (end[0] - start[0]) * 0.25,
    ];
    return {
      d: `M${start[0]} ${start[1]} Q${bend[0]!.toFixed(1)} ${bend[1]!.toFixed(1)} ${end[0]} ${end[1]}`,
      start,
      end,
    };
  }
  return { d: drawn.map(([x, y], index) => `${index ? 'L' : 'M'}${x} ${y}`).join(' '), start, end };
}
