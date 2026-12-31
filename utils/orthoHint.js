/**
 * Return true when the user is actively drawing an off-axis (non-orthogonal)
 * segment without holding Ctrl, so we can show a soft, non-blocking hint.
 */
export function shouldShowOrthoHint({
    isDrawing = false,
    tool = null,
    isCtrlPressed = false,
    prevPoint = null,
    guideLine = null,
} = {}) {
    if (isCtrlPressed || !prevPoint || !guideLine) return false
    const isLineTool = tool === 'polyline' || tool === 'scale' || tool === 'measure'
    if (!isLineTool) return false
    if (tool === 'polyline' && !isDrawing) return false

    const dx = Math.abs(guideLine.x - prevPoint.x)
    const dy = Math.abs(guideLine.y - prevPoint.y)
    if (Math.hypot(dx, dy) <= 8) return false

    return dx > 2 && dy > 2
}
