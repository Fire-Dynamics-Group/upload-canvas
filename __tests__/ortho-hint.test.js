import { describe, it, expect } from 'vitest';
import { shouldShowOrthoHint } from '../utils/orthoHint';

describe('shouldShowOrthoHint', () => {
  it('returns true for off-axis polyline segment when Ctrl is not held', () => {
    expect(
      shouldShowOrthoHint({
        isDrawing: true,
        tool: 'polyline',
        isCtrlPressed: false,
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 140, y: 130 },
      })
    ).toBe(true);
  });

  it('returns false when Ctrl is held', () => {
    expect(
      shouldShowOrthoHint({
        isDrawing: true,
        tool: 'polyline',
        isCtrlPressed: true,
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 140, y: 130 },
      })
    ).toBe(false);
  });

  it('returns false when segment is orthogonal', () => {
    expect(
      shouldShowOrthoHint({
        isDrawing: true,
        tool: 'polyline',
        isCtrlPressed: false,
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 200, y: 101 },
      })
    ).toBe(false);
  });

  it('returns false when polyline is not actively drawing', () => {
    expect(
      shouldShowOrthoHint({
        isDrawing: false,
        tool: 'polyline',
        isCtrlPressed: false,
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 140, y: 130 },
      })
    ).toBe(false);
  });
});
