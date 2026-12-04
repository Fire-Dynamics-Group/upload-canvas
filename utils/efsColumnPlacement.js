import {
    arcLengthOfClosestPoint,
    columnPositions,
    pointAtDistanceAlong,
    polylineLength,
} from './efsViewFactor'

const EPS = 1e-6

/**
 * Normalise an array of interior column stations (metres) strictly within
 * (0, width) and deduplicate stations within `EPS`.
 */
export function normaliseInteriorStations(stations, width) {
    if (!(width > 0) || !Array.isArray(stations)) return []
    const sorted = stations
        .map(Number)
        .filter((s) => Number.isFinite(s) && s > EPS && s < width - EPS)
        .sort((a, b) => a - b)
    const out = []
    for (const s of sorted) {
        if (!out.length || s - out[out.length - 1] > 1e-4) {
            out.push(s)
        }
    }
    return out
}

/**
 * Resolve full [0, ...interior, width] stations for an elevation.
 * When `customInterior` is an array (including `[]`), those explicit interior
 * stations are used. When null/undefined, falls back to procedural `columnPositions`.
 */
export function resolveElevationStations(width, spacing, customInterior, endOpts = {}) {
    if (!(width > 0)) return [0]
    if (Array.isArray(customInterior)) {
        return [0, ...normaliseInteriorStations(customInterior, width), width]
    }
    return columnPositions(width, spacing, endOpts)
}

/**
 * Extract interior stations (excluding 0 and width) from a full station list.
 */
export function interiorFromStations(stations, width) {
    return normaliseInteriorStations(stations, width)
}

/**
 * Project a canvas cursor point onto the active elevation polyline.
 * Returns { distPx, distM, point, faceLengthPx, faceLengthM } or null.
 */
export function snapToElevation(facePoints, cursorPt, pxPerM) {
    if (!facePoints || facePoints.length < 2 || !cursorPt || !(pxPerM > 0)) return null
    const faceLengthPx = polylineLength(facePoints)
    if (!(faceLengthPx > 0)) return null
    const distPx = arcLengthOfClosestPoint(facePoints, cursorPt)
    const point = pointAtDistanceAlong(facePoints, distPx)
    return {
        distPx,
        distM: distPx / pxPerM,
        point,
        faceLengthPx,
        faceLengthM: faceLengthPx / pxPerM,
    }
}

/**
 * Given full sorted stations [0, ..., widthM] and a candidate station `targetM`,
 * compute distances to the left/right adjacent columns and to the elevation extremes.
 */
export function adjacentColumnsForStation(stationsM, targetM) {
    if (!Array.isArray(stationsM) || stationsM.length < 2) {
        return {
            leftM: 0,
            rightM: targetM,
            leftBayM: targetM,
            rightBayM: 0,
            fromStartM: targetM,
            fromEndM: 0,
        }
    }
    const startM = stationsM[0]
    const endM = stationsM[stationsM.length - 1]
    const clamped = Math.max(startM, Math.min(endM, targetM))

    let leftM = startM
    let rightM = endM
    for (const s of stationsM) {
        if (s < clamped - 1e-4) leftM = s
        else if (s > clamped + 1e-4) {
            rightM = s
            break
        }
    }
    return {
        leftM,
        rightM,
        leftBayM: clamped - leftM,
        rightBayM: rightM - clamped,
        fromStartM: clamped - startM,
        fromEndM: endM - clamped,
    }
}

/**
 * Compute shadow-dot stations for Multi-drop mode along an elevation.
 * Starts from the last placed interior column (or 0 if none) and steps by `spacingM`
 * up to (but not including) `widthM`.
 *
 * `cursorDistM` (optional): when hovering along the wall, lights up shadow dots up to
 * the cursor position (keeping at least 1 dot if any exist).
 * `maxCount` (optional): explicit cap from the `-` / `+` stepper.
 */
