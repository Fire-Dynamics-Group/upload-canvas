/**
 * Compute the shaft rectangle from an extract opening line and shaft dimensions.
 *
 * The opening line is a 2-point segment on the corridor wall.
 * The shaft extends perpendicular to the opening, away from the corridor
 * (or toward the corridor when flipDirection is true).
 *
 * @param {Array} openingPoints - [{x, y}, {x, y}] the 2-point opening line
 * @param {number} shaftDepth - depth of shaft perpendicular to opening (in pixels)
 * @param {Object|null} corridorCentroid - {x, y} centroid of corridor elements, or null
 * @param {number|null} shaftWidth - optional width along opening (in pixels); defaults to drawn line length
 * @param {boolean} flipDirection - when true, flip shaft to the opposite side of the opening
 * @returns {Array|null} 4 corner points [{x,y}, {x,y}, {x,y}, {x,y}] of the shaft rectangle
 */
export function computeShaftRect(openingPoints, shaftDepth, corridorCentroid, shaftWidth = null, flipDirection = false) {
    const p1 = openingPoints[0]
    const p2 = openingPoints[1]

    const dx = p2.x - p1.x
    const dy = p2.y - p1.y

    // Perpendicular direction (normalised)
    const len = Math.sqrt(dx * dx + dy * dy)
    if (len === 0) return null

    const ux = dx / len
    const uy = dy / len

    // Use explicit shaftWidth centered on midpoint when provided
    let start = p1
    let end = p2
    if (shaftWidth && shaftWidth > 0) {
        const midX = (p1.x + p2.x) / 2
        const midY = (p1.y + p2.y) / 2
        const halfW = shaftWidth / 2
        start = { x: midX - ux * halfW, y: midY - uy * halfW }
        end = { x: midX + ux * halfW, y: midY + uy * halfW }
    }

    // Two possible perpendicular directions: (-dy, dx) and (dy, -dx)
    let perpX = -dy / len
    let perpY = dx / len

    // If we have a corridor centroid, ensure the shaft goes AWAY from it
    if (corridorCentroid) {
        const midX = (p1.x + p2.x) / 2
        const midY = (p1.y + p2.y) / 2
        const toCorridorX = corridorCentroid.x - midX
        const toCorridorY = corridorCentroid.y - midY
        const dot = perpX * toCorridorX + perpY * toCorridorY
        if (dot > 0) {
            perpX = -perpX
            perpY = -perpY
        }
    }

    if (flipDirection) {
        perpX = -perpX
        perpY = -perpY
    }

    // Shaft rectangle: opening line is one edge, extend by shaftDepth in perp direction
    const offsetX = perpX * shaftDepth
    const offsetY = perpY * shaftDepth

    return [
        { x: start.x, y: start.y },
        { x: end.x, y: end.y },
        { x: end.x + offsetX, y: end.y + offsetY },
        { x: start.x + offsetX, y: start.y + offsetY },
    ]
}
