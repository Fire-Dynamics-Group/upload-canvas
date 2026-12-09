/**
 * Elevation-PDF model for External Fire Spread.
 *
 * An elevation sheet is one PDF page. The engineer draws one or more named
 * facade rectangles on it (several elevations can share a sheet, or a sheet
 * can hold just one). Each facade has its own 2-point scale because the
 * drawings on a sheet are not necessarily at the same scale.
 *
 * Protected and unprotected rectangles are tagged areas on that facade. The
 * facade itself is the wall and is unprotected until protected areas are drawn.
 * Those areas are mapped into the same inputs the GA / site-plan flow already
 * uses: a BRE 135 enclosing-rectangle payload
 * `{ boundary_distance, width, height, has_suppression }` and BR 187
 * view-factor regions consumed by `buildEmitter` / `assessElevationBays`
 * (the elevation model from claude/efs-view-factor).
 */
import {
    baysCoveredBySpan,
    bre135ElevationsFromWall,
    outwardNormalAt,
    pointAtDistanceAlong,
    polylineLength,
    segmentDirAt,
    splitIntoElevations,
    subtractEmitterRect,
} from './efsViewFactor'

export function calibrateTwoPointScale(a, b, metres) {
    if (!a || !b || !(metres > 0)) return null
    const pixels = Math.hypot(b.x - a.x, b.y - a.y)
    if (!(pixels >= 2)) return null
    return {
        a: { x: a.x, y: a.y },
        b: { x: b.x, y: b.y },
        metres,
        pixels,
        pxPerMetre: pixels / metres,
    }
}

export function normaliseBox(p1, p2) {
    if (!p1 || !p2) return null
    const x = Math.min(p1.x, p2.x)
    const y = Math.min(p1.y, p2.y)
    const width = Math.abs(p2.x - p1.x)
    const height = Math.abs(p2.y - p1.y)
    if (!(width >= 4) || !(height >= 4)) return null
    return { x, y, width, height }
}

export function elevationsOnSheet(elevations, sheetId) {
    return (elevations || []).filter((e) => e.sheetId === sheetId)
}

// Site plan is floor 0 and the GA plan is floor 1. Elevation sheets follow.
export function assignElevationFloorNumber(existingSheets) {
    const used = new Set((existingSheets || []).map((s) => s.floorNumber))
    let n = 2
    while (used.has(n)) n += 1
    return n
}

