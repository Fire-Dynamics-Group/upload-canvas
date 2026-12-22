/**
 * Compute pixel and calibrated metre distance between two canvas points.
 * Never mutates scale or elements.
 */
export function formatMeasuredDistance(p1, p2, pixelsPerMesh, hasScale) {
    if (!p1 || !p2) return { distPx: 0, meters: null, label: '' }
    const distPx = Math.hypot(p2.x - p1.x, p2.y - p1.y)
    if (hasScale && pixelsPerMesh > 0) {
        const pxPerM = pixelsPerMesh * 10
        const meters = distPx / pxPerM
        return {
            distPx,
            meters,
            label: `${meters.toFixed(2)} m`,
        }
    }
    return {
        distPx,
        meters: null,
        label: `${Math.round(distPx)} px (uncalibrated)`,
    }
}
