import {
    splitIntoElevations,
    gridlineStations,
    polylineLength,
    pointAtDistanceAlong,
    projectSpanOntoWall,
    baysCoveredBySpan,
    boundaryDistanceOutward,
    buildRequiredBoundaryLine,
    pointToPolylineDistance,
} from './efsViewFactor'
import { canvasBays } from './efsCanvasBays'
import {
    adjacentColumnsForStation,
    computeMultiDropShadowStations,
    hitColumnStation,
    snapMultiStartTarget,
    snapToElevation,
} from './efsColumnPlacement'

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
    efsColumnsByElev = {},
    efsColumnToolActive = false,
    efsColumnSubMode = 'single',
    efsColumnMultiSpacing = 8,
    efsColumnMultiCount = null,
    efsColumnMultiStart = null,
    efsColumnPickingStart = false,
    efsColumnStartDrag = null,
    efsColumnHoverPt = null,
    efsColumnDrag = null,
    efsSelectedColumns = null,
    efsColumnMarquee = null,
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
        const customStations = efsColumnsByElev?.[idx]
        return {
            firstSpacing: cfg.firstEnabled && cfg.firstSpacing > 0 ? Number(cfg.firstSpacing) * pxPerM : undefined,
            lastSpacing: cfg.lastEnabled && cfg.lastSpacing > 0 ? Number(cfg.lastSpacing) * pxPerM : undefined,
            customStations: Array.isArray(customStations) ? customStations.map((s) => Number(s) * pxPerM) : undefined,
        }
    }
    const activeOpts = optsForElev(activeIdx)
    const stations = gridlineStations(facePts, spacingPx, activeOpts)

    canvasBays(wall.points, spacingM, pxPerM, efsEndSpacingByElev, efsColumnsByElev).forEach((segment) => {
        const isOtherElev = (efsScreenshotMode || efsColumnToolActive) && segment.elevation !== activeIdx
        const isFocusedColumnElev = efsColumnToolActive && segment.elevation === activeIdx
        const protectedBay = (efsProtectedByElev[segment.elevation] || []).includes(segment.bay)
        context.save()
        if (isFocusedColumnElev) context.globalAlpha = 0.3
        context.strokeStyle = isOtherElev ? '#94a3b8' : (protectedBay ? '#2563eb' : '#ef4444')
        context.lineWidth = efsWallLineWidth
        context.beginPath()
        context.moveTo(segment.a.x, segment.a.y)
        context.lineTo(segment.b.x, segment.b.y)
        context.stroke()
        if (!isOtherElev) {
            context.globalAlpha = 1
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

    if (!efsColumnToolActive && boundary?.points?.length >= 2 && (efsShowDistanceArrows || efsShowDistances)) {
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
    if (!efsColumnToolActive && efsCalcDone && boundary?.points?.length >= 2 && Array.isArray(activeRequired) && activeRequired.length) {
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

    const drawOverlayPill = (x, y, text, bg = 'rgba(15, 23, 42, 0.88)', fg = '#ffffff') => {
        context.save()
        context.font = 'bold 11px sans-serif'
        const padX = 7
        const w = context.measureText(text).width + padX * 2
        const h = 20
        const bx = x - w / 2
        const by = y - h - 10
        context.fillStyle = bg
        context.beginPath()
        if (typeof context.roundRect === 'function') {
            context.roundRect(bx, by, w, h, 4)
        } else {
            context.rect(bx, by, w, h)
        }
        context.fill()
        context.fillStyle = fg
        context.fillText(text, bx + padX, by + 14)
        context.restore()
    }

    if (efsSelectedColumns?.indices?.length > 0 && elevations[efsSelectedColumns.elevIdx]?.points?.length >= 2) {
        const selIdx = efsSelectedColumns.elevIdx
        const selFacePts = elevations[selIdx].points
        const selOpts = optsForElev(selIdx)
        const selStations = gridlineStations(selFacePts, spacingPx, selOpts)
        const selInteriorPx = selStations.slice(1, -1).map((s) => s.dist)
        const deltaPx = (efsColumnDrag && efsColumnDrag.elevIdx === selIdx && efsColumnDrag.deltaM != null)
            ? efsColumnDrag.deltaM * pxPerM
            : 0
        let sumX = 0
        let sumY = 0
        let count = 0
        efsSelectedColumns.indices.forEach((idx) => {
            const dPx = selInteriorPx[idx]
            if (dPx == null) return
            const pt = pointAtDistanceAlong(selFacePts, dPx + deltaPx)
            sumX += pt.x
            sumY += pt.y
            count++
            context.save()
            context.beginPath()
            context.arc(pt.x, pt.y, 10, 0, Math.PI * 2)
            context.fillStyle = 'rgba(37, 99, 235, 0.25)'
            context.strokeStyle = '#2563eb'
            context.lineWidth = 2.5
            context.fill()
            context.stroke()
            context.restore()
        })
        if (count > 0 && !efsColumnDrag) {
            const cx = sumX / count
            const cy = sumY / count
            const label = count === 1
                ? '1 selected · Drag or Del'
                : `${count} selected · Drag to move · Del to remove`
            drawOverlayPill(cx, cy - 8, label, 'rgba(37, 99, 235, 0.94)')
        }
    }

    if (efsColumnMarquee) {
        const x = Math.min(efsColumnMarquee.x1, efsColumnMarquee.x2)
        const y = Math.min(efsColumnMarquee.y1, efsColumnMarquee.y2)
        const w = Math.abs(efsColumnMarquee.x2 - efsColumnMarquee.x1)
        const h = Math.abs(efsColumnMarquee.y2 - efsColumnMarquee.y1)
        context.save()
        context.fillStyle = 'rgba(37, 99, 235, 0.12)'
        context.strokeStyle = '#2563eb'
        context.lineWidth = 1.5
        context.setLineDash([5, 4])
        context.fillRect(x, y, w, h)
        context.strokeRect(x, y, w, h)
        context.restore()
    }

    if (efsColumnToolActive && facePts.length >= 2) {
        const faceWidthM = faceWidthPx / pxPerM
        const stationsM = stations.map((s) => s.dist / pxPerM)
        const existingInteriorM = stationsM.slice(1, -1)

        const drawPill = (x, y, text, bg = 'rgba(15, 23, 42, 0.88)', fg = '#ffffff') => {
            context.save()
            context.font = 'bold 11px sans-serif'
            const padX = 7
            const w = context.measureText(text).width + padX * 2
            const h = 20
            const bx = x - w / 2
            const by = y - h - 10
            context.fillStyle = bg
            context.beginPath()
            if (typeof context.roundRect === 'function') {
                context.roundRect(bx, by, w, h, 4)
            } else {
                context.rect(bx, by, w, h)
            }
            context.fill()
            context.fillStyle = fg
            context.fillText(text, bx + padX, by + 14)
            context.restore()
        }

        const drawShadowDot = (pt, active = true) => {
            context.save()
            context.beginPath()
            context.arc(pt.x, pt.y, active ? 7 : 6, 0, Math.PI * 2)
            if (active) {
                context.fillStyle = 'rgba(37, 99, 235, 0.35)'
                context.strokeStyle = '#2563eb'
                context.lineWidth = 2
                context.fill()
                context.stroke()
            } else {
                context.fillStyle = 'rgba(148, 163, 184, 0.22)'
                context.strokeStyle = 'rgba(100, 116, 139, 0.65)'
                context.lineWidth = 1.5
                context.setLineDash([3, 3])
                context.fill()
                context.stroke()
            }
            context.restore()
        }

        const drawSingleGuides = (distM, pt, excludeIdx = -1) => {
            const filteredM = excludeIdx >= 0
                ? [0, ...existingInteriorM.filter((_, idx) => idx !== excludeIdx), faceWidthM]
                : stationsM
            const adj = adjacentColumnsForStation(filteredM, distM)
            const leftPt = pointAtDistanceAlong(facePts, adj.leftM * pxPerM)
            const rightPt = pointAtDistanceAlong(facePts, adj.rightM * pxPerM)

            // Adjacent left/right bay labels
            drawPill((leftPt.x + pt.x) / 2, (leftPt.y + pt.y) / 2 - 4, `${adj.leftBayM.toFixed(2)} m`, 'rgba(37, 99, 235, 0.9)')
            drawPill((pt.x + rightPt.x) / 2, (pt.y + rightPt.y) / 2 - 4, `${adj.rightBayM.toFixed(2)} m`, 'rgba(37, 99, 235, 0.9)')

            // Extreme distance pill near the shadow dot
            const parts = []
            if (adj.leftM > 1e-4) parts.push(`Start: ${adj.fromStartM.toFixed(2)} m`)
            if (adj.rightM < faceWidthM - 1e-4) parts.push(`End: ${adj.fromEndM.toFixed(2)} m`)
            if (parts.length > 0) {
                drawPill(pt.x, pt.y + 34, parts.join(' · '), 'rgba(15, 23, 42, 0.88)')
            }
        }

        if (efsColumnDrag && efsColumnDrag.elevIdx === activeIdx) {
            const pt = pointAtDistanceAlong(facePts, efsColumnDrag.distM * pxPerM)
            drawShadowDot(pt, true)
            drawSingleGuides(efsColumnDrag.distM, pt, efsColumnDrag.interiorIndex)
        } else if (efsColumnSubMode === 'multi') {
            const multiSpacing = Number(efsColumnMultiSpacing) > 0 ? Number(efsColumnMultiSpacing) : spacingM
            const snapped = efsColumnHoverPt ? snapToElevation(facePts, efsColumnHoverPt, pxPerM) : null
            if (efsColumnPickingStart) {
                // Highlight both extremes and existing columns as snap targets
                [0, ...existingInteriorM, faceWidthM].forEach((s) => {
                    const pt = pointAtDistanceAlong(facePts, s * pxPerM)
                    context.save()
                    context.beginPath()
                    context.arc(pt.x, pt.y, 7, 0, Math.PI * 2)
                    context.fillStyle = 'rgba(16, 185, 129, 0.25)'
                    context.strokeStyle = '#059669'
                    context.lineWidth = 2
                    context.fill()
                    context.stroke()
                    context.restore()
                })
                const target = efsColumnHoverPt ? snapMultiStartTarget(facePts, stationsM, efsColumnHoverPt, pxPerM, 12) : null
                if (target) {
                    const pt = target.point
                    context.save()
                    context.beginPath()
                    context.arc(pt.x, pt.y, 8, 0, Math.PI * 2)
                    context.fillStyle = 'rgba(16, 185, 129, 0.45)'
                    context.strokeStyle = '#059669'
                    context.lineWidth = 2.5
                    context.fill()
                    context.stroke()
                    context.restore()
                    drawSingleGuides(target.distM, pt)
                    drawPill(pt.x, pt.y - 6, `Click to start here (${target.distM.toFixed(2)} m)`, 'rgba(5, 150, 105, 0.92)')
                }
                return
            }
            const isCustomized = Array.isArray(efsColumnsByElev?.[activeIdx])
            const anchorInteriorM = isCustomized ? existingInteriorM : []
            const effectiveStart = (efsColumnStartDrag && efsColumnStartDrag.elevIdx === activeIdx)
                ? { distM: efsColumnStartDrag.distM, dir: efsColumnStartDrag.dir }
                : efsColumnMultiStart
            const preview = computeMultiDropShadowStations(
                anchorInteriorM,
                faceWidthM,
                multiSpacing,
                snapped ? snapped.distM : null,
                efsColumnMultiCount,
                effectiveStart,
            )
            // Draw Start anchor ring
            const startPt = pointAtDistanceAlong(facePts, preview.anchorM * pxPerM)
            const hoveringStart = efsColumnHoverPt && Math.hypot(efsColumnHoverPt.x - startPt.x, efsColumnHoverPt.y - startPt.y) <= 12
            context.save()
            context.beginPath()
            context.arc(startPt.x, startPt.y, hoveringStart || efsColumnStartDrag ? 9 : 8, 0, Math.PI * 2)
            if (hoveringStart || efsColumnStartDrag) {
                context.fillStyle = 'rgba(16, 185, 129, 0.3)'
                context.fill()
            }
            context.strokeStyle = '#059669'
            context.lineWidth = 2.5
            context.stroke()
            context.restore()

            preview.dimmedStations.forEach((s) => {
                drawShadowDot(pointAtDistanceAlong(facePts, s * pxPerM), false)
            })
            preview.activeStations.forEach((s) => {
                drawShadowDot(pointAtDistanceAlong(facePts, s * pxPerM), true)
            })
            if (efsColumnStartDrag) {
                drawSingleGuides(preview.anchorM, startPt)
                drawPill(startPt.x, startPt.y - 8, `Start: ${preview.anchorM.toFixed(2)} m`, 'rgba(5, 150, 105, 0.92)')
            } else if (hoveringStart) {
                drawSingleGuides(preview.anchorM, startPt)
                drawPill(startPt.x, startPt.y - 8, `Start (${preview.anchorM.toFixed(1)} m) · Drag to move`, 'rgba(5, 150, 105, 0.92)')
            } else {
                // Show adjacent bay distance from Start anchor (if not on an existing station)
                // and from the last active shadow dot to the next existing column/extreme.
                const anchorOnExisting = stationsM.some((s) => Math.abs(s - preview.anchorM) < 1e-4)
                if (!anchorOnExisting && preview.anchorM > 1e-4 && preview.anchorM < faceWidthM - 1e-4) {
                    const adjAnchor = adjacentColumnsForStation(stationsM, preview.anchorM)
                    const oppM = preview.dir === 1 ? adjAnchor.leftM : adjAnchor.rightM
                    const oppBayM = preview.dir === 1 ? adjAnchor.leftBayM : adjAnchor.rightBayM
                    const oppPt = pointAtDistanceAlong(facePts, oppM * pxPerM)
                    drawPill((oppPt.x + startPt.x) / 2, (oppPt.y + startPt.y) / 2 - 4, `${oppBayM.toFixed(2)} m`, 'rgba(5, 150, 105, 0.9)')
                }
                if (preview.activeStations.length > 0) {
                    const lastDotM = preview.activeStations[preview.activeStations.length - 1]
                    const adjLast = adjacentColumnsForStation(stationsM, lastDotM)
                    const nextM = preview.dir === 1 ? adjLast.rightM : adjLast.leftM
                    const nextBayM = preview.dir === 1 ? adjLast.rightBayM : adjLast.leftBayM
                    const lastPt = pointAtDistanceAlong(facePts, lastDotM * pxPerM)
                    const nextPt = pointAtDistanceAlong(facePts, nextM * pxPerM)
                    drawPill((lastPt.x + nextPt.x) / 2, (lastPt.y + nextPt.y) / 2 - 4, `${nextBayM.toFixed(2)} m`, 'rgba(37, 99, 235, 0.9)')
                }
                const anchorPt = snapped?.point || (preview.activeStations.length
                    ? pointAtDistanceAlong(facePts, preview.activeStations[preview.activeStations.length - 1] * pxPerM)
                    : pointAtDistanceAlong(facePts, faceWidthPx / 2))
                const dirArrow = preview.dir === -1 ? '←' : '→'
                const label = preview.candidates.length === 0
                    ? 'No remaining space on elevation'
                    : `Drop ${preview.activeCount} of ${preview.candidates.length} · ${multiSpacing.toFixed(1)} m (${dirArrow})`
                drawPill(anchorPt.x, anchorPt.y - 6, label)
            }
        } else if (efsColumnHoverPt) {
            const hit = hitColumnStation(facePts, existingInteriorM, efsColumnHoverPt, pxPerM, 12)
            if (hit) {
                context.save()
                context.beginPath()
                context.arc(hit.point.x, hit.point.y, 10, 0, Math.PI * 2)
                context.strokeStyle = '#2563eb'
                context.lineWidth = 2.5
                context.stroke()
                context.restore()
                drawPill(hit.point.x, hit.point.y - 8, 'Drag to move · Right-click to remove')
            } else {
                const snapped = snapToElevation(facePts, efsColumnHoverPt, pxPerM)
                if (snapped && snapped.distM > 0.05 && snapped.distM < faceWidthM - 0.05) {
                    drawShadowDot(snapped.point, true)
                    drawSingleGuides(snapped.distM, snapped.point)
                }
            }
        }
    }
}
