import {
    splitIntoElevations,
    gridlineStations,
    polylineLength,
    projectSpanOntoWall,
    baysCoveredBySpan,
    boundaryDistanceOutward,
    buildRequiredBoundaryLine,
    pointToPolylineDistance,
} from './efsViewFactor'
import { canvasBays } from './efsCanvasBays'

export const EFS_ELEMENT_COLORS = {
    efsWall: '#eab308',
    efsBoundary: '#f97316',
    efsProtected: '#2563eb',
    efsUnprotected: '#ef4444',
}

/**
 * Draw the base EFS polylines (wall, boundary, protected/unprotected regions)
 * onto `context` using the same styling as Canvas.jsx. Used by offscreen export.
 */
export function drawEfsBasePolylines(context, {
    elements = [],
    efsActiveElevation = 0,
    efsWallLineWidth = 12,
    efsBoundaryLineWidth = 12,
    efsScreenshotMode = false,
}) {
    const efsWall = elements.find((el) => el.comments === 'efsWall')
    const elevs = efsWall?.points?.length >= 2 ? splitIntoElevations(efsWall.points) : []
    const actIdx = elevs.length ? Math.min(efsActiveElevation, elevs.length - 1) : 0

    for (const el of elements) {
        if (!el?.points || el.points.length < 2) continue
        const { comments, points } = el
        if (!['efsWall', 'efsBoundary', 'efsProtected', 'efsUnprotected'].includes(comments)) continue

        let strokeColor = EFS_ELEMENT_COLORS[comments] || '#111827'
        if (efsScreenshotMode && (comments === 'efsProtected' || comments === 'efsUnprotected') && elevs.length > 0) {
            const mid = points.reduce(
                (acc, p) => ({ x: acc.x + p.x / points.length, y: acc.y + p.y / points.length }),
                { x: 0, y: 0 },
            )
            let bestIdx = 0
            let bestD = Infinity
            elevs.forEach((e, idx) => {
                const d = pointToPolylineDistance(mid, e.points)
                if (d < bestD) { bestD = d; bestIdx = idx }
            })
            if (bestIdx !== actIdx) strokeColor = '#94a3b8'
        }

        context.save()
        context.strokeStyle = strokeColor
        context.lineWidth = comments === 'efsBoundary' ? efsBoundaryLineWidth : efsWallLineWidth
        context.lineCap = 'round'
        context.lineJoin = 'round'
        context.beginPath()
        context.moveTo(points[0].x, points[0].y)
        for (let i = 1; i < points.length; i++) {
            context.lineTo(points[i].x, points[i].y)
        }
        context.stroke()
        context.restore()
    }
}

/**
 * Draw the External Fire Spread overlay (bays, column markers, region shading,
 * boundary distance arrows/labels, needed-boundary locus & radiation fill,
 * and gridline squares/numbers) onto `context`.
 */
