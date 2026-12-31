/**
 * Compute 2D axis-aligned wall rectangles (in canvas pixels) matching the exact
 * FDS &OBST extrusion rules in `backendForNextApp/fds.py` (`points_to_fds_wall_points`):
 * - Vertical segments extrude +wtPx in X: [x, x + wtPx], Y: [min(y1,y2) - wtPx, max(y1,y2)]
 * - Horizontal segments extrude -wtPx in Y: [y - wtPx, y], X: [min(x1,x2), max(x1,x2) + wtPx]
 * - Angled segments rasterize into stepped wtPx x wtPx blocks
 */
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
            const steps = Math.max(1, Math.ceil(dist / wtPx))
            for (let s = 0; s < steps; s++) {
                const t = steps === 1 ? 0.5 : s / (steps - 1)
                const cx = p1.x + dx * t
                const cy = p1.y + dy * t
                boxes.push({ x: cx - wtPx / 2, y: cy - wtPx / 2, width: wtPx, height: wtPx })
            }
        }
    }
    return boxes
}
