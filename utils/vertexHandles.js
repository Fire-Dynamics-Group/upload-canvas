function rectCorners(points) {
    if (!Array.isArray(points) || points.length < 2) return []
    const [p1, p2] = points
    const minX = Math.min(p1.x, p2.x)
    const maxX = Math.max(p1.x, p2.x)
    const minY = Math.min(p1.y, p2.y)
    const maxY = Math.max(p1.y, p2.y)
    return [
        { x: minX, y: minY }, // 0: top-left
        { x: minX, y: maxY }, // 1: bottom-left
        { x: maxX, y: maxY }, // 2: bottom-right
        { x: maxX, y: minY }, // 3: top-right
    ]
}

function isClosedPolyline(points) {
    if (!Array.isArray(points) || points.length < 3) return false
    const first = points[0]
    const last = points[points.length - 1]
    return Math.abs(first.x - last.x) < 1e-6 && Math.abs(first.y - last.y) < 1e-6
}

/**
 * Return draggable vertex/corner handles [{ index, x, y }] for a selected element.
 */
export function getElementHandles(element) {
    if (!element || !Array.isArray(element.points) || element.points.length === 0) return []
    if (element.type === 'rect') {
        return rectCorners(element.points).map((pt, index) => ({ index, x: pt.x, y: pt.y }))
    }
    if (element.type === 'polyline' || element.type === 'line' || element.type === 'opening') {
        const limit = isClosedPolyline(element.points) ? element.points.length - 1 : element.points.length
        return element.points.slice(0, limit).map((pt, index) => ({ index, x: pt.x, y: pt.y }))
    }
    return []
}

/**
 * Return the closest handle within thresholdPx of pointer, or null.
 */
export function hitVertexHandle(handles, pointer, thresholdPx = 10) {
    if (!Array.isArray(handles) || !pointer) return null
    let best = null
    let bestDist = thresholdPx
    for (const h of handles) {
        const d = Math.hypot(pointer.x - h.x, pointer.y - h.y)
        if (d <= bestDist) {
            bestDist = d
            best = h
        }
    }
    return best
}

/**
 * Return updated points array after dragging handleIndex to newPos.
 */
export function applyVertexHandleDrag(element, handleIndex, newPos) {
    if (!element || !Array.isArray(element.points)) return []
    if (element.type === 'rect') {
        const corners = rectCorners(element.points)
        if (corners.length < 4 || handleIndex < 0 || handleIndex > 3) return element.points
        const opposite = corners[(handleIndex + 2) % 4]
        return [
            { x: opposite.x, y: opposite.y },
            { x: newPos.x, y: newPos.y },
        ]
    }
    const next = element.points.map((pt) => ({ ...pt }))
    if (handleIndex >= 0 && handleIndex < next.length) {
        next[handleIndex] = { x: newPos.x, y: newPos.y }
        if (isClosedPolyline(element.points) && handleIndex === 0) {
            next[next.length - 1] = { x: newPos.x, y: newPos.y }
        }
    }
    return next
}
