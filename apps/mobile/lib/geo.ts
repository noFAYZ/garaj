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
