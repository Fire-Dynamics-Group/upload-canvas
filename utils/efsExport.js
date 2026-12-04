import JSZip from 'jszip'
import { saveAs } from 'file-saver'
import {
    splitIntoElevations,
    gridlineStations,
    boundaryDistanceOutward,
    buildRequiredBoundaryLine,
} from './efsViewFactor'
import { assessCanvasElevation } from './efsCanvasBays'
import { drawEfsBasePolylines, drawEfsOverlay } from './efsCanvasOverlay'

const COMPASS_LABELS = [
    'North',
    'North-East',
    'East',
    'South-East',
    'South',
    'South-West',
    'West',
    'North-West',
]

/**
 * Suggest a cardinal/intercardinal label (e.g. "North-East") from a face's
 * outward vector relative to the building centroid (canvas +x = East, -y = North).
 */
export function suggestCompassLabel(facePoints, buildingPoints = []) {
    if (!facePoints?.length) return 'Elevation'
    const mid = facePoints.reduce(
        (acc, p) => ({ x: acc.x + p.x / facePoints.length, y: acc.y + p.y / facePoints.length }),
        { x: 0, y: 0 },
    )
    const rawRef = buildingPoints.length >= 3 ? buildingPoints : facePoints
    const isClosed = rawRef.length > 2 && Math.hypot(
        rawRef[0].x - rawRef[rawRef.length - 1].x,
        rawRef[0].y - rawRef[rawRef.length - 1].y,
    ) < 1e-6
    const refPts = isClosed ? rawRef.slice(0, -1) : rawRef
    const centroid = refPts.reduce(
        (acc, p) => ({ x: acc.x + p.x / refPts.length, y: acc.y + p.y / refPts.length }),
        { x: 0, y: 0 },
    )
    let dx = mid.x - centroid.x
    let dy = mid.y - centroid.y

    if (Math.hypot(dx, dy) < 1e-3 && facePoints.length >= 2) {
        const a = facePoints[0]
        const b = facePoints[facePoints.length - 1]
        dx = -(b.y - a.y)
        dy = b.x - a.x
    }

    // Angle clockwise from North (-y axis): 0 = North, 90 = East, 180 = South, 270 = West.
    const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
    const idx = Math.round(deg / 45) % 8
    return COMPASS_LABELS[idx]
}

/**
 * Return true when an elevation face runs predominantly vertically (steeper than 45°),
 * so rotating 90° makes it horizontal for report pages.
 */
export function shouldRotateHorizontal(facePoints) {
    if (!facePoints || facePoints.length < 2) return false
    const a = facePoints[0]
    const b = facePoints[facePoints.length - 1]
    return Math.abs(b.y - a.y) > Math.abs(b.x - a.x)
}

function clampCropBox(minX, minY, maxX, maxY, canvasDimensions, paddingRatio) {
    const cw = Math.max(1, canvasDimensions?.width || 1)
    const ch = Math.max(1, canvasDimensions?.height || 1)
    const span = Math.max(maxX - minX, maxY - minY, 1)
    const pad = Math.max(40, span * paddingRatio)

    const x0 = Math.max(0, Math.floor(minX - pad))
    const y0 = Math.max(0, Math.floor(minY - pad))
    const x1 = Math.min(cw, Math.ceil(maxX + pad))
    const y1 = Math.min(ch, Math.ceil(maxY + pad))
    return {
        x: x0,
        y: y0,
        width: Math.max(1, x1 - x0),
        height: Math.max(1, y1 - y0),
    }
}

/**
 * Compute a tight crop rectangle around a single elevation, its facing boundary
 * intersections, and its needed-boundary locus.
 */
export function computeElevationCropBox({
    facePoints,
    boundaryPoints = [],
    buildingPoints = [],
    spacingPx = 80,
    requiredPx = [],
    endOpts = {},
    canvasDimensions = { width: 1200, height: 800 },
    paddingRatio = 0.15,
}) {
    if (!facePoints?.length) {
        return { x: 0, y: 0, width: canvasDimensions.width || 1200, height: canvasDimensions.height || 800 }
    }

    const pts = [...facePoints]
    const losPts = buildingPoints.length >= 2 ? buildingPoints : facePoints
    const stations = spacingPx > 0 ? gridlineStations(facePoints, spacingPx, endOpts) : []

    if (boundaryPoints.length >= 2) {
        for (const st of stations) {
            const hit = boundaryDistanceOutward(facePoints, st.dist, boundaryPoints, losPts)
            if (hit?.point) pts.push(hit.point)
        }
        if (Array.isArray(requiredPx) && requiredPx.length > 0 && spacingPx > 0) {
            const reqLine = buildRequiredBoundaryLine(facePoints, boundaryPoints, spacingPx, requiredPx, losPts, endOpts)
            for (const item of reqLine) {
                if (item?.point) pts.push(item.point)
            }
        }
    }

    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const p of pts) {
        if (p.x < minX) minX = p.x
        if (p.y < minY) minY = p.y
        if (p.x > maxX) maxX = p.x
        if (p.y > maxY) maxY = p.y
    }

    return clampCropBox(minX, minY, maxX, maxY, canvasDimensions, paddingRatio)
}

