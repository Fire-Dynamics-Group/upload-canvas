import { describe, it, expect } from 'vitest';
import { getDoorLeakageSideInfo } from '../utils/doorLeakageSide';

describe('getDoorLeakageSideInfo', () => {
  it('returns null when door has fewer than 2 points', () => {
    expect(getDoorLeakageSideInfo({ points: [] })).toBeNull();
    expect(getDoorLeakageSideInfo(null)).toBeNull();
  });

  it('defaults horizontal doors to Bottom (+Y) and flips to Top (-Y)', () => {
    const hDoor = { points: [{ x: 10, y: 50 }, { x: 40, y: 50 }] };
    expect(getDoorLeakageSideInfo(hDoor, {})).toEqual({
      orientation: 'horizontal',
      bothSides: false,
      flipSide: false,
      sideLabel: 'Bottom (+Y)',
      normals: [{ nx: 0, ny: 1 }],
    });
    expect(getDoorLeakageSideInfo(hDoor, { flipSide: true })).toEqual({
      orientation: 'horizontal',
      bothSides: false,
      flipSide: true,
      sideLabel: 'Top (-Y)',
      normals: [{ nx: 0, ny: -1 }],
    });
  });

  it('defaults vertical doors to Left (-X) and flips to Right (+X)', () => {
    const vDoor = { points: [{ x: 50, y: 10 }, { x: 50, y: 40 }] };
    expect(getDoorLeakageSideInfo(vDoor, {})).toEqual({
      orientation: 'vertical',
      bothSides: false,
      flipSide: false,
      sideLabel: 'Left (-X)',
      normals: [{ nx: -1, ny: 0 }],
    });
    expect(getDoorLeakageSideInfo(vDoor, { flipSide: true })).toEqual({
      orientation: 'vertical',
      bothSides: false,
      flipSide: true,
      sideLabel: 'Right (+X)',
      normals: [{ nx: 1, ny: 0 }],
    });
  });

  it('returns Both sides when bothSides is enabled', () => {
    const hDoor = { points: [{ x: 10, y: 50 }, { x: 40, y: 50 }] };
    const info = getDoorLeakageSideInfo(hDoor, { bothSides: true });
    expect(info.sideLabel).toBe('Both sides');
    expect(info.normals).toHaveLength(2);
  });
});
