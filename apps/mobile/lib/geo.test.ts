import { describe, expect, it } from 'vitest';
import { boundsOf, metersBetween, thinPath, type LngLat } from './geo';

describe('trip geometry', () => {
  it('measures a known distance', () => {
    // One degree of latitude is about 111.2 km anywhere.
    expect(metersBetween([0, 0], [0, 1])).toBeCloseTo(111_195, -2);
    // London to Paris, about 344 km.
    expect(metersBetween([-0.1276, 51.5072], [2.3522, 48.8566]) / 1000).toBeCloseTo(344, -1);
  });

  it('thins a trace to its cap, ends kept', () => {
    const path: LngLat[] = Array.from({ length: 5000 }, (_, i) => [i, 0]);
    const thin = thinPath(path, 1500);
    expect(thin).toHaveLength(1500);
    expect(thin[0]).toEqual([0, 0]);
    expect(thin.at(-1)).toEqual([4999, 0]);
    expect(thinPath(path.slice(0, 10), 1500)).toHaveLength(10);
  });

  it('boxes points west, south, east, north', () => {
    expect(
      boundsOf([
        [2, 5],
        [-1, 7],
        [3, -4],
      ]),
    ).toEqual([-1, -4, 3, 7]);
  });
});
