import { useEffect, useMemo, useState } from 'react'
import useStore from '../store/useStore'
import { assessElevationBays, bre135ElevationsFromWall, celsiusToKelvin } from '../utils/efsViewFactor'
import {
    assignElevationFloorNumber,
    elevationToCalcInputs,
    elevationsOnSheet,
    linkBoundaryDistance,
} from '../utils/efsElevationPdf'
import { renderPdfToImageData } from '../utils/renderPdfToImageData'
import {
    clearElevationPdfFromIndexedDB,
    loadElevationPdfFromIndexedDB,
    saveElevationPdfToIndexedDB,
} from '../utils/pdfStorage'
import { saveProjectToServer, uploadFloorPdf } from './ApiCalls'

let idSeq = 0
const nextId = (prefix) => `${prefix}-${Date.now().toString(36)}-${(idSeq += 1).toString(36)}`

function ElevationCalcReadout({ elevation, wallPoints, boundaryPoints, columnSpacing, columnsByElev, endSpacingByElev, fireTempC }) {
    const linked = elevation.boundaryDistance != null && elevation.boundaryDistance !== ''
        ? Number(elevation.boundaryDistance)
        : linkBoundaryDistance(elevation.linkedFaceIndex, wallPoints, boundaryPoints)
    const inputs = elevationToCalcInputs(elevation, {
        boundaryDistance: linked,
        hasSuppression: false,
        columnSpacing: Number(columnSpacing) || 8,
        wallPoints,
        boundaryPoints,
        columnsByElev,
        endSpacingByElev,
    })
    if (!inputs) {
        return <p data-testid={`elevation-calc-${elevation.name}`}>Set a 2-point scale to calculate this elevation.</p>
    }
    let required = null
    let pass = null
    let spill = null
    const spacing = Number(columnSpacing) || 8
    const temp = Number(fireTempC)
    if ((inputs.customStations || spacing > 0) && Number.isFinite(temp)) {
        try {
            const assessment = assessElevationBays({
                wallPoints: inputs.wallPoints,
                boundaryPoints: inputs.boundaryPoints,
                buildingPoints: inputs.buildingPoints,
                height: inputs.height,
                T: celsiusToKelvin(temp),
                spacing,
                regions: inputs.regions,
                customStations: inputs.customStations,
                firstSpacing: inputs.firstSpacing,
                lastSpacing: inputs.lastSpacing,
            })
            required = assessment.governingRequiredBoundaryDistance
            pass = assessment.allPass
            spill = assessment.rows.reduce((max, row) => (
                row.protected && row.sidewaysSpill > max ? row.sidewaysSpill : max
            ), 0)
        } catch (_) {
            required = null
        }
    }
    const boundaryText = inputs.boundary_distance == null ? '—' : `${inputs.boundary_distance.toFixed(1)} m`
    const widthText = (inputs.drawingWidthM ?? inputs.width).toFixed(1)
    const heightText = (inputs.drawingHeightM ?? inputs.height).toFixed(1)
    return (
        <p data-testid={`elevation-calc-${elevation.name}`} className="text-[11px] leading-snug text-slate-700">
            {widthText} × {heightText} m
            {' · '}Unprotected {inputs.unprotectedAreaM2.toFixed(1)} m²
            {' · '}Protected {inputs.protectedAreaM2.toFixed(1)} m²
            {' · '}boundary {boundaryText}
            {required != null ? ` · required boundary ${required.toFixed(1)} m` : ''}
            {pass === true ? ' · pass' : pass === false ? ' · fail' : ''}
            {spill > 0 ? ` · sideways spill ${spill.toFixed(1)} m on protected bays (still marked pass)` : ''}
        </p>
    )
}