export function drawEfsOverlay(context, {
    elements = [],
    pixelsPerMesh = 1,
    efsColumnSpacing = 8,
    efsPopupOpen = false,
    efsCalcDone = false,
    efsActiveElevation = 0,
    efsProtectedByElev = {},
    efsRequiredByElev = {},
    efsEndSpacingByElev = {},
    efsShowDistanceArrows = true,
    efsShowDistances = true,
    efsShowGridSquares = true,
    efsShowGridNumbers = true,
    efsShowBayLabels = true,
    efsWallLineWidth = 12,
    efsArrowLineWidth = 1.5,
    efsNeededBoundaryLineWidth = 12,
    efsRadiationFillOpacity = 0.3,
    efsScreenshotMode = false,
}) {
    const wall = elements.find((el) => el.comments === 'efsWall')
    const boundary = elements.find((el) => el.comments === 'efsBoundary')
    const pxPerM = pixelsPerMesh * 10
    const spacingM = Number(efsColumnSpacing)
    if (!(wall?.points?.length >= 2) || !(spacingM > 0) || !(pxPerM > 0)) return

    const spacingPx = spacingM * pxPerM
    const losPts = wall.points
    const elevations = splitIntoElevations(wall.points)
    const activeIdx = elevations.length ? Math.min(efsActiveElevation, elevations.length - 1) : 0
    const face = elevations[activeIdx] || { points: wall.points }
    const facePts = face.points
    const showGridlineLabels = efsPopupOpen || efsCalcDone

    const optsForElev = (idx) => {
        const cfg = efsEndSpacingByElev[idx] || {}
        return {
            firstSpacing: cfg.firstEnabled && cfg.firstSpacing > 0 ? Number(cfg.firstSpacing) * pxPerM : undefined,
            lastSpacing: cfg.lastEnabled && cfg.lastSpacing > 0 ? Number(cfg.lastSpacing) * pxPerM : undefined,
        }
    }
    const activeOpts = optsForElev(activeIdx)
    const stations = gridlineStations(facePts, spacingPx, activeOpts)

    canvasBays(wall.points, spacingM, pxPerM, efsEndSpacingByElev).forEach((segment) => {
        const isOtherElev = efsScreenshotMode && segment.elevation !== activeIdx
        const protectedBay = (efsProtectedByElev[segment.elevation] || []).includes(segment.bay)
        context.save()
        context.strokeStyle = isOtherElev ? '#94a3b8' : (protectedBay ? '#2563eb' : '#ef4444')
        context.lineWidth = efsWallLineWidth
        context.beginPath()
        context.moveTo(segment.a.x, segment.a.y)
        context.lineTo(segment.b.x, segment.b.y)
        context.stroke()
        if (!isOtherElev) {
            const labelParts = []
            if (efsShowBayLabels) labelParts.push(`${protectedBay ? 'P' : 'U'}${segment.bay}`)
            if (efsShowDistances) labelParts.push(`${segment.length.toFixed(2)} m`)
            if (labelParts.length > 0) {
                context.fillStyle = context.strokeStyle
                context.font = 'bold 11px sans-serif'
                context.fillText(labelParts.join(' · '), (segment.a.x + segment.b.x) / 2 + 6, (segment.a.y + segment.b.y) / 2 - 18)
            }
        }
        context.restore()
    })

    if (efsShowGridSquares) {
        elevations.forEach((e, idx) => {
            if (idx === activeIdx) return
            gridlineStations(e.points, spacingPx, optsForElev(idx)).forEach((st) => {
                context.save()
                context.fillStyle = efsScreenshotMode ? 'rgba(148,163,184,0.5)' : 'rgba(234,179,8,0.5)'
                context.beginPath()
                context.rect(st.point.x - 3, st.point.y - 3, 6, 6)
                context.fill()
                context.restore()
            })
        })
    }

    const shadeBay = (bay, fill, stroke, label) => {
        const a = stations[bay - 1]
        const b = stations[bay]
        if (!a || !b) return
        const ang = Math.atan2(b.point.y - a.point.y, b.point.x - a.point.x)
        const w = 14
        const nx = -Math.sin(ang) * w
        const ny = Math.cos(ang) * w
        context.save()
        context.fillStyle = fill
        context.strokeStyle = stroke
        context.lineWidth = 1.5
        context.beginPath()
        context.moveTo(a.point.x + nx, a.point.y + ny)
        context.lineTo(b.point.x + nx, b.point.y + ny)
        context.lineTo(b.point.x - nx, b.point.y - ny)
        context.lineTo(a.point.x - nx, a.point.y - ny)
        context.closePath()
        context.fill()
        context.stroke()
        const mx = (a.point.x + b.point.x) / 2
        const my = (a.point.y + b.point.y) / 2
        context.font = 'bold 11px sans-serif'
        context.fillStyle = '#111827'
        context.fillText(label, mx - 8, my + 4)
        context.restore()
    }

    const faceWidthPx = polylineLength(facePts)
    elements
        .filter((el) => (el.comments === 'efsProtected' || el.comments === 'efsUnprotected') && el.points?.length >= 1)
        .forEach((el) => {
            const mid = el.points.reduce(
                (acc, p) => ({ x: acc.x + p.x / el.points.length, y: acc.y + p.y / el.points.length }),
                { x: 0, y: 0 },
            )
            let bestIdx = 0
            let bestD = Infinity
            elevations.forEach((e, idx) => {
                const d = pointToPolylineDistance(mid, e.points)
                if (d < bestD) { bestD = d; bestIdx = idx }
            })
            if (bestIdx !== activeIdx) return
            const protectedKind = el.comments === 'efsProtected'
            const { start, end } = projectSpanOntoWall(facePts, el.points)
            baysCoveredBySpan(faceWidthPx, spacingPx, start, end, activeOpts).forEach((bay) => {
                shadeBay(
                    bay,
                    protectedKind ? 'rgba(37,99,235,0.22)' : 'rgba(239,68,68,0.22)',
                    protectedKind ? '#2563eb' : '#ef4444',
                    protectedKind ? `Pr${bay}` : `Un${bay}`,
                )
            })
        })

    const drawBoundaryArrow = (from, to, distM) => {
        context.save()
        if (efsShowDistanceArrows) {
            context.strokeStyle = EFS_ELEMENT_COLORS.efsBoundary
            context.fillStyle = EFS_ELEMENT_COLORS.efsBoundary
            context.lineWidth = efsArrowLineWidth
            context.beginPath()
            context.moveTo(from.x, from.y)
            context.lineTo(to.x, to.y)
            context.stroke()
            const ang = Math.atan2(to.y - from.y, to.x - from.x)
            const head = 8
            context.beginPath()
            context.moveTo(to.x, to.y)
            context.lineTo(to.x - head * Math.cos(ang - Math.PI / 6), to.y - head * Math.sin(ang - Math.PI / 6))
            context.lineTo(to.x - head * Math.cos(ang + Math.PI / 6), to.y - head * Math.sin(ang + Math.PI / 6))
            context.closePath()
            context.fill()
        }
        if (efsShowDistances) {
            const mx = (from.x + to.x) / 2
            const my = (from.y + to.y) / 2
            const label = `${distM.toFixed(1)} m`
            context.font = 'bold 12px sans-serif'
            context.lineWidth = 3
            context.strokeStyle = 'black'
            context.strokeText(label, mx + 4, my - 4)
            context.fillStyle = 'white'
            context.fillText(label, mx + 4, my - 4)
        }
        context.restore()
    }

    if (boundary?.points?.length >= 2 && (efsShowDistanceArrows || efsShowDistances)) {
        stations.forEach((station) => {
            const arrow = boundaryDistanceOutward(facePts, station.dist, boundary.points, losPts)
            if (arrow.point) {
                drawBoundaryArrow(arrow.from, arrow.point, arrow.distance / pxPerM)
            } else {
                context.save()
                context.font = '12px sans-serif'
                context.fillStyle = '#b45309'
                context.fillText('No perpendicular intersection', station.point.x + 8, station.point.y + 20)
                context.restore()
            }
        })
    }

    const activeRequired = efsRequiredByElev[activeIdx]
    if (efsCalcDone && boundary?.points?.length >= 2 && Array.isArray(activeRequired) && activeRequired.length) {
        const requiredPx = activeRequired.map((d) => d * pxPerM)
        const line = buildRequiredBoundaryLine(facePts, boundary.points, spacingPx, requiredPx, losPts, activeOpts)
        const valid = line.filter((l) => l.point)
        if (valid.length >= 2) {
            context.save()
            const fillOpacity = Number.isFinite(efsRadiationFillOpacity) ? efsRadiationFillOpacity : 0.3
            if (fillOpacity > 0) {
                context.fillStyle = `rgba(249, 115, 22, ${fillOpacity})`
                context.beginPath()
                context.moveTo(valid[0].from.x, valid[0].from.y)
                for (let i = 0; i < valid.length; i++) context.lineTo(valid[i].point.x, valid[i].point.y)
                for (let i = valid.length - 1; i >= 0; i--) context.lineTo(valid[i].from.x, valid[i].from.y)
                context.closePath()
                context.fill()
            }
            context.strokeStyle = '#16a34a'
            context.lineWidth = efsNeededBoundaryLineWidth
            context.setLineDash([8, 5])
            context.beginPath()
            context.moveTo(valid[0].from.x, valid[0].from.y)
            context.lineTo(valid[0].point.x, valid[0].point.y)
            for (let i = 1; i < valid.length; i++) context.lineTo(valid[i].point.x, valid[i].point.y)
            context.lineTo(valid[valid.length - 1].from.x, valid[valid.length - 1].from.y)
            context.stroke()
            context.setLineDash([])
            context.restore()
        }
    }

    stations.forEach((st) => {
        const r = 5
        context.save()
        if (efsShowGridSquares) {
            context.fillStyle = EFS_ELEMENT_COLORS.efsWall
            context.strokeStyle = 'black'
            context.lineWidth = 1.5
            context.beginPath()
            context.rect(st.point.x - r, st.point.y - r, r * 2, r * 2)
            context.fill()
            context.stroke()
        }
        if (showGridlineLabels && efsShowGridNumbers) {
            const label = String(st.gridline)
            context.font = 'bold 12px sans-serif'
            context.lineWidth = 3
            context.strokeStyle = 'black'
            context.strokeText(label, st.point.x + r + 2, st.point.y - r - 2)
            context.fillStyle = 'white'
            context.fillText(label, st.point.x + r + 2, st.point.y - r - 2)
        }
        context.restore()
    })
}
