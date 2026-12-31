import { describe, it, expect } from 'vitest';
import { computeRealWidthWallBoxes } from '../utils/wallGeometry2d';

describe('computeRealWidthWallBoxes', () => {
  it('extrudes vertical walls +wtPx in X and -wtPx at top corner in Y', () => {
    const boxes = computeRealWidthWallBoxes(
      [{ x: 100, y: 50 }, { x: 100, y: 200 }],
      10
    );
    expect(boxes).toEqual([{ x: 100, y: 40, width: 10, height: 160 }]);
  });

  it('extrudes horizontal walls -wtPx in Y and +wtPx at right corner in X', () => {
    const boxes = computeRealWidthWallBoxes(
      [{ x: 100, y: 200 }, { x: 300, y: 200 }],
      10
    );
    expect(boxes).toEqual([{ x: 100, y: 190, width: 210, height: 10 }]);
  });

  it('rasterizes angled segments into stepped wtPx x wtPx boxes', () => {
    const boxes = computeRealWidthWallBoxes(
      [{ x: 0, y: 0 }, { x: 30, y: 40 }],
      10
    );
    expect(boxes.length).toBe(5);
    expect(boxes[0]).toEqual({ x: -5, y: -5, width: 10, height: 10 });
  });
});