export default function EfsElevationPanel() {
    const sheets = useStore((s) => s.efsElevationSheets) || []
    const elevations = useStore((s) => s.efsElevations) || []
    const pdfById = useStore((s) => s.efsElevationPdfById) || {}
    const activeSheetId = useStore((s) => s.efsActiveElevationSheetId)
    const activePlan = useStore((s) => s.efsActivePlan)
    const draw = useStore((s) => s.efsElevationDraw)
    const activeElevationId = useStore((s) => s.efsActiveDrawnElevationId)
    const projectId = useStore((s) => s.projectId)
    const convertedPoints = useStore((s) => s.convertedPoints)
    const columnSpacing = useStore((s) => s.efsColumnSpacing)
    const columnsByElev = useStore((s) => s.efsColumnsByElev)
    const endSpacingByElev = useStore((s) => s.efsEndSpacingByElev)
    const fireTempC = useStore((s) => s.efsFireTempC)
    const [loading, setLoading] = useState(false)
    const [uploadNote, setUploadNote] = useState(null)

    const wall = (convertedPoints || []).find((el) => el.comments === 'efsWall')
    const boundary = (convertedPoints || []).find((el) => el.comments === 'efsBoundary')
    const wallPoints = wall?.finalPoints || []
    const boundaryPoints = boundary?.finalPoints || []
    const faces = useMemo(
        () => (wallPoints.length >= 2 ? bre135ElevationsFromWall(wallPoints, boundaryPoints) : []),
        // wall/boundary identities change with convertedPoints
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [convertedPoints],
    )

    useEffect(() => {
        let cancelled = false
        const missing = (useStore.getState().efsElevationSheets || []).filter(
            (sheet) => !useStore.getState().efsElevationPdfById?.[sheet.id]?.pdfData,
        )
        missing.forEach((sheet) => {
            loadElevationPdfFromIndexedDB(sheet.id, projectId).then(async (saved) => {
                if (cancelled || !saved?.arrayBuffer) return
                try {
                    const rendered = await renderPdfToImageData(saved.arrayBuffer.slice(0))
                    if (!cancelled) {
                        useStore.getState().setEfsElevationPdf(sheet.id, {
                            pdfData: rendered.pdfData,
                            width: rendered.width,
                            height: rendered.height,
                        })
                    }
                } catch (err) {
                    console.warn('Failed to restore elevation PDF:', err)
                }
            })
        })
        return () => { cancelled = true }
    }, [projectId, sheets])

    const viewingSheet = activePlan === 'elevation' ? sheets.find((sheet) => sheet.id === activeSheetId) : null
    const onSheet = viewingSheet ? elevationsOnSheet(elevations, viewingSheet.id) : []

    const ingestFiles = async (fileList) => {
        const files = [...(fileList || [])].filter((file) => (
            file && (/pdf$/i.test(file.type || '') || /\.pdf$/i.test(file.name || ''))
        ))
        if (!files.length) return
        setLoading(true)
        setUploadNote(null)
        const pendingUploads = []
        try {
            for (const file of files) {
                const buf = await file.arrayBuffer()
                const rendered = await renderPdfToImageData(buf.slice(0))
                const st = useStore.getState()
                const id = nextId('sheet')
                const floorNumber = assignElevationFloorNumber(st.efsElevationSheets)
                await saveElevationPdfToIndexedDB(buf.slice(0), file.name, id, st.projectId)
                st.addEfsElevationSheet({
                    id,
                    fileName: file.name,
                    width: rendered.width,
                    height: rendered.height,
                    floorNumber,
                    pdfData: rendered.pdfData,
                })
                if (st.projectId) pendingUploads.push({ id, floorNumber, file, projectId: st.projectId })
            }
        } catch (err) {
            console.warn('Failed to read elevation PDF:', err)
            setUploadNote('Could not read that elevation PDF.')
        } finally {
            setLoading(false)
        }
        // The sheet is already on screen. Uploading must not keep the button
        // on "Loading…", which is what made a slow or failed save look idle.
        for (const job of pendingUploads) {
            try {
                const saved = await saveProjectToServer(job.projectId, useStore.getState().buildSavePayload())
                const floor = (saved?.floors || []).find((f) => f.floor_number === job.floorNumber)
                if (floor?.id) {
                    useStore.getState().setEfsElevationSheetFloorId(job.id, floor.id)
                    await uploadFloorPdf(job.projectId, floor.id, job.file)
                }
            } catch (err) {
                console.warn('Failed to upload elevation PDF:', err)
                setUploadNote('The sheet is on this screen. The server copy did not upload.')
            }
        }
    }

    const handleFiles = async (event) => {
        const files = event.target.files
        event.target.value = ''
        await ingestFiles(files)
    }

    const handleDrop = async (event) => {
        event.preventDefault()
        await ingestFiles(event.dataTransfer?.files)
    }

    const update = (id, patch) => useStore.getState().updateEfsDrawnElevation(id, patch)

    return (
        <div
            className="rounded border border-slate-200 bg-white p-2 space-y-1.5"
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
        >
            <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-slate-800">Elevation PDFs</span>
                <label className={`rounded border border-slate-300 bg-white px-1.5 py-0.5 hover:bg-slate-100 ${loading ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
                    {loading ? 'Loading…' : '+ Add elevation PDF'}
                    <input
                        type="file"
                        accept=".pdf,application/pdf"
                        multiple
                        aria-label="Elevation PDF file"
                        className="sr-only"
                        disabled={loading}
                        onChange={handleFiles}
                    />
                </label>
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
                One sheet can hold several elevations. Draw each facade, calibrate it with two points, then mark protected and unprotected areas. You can also drop a PDF here.
            </p>
            {uploadNote && <p className="text-[11px] text-amber-700">{uploadNote}</p>}
            {sheets.length > 0 && (
                <div className="flex flex-wrap gap-1">
                    {sheets.map((sheet) => {
                        const active = viewingSheet?.id === sheet.id
                        return (
                            <button
                                key={sheet.id}
                                type="button"
                                aria-pressed={active}
                                title={sheet.fileName}
                                onClick={() => useStore.getState().setEfsActiveElevationSheet(sheet.id)}
                                className={`max-w-full truncate rounded px-1.5 py-0.5 ${active ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                            >
                                {sheet.fileName}
                            </button>
                        )
                    })}
                </div>
            )}
            {viewingSheet && (
                <div className="space-y-1.5">
                    <div className="flex gap-1">
                        <button
                            type="button"
                            aria-pressed={draw?.mode === 'region'}
                            onClick={() => useStore.getState().setEfsElevationDraw({ mode: 'region' })}
                            className="flex-1 rounded bg-teal-700 py-1 font-semibold text-white hover:bg-teal-800 aria-pressed:ring-2 aria-pressed:ring-teal-300"
                        >
                            Draw facade
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                clearElevationPdfFromIndexedDB(viewingSheet.id, projectId)
                                useStore.getState().removeEfsElevationSheet(viewingSheet.id)
                            }}
                            className="rounded border border-rose-200 bg-white px-1.5 py-0.5 text-rose-700 hover:bg-rose-50"
                        >
                            Remove sheet
                        </button>
                    </div>
                    {!pdfById[viewingSheet.id]?.pdfData && (
                        <p className="text-[11px] text-amber-700">Restoring the elevation sheet…</p>
                    )}
                    {(onSheet.length === 0 || draw?.mode === 'region') && (
                        <p className="text-[11px] text-slate-500">
                            {onSheet.length === 0
                                ? 'Drag a box around each elevation on the sheet. A sheet can hold one or several.'
                                : 'Drag another box for the next elevation. The draw tool stays on.'}
                        </p>
                    )}
                    {onSheet.map((elevation) => {
                        const selected = elevation.id === activeElevationId
                        const oriented = elevation.scale ? elevationToCalcInputs(elevation, {
                            boundaryDistance: linkBoundaryDistance(elevation.linkedFaceIndex, wallPoints, boundaryPoints),
                            columnSpacing: Number(columnSpacing) || 8,
                            wallPoints,
                            boundaryPoints,
                            columnsByElev,
                            endSpacingByElev,
                        }) : null
                        const effectiveFlip = oriented ? oriented.flip : false
                        return (
                            <div key={elevation.id} className={`rounded border p-1.5 space-y-1 ${selected ? 'border-teal-400 bg-teal-50/60' : 'border-slate-200'}`}>
                                <div className="flex items-center gap-1">
                                    <input
                                        aria-label={`Elevation name ${elevation.name}`}
                                        value={elevation.name}
                                        onChange={(e) => update(elevation.id, { name: e.target.value })}
                                        onFocus={() => useStore.getState().setEfsActiveDrawnElevation(elevation.id)}
                                        className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-1 py-0.5"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => useStore.getState().removeEfsDrawnElevation(elevation.id)}
                                        className="text-rose-700"
                                        aria-label={`Remove ${elevation.name}`}
                                    >
                                        ×
                                    </button>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                    <button
                                        type="button"
                                        aria-pressed={draw?.mode === 'calibrate' && draw.elevationId === elevation.id}
                                        onClick={() => {
                                            useStore.getState().setEfsActiveDrawnElevation(elevation.id)
                                            useStore.getState().setEfsElevationDraw({ mode: 'calibrate', elevationId: elevation.id, step: 1 })
                                        }}
                                        className="rounded border border-slate-300 bg-white px-1.5 py-0.5 hover:bg-slate-100 aria-pressed:bg-cyan-100"
                                    >
                                        Calibrate {elevation.name}
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={draw?.mode === 'protected' && draw.elevationId === elevation.id}
                                        onClick={() => {
                                            useStore.getState().setEfsActiveDrawnElevation(elevation.id)
                                            useStore.getState().setEfsElevationDraw({ mode: 'protected', elevationId: elevation.id })
                                        }}
                                        className="rounded border border-blue-300 bg-white px-1.5 py-0.5 text-blue-800 hover:bg-blue-50 aria-pressed:bg-blue-100"
                                    >
                                        Protected area
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={draw?.mode === 'unprotected' && draw.elevationId === elevation.id}
                                        onClick={() => {
                                            useStore.getState().setEfsActiveDrawnElevation(elevation.id)
                                            useStore.getState().setEfsElevationDraw({ mode: 'unprotected', elevationId: elevation.id })
                                        }}
                                        className="rounded border border-red-300 bg-white px-1.5 py-0.5 text-red-700 hover:bg-red-50 aria-pressed:bg-red-100"
                                    >
                                        Unprotected area
                                    </button>
                                </div>
                                <label className="flex items-center gap-1 text-[11px] text-slate-600">
                                    <input
                                        type="checkbox"
                                        aria-label={`Flip ${elevation.name}`}
                                        checked={effectiveFlip}
                                        onChange={(e) => update(elevation.id, { flip: e.target.checked })}
                                    />
                                    <span>Flip along the plan face</span>
                                </label>
                                <label className="flex items-center gap-1 text-[11px] text-slate-600">
                                    <span className="shrink-0">Plan link</span>
                                    <select
                                        aria-label={`Link ${elevation.name} to plan elevation`}
                                        value={elevation.linkedFaceIndex ?? ''}
                                        onChange={(e) => update(elevation.id, {
                                            linkedFaceIndex: e.target.value === '' ? null : Number(e.target.value),
                                        })}
                                        className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-1 py-0.5"
                                    >
                                        <option value="">No plan link</option>
                                        {faces.map((face) => (
                                            <option key={face.index} value={face.index}>
                                                Plan elevation {face.index}
                                                {face.boundaryDistance != null ? ` · ${face.boundaryDistance.toFixed(1)} m` : ''}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <p className="text-[11px] text-slate-500">
                                    {elevation.scale
                                        ? `Scale ${elevation.scale.pxPerMetre.toFixed(2)} px/m`
                                        : 'Not calibrated'}
                                    {(elevation.areas || []).length ? ` · ${elevation.areas.length} area${elevation.areas.length === 1 ? '' : 's'}` : ''}
                                </p>
                                <ElevationCalcReadout
                                    elevation={elevation}
                                    wallPoints={wallPoints}
                                    boundaryPoints={boundaryPoints}
                                    columnSpacing={columnSpacing}
                                    columnsByElev={columnsByElev}
                                    endSpacingByElev={endSpacingByElev}
                                    fireTempC={fireTempC}
                                />
                            </div>
                        )
                    })}
                </div>
            )}
        </div>
    )
}