/**
 * Compute a crop rectangle framing the entire building outline + boundary.
 */
export function computeSitePlanCropBox({
    wallPoints = [],
    boundaryPoints = [],
    canvasDimensions = { width: 1200, height: 800 },
    paddingRatio = 0.08,
}) {
    const pts = [...wallPoints, ...boundaryPoints]
    if (pts.length < 2) {
        return { x: 0, y: 0, width: canvasDimensions.width || 1200, height: canvasDimensions.height || 800 }
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const p of pts) {
        if (p.x < minX) minX = p.x
        if (p.y < minY) minY = p.y
        if (p.x > maxX) maxX = p.x
        if (p.y > maxY) maxY = p.y
    }
    return clampCropBox(minX, minY, maxX, maxY, canvasDimensions, paddingRatio)
}

function canvasToPngResult(canvas, extra = {}) {
    return new Promise((resolve, reject) => {
        const dataUrl = canvas.toDataURL('image/png')
        canvas.toBlob((blob) => {
            if (!blob) {
                reject(new Error('Failed to encode PNG image'))
                return
            }
            resolve({ blob, dataUrl, width: canvas.width, height: canvas.height, ...extra })
        }, 'image/png')
    })
}

function drawCroppedPdf(ctx, pdfCanvas, crop, outW, outH) {
    if (!pdfCanvas) {
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, outW, outH)
        return
    }
    const scaleX = pdfCanvas.width / (crop.canvasWidth || pdfCanvas.width)
    const scaleY = pdfCanvas.height / (crop.canvasHeight || pdfCanvas.height)
    ctx.drawImage(
        pdfCanvas,
        crop.x * scaleX,
        crop.y * scaleY,
        crop.width * scaleX,
        crop.height * scaleY,
        0,
        0,
        outW,
        outH,
    )
}

/**
 * Render the Site Plan Overview (like Figure 4) with clean callout labels for
 * the selected elevations.
 */
