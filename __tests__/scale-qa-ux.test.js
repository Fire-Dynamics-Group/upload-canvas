import { describe, it, expect, vi } from 'vitest';
import {
  SCALE_CLEAR_CONFIRM_MESSAGE,
  formatScaleSpanLabel,
  computeScaleJumpScroll,
  confirmClearScalePoints,
} from '../utils/scaleQa';

describe('scaleQa helpers', () => {
  describe('formatScaleSpanLabel', () => {
    it('returns null when fewer than 2 scale points exist', () => {
      expect(formatScaleSpanLabel([], 10, true)).toBeNull();
      expect(formatScaleSpanLabel([{ x: 0, y: 0 }], 10, true)).toBeNull();
    });

    it('formats calibrated length in metres using pixelsPerMesh * 10', () => {
      // 1 mesh = 0.1 m => 10 px/mesh = 100 px/m; 250 px = 2.50 m
      const label = formatScaleSpanLabel(
        [
          { x: 100, y: 200 },
          { x: 350, y: 200 },
        ],
        10,
        true
      );
      expect(label).toBe('2.50 m');
    });

    it('handles diagonal spans accurately', () => {
      // 3-4-5 triangle: 300, 400 -> 500 px; 25 px/mesh = 250 px/m => 2.00 m
      const label = formatScaleSpanLabel(
        [
          { x: 0, y: 0 },
          { x: 300, y: 400 },
        ],
        25,
        true
      );
      expect(label).toBe('2.00 m');
    });

    it('never leaks raw px when uncalibrated', () => {
      const label = formatScaleSpanLabel(
        [
          { x: 0, y: 0 },
          { x: 120, y: 0 },
        ],
        0,
        false
      );
      expect(label).toBe('Uncalibrated');
      expect(label).not.toMatch(/px/i);
    });
  });

  describe('computeScaleJumpScroll', () => {
    it('returns null when fewer than 2 points exist', () => {
      expect(computeScaleJumpScroll([{ x: 10, y: 10 }], 1, 1000, 800)).toBeNull();
    });

    it('centers the midpoint in the viewport accounting for zoom', () => {
      const res = computeScaleJumpScroll(
        [
          { x: 200, y: 300 },
          { x: 400, y: 500 },
        ],
        2,
        1000,
        600
      );
      // midpoint = (300, 400), zoomed = (600, 800), minus half viewport (500, 300) = (100, 500)
      expect(res).toEqual({
        scrollLeft: 100,
        scrollTop: 500,
        midX: 300,
        midY: 400,
      });
    });

    it('clamps negative scroll offsets to 0', () => {
      const res = computeScaleJumpScroll(
        [
          { x: 20, y: 20 },
          { x: 40, y: 40 },
        ],
        1,
        1200,
        900
      );
      expect(res.scrollLeft).toBe(0);
      expect(res.scrollTop).toBe(0);
    });
  });

  describe('confirmClearScalePoints', () => {
    it('clears without prompting when fewer than 2 points exist', () => {
      const confirmFn = vi.fn(() => false);
      expect(confirmClearScalePoints([], confirmFn)).toBe(true);
      expect(confirmClearScalePoints([{ x: 1, y: 1 }], confirmFn)).toBe(true);
      expect(confirmFn).not.toHaveBeenCalled();
    });

    it('prompts with exact confirmation message when 2 points exist', () => {
      const confirmAccept = vi.fn(() => true);
      expect(
        confirmClearScalePoints(
          [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
          confirmAccept
        )
      ).toBe(true);
      expect(confirmAccept).toHaveBeenCalledWith(SCALE_CLEAR_CONFIRM_MESSAGE);

      const confirmCancel = vi.fn(() => false);
      expect(
        confirmClearScalePoints(
          [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
          confirmCancel
        )
      ).toBe(false);
    });
  });
});