export function computeMultiDropShadowStations(
    existingInteriorM,
    widthM,
    spacingM,
    cursorDistM = null,
    maxCount = null,
    startAnchor = null,
) {
    if (!(widthM > 0) || !(spacingM > 0)) {
        return { anchorM: 0, dir: 1, candidates: [], activeCount: 0, activeStations: [], dimmedStations: [] }
    }
    const cleanExisting = normaliseInteriorStations(existingInteriorM || [], widthM)
    const anchorM = startAnchor && Number.isFinite(startAnchor.distM)
        ? Math.max(0, Math.min(widthM, startAnchor.distM))
        : (cleanExisting.length ? cleanExisting[cleanExisting.length - 1] : 0)

    let dir = startAnchor?.dir === -1 ? -1 : 1
    if (anchorM <= 1e-4) dir = 1
    else if (anchorM >= widthM - 1e-4) dir = -1
    else if (cursorDistM != null && Number.isFinite(cursorDistM)) {
        dir = cursorDistM < anchorM - 1e-4 ? -1 : 1
    }

    const fullStations = [0, ...cleanExisting, widthM]
    let limitM = dir === 1 ? widthM : 0
    if (dir === 1) {
        const next = fullStations.find((s) => s > anchorM + 1e-4)
        if (next != null) limitM = next
    } else {
        for (let i = fullStations.length - 1; i >= 0; i--) {
            if (fullStations[i] < anchorM - 1e-4) {
                limitM = fullStations[i]
                break
            }
        }
    }

    const candidates = []
    let x = anchorM + dir * spacingM
    while (dir === 1 ? x < limitM - 1e-4 : x > limitM + 1e-4) {
        candidates.push(x)
        x += dir * spacingM
    }

    let activeCount = candidates.length
    if (cursorDistM != null && Number.isFinite(cursorDistM) && candidates.length > 0) {
        let countByCursor = 0
        for (const s of candidates) {
            if (dir === 1 ? s <= cursorDistM + spacingM * 0.25 : s >= cursorDistM - spacingM * 0.25) {
                countByCursor++
            }
        }
        activeCount = Math.max(1, countByCursor)
    }
    if (maxCount != null && Number.isFinite(maxCount)) {
        activeCount = Math.min(activeCount, Math.max(0, Math.floor(maxCount)))
    }

    return {
        anchorM,
        dir,
        candidates,
        activeCount,
        activeStations: candidates.slice(0, activeCount),
        dimmedStations: candidates.slice(activeCount),
    }
}

/**
 * Snap a cursor point to the nearest elevation extreme (0 or widthM),
 * existing interior column, or along the elevation polyline for Multi-drop start.
 */
export function snapMultiStartTarget(facePoints, stationsM, cursorPt, pxPerM, tolerancePx = 12) {
    const snapped = snapToElevation(facePoints, cursorPt, pxPerM)
    if (!snapped) return null
    let bestDistM = snapped.distM
    let bestD = tolerancePx
    for (const s of (stationsM || [])) {
        const pt = pointAtDistanceAlong(facePoints, s * pxPerM)
        const d = Math.hypot(cursorPt.x - pt.x, cursorPt.y - pt.y)
        if (d <= bestD) {
            bestD = d
            bestDistM = s
        }
    }
    const dir = bestDistM >= snapped.faceLengthM - 1e-4 ? -1 : 1
    return { distM: bestDistM, dir, point: pointAtDistanceAlong(facePoints, bestDistM * pxPerM), faceLengthM: snapped.faceLengthM }
}

/**
 * Hit-test interior column dots on `facePoints` in canvas pixel coordinates.
 * Returns { interiorIndex, distM, point } or null.
 */
export function hitColumnStation(facePoints, interiorM, cursorPt, pxPerM, tolerancePx = 10) {
    if (!facePoints || facePoints.length < 2 || !Array.isArray(interiorM) || !cursorPt || !(pxPerM > 0)) {
        return null
    }
    let best = null
    let bestD = tolerancePx
    interiorM.forEach((distM, interiorIndex) => {
        const pt = pointAtDistanceAlong(facePoints, distM * pxPerM)
        const d = Math.hypot(cursorPt.x - pt.x, cursorPt.y - pt.y)
        if (d <= bestD) {
            bestD = d
            best = { interiorIndex, distM, point: pt }
        }
    })
    return best
}

