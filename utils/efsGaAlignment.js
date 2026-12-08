/**
 * 2-point similarity transform between Site Plan pixel coordinates and GA Plan
 * pixel coordinates (uniform scale + rotation + translation).
 */

/**
 * Pick two well-separated reference corners from `wallPoints` (the first vertex
 * and the vertex farthest from it — e.g. opposite diagonal on a rectangle).
 */
export function pickReferenceCorners(wallPoints) {
    if (!Array.isArray(wallPoints) || wallPoints.length < 2) return null
    const siteA = wallPoints[0]
    let siteB = wallPoints[1]
    let bestD2 = -1
    for (let i = 1; i < wallPoints.length; i++) {
        const p = wallPoints[i]
        const d2 = (p.x - siteA.x) ** 2 + (p.y - siteA.y) ** 2
        if (d2 > bestD2) {
            bestD2 = d2
            siteB = p
        }
    }
    if (bestD2 <= 1e-6) return null
    return { siteA: { x: siteA.x, y: siteA.y }, siteB: { x: siteB.x, y: siteB.y } }
}

/**
 * Compute a 2D similarity alignment from two matching point pairs:
 * (siteA -> gaA) and (siteB -> gaB).
 */
export function computeGaAlignment(siteA, siteB, gaA, gaB) {
    if (!siteA || !siteB || !gaA || !gaB) return null
    const sdx = siteB.x - siteA.x
    const sdy = siteB.y - siteA.y
    const gdx = gaB.x - gaA.x
    const gdy = gaB.y - gaA.y
    const sLen = Math.hypot(sdx, sdy)
    const gLen = Math.hypot(gdx, gdy)
    if (!(sLen > 1e-6) || !(gLen > 1e-6)) return null

    const scale = gLen / sLen
    const angle = Math.atan2(gdy, gdx) - Math.atan2(sdy, sdx)
    return {
        siteA: { x: siteA.x, y: siteA.y },
        siteB: { x: siteB.x, y: siteB.y },
        gaA: { x: gaA.x, y: gaA.y },
        gaB: { x: gaB.x, y: gaB.y },
        scale,
        angle,
    }
}

/**
 * Map a point from Site Plan pixel coordinates to GA Plan pixel coordinates.
 */
export function transformSiteToGa(pt, alignment) {
    if (!pt || !alignment) return pt
    const { siteA, gaA, scale, angle } = alignment
    const dx = pt.x - siteA.x
    const dy = pt.y - siteA.y
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    return {
        x: gaA.x + scale * (dx * cos - dy * sin),
        y: gaA.y + scale * (dx * sin + dy * cos),
    }
}

/**
 * Map a point from GA Plan pixel coordinates back to Site Plan pixel coordinates.
 */
export function transformGaToSite(pt, alignment) {
    if (!pt || !alignment || !(alignment.scale > 0)) return pt
    const { siteA, gaA, scale, angle } = alignment
    const dx = (pt.x - gaA.x) / scale
    const dy = (pt.y - gaA.y) / scale
    const cos = Math.cos(-angle)
    const sin = Math.sin(-angle)
    return {
        x: siteA.x + (dx * cos - dy * sin),
        y: siteA.y + (dx * sin + dy * cos),
    }
}

/**
 * Transform an array of wall elements into GA Plan pixel coordinates for rendering
 * and column interaction while keeping the underlying store in Site Plan space.
 */
export function projectElementsToGa(elements, alignment) {
    if (!Array.isArray(elements) || !alignment) return elements || []
    return elements.map((el) => {
        if (el.comments !== 'efsWall' || !Array.isArray(el.points)) return el
        return {
            ...el,
            points: el.points.map((p) => transformSiteToGa(p, alignment)),
        }
    })
}
