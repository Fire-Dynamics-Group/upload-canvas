/**
 * Compute 2D axis-aligned wall rectangles (in canvas pixels) matching the exact
 * FDS &OBST extrusion rules in `backendForNextApp/fds.py` (`points_to_fds_wall_points`,
 * including backend PR #55):
 * - Vertical segments extrude +wtPx in X: [x, x + wtPx], Y: [min(y1,y2) - wtPx, max(y1,y2)]
 * - Horizontal segments extrude -wtPx in Y: [y - wtPx, y], X: [min(x1,x2), max(x1,x2) + wtPx]
 * - Angled segments rasterize into one box per stepped piece: the bounding box of
 *   that piece, grown by half the wall thickness.
 */
function round4(n) {
    return Math.round(n * 10000) / 10000
}

export function computeRealWidthWallBoxes(points, wtPx = 6) {
    if (!Array.isArray(points) || points.length < 2 || !(wtPx > 0)) return []

    const boxes = []
    for (let i = 0; i < points.length - 1; i++) {
        const p1 = points[i]
        const p2 = points[i + 1]
        if (!p1 || !p2) continue

        const dx = p2.x - p1.x
        const dy = p2.y - p1.y

        if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) continue

        if (Math.abs(dx) < 1e-6) {
            const x1 = Math.min(p1.x, p2.x)
            const x2 = x1 + wtPx
            const y1 = Math.min(p1.y, p2.y) - wtPx
            const y2 = Math.max(p1.y, p2.y)
            boxes.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 })
        } else if (Math.abs(dy) < 1e-6) {
            const x1 = Math.min(p1.x, p2.x)
            const x2 = Math.max(p1.x, p2.x) + wtPx
            const y2 = p1.y
            const y1 = y2 - wtPx
            boxes.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 })
        } else {
            const dist = Math.hypot(dx, dy)
            const step = Math.max(wtPx, 0.2)
            const nSteps = Math.max(1, Math.ceil(dist / step))
            const halfT = wtPx / 2
            for (let s = 0; s < nSteps; s++) {
                const t0 = s / nSteps
                const t1 = (s + 1) / nSteps
                const sx0 = p1.x + dx * t0
                const sy0 = p1.y + dy * t0
                const sx1 = p1.x + dx * t1
                const sy1 = p1.y + dy * t1
                const x1 = round4(Math.min(sx0, sx1) - halfT)
                const x2 = round4(Math.max(sx0, sx1) + halfT)
                const y1 = round4(Math.min(sy0, sy1) - halfT)
                const y2 = round4(Math.max(sy0, sy1) + halfT)
                boxes.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 })
            }
        }
    }
    return boxes
}