export async function renderSitePlanOverview({
    pdfCanvas,
    state,
    selectedElevations = [],
    paddingRatio = 0.08,
    maxDim = 2200,
}) {
    const wall = (state.elements || []).find((el) => el.comments === 'efsWall')
    const boundary = (state.elements || []).find((el) => el.comments === 'efsBoundary')
    const dims = state.canvasDimensions?.width ? state.canvasDimensions : {
        width: pdfCanvas?.width || 1200,
        height: pdfCanvas?.height || 800,
    }
    const crop = computeSitePlanCropBox({
        wallPoints: wall?.points || [],
        boundaryPoints: boundary?.points || [],
        canvasDimensions: dims,
        paddingRatio,
    })

    const scale = Math.min(2, maxDim / Math.max(crop.width, crop.height))
    const outW = Math.max(1, Math.round(crop.width * scale))
    const outH = Math.max(1, Math.round(crop.height * scale))

    const offscreen = document.createElement('canvas')
    offscreen.width = outW
    offscreen.height = outH
    const ctx = offscreen.getContext('2d')

    drawCroppedPdf(ctx, pdfCanvas, { ...crop, canvasWidth: dims.width, canvasHeight: dims.height }, outW, outH)

    ctx.save()
    ctx.scale(scale, scale)
    ctx.translate(-crop.x, -crop.y)
    drawEfsBasePolylines(ctx, {
        elements: state.elements,
        efsActiveElevation: 0,
        efsWallLineWidth: state.efsWallLineWidth,
        efsBoundaryLineWidth: state.efsBoundaryLineWidth,
        efsScreenshotMode: false,
    })

    const fontSize = Math.max(14, Math.round(crop.width / 55))
    const drawCalloutPill = (text, x, y, color) => {
        ctx.save()
        ctx.font = `bold ${fontSize}px sans-serif`
        const textW = ctx.measureText(text).width
        const padX = Math.round(fontSize * 0.6)
        const boxW = textW + padX * 2
        const boxH = Math.round(fontSize * 1.7)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)'
        ctx.strokeStyle = color
        ctx.lineWidth = Math.max(1.5, fontSize / 10)
        ctx.beginPath()
        ctx.rect(x - boxW / 2, y - boxH / 2, boxW, boxH)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = color
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(text, x, y)
        ctx.restore()
    }

    // Draw clean callout pills for each checked elevation.
    const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
    const centroid = wall?.points?.length
        ? wall.points.reduce((a, p) => ({ x: a.x + p.x / wall.points.length, y: a.y + p.y / wall.points.length }), { x: 0, y: 0 })
        : { x: dims.width / 2, y: dims.height / 2 }

    for (const item of selectedElevations) {
        const face = elevations[item.index]
        if (!face?.points?.length) continue
        const mid = face.points.reduce(
            (a, p) => ({ x: a.x + p.x / face.points.length, y: a.y + p.y / face.points.length }),
            { x: 0, y: 0 },
        )
        // Nudge label slightly inward toward building centroid so it sits cleanly inside the face.
        const vx = centroid.x - mid.x
        const vy = centroid.y - mid.y
        const vLen = Math.hypot(vx, vy) || 1
        const offset = Math.min(28, vLen * 0.18)
        const lx = mid.x + (vx / vLen) * offset
        const ly = mid.y + (vy / vLen) * offset
        drawCalloutPill(item.label, lx, ly, '#1e3a8a')
    }

    // Draw "Notional Boundary Line" callout in the same orange as the boundary polyline.
    if (boundary?.points?.length >= 2) {
        let bestMid = {
            x: (boundary.points[0].x + boundary.points[1].x) / 2,
            y: (boundary.points[0].y + boundary.points[1].y) / 2,
        }
        for (let i = 0; i < boundary.points.length - 1; i++) {
            const a = boundary.points[i]
            const b = boundary.points[i + 1]
            const my = (a.y + b.y) / 2
            if (my < bestMid.y) {
                bestMid = { x: (a.x + b.x) / 2, y: my }
            }
        }
        drawCalloutPill('Notional Boundary Line', bestMid.x, bestMid.y, '#f97316')
    }
    ctx.restore()

    return canvasToPngResult(offscreen)
}

/**
 * Render a single elevation diagram suitable for a report, cropped to the
 * elevation + facing boundary + needed-boundary locus, with optional 90° rotation.
 */
