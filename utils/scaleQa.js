export const SCALE_CLEAR_CONFIRM_MESSAGE =
  'Are you sure you want to remove the current scale points?';

/**
 * Format the calibrated real-world length between two scale points in metres.
 * Never returns raw pixels.
 */
export function formatScaleSpanLabel(scalePoints, pixelsPerMesh, hasScale) {
  if (!Array.isArray(scalePoints) || scalePoints.length < 2) {
    return null;
  }
  const [p0, p1] = scalePoints;
  if (!p0 || !p1) return null;

  if (!hasScale || !Number.isFinite(pixelsPerMesh) || pixelsPerMesh <= 0) {
    return 'Uncalibrated';
  }

  const distPx = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const pxPerMetre = pixelsPerMesh * 10;
  const metres = distPx / pxPerMetre;
  return `${metres.toFixed(2)} m`;
}

/**
 * Compute scrollLeft/scrollTop to center the viewport on the midpoint of scalePoints.
 */
export function computeScaleJumpScroll(scalePoints, zoom, viewportWidth, viewportHeight) {
  if (!Array.isArray(scalePoints) || scalePoints.length < 2) {
    return null;
  }
  const [p0, p1] = scalePoints;
  if (!p0 || !p1) return null;

  const midX = (p0.x + p1.x) / 2;
  const midY = (p0.y + p1.y) / 2;
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const vw = Number.isFinite(viewportWidth) ? viewportWidth : 0;
  const vh = Number.isFinite(viewportHeight) ? viewportHeight : 0;

  return {
    scrollLeft: Math.max(0, midX * z - vw / 2),
    scrollTop: Math.max(0, midY * z - vh / 2),
    midX,
    midY,
  };
}

/**
 * Require explicit user confirmation before clearing a complete (>= 2 point) scale calibration.
 * Partial (< 2 point) placements clear immediately without prompting.
 */
export function confirmClearScalePoints(scalePoints, confirmFn) {
  if (!Array.isArray(scalePoints) || scalePoints.length < 2) {
    return true;
  }
  if (typeof confirmFn !== 'function') {
    return false;
  }
  return Boolean(confirmFn(SCALE_CLEAR_CONFIRM_MESSAGE));
}