/**
 * Return indices of interior columns whose canvas point falls inside `box`
 * ({ x1, y1, x2, y2 }).
 */
export function columnsInSelectionBox(facePoints, interiorM, box, pxPerM) {
    if (!facePoints || facePoints.length < 2 || !Array.isArray(interiorM) || !box || !(pxPerM > 0)) {
        return []
    }
    const minX = Math.min(box.x1, box.x2)
    const maxX = Math.max(box.x1, box.x2)
    const minY = Math.min(box.y1, box.y2)
    const maxY = Math.max(box.y1, box.y2)
    const out = []
    interiorM.forEach((distM, idx) => {
        const pt = pointAtDistanceAlong(facePoints, distM * pxPerM)
        if (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY) {
            out.push(idx)
        }
    })
    return out
}

/**
 * Compute [minDeltaM, maxDeltaM] for shifting `selectedIndices` together along
 * an elevation of length `widthM` without crossing adjacent unselected columns.
 */
export function groupDeltaBounds(interiorM, selectedIndices, widthM) {
    if (!Array.isArray(interiorM) || !Array.isArray(selectedIndices) || !selectedIndices.length) {
        return { minDeltaM: 0, maxDeltaM: 0 }
    }
    const sel = new Set(selectedIndices)
    let minDeltaM = -Infinity
    let maxDeltaM = Infinity
    for (const idx of selectedIndices) {
        const cur = interiorM[idx]
        if (!Number.isFinite(cur)) continue
        let leftBound = 0
        for (let i = idx - 1; i >= 0; i--) {
            if (!sel.has(i)) { leftBound = interiorM[i]; break }
        }
        let rightBound = widthM
        for (let i = idx + 1; i < interiorM.length; i++) {
            if (!sel.has(i)) { rightBound = interiorM[i]; break }
        }
        minDeltaM = Math.max(minDeltaM, leftBound + 0.1 - cur)
        maxDeltaM = Math.min(maxDeltaM, rightBound - 0.1 - cur)
    }
    if (minDeltaM > maxDeltaM) return { minDeltaM: 0, maxDeltaM: 0 }
    return { minDeltaM, maxDeltaM }
}

/**
 * Shift `selectedIndices` by `deltaM`, clamped within `groupDeltaBounds`.
 */
export function shiftColumnGroup(interiorM, selectedIndices, deltaM, widthM) {
    const { minDeltaM, maxDeltaM } = groupDeltaBounds(interiorM, selectedIndices, widthM)
    const clamped = Math.max(minDeltaM, Math.min(maxDeltaM, deltaM))
    const sel = new Set(selectedIndices)
    return interiorM.map((s, idx) => (sel.has(idx) ? s + clamped : s))
}

/**
 * Preserve protected bay selections across column station edits by matching
 * each old protected bay's [start, end] span against new bays (by midpoint).
 */
export function remapProtectedBays(oldXs, newXs, oldProtectedBays) {
    if (!Array.isArray(oldProtectedBays) || !oldProtectedBays.length) return []
    if (!Array.isArray(oldXs) || oldXs.length < 2 || !Array.isArray(newXs) || newXs.length < 2) {
        return []
    }
    const protectedSpans = oldProtectedBays
        .filter((b) => b >= 1 && b < oldXs.length)
        .map((b) => [oldXs[b - 1], oldXs[b]])

    const next = []
    for (let i = 1; i < newXs.length; i++) {
        const mid = (newXs[i - 1] + newXs[i]) / 2
        if (protectedSpans.some(([a, b]) => mid >= a - 1e-6 && mid <= b + 1e-6)) {
            next.push(i)
        }
    }
    return next
}