export function intersectRect(a, b) {
    if (!a || !b) return null
    const x1 = Math.max(a.x, b.x)
    const y1 = Math.max(a.y, b.y)
    const x2 = Math.min(a.x + a.width, b.x + b.width)
    const y2 = Math.min(a.y + a.height, b.y + b.height)
    if (!(x2 > x1) || !(y2 > y1)) return null
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

export function unionRectArea(rects) {
    const rs = (rects || []).filter((r) => r && r.width > 0 && r.height > 0)
    if (!rs.length) return 0
    const xs = []
    for (const r of rs) xs.push(r.x, r.x + r.width)
    xs.sort((a, b) => a - b)
    let area = 0
    for (let i = 0; i < xs.length - 1; i++) {
        const x0 = xs[i]
        const x1 = xs[i + 1]
        if (!(x1 > x0)) continue
        const intervals = []
        for (const r of rs) {
            if (r.x < x1 && r.x + r.width > x0) intervals.push([r.y, r.y + r.height])
        }
        intervals.sort((a, b) => a[0] - b[0])
        let y0 = null
        let y1 = null
        for (const [a, b] of intervals) {
            if (y0 == null) { y0 = a; y1 = b; continue }
            if (a > y1) {
                area += (x1 - x0) * (y1 - y0)
                y0 = a
                y1 = b
            } else {
                y1 = Math.max(y1, b)
            }
        }
        if (y0 != null) area += (x1 - x0) * (y1 - y0)
    }
    return area
}

export function elevationAreaTotals(elevation) {
    const ppm = elevation?.scale?.pxPerMetre
    const facade = elevation?.box
    if (!(ppm > 0) || !facade || !(facade.width > 0) || !(facade.height > 0)) return null
    const toM2 = (px) => px / (ppm * ppm)
    const protectedRects = []
    const openingRects = []
    for (const area of elevation.areas || []) {
        const clipped = intersectRect(area.box, facade)
        if (!clipped) continue
        if (area.kind === 'protected') protectedRects.push(clipped)
        else if (area.kind === 'unprotected') openingRects.push(clipped)
    }
    const facadePx = facade.width * facade.height
    const protectedPx = unionRectArea(protectedRects)
    return {
        facadeAreaM2: toM2(facadePx),
        protectedAreaM2: toM2(protectedPx),
        unprotectedAreaM2: toM2(Math.max(0, facadePx - protectedPx)),
        openingsAreaM2: toM2(unionRectArea(openingRects)),
        widthM: facade.width / ppm,
        heightM: facade.height / ppm,
    }
}

export function linkBoundaryDistance(linkedFaceIndex, wallPoints, boundaryPoints) {
    if (linkedFaceIndex == null) return null
    const faces = bre135ElevationsFromWall(wallPoints, boundaryPoints)
    const face = faces.find((f) => f.index === linkedFaceIndex || f.elevationNumber === linkedFaceIndex)
    return face ? face.boundaryDistance : null
}

function polygonCentroid(points) {
    const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6
    const verts = points.length > 2 && same(points[0], points[points.length - 1]) ? points.slice(0, -1) : points
    const n = verts.length || 1
    let x = 0
    let y = 0
    for (const p of verts) { x += p.x; y += p.y }
    return { x: x / n, y: y / n }
}

// True when the plan polyline runs opposite the viewer's left-to-right as they
// stand outside the facade. The elevation drawing's left edge is the viewer's left.
export function facadeDrawnOppositeToViewer(facePoints, buildingPoints, boundaryPoints) {
    if (!facePoints || facePoints.length < 2) return false
    const length = polylineLength(facePoints)
    if (!(length > 0)) return false
    const mid = length / 2
    const dir = segmentDirAt(facePoints, mid)
    if (!dir) return false
    const los = buildingPoints && buildingPoints.length >= 2 ? buildingPoints : facePoints
    let outward = null
    if (boundaryPoints && boundaryPoints.length >= 2) {
        outward = outwardNormalAt(facePoints, mid, boundaryPoints, los)
    }
    if (!outward && buildingPoints && buildingPoints.length >= 3) {
        const c = polygonCentroid(buildingPoints)
        const p = pointAtDistanceAlong(facePoints, mid)
        const away = { x: p.x - c.x, y: p.y - c.y }
        const n1 = { x: -dir.y, y: dir.x }
        const n2 = { x: dir.y, y: -dir.x }
        const d1 = n1.x * away.x + n1.y * away.y
        const d2 = n2.x * away.x + n2.y * away.y
        outward = d1 >= d2 ? n1 : n2
    }
    if (!outward) return false
    // Viewer's left-to-right is the outward normal rotated 90° counter-clockwise.
    const ltr = { x: -outward.y, y: outward.x }
    return dir.x * ltr.x + dir.y * ltr.y < 0
}

function endOptsFor(endSpacingByElev, index0) {
    const cfg = endSpacingByElev?.[index0] || endSpacingByElev?.[String(index0)] || {}
    return {
        firstSpacing: cfg.firstEnabled && cfg.firstSpacing > 0 ? Number(cfg.firstSpacing) : undefined,
        lastSpacing: cfg.lastEnabled && cfg.lastSpacing > 0 ? Number(cfg.lastSpacing) : undefined,
    }
}

function stationsFor(columnsByElev, index0) {
    const stations = columnsByElev?.[index0] ?? columnsByElev?.[String(index0)]
    return Array.isArray(stations) ? stations : undefined
}

function regionFromArea(elevation, area, ppm, height, along, columnSpacing, stationOpts) {
    const clipped = intersectRect(area.box, elevation.box)
    if (!clipped) return null
    const facadeBottom = elevation.box.y + elevation.box.height
    const base = Math.max(0, Math.min(height, (facadeBottom - (clipped.y + clipped.height)) / ppm))
    const top = Math.max(0, Math.min(height, (facadeBottom - clipped.y) / ppm))
    let start = (clipped.x - elevation.box.x) / ppm
    let end = (clipped.x + clipped.width - elevation.box.x) / ppm
    const limit = along > 0 ? along : 0
    if (elevation._flip && limit > 0) {
        const mirroredStart = limit - end
        const mirroredEnd = limit - start
        start = mirroredStart
        end = mirroredEnd
    }
    const lo = Math.max(0, Math.min(limit, Math.min(start, end)))
    const hi = Math.max(0, Math.min(limit, Math.max(start, end)))
    start = lo
    end = hi
    if (!(end > start) || !(top > base)) return null
    const bays = baysCoveredBySpan(limit, columnSpacing, start, end, stationOpts)
    if (!bays.length) return null
    return {
        id: area.id,
        kind: area.kind === 'protected' ? 'protected' : 'unprotected',
        bays,
        base,
        top,
        start,
        end,
    }
}

// Facade rectangle minus protected rectangles. A horizontal protected band is
// also how a compartment floor is drawn (BR 187 Case 1). Compartments are not
// assessed independently yet; the band simply stops that strip radiating.
function radiatingRectangles(width, height, regions) {
    let pieces = [{ a: 0, b: width, vb: 0, vt: height }]
    for (const region of regions || []) {
        if (region.kind !== 'protected') continue
        pieces = subtractEmitterRect(pieces, {
            a: region.start,
            b: region.end,
            vb: region.base,
            vt: region.top,
        })
    }
    return pieces
}

export function elevationToCalcInputs(elevation, {
    boundaryDistance = null,
    hasSuppression = false,
    columnSpacing = 8,
    wallPoints: planWall = [],
    boundaryPoints: planBoundary = [],
    columnsByElev = {},
    endSpacingByElev = {},
} = {}) {
    const totals = elevationAreaTotals(elevation)
    if (!totals) return null
    const ppm = elevation.scale.pxPerMetre
    const drawingWidth = totals.widthM
    const height = totals.heightM
    const faces = planWall.length >= 2 ? splitIntoElevations(planWall) : []
    const face = elevation.linkedFaceIndex == null
        ? null
        : faces.find((item) => item.index === elevation.linkedFaceIndex) || null
    const usesPlanGeometry = Boolean(face)
    const faceLength = usesPlanGeometry ? polylineLength(face.points) : drawingWidth
    const index0 = usesPlanGeometry ? face.index - 1 : null
    const customStations = usesPlanGeometry ? stationsFor(columnsByElev, index0) : undefined
    const { firstSpacing, lastSpacing } = usesPlanGeometry
        ? endOptsFor(endSpacingByElev, index0)
        : { firstSpacing: undefined, lastSpacing: undefined }
    const stationOpts = { firstSpacing, lastSpacing, customStations }
    const autoFlip = usesPlanGeometry && facadeDrawnOppositeToViewer(face.points, planWall, planBoundary)
    const flip = elevation.flip == null ? autoFlip : elevation.flip === true
    const regions = (elevation.areas || [])
        .map((area) => regionFromArea(
            { ...elevation, _flip: flip },
            area,
            ppm,
            height,
            faceLength,
            columnSpacing,
            stationOpts,
        ))
        .filter(Boolean)
    const typed = elevation.boundaryDistance != null && elevation.boundaryDistance !== ''
        ? Number(elevation.boundaryDistance)
        : boundaryDistance
    const boundary = Number.isFinite(typed) ? typed : null
    const wallPoints = usesPlanGeometry
        ? face.points
        : [{ x: 0, y: 0 }, { x: drawingWidth, y: 0 }]
    const boundaryPoints = usesPlanGeometry
        ? (planBoundary || [])
        : (boundary != null && boundary > 0
            ? [{ x: 0, y: boundary }, { x: drawingWidth, y: boundary }]
            : [])
    const rectangles = radiatingRectangles(faceLength, height, regions)
    const brePayloads = rectangles.map((piece) => ({
        boundary_distance: boundary,
        width: piece.b - piece.a,
        height: piece.vt - piece.vb,
        has_suppression: Boolean(hasSuppression),
        start: piece.a,
        end: piece.b,
        base: piece.vb,
        top: piece.vt,
    }))
    return {
        id: elevation.id,
        name: elevation.name,
        sheetId: elevation.sheetId,
        linkedFaceIndex: elevation.linkedFaceIndex ?? null,
        width: faceLength,
        height,
        drawingWidthM: drawingWidth,
        drawingHeightM: height,
        boundary_distance: boundary,
        has_suppression: Boolean(hasSuppression),
        unprotectedAreaM2: totals.unprotectedAreaM2,
        protectedAreaM2: totals.protectedAreaM2,
        facadeAreaM2: totals.facadeAreaM2,
        openingsAreaM2: totals.openingsAreaM2,
        unprotectedPercent: totals.facadeAreaM2 > 0
            ? (totals.unprotectedAreaM2 / totals.facadeAreaM2) * 100
            : 0,
        brePayloads,
        wallPoints,
        boundaryPoints,
        buildingPoints: usesPlanGeometry ? planWall : null,
        customStations,
        firstSpacing,
        lastSpacing,
        usesPlanGeometry,
        flip,
        flipAuto: autoFlip,
        regions,
    }
}

export function mapElevationsToCalc(elevations, {
    wallPoints = [],
    boundaryPoints = [],
    hasSuppression = false,
    columnSpacing = 8,
    columnsByElev = {},
    endSpacingByElev = {},
} = {}) {
    return (elevations || []).map((elevation) => {
        const linked = elevation.boundaryDistance != null && elevation.boundaryDistance !== ''
            ? Number(elevation.boundaryDistance)
            : linkBoundaryDistance(elevation.linkedFaceIndex, wallPoints, boundaryPoints)
        return elevationToCalcInputs(elevation, {
            boundaryDistance: linked,
            hasSuppression,
            columnSpacing,
            wallPoints,
            boundaryPoints,
            columnsByElev,
            endSpacingByElev,
        })
    }).filter(Boolean)
}

export function serialiseElevationSheet(sheet) {
    if (!sheet) return null
    return {
        id: sheet.id,
        fileName: sheet.fileName || 'elevation.pdf',
        width: sheet.width,
        height: sheet.height,
        floorNumber: sheet.floorNumber,
    }
}

export function serialiseElevation(elevation) {
    if (!elevation) return null
    return {
        id: elevation.id,
        sheetId: elevation.sheetId,
        name: elevation.name || 'Elevation',
        box: elevation.box,
        scale: elevation.scale || null,
        linkedFaceIndex: elevation.linkedFaceIndex ?? null,
        boundaryDistance: elevation.boundaryDistance ?? null,
        flip: elevation.flip === true ? true : elevation.flip === false ? false : null,
        areas: (elevation.areas || []).map((area) => ({
            id: area.id,
            kind: area.kind === 'protected' ? 'protected' : 'unprotected',
            box: area.box,
        })),
    }
}
