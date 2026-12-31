import { describe, it, expect } from 'vitest';
import { collectMeshDimBoxes } from '../utils/meshDimOutside';

describe('collectMeshDimBoxes', () => {
  it('returns empty array when no mesh or stairMesh exists', () => {
    const boxes = collectMeshDimBoxes({
      elements: [{ id: 1, type: 'polyline', comments: 'obstruction', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }],
    });
    expect(boxes).toEqual([]);
  });

  it('collects committed mesh and stairMesh rects with normalized x/y/w/h', () => {
    const boxes = collectMeshDimBoxes({
      elements: [
        { id: 1, type: 'rect', comments: 'mesh', points: [{ x: 100, y: 200 }, { x: 50, y: 80 }] },
        { id: 2, type: 'rect', comments: 'stairMesh', points: [{ x: 200, y: 10 }, { x: 260, y: 90 }] },
        { id: 3, type: 'rect', comments: 'landing', points: [{ x: 0, y: 0 }, { x: 20, y: 20 }] },
      ],
    });
    expect(boxes).toEqual([
      { x: 50, y: 80, w: 50, h: 120 },
      { x: 200, y: 10, w: 60, h: 80 },
    ]);
  });

  it('includes in-progress mesh rect while dragging', () => {
    const boxes = collectMeshDimBoxes({
      elements: [],
      isDrawing: true,
      tool: 'rect',
      currentRect: [{ x: 10, y: 20 }],
      guideLine: { x: 110, y: 70 },
      comment: 'mesh',
    });
    expect(boxes).toEqual([{ x: 10, y: 20, w: 100, h: 50 }]);
  });
});