export async function renderElevationImage({
    pdfCanvas,
    state,
    elevationIndex,
    rotateHorizontal = true,
    paddingRatio = 0.15,
    maxDim = 2200,
}) {
    const wall = (state.elements || []).find((el) => el.comments === 'efsWall')
    const boundary = (state.elements || []).find((el) => el.comments === 'efsBoundary')
    const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
    const face = elevations[elevationIndex]
    if (!face) throw new Error(`Elevation ${elevationIndex + 1} not found`)

    const dims = state.canvasDimensions?.width ? state.canvasDimensions : {
        width: pdfCanvas?.width || 1200,
        height: pdfCanvas?.height || 800,
    }
    const pxPerM = (state.pixelsPerMesh || 1) * 10
    const spacingPx = Number(state.efsColumnSpacing || 8) * pxPerM
    const cfg = (state.efsEndSpacingByElev || {})[elevationIndex] || {}
    const customStations = (state.efsColumnsByElev || {})[elevationIndex]
    const endOpts = {
        firstSpacing: cfg.firstEnabled && cfg.firstSpacing > 0 ? Number(cfg.firstSpacing) * pxPerM : undefined,
        lastSpacing: cfg.lastEnabled && cfg.lastSpacing > 0 ? Number(cfg.lastSpacing) * pxPerM : undefined,
        customStations: Array.isArray(customStations) ? customStations.map((s) => Number(s) * pxPerM) : undefined,
    }

    // Auto-calculate required distances if this elevation hasn't been run yet.
    let efsRequiredByElev = state.efsRequiredByElev || {}
    let requiredM = efsRequiredByElev[elevationIndex]
    if ((!Array.isArray(requiredM) || !requiredM.length) && state.convertedPoints?.length) {
        const calc = assessCanvasElevation(state, elevationIndex)
        if (calc?.requiredDistances?.length) {
            requiredM = calc.requiredDistances
            efsRequiredByElev = { ...efsRequiredByElev, [elevationIndex]: requiredM }
        }
    }
    const requiredPx = Array.isArray(requiredM) ? requiredM.map((d) => d * pxPerM) : []

    const crop = computeElevationCropBox({
        facePoints: face.points,
        boundaryPoints: boundary?.points || [],
        buildingPoints: wall.points,
        spacingPx,
        requiredPx,
        endOpts,
        canvasDimensions: dims,
        paddingRatio,
    })

    const rotate = Boolean(rotateHorizontal && shouldRotateHorizontal(face.points))
    const scale = Math.min(2, maxDim / Math.max(crop.width, crop.height))
    const unrotW = Math.max(1, Math.round(crop.width * scale))
    const unrotH = Math.max(1, Math.round(crop.height * scale))

    // Render unrotated crop first, then rotate cleanly if needed so PDF + vector align pixel-for-pixel.
    const work = document.createElement('canvas')
    work.width = unrotW
    work.height = unrotH
    const wctx = work.getContext('2d')

    drawCroppedPdf(wctx, pdfCanvas, { ...crop, canvasWidth: dims.width, canvasHeight: dims.height }, unrotW, unrotH)

    wctx.save()
    wctx.scale(scale, scale)
    wctx.translate(-crop.x, -crop.y)
    drawEfsBasePolylines(wctx, {
        elements: state.elements,
        efsActiveElevation: elevationIndex,
        efsWallLineWidth: state.efsWallLineWidth,
        efsBoundaryLineWidth: state.efsBoundaryLineWidth,
        efsScreenshotMode: true,
    })
    drawEfsOverlay(wctx, {
        ...state,
        efsActiveElevation: elevationIndex,
        efsRequiredByElev,
        efsCalcDone: Boolean(state.efsCalcDone || requiredPx.length > 0),
        efsScreenshotMode: true,
    })
    wctx.restore()

    if (!rotate) {
        return canvasToPngResult(work, { rotated: false })
    }

    // Orient so outward normal points down (+y): wall sits near top, boundary below.
    const centroid = wall.points.reduce(
        (a, p) => ({ x: a.x + p.x / wall.points.length, y: a.y + p.y / wall.points.length }),
        { x: 0, y: 0 },
    )
    const mid = face.points.reduce(
        (a, p) => ({ x: a.x + p.x / face.points.length, y: a.y + p.y / face.points.length }),
        { x: 0, y: 0 },
    )
    const cwRotate = mid.x >= centroid.x // +90 deg for East-facing, -90 deg for West-facing

    const out = document.createElement('canvas')
    out.width = unrotH
    out.height = unrotW
    const octx = out.getContext('2d')
    octx.translate(out.width / 2, out.height / 2)
    octx.rotate(cwRotate ? Math.PI / 2 : -Math.PI / 2)
    octx.drawImage(work, -unrotW / 2, -unrotH / 2)

    return canvasToPngResult(out, { rotated: true })
}

export function sanitizeFilename(name) {
    return String(name || 'Elevation')
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'Elevation'
}

/**
 * Draft an editable BR 187 report narrative sentence for an elevation from its calc summary.
 */
export function draftElevationNarrative({
    label = 'Elevation',
    protectedBays = [],
    allPass = true,
    hasBoundary = true,
}) {
    const name = String(label || 'Elevation').trim().toLowerCase()
    const elevPhrase = name.endsWith('elevation') ? name : `${name} elevation`
    if (protectedBays.length > 0) {
        const list = [...protectedBays].sort((a, b) => a - b).join(', ')
        return `The results of the assessment show that the ${elevPhrase} requires fire-rated protection on bay(s) ${list} (shown in blue) to prevent external fire spread across the boundary, while the remaining bays can remain unprotected.`
    }
    if (hasBoundary && !allPass) {
        return `The assessment indicates that the ${elevPhrase} exceeds the 12.6 kW/m² boundary criterion without protection; fire-rated protection or increased boundary separation is required.`
    }
    return `With the design assumptions stated above, the results of the assessment show that the ${elevPhrase} can be left 100% unprotected.`
}

/**
 * Download either a single PNG (if 1 item) or a ZIP archive of PNGs.
 */
export async function exportEfsImagesZip(items, zipName = 'EFS_Report_Images.zip') {
    if (!items || items.length === 0) return
    if (items.length === 1) {
        saveAs(items[0].blob, items[0].filename)
        return
    }
    const zip = new JSZip()
    for (const item of items) {
        zip.file(item.filename, item.blob)
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' })
    saveAs(zipBlob, zipName)
}
