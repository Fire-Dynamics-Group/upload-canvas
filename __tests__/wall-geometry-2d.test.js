import { describe, it, expect } from 'vitest';
import { computeRealWidthWallBoxes } from '../utils/wallGeometry2d';
import fixture from './fixtures/angled-wall-boxes.json';

/** Convert backend points_to_fds_wall_points XB [x1,x2,y1,y2,z1,z2] to 2D preview boxes. */
function boxesFromBackendWalls(walls) {
  return walls.map(([x1, x2, y1, y2]) => ({
    x: x1,
    y: y1,
    width: x2 - x1,
    height: y2 - y1,
  }));
}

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

  it('rasterizes an angled segment into backend-matching bounding boxes (pixel fixture)', () => {
    const expected = boxesFromBackendWalls(fixture.pixel.backendWalls);
    const boxes = computeRealWidthWallBoxes(fixture.pixel.points, fixture.pixel.wallThickness);
    expect(boxes).toEqual(expected);
  });

  it('matches backend points_to_fds_wall_points XY boxes for the metre fixture', () => {
    const expected = boxesFromBackendWalls(fixture.metre.backendWalls);
    const boxes = computeRealWidthWallBoxes(fixture.metre.points, fixture.metre.wallThickness);
    expect(boxes).toEqual(expected);
  });
});
