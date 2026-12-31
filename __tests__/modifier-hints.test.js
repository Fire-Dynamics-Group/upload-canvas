import { describe, it, expect } from 'vitest';
import { getModifierHintState } from '../utils/modifierHints';

describe('getModifierHintState', () => {
  it('returns null when no modifier is held, no snap is firing, and line is orthogonal', () => {
    expect(
      getModifierHintState({
        isDrawing: true,
        tool: 'polyline',
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 200, y: 100 },
        snapGuides: [],
      })
    ).toBeNull();
  });

  it('suggests Shift when element snap fires without Ctrl, and Ctrl+Shift when Ctrl is held', () => {
    expect(
      getModifierHintState({
        isDrawing: true,
        tool: 'polyline',
        isCtrlPressed: false,
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 200, y: 100 },
        snapGuides: [{ type: 'vertical', x: 200 }],
      })
    ).toEqual({
      activeBadge: null,
      suggestion: 'Snapped to element · Hold Shift to ignore snap',
    });

    expect(
      getModifierHintState({
        isDrawing: true,
        tool: 'polyline',
        isCtrlPressed: true,
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 200, y: 100 },
        snapGuides: [{ type: 'vertical', x: 200 }],
      })
    ).toEqual({
      activeBadge: 'Straight (Ortho)',
      suggestion: 'Snapped to element · Add Shift (Ctrl+Shift) to stay straight without snapping',
    });
  });

  it('suggests Ctrl on off-axis lines, and Ctrl+Shift when Shift is already held', () => {
    expect(
      getModifierHintState({
        isDrawing: true,
        tool: 'polyline',
        isShiftPressed: false,
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 150, y: 140 },
        snapGuides: [],
      })
    ).toEqual({
      activeBadge: null,
      suggestion: 'Off-axis line · Hold Ctrl to snap straight',
    });

    expect(
      getModifierHintState({
        isDrawing: true,
        tool: 'polyline',
        isShiftPressed: true,
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 150, y: 140 },
        snapGuides: [],
      })
    ).toEqual({
      activeBadge: 'No Element Snap',
      suggestion: 'Snap off · Add Ctrl (Ctrl+Shift) to snap straight',
    });
  });

  it('shows Straight · No Element Snap badge when Ctrl+Shift are both held', () => {
    expect(
      getModifierHintState({
        isDrawing: true,
        tool: 'polyline',
        isCtrlPressed: true,
        isShiftPressed: true,
        prevPoint: { x: 100, y: 100 },
        guideLine: { x: 150, y: 100 },
        snapGuides: [{ type: 'vertical', x: 150 }],
      })
    ).toEqual({
      activeBadge: 'Straight · No Element Snap',
      suggestion: null,
    });
  });
});
