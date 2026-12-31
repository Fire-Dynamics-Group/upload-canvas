/**
 * Compute just-in-time modifier hints and active-key confirmation badges
 * for Ctrl (ortho), Shift (ignore element snap), and Ctrl+Shift (both).
 */
export function getModifierHintState({
    isDrawing = false,
    tool = null,
    isCtrlPressed = false,
    isShiftPressed = false,
    prevPoint = null,
    guideLine = null,
    snapGuides = [],
    suppressWhenScaleCardOpen = false,
} = {}) {
    if (!guideLine || suppressWhenScaleCardOpen) return null
    const isDrawingTool = tool === 'polyline' || tool === 'rect' || tool === 'scale' || tool === 'measure'
    if (!isDrawingTool) return null
    if (tool === 'polyline' && !isDrawing && !isCtrlPressed && !isShiftPressed) return null

    let activeBadge = null
    if (isCtrlPressed && isShiftPressed) {
        activeBadge = 'Straight · No Element Snap'
    } else if (isCtrlPressed) {
        activeBadge = 'Straight (Ortho)'
    } else if (isShiftPressed) {
        activeBadge = 'No Element Snap'
    }

    const isLineTool = (tool === 'polyline' && isDrawing) || tool === 'scale' || tool === 'measure'
    let isOffAxis = false
    if (isLineTool && prevPoint && !isCtrlPressed) {
        const dx = Math.abs(guideLine.x - prevPoint.x)
        const dy = Math.abs(guideLine.y - prevPoint.y)
        isOffAxis = Math.hypot(dx, dy) > 8 && dx > 2 && dy > 2
    }

    const isElementSnapped = !isShiftPressed && Array.isArray(snapGuides) && snapGuides.length > 0

    let suggestion = null
    if (isElementSnapped && isCtrlPressed) {
        suggestion = 'Snapped to element · Add Shift (Ctrl+Shift) to stay straight without snapping'
    } else if (isElementSnapped) {
        suggestion = 'Snapped to element · Hold Shift to ignore snap'
    } else if (isOffAxis && isShiftPressed) {
        suggestion = 'Snap off · Add Ctrl (Ctrl+Shift) to snap straight'
    } else if (isOffAxis) {
        suggestion = 'Off-axis line · Hold Ctrl to snap straight'
    }

    if (!activeBadge && !suggestion) return null
    return { activeBadge, suggestion }
}
