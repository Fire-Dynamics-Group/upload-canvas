/**
 * Helpers for rectangular and polygonal stair landings.
 */

export function getLandingPolygon(landing) {
    const pts = landing?.points
    if (!Array.isArray(pts) || pts.length < 2) return []
    if (landing?.type === 'rect' || pts.length === 2) {
        const minX = Math.min(pts[0].x, pts[1].x)
        const maxX = Math.max(pts[0].x, pts[1].x)
        const minY = Math.min(pts[0].y, pts[1].y)
        const maxY = Math.max(pts[0].y, pts[1].y)
        return [
            { x: minX, y: minY },
            { x: maxX, y: minY },
            { x: maxX, y: maxY },
            { x: minX, y: maxY },
        ]
    }
    const last = pts[pts.length - 1]
    if (pts.length > 2 && Math.hypot(pts[0].x - last.x, pts[0].y - last.y) < 1e-6) {
        return pts.slice(0, -1)
    }
    return pts
}

export function getLandingBounds(landing) {
    const poly = getLandingPolygon(landing)
    if (poly.length === 0) return { minX: 0, maxX: 0, minY: 0, maxY: 0, cx: 0, cy: 0 }
    const xs = poly.map((p) => p.x)
    const ys = poly.map((p) => p.y)
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    const minY = Math.min(...ys)
    const maxY = Math.max(...ys)
    return { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
}

/**
 * Determine stair orientation ('horizontal' | 'vertical') and the overlapping
 * span between the nearest opposing edges of floorLanding and halfLanding.
 */
export function detectFacingLandingSpan(floorLanding, halfLanding) {
    const fBounds = getLandingBounds(floorLanding)
    const hBounds = getLandingBounds(halfLanding)
    const dx = Math.abs(fBounds.cx - hBounds.cx)
    const dy = Math.abs(fBounds.cy - hBounds.cy)
    const orientation = dx > dy ? 'horizontal' : 'vertical'

    if (orientation === 'horizontal') {
        const minY = Math.max(fBounds.minY, hBounds.minY)
        const maxY = Math.min(fBounds.maxY, hBounds.maxY)
        return {
            orientation,
            overlapMin: minY < maxY ? minY : fBounds.minY,
            overlapMax: minY < maxY ? maxY : fBounds.maxY,
        }
    }
    const minX = Math.max(fBounds.minX, hBounds.minX)
    const maxX = Math.min(fBounds.maxX, hBounds.maxX)
    return {
        orientation,
        overlapMin: minX < maxX ? minX : fBounds.minX,
        overlapMax: minX < maxX ? maxX : fBounds.maxX,
    }
}
