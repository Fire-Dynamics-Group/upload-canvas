import { describe, it, expect, vi } from 'vitest';
import { drawCanvasLabelPill, getDoorLabelColors, getDoorRoleLabel } from '../utils/canvasLabelPill';

describe('canvasLabelPill', () => {
  it('maps door roles to high-contrast dark-pill colors', () => {
    expect(getDoorLabelColors('always_open')).toEqual({ borderColor: '#22c55e', textColor: '#86efac' });
    expect(getDoorLabelColors('leakage')).toEqual({ borderColor: '#f97316', textColor: '#fdba74' });
    expect(getDoorLabelColors('apartment')).toEqual({ borderColor: '#94a3b8', textColor: '#f8fafc' });
  });

  it('uses Lift instead of Leakage when leakage doorType is lift', () => {
    expect(getDoorRoleLabel('leakage', { doorType: 'lift' })).toBe('Lift');
    expect(getDoorRoleLabel('leakage', { doorType: 'single_smoke_sealed' })).toBe('Leakage');
    expect(getDoorRoleLabel('always_open', {})).toBe('Always Open');
    expect(getDoorRoleLabel('apartment', {})).toBe('Apartment');
  });

  it('draws dark pill background, border, and text onto canvas context', () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      measureText: vi.fn(() => ({ width: 80 })),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
    };
    drawCanvasLabelPill(ctx, 'Door 7 - Always Open', 100, 120, getDoorLabelColors('always_open'));
    expect(ctx.roundRect).toHaveBeenCalledWith(94, 107, 92, 18, 4);
    expect(ctx.fillText).toHaveBeenCalledWith('Door 7 - Always Open', 100, 116);
  });
});
