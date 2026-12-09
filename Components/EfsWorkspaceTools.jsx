import { useEffect, useRef, useState, useTransition } from 'react'
import useStore from '../store/useStore'
import EfsPopup from './EfsPopup'
import EfsExportModal from './EfsExportModal'
import { polylineLength, splitIntoElevations } from '../utils/efsViewFactor'
import { computeMultiDropShadowStations, normaliseInteriorStations, remapProtectedBays, resolveElevationStations } from '../utils/efsColumnPlacement'
import { assessCanvasElevation, endOptions } from '../utils/efsCanvasBays'
import { renderPdfToImageData } from '../utils/renderPdfToImageData'
import { clearGaPdfFromIndexedDB, loadGaPdfFromIndexedDB, saveGaPdfToIndexedDB } from '../utils/pdfStorage'
import { saveProjectToServer, uploadFloorPdf } from './ApiCalls'
import EfsElevationPanel from './EfsElevationPanel'

const drawingTools = [
    { tool: 'selection', comment: '', label: 'Select', hint: 'Select and edit drawing points', icon: 'M5 3l14 10-7 1-3 7z' },
    { tool: 'polyline', comment: 'efsWall', label: 'Build wall', hint: 'Draw the building outline', icon: 'M4 20V5h16v15M4 12h16M12 5v7M8 12v8M16 12v8' },
    { tool: 'polyline', comment: 'efsBoundary', label: 'Build boundary', hint: 'Draw the relevant boundary', icon: 'M3 5v14M21 5v14M3 12h3m3 0h3m3 0h3m2 0h1' },
    { tool: 'efsColumn', comment: '', label: 'Columns', hint: 'Place or adjust columns on active elevation', icon: 'M6 4v16M12 4v16M18 4v16M3 12h18' },
    { tool: 'efsBay', comment: '', label: 'Set protection', hint: 'Click a segment to switch P / U', icon: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6zM12 3v18' },
]

export default function EfsWorkspaceTools({ onChangeMode }) {
    const tool = useStore(s => s.tool)
    const comment = useStore(s => s.comment)
    const elements = useStore(s => s.elements)
    const scale = useStore(s => s.pixelsPerMesh)
    const canvasHeight = useStore(s => s.canvasDimensions.height)
    const canUndo = useStore(s => s.elementsHistory.length > 0)
    const canRedo = useStore(s => s.elementsFuture.length > 0)
    const showScaleGrid = useStore(s => s.efsShowScaleGrid)
    const showDistanceArrows = useStore(s => s.efsShowDistanceArrows)
    const showDistances = useStore(s => s.efsShowDistances)
    const showGridSquares = useStore(s => s.efsShowGridSquares)
    const showGridNumbers = useStore(s => s.efsShowGridNumbers)
    const showBayLabels = useStore(s => s.efsShowBayLabels)
    const wallLineWidth = useStore(s => s.efsWallLineWidth)
    const boundaryLineWidth = useStore(s => s.efsBoundaryLineWidth)
    const neededBoundaryLineWidth = useStore(s => s.efsNeededBoundaryLineWidth)
    const arrowLineWidth = useStore(s => s.efsArrowLineWidth)
    const radiationFillOpacity = useStore(s => s.efsRadiationFillOpacity)
    const activeElevation = useStore(s => s.efsActiveElevation)
    const setActiveElevation = useStore(s => s.setEfsActiveElevation)
    const efsColumnSpacing = useStore(s => s.efsColumnSpacing)
    const efsEndSpacingByElev = useStore(s => s.efsEndSpacingByElev)
    const efsColumnsByElev = useStore(s => s.efsColumnsByElev)
    const setEfsColumnsForElev = useStore(s => s.setEfsColumnsForElev)
    const resetEfsColumnsForElev = useStore(s => s.resetEfsColumnsForElev)
    const columnSubMode = useStore(s => s.efsColumnSubMode)
    const setColumnSubMode = useStore(s => s.setEfsColumnSubMode)
    const multiSpacing = useStore(s => s.efsColumnMultiSpacing)
    const setMultiSpacing = useStore(s => s.setEfsColumnMultiSpacing)
    const multiCount = useStore(s => s.efsColumnMultiCount)
    const setMultiCount = useStore(s => s.setEfsColumnMultiCount)
    const multiStart = useStore(s => s.efsColumnMultiStart)
    const setMultiStart = useStore(s => s.setEfsColumnMultiStart)
    const pickingStart = useStore(s => s.efsColumnPickingStart)
    const setPickingStart = useStore(s => s.setEfsColumnPickingStart)
    const selectedColumns = useStore(s => s.efsSelectedColumns)
    const setSelectedColumns = useStore(s => s.setEfsSelectedColumns)
    const activePlan = useStore(s => s.efsActivePlan)
    const setActivePlan = useStore(s => s.setEfsActivePlan)
    const gaPlan = useStore(s => s.efsGaPlan)
    const setGaPlan = useStore(s => s.setEfsGaPlan)
    const gaAlignment = useStore(s => s.efsGaAlignment)
    const setGaAlignment = useStore(s => s.setEfsGaAlignment)
    const gaAlignStep = useStore(s => s.efsGaAlignStep)
    const setGaAlignStep = useStore(s => s.setEfsGaAlignStep)
    const gaDraftWall = useStore(s => s.efsGaDraftWall)
    const clearGaPlan = useStore(s => s.clearEfsGaPlan)
    const projectId = useStore(s => s.projectId)
    const efsCalcDone = useStore(s => s.efsCalcDone)
    const gaInputRef = useRef(null)
    const [gaLoading, setGaLoading] = useState(false)
    const setShowScaleGrid = useStore(s => s.setEfsShowScaleGrid)
    const setShowDistanceArrows = useStore(s => s.setEfsShowDistanceArrows)
    const setShowDistances = useStore(s => s.setEfsShowDistances)
    const setShowGridSquares = useStore(s => s.setEfsShowGridSquares)
    const setShowGridNumbers = useStore(s => s.setEfsShowGridNumbers)
    const setShowBayLabels = useStore(s => s.setEfsShowBayLabels)
    const setWallLineWidth = useStore(s => s.setEfsWallLineWidth)
    const setBoundaryLineWidth = useStore(s => s.setEfsBoundaryLineWidth)
    const setNeededBoundaryLineWidth = useStore(s => s.setEfsNeededBoundaryLineWidth)
    const setArrowLineWidth = useStore(s => s.setEfsArrowLineWidth)
    const setRadiationFillOpacity = useStore(s => s.setEfsRadiationFillOpacity)
    // Keep the drawing tools collapsible while retaining Kevin's calculation
    // panel behavior: visible by default, with a compact/expanded width toggle.
    const [drawingOpen, setDrawingOpen] = useState(true)
    const [calcOpen, setCalcOpen] = useState(true)
    const [expanded, setExpanded] = useState(false)
    const [exportOpen, setExportOpen] = useState(false)
    const [pendingAction, setPendingAction] = useState(null)
    const [lastWiped, setLastWiped] = useState(null)
    const [isPending, startTransition] = useTransition()

    useEffect(() => {
        if (!isPending) setPendingAction(null)
    }, [isPending])

    const handleOpenCalcs = () => {
        setPendingAction('opening')
        startTransition(() => setCalcOpen(true))
    }

    const handleMinimizeCalcs = () => {
        setPendingAction('closing')
        startTransition(() => setCalcOpen(false))
    }

    // The inputs stay mounted while geometry changes on the canvas.
    useEffect(() => { useStore.getState().setConvertedPoints() }, [elements, scale, canvasHeight])

    // Auto-restore cached GA PDF from IndexedDB on reload/project open.
    useEffect(() => {
        if (gaPlan) return
        let cancelled = false
        loadGaPdfFromIndexedDB(projectId).then(async (saved) => {
            if (cancelled || !saved?.arrayBuffer) return
            try {
                const rendered = await renderPdfToImageData(saved.arrayBuffer.slice(0))
                if (!cancelled) {
                    setGaPlan({ ...rendered, fileName: saved.fileName || 'ga.pdf' })
                }
            } catch (err) {
                console.warn('Failed to restore GA PDF:', err)
            }
        })
        return () => { cancelled = true }
    }, [projectId, gaPlan, setGaPlan])

    const choose = (nextTool, nextComment) => {
        const state = useStore.getState()
        if (nextTool === 'efsBay' || (nextTool === 'polyline' && nextComment !== 'efsWall')) {
            state.setEfsActivePlan('site')
        }
        state.setSelectedElement(null)
        state.setTool(nextTool)
        state.setComment(nextComment)
    }

    const startGaAlignment = () => {
        setGaAlignment(null)
        setActivePlan('site')
        setGaAlignStep({ phase: 'site', step: 1, mode: 'siteToGa' })
    }

    const startReverseGaAlignment = () => {
        setGaAlignment(null)
        setActivePlan('ga')
        setGaAlignStep({ phase: 'ga', step: 1, mode: 'gaToSite' })
    }

    const handleGaFileChange = async (e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return
        setGaLoading(true)
        try {
            const buf = await file.arrayBuffer()
            await saveGaPdfToIndexedDB(buf.slice(0), file.name, projectId)
            const rendered = await renderPdfToImageData(buf)
            setGaPlan({ ...rendered, fileName: file.name })
            const st = useStore.getState()
            if (st.projectId) {
                try {
                    let gaFloorId = st.efsGaFloorId
                    if (!gaFloorId) {
                        const saved = await saveProjectToServer(st.projectId, st.buildSavePayload())
                        const gaFloor = (saved?.floors || []).find((f) => f.floor_number === 1 || f.name === 'GA Plan')
                        gaFloorId = gaFloor?.id ?? null
                        if (gaFloorId) st.setEfsGaFloorId(gaFloorId)
                    }
                    if (gaFloorId) {
                        await uploadFloorPdf(st.projectId, gaFloorId, file)
                    }
                } catch (err) {
                    console.warn('Failed to upload GA PDF to S3:', err)
                }
            }
            if (st.efsGaAlignment) {
                setActivePlan('ga')
            } else {
                const wallEl = (st.elements || []).find((el) => el.comments === 'efsWall')
                if (wallEl?.points?.length >= 2) {
                    setActivePlan('site')
                    setGaAlignStep({ phase: 'site', step: 1, mode: 'siteToGa' })
                } else {
                    setActivePlan('ga')
                }
            }
        } finally {
            setGaLoading(false)
        }
    }

    return <>
        <aside className={`efs-drawing-panel ${drawingOpen ? '' : 'is-collapsed'}`} aria-label="Drawing tools">
            <div className="efs-drawing-scroll">
                <div className="efs-panel-heading">
                    {drawingOpen && <div><div className="efs-panel-eyebrow">EXTERNAL FIRE SPREAD</div><h2 className="text-lg font-semibold mt-1">Drawing tools</h2></div>}
                    {!drawingOpen && <span className="efs-panel-eyebrow" title="Drawing tools">EFS</span>}
                    <button
                        type="button"
                        className="efs-secondary-button flex items-center justify-center"
                        aria-expanded={drawingOpen}
                        aria-label={drawingOpen ? 'Collapse drawing tools' : 'Expand drawing tools'}
                        title={drawingOpen ? 'Collapse drawing tools' : 'Open drawing tools'}
                        onClick={() => setDrawingOpen(!drawingOpen)}
                    >
                        {drawingOpen ? 'Collapse' : (
                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M13 5l7 7-7 7M6 5l7 7-7 7" />
                            </svg>
                        )}
                    </button>
                </div>
                {drawingOpen ? <>
                <div className="sticky top-0 z-10 bg-white -mx-[14px] px-[14px] -mt-[18px] pt-[14px] pb-2 border-b border-slate-100">
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-2 text-xs space-y-2">
                    <div className="grid grid-cols-2 gap-1 rounded bg-white p-0.5 border border-slate-200">
                        <button
                            type="button"
                            aria-pressed={activePlan === 'site'}
                            onClick={() => setActivePlan('site')}
                            className={`py-1.5 rounded font-medium ${activePlan === 'site' ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
                        >
                            Site Plan
                        </button>
                        <button
                            type="button"
                            aria-pressed={activePlan === 'ga'}
                            disabled={gaLoading}
                            onClick={() => (gaPlan ? setActivePlan('ga') : gaInputRef.current?.click())}
                            className={`py-1.5 rounded font-medium ${activePlan === 'ga' ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
                        >
                            {gaLoading ? 'Loading…' : (gaPlan ? 'GA Plan' : '+ Add GA')}
                        </button>
                    </div>
                    <input
                        ref={gaInputRef}
                        type="file"
                        accept=".pdf"
                        className="hidden"
                        onChange={handleGaFileChange}
                    />
                    {gaPlan && (() => {
                        const hasWall = Boolean((elements || []).find((el) => el.comments === 'efsWall')?.points?.length >= 2)
                        if (gaAlignStep) {
                            const isSite = gaAlignStep.phase === 'site'
                            const isReverse = gaAlignStep.mode === 'gaToSite'
                            return (
                                <div className="rounded border border-emerald-300 bg-emerald-50 p-2 text-emerald-900 space-y-1.5">
                                    <div className="font-semibold">
                                        {isSite
                                            ? `Site Plan: ${isReverse ? 'Match' : 'Pick'} corner ${gaAlignStep.step} of 2`
                                            : `GA Plan: ${isReverse ? 'Pick' : 'Match'} corner ${gaAlignStep.step} of 2`}
                                    </div>
                                    <p className="text-[11px] opacity-80">
                                        {isReverse
                                            ? (isSite ? 'Click the matching 2 corners on Site Plan.' : 'Drop 2 corners on GA wall — then we jump to Site Plan.')
                                            : (isSite ? 'Drop 2 corners on Site Plan — then we jump to GA.' : 'Click the same 2 corners on the GA Plan.')}
                                    </p>
                                    <button
                                        type="button"
                                        onClick={() => setGaAlignStep(null)}
                                        className="rounded border border-emerald-400 bg-white px-2 py-0.5 text-[11px] font-medium hover:bg-emerald-100"
                                    >
                                        Cancel
                                    </button>
                                </div>
                            )
                        }
                        if (activePlan !== 'ga') return null
                        if (!gaAlignment) {
                            return (
                                <div className="space-y-1.5">
                                    {gaDraftWall?.points?.length >= 2 ? (
                                        <button
                                            type="button"
                                            onClick={startReverseGaAlignment}
                                            className="w-full rounded bg-emerald-600 py-1.5 font-semibold text-white hover:bg-emerald-700"
                                        >
                                            Align GA wall to Site Plan (2 clicks)
                                        </button>
                                    ) : !hasWall ? (
                                        <p className="text-[11px] text-amber-700">
                                            Use <b>Build wall</b> here on the GA, or draw the wall on Site Plan first.
                                        </p>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={startGaAlignment}
                                            className="w-full rounded bg-emerald-600 py-1.5 font-semibold text-white hover:bg-emerald-700"
                                        >
                                            Align GA (2 clicks)
                                        </button>
                                    )}
                                </div>
                            )
                        }
                        return (
                            <div className="flex items-center justify-between gap-1 text-[11px] text-slate-600">
                                <span className="truncate" title={gaPlan.fileName}>
                                    Aligned (×{gaAlignment.scale.toFixed(2)})
                                </span>
                                <div className="flex gap-1 shrink-0">
                                    <button
                                        type="button"
                                        onClick={startGaAlignment}
                                        className="rounded border border-slate-300 bg-white px-1.5 py-0.5 hover:bg-slate-100"
                                    >
                                        Re-align
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { clearGaPdfFromIndexedDB(projectId); clearGaPlan() }}
                                        className="rounded border border-rose-200 bg-white px-1.5 py-0.5 text-rose-700 hover:bg-rose-50"
                                    >
                                        Remove
                                    </button>
                                </div>
                            </div>
                        )
                    })()}
                    <EfsElevationPanel />
                </div>
                <div className="space-y-1 mt-2.5">
                    {drawingTools.map(item => {
                        const active = tool === item.tool && (item.tool !== 'polyline' || comment === item.comment)
                        return <button key={item.label} type="button" aria-pressed={active}
                            className={`efs-tool-button ${active ? 'is-active' : ''}`}
                            onClick={() => choose(item.tool, item.comment)}>
                            <svg className="efs-tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={item.icon} /></svg>
                            <span><span className="block font-semibold">{item.label}</span><span className="block text-xs mt-0.5 opacity-75">{item.hint}</span></span>
                        </button>
                    })}
                </div>
                </div>
                <div className="efs-protection-key">
                    <span><i style={{ background: '#2563eb' }} />Protected</span>
                    <span><i style={{ background: '#ef4444' }} />Unprotected</span>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed mb-4">
                    {tool === 'efsColumn'
                        ? (columnSubMode === 'multi'
                            ? 'Shadow dots preview along the locked elevation. Sweep your cursor or adjust count, then click to drop.'
                            : 'Click along the locked elevation to drop a column. Drag dots to move, or right-click to remove.')
                        : tool === 'efsBay'
                            ? 'Set column spacing on the right, then click a wall segment. Column distances update after each click.'
                            : tool === 'polyline'
                                ? 'Click to add points. Press Enter to finish the line.'
                                : 'Select a drawing element or corner to move or delete it.'}
                </p>
                {(selectedColumns?.indices?.length > 0 || (tool !== 'efsColumn' && lastWiped)) && (() => {
                    const selCount = selectedColumns?.indices?.length || 0
                    const handleRemoveSelected = () => {
                        if (!selCount) return
                        const st = useStore.getState()
                        const wallEl = (st.elements || []).find((el) => el.comments === 'efsWall')
                        const elevs = wallEl?.points?.length >= 2 ? splitIntoElevations(wallEl.points) : []
                        const face = elevs[selectedColumns.elevIdx]
                        if (!face) return
                        const pxPerM = (st.pixelsPerMesh || 1) * 10
                        const faceWidthM = polylineLength(face.points) / pxPerM
                        if (!(faceWidthM > 0)) return
                        const opts = endOptions(st.efsEndSpacingByElev?.[selectedColumns.elevIdx])
                        const oldXs = resolveElevationStations(faceWidthM, Number(st.efsColumnSpacing) || 8, st.efsColumnsByElev?.[selectedColumns.elevIdx], opts)
                        const oldInterior = oldXs.slice(1, -1)
                        const delSet = new Set(selectedColumns.indices)
                        const nextInterior = oldInterior.filter((_, idx) => !delSet.has(idx))
                        const newXs = [0, ...nextInterior, faceWidthM]
                        const remappedProt = remapProtectedBays(oldXs, newXs, st.efsProtectedByElev?.[selectedColumns.elevIdx] || [])
                        setLastWiped({
                            label: `Removed ${selCount} ${selCount === 1 ? 'column' : 'columns'}`,
                            prevCols: st.efsColumnsByElev,
                            prevProt: st.efsProtectedByElev,
                        })
                        setEfsColumnsForElev(selectedColumns.elevIdx, nextInterior, remappedProt)
                        if (st.efsCalcDone) {
                            st.setConvertedPoints()
                            const res = assessCanvasElevation(useStore.getState(), selectedColumns.elevIdx)
                            if (res) st.setEfsRequiredForElev(selectedColumns.elevIdx, res.requiredByStation)
                        }
                    }

                    const handleUndoBar = () => {
                        if (!lastWiped) return
                        useStore.setState({
                            efsColumnsByElev: lastWiped.prevCols,
                            efsProtectedByElev: lastWiped.prevProt,
                            efsRequiredByElev: {},
                        })
                        setLastWiped(null)
                        if (efsCalcDone) {
                            const st = useStore.getState()
                            st.setConvertedPoints()
                            const res = assessCanvasElevation(useStore.getState(), activeElevation)
                            if (res) st.setEfsRequiredForElev(activeElevation, res.requiredByStation)
                        }
                    }

                    return (
                        <div className="mb-3 space-y-1.5 text-xs">
                            {selCount > 0 && (
                                <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-2 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="font-medium text-slate-800">
                                            {selCount} {selCount === 1 ? 'column' : 'columns'} selected
                                        </span>
                                        <div className="flex items-center gap-1">
                                            <button
                                                type="button"
                                                onClick={handleRemoveSelected}
                                                className="rounded bg-rose-600 px-2 py-1 font-semibold text-white hover:bg-rose-700"
                                            >
                                                Remove
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setSelectedColumns(null)}
                                                className="rounded border border-slate-300 bg-white px-1.5 py-1 text-slate-600 hover:bg-slate-100"
                                            >
                                                Clear
                                            </button>
                                        </div>
                                    </div>
                                    <p className="text-[11px] text-slate-600">
                                        Drag dot to move · Press Del, right-click, or click Remove to delete.
                                    </p>
                                </div>
                            )}
                            {tool !== 'efsColumn' && lastWiped && (
                                <div className="flex items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-amber-900">
                                    <span>{lastWiped.label}</span>
                                    <button
                                        type="button"
                                        onClick={handleUndoBar}
                                        className="font-semibold underline hover:text-amber-700"
                                    >
                                        Undo
                                    </button>
                                </div>
                            )}
                        </div>
                    )
                })()}
                {tool === 'efsColumn' && (() => {
                    const wallEl = (elements || []).find(el => el.comments === 'efsWall')
                    const elevations = wallEl?.points?.length >= 2 ? splitIntoElevations(wallEl.points) : []
                    const activeIdx = elevations.length ? Math.min(activeElevation, elevations.length - 1) : 0
                    const face = elevations[activeIdx]
                    const pxPerM = (scale || 1) * 10
                    const faceWidthM = face ? polylineLength(face.points) / pxPerM : 0
                    const endOpts = endOptions(efsEndSpacingByElev[activeIdx])
                    const fullStationsM = faceWidthM > 0
                        ? resolveElevationStations(faceWidthM, Number(efsColumnSpacing) || 8, efsColumnsByElev[activeIdx], endOpts)
                        : [0]
                    const existingInteriorM = fullStationsM.slice(1, -1)
                    const isCustomized = Array.isArray(efsColumnsByElev[activeIdx])
                    const anchorInteriorM = isCustomized ? existingInteriorM : []
                    const multiSp = Number(multiSpacing) > 0 ? Number(multiSpacing) : (Number(efsColumnSpacing) || 8)
                    const preview = faceWidthM > 0
                        ? computeMultiDropShadowStations(anchorInteriorM, faceWidthM, multiSp, null, multiCount, multiStart)
                        : { anchorM: 0, dir: 1, candidates: [], activeCount: 0, activeStations: [] }

                    const reassessIfNeeded = () => {
                        if (!efsCalcDone) return
                        const st = useStore.getState()
                        st.setConvertedPoints()
                        const res = assessCanvasElevation(useStore.getState(), activeIdx)
                        if (res) st.setEfsRequiredForElev(activeIdx, res.requiredByStation)
                    }

                    const handleCommitMulti = () => {
                        if (!face || !preview.activeStations.length) return
                        const next = normaliseInteriorStations([...anchorInteriorM, ...preview.activeStations], faceWidthM)
                        setLastWiped(null)
                        setEfsColumnsForElev(activeIdx, next)
                        setMultiCount(null)
                        setMultiStart(null)
                        reassessIfNeeded()
                    }

                    const handleWipeElevation = () => {
                        if (!face || existingInteriorM.length === 0) return
                        const st = useStore.getState()
                        setLastWiped({
                            label: elevations.length > 1 ? `Elevation ${activeIdx + 1} wiped` : 'Columns wiped',
                            prevCols: st.efsColumnsByElev,
                            prevProt: st.efsProtectedByElev,
                        })
                        setEfsColumnsForElev(activeIdx, [], [])
                        reassessIfNeeded()
                    }

                    const handleUndoWipe = () => {
                        if (!lastWiped) return
                        useStore.setState({
                            efsColumnsByElev: lastWiped.prevCols,
                            efsProtectedByElev: lastWiped.prevProt,
                            efsRequiredByElev: {},
                        })
                        setLastWiped(null)
                        reassessIfNeeded()
                    }

                    return (
                        <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-xs space-y-2.5">
                            <div className="flex items-center justify-between">
                                <span className="font-semibold text-slate-800">
                                    {elevations.length > 1 ? `Elevation ${activeIdx + 1} locked` : 'Active elevation'}
                                </span>
                                {elevations.length > 1 && (
                                    <div className="flex gap-1">
                                        {elevations.map((_, idx) => (
                                            <button
                                                key={idx}
                                                type="button"
                                                onClick={() => setActiveElevation(idx)}
                                                className={`px-1.5 py-0.5 rounded font-medium ${idx === activeIdx ? 'bg-blue-600 text-white' : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'}`}
                                            >
                                                {idx + 1}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                            <div className="grid grid-cols-2 gap-1 rounded bg-white p-0.5 border border-slate-200">
                                <button
                                    type="button"
                                    aria-pressed={columnSubMode === 'single'}
                                    onClick={() => setColumnSubMode('single')}
                                    className={`py-1.5 rounded font-medium ${columnSubMode === 'single' ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
                                >
                                    Single (by eye)
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={columnSubMode === 'multi'}
                                    onClick={() => setColumnSubMode('multi')}
                                    className={`py-1.5 rounded font-medium ${columnSubMode === 'multi' ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
                                >
                                    Multi-drop
                                </button>
                            </div>
                            {columnSubMode === 'multi' && (
                                <div className="space-y-2">
                                    <div className="space-y-1">
                                        <div className="flex items-center justify-between text-slate-700">
                                            <span>Start point</span>
                                            <span className="font-medium text-emerald-700 tabular-nums">
                                                {preview.anchorM <= 1e-4 ? '0 m' : preview.anchorM >= faceWidthM - 1e-4 ? 'End' : `${preview.anchorM.toFixed(1)} m`}
                                            </span>
                                        </div>
                                        <div className="grid grid-cols-3 gap-1">
                                            <button
                                                type="button"
                                                disabled={!face}
                                                onClick={() => setMultiStart({ distM: 0, dir: 1 })}
                                                className={`py-1 rounded border text-[11px] font-medium ${multiStart && multiStart.distM <= 1e-4 ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'}`}
                                            >
                                                0 m
                                            </button>
                                            <button
                                                type="button"
                                                disabled={!face}
                                                onClick={() => setMultiStart({ distM: faceWidthM, dir: -1 })}
                                                className={`py-1 rounded border text-[11px] font-medium ${multiStart && multiStart.distM >= faceWidthM - 1e-4 ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'}`}
                                            >
                                                End
                                            </button>
                                            <button
                                                type="button"
                                                disabled={!face}
                                                aria-pressed={pickingStart}
                                                onClick={() => setPickingStart(!pickingStart)}
                                                className={`py-1 rounded border text-[11px] font-medium ${pickingStart ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'}`}
                                            >
                                                {pickingStart ? 'Picking…' : 'Pick wall'}
                                            </button>
                                        </div>
                                    </div>
                                    <label className="flex items-center justify-between gap-2 text-slate-700">
                                        <span>Spacing (m)</span>
                                        <input
                                            type="number"
                                            min="0.5"
                                            step="0.5"
                                            value={multiSpacing}
                                            onChange={(e) => setMultiSpacing(e.target.value)}
                                            className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right"
                                        />
                                    </label>
                                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-slate-700">
                                        <span>Shadow dots</span>
                                        <div className="flex items-center gap-1">
                                            <button
                                                type="button"
                                                aria-label="Reduce column count"
                                                disabled={preview.activeCount <= 1}
                                                onClick={() => setMultiCount(Math.max(1, preview.activeCount - 1))}
                                                className="px-1.5 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40"
                                            >
                                                -
                                            </button>
                                            <span className="min-w-[2.4rem] text-center font-medium tabular-nums">
                                                {preview.activeCount}/{preview.candidates.length}
                                            </span>
                                            <button
                                                type="button"
                                                aria-label="Increase column count"
                                                disabled={preview.activeCount >= preview.candidates.length}
                                                onClick={() => setMultiCount(Math.min(preview.candidates.length, preview.activeCount + 1))}
                                                className="px-1.5 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40"
                                            >
                                                +
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setMultiCount(null)}
                                                className="px-1.5 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100"
                                            >
                                                All
                                            </button>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={!face || preview.activeCount === 0}
                                        onClick={handleCommitMulti}
                                        className="w-full rounded bg-blue-600 py-1.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                                    >
                                        Drop {preview.activeCount} {preview.activeCount === 1 ? 'column' : 'columns'}
                                    </button>
                                </div>
                            )}
                            {lastWiped && (
                                <div className="flex items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-amber-900">
                                    <span>{lastWiped.label}</span>
                                    <button
                                        type="button"
                                        onClick={handleUndoWipe}
                                        className="font-semibold underline hover:text-amber-700"
                                    >
                                        Undo
                                    </button>
                                </div>
                            )}
                            <div className="flex gap-1.5 pt-1 border-t border-blue-200/70">
                                <button
                                    type="button"
                                    disabled={!face || existingInteriorM.length === 0}
                                    onClick={handleWipeElevation}
                                    className="flex-1 rounded border border-rose-200 bg-white py-1 font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                                >
                                    Wipe columns
                                </button>
                                <button
                                    type="button"
                                    disabled={!face || efsColumnsByElev[activeIdx] === undefined}
                                    onClick={() => { setLastWiped(null); resetEfsColumnsForElev(activeIdx); reassessIfNeeded() }}
                                    className="flex-1 rounded border border-slate-300 bg-white py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                                >
                                    Reset ({efsColumnSpacing} m)
                                </button>
                            </div>
                        </div>
                    )
                })()}
                <details className="text-xs border-t border-slate-200 pt-3">
                    <summary className="cursor-pointer font-medium">Partial-height regions</summary>
                    <p className="text-slate-500 mt-2">Draw a region, then set its vertical band in the calculation panel.</p>
                    <div className="flex gap-2 mt-2">
                        {['efsProtected', 'efsUnprotected'].map(kind => <button key={kind} type="button"
                            aria-pressed={tool === 'polyline' && comment === kind}
                            className="rounded border border-slate-300 px-2 py-2 hover:bg-slate-100 aria-pressed:bg-blue-100"
                            onClick={() => choose('polyline', kind)}>{kind === 'efsProtected' ? 'Protected region' : 'Unprotected region'}</button>)}
                    </div>
                </details>
                <details className="text-xs border-t border-slate-200 pt-3 mt-3" open>
                    <summary className="cursor-pointer font-medium">Report display</summary>
                    <div className="space-y-2 mt-2 text-slate-700">
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={showScaleGrid} onChange={(e) => setShowScaleGrid(e.target.checked)} />
                            <span>Scale grid</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={showDistanceArrows} onChange={(e) => setShowDistanceArrows(e.target.checked)} />
                            <span>Distance arrows</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={showDistances} onChange={(e) => setShowDistances(e.target.checked)} />
                            <span>Distances</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={showGridSquares} onChange={(e) => setShowGridSquares(e.target.checked)} />
                            <span>Bay markers</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={showGridNumbers} onChange={(e) => setShowGridNumbers(e.target.checked)} />
                            <span>Bay numbers</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={showBayLabels} onChange={(e) => setShowBayLabels(e.target.checked)} />
                            <span>Bay labels (U/P)</span>
                        </label>
                        <div className="space-y-2 pt-2 border-t border-slate-200">
                            <div className="font-medium text-slate-600">Line thickness</div>
                            {[
                                { label: 'Wall / bays', value: wallLineWidth, setter: setWallLineWidth, min: 1, max: 12 },
                                { label: 'Boundary', value: boundaryLineWidth, setter: setBoundaryLineWidth, min: 1, max: 12 },
                                { label: 'Needed boundary', value: neededBoundaryLineWidth, setter: setNeededBoundaryLineWidth, min: 1, max: 12 },
                                { label: 'Distance arrows', value: arrowLineWidth, setter: setArrowLineWidth, min: 0.5, max: 8 },
                            ].map((item) => (
                                <label key={item.label} className="block">
                                    <span className="flex items-center justify-between mb-0.5">
                                        <span>{item.label}</span>
                                        <span className="font-medium tabular-nums">{item.value} px</span>
                                    </span>
                                    <input
                                        type="range"
                                        min={item.min}
                                        max={item.max}
                                        step="0.5"
                                        value={item.value}
                                        onChange={(e) => item.setter(e.target.value)}
                                        className="w-full accent-blue-600 cursor-pointer"
                                        aria-label={`${item.label} line thickness`}
                                    />
                                </label>
                            ))}
                            <label className="block pt-1">
                                <span className="flex items-center justify-between mb-0.5">
                                    <span>Radiation area opacity</span>
                                    <span className="font-medium tabular-nums">{Math.round((radiationFillOpacity ?? 0.3) * 100)}%</span>
                                </span>
                                <input
                                    type="range"
                                    min={0}
                                    max={1}
                                    step="0.01"
                                    value={radiationFillOpacity ?? 0.3}
                                    onChange={(e) => setRadiationFillOpacity(e.target.value)}
                                    className="w-full accent-orange-500 cursor-pointer"
                                    aria-label="Radiation area opacity"
                                />
                            </label>
                        </div>
                    </div>
                </details>
                <div className="flex gap-2 mt-5 border-t border-slate-200 pt-4">
                    <button className="efs-secondary-button" disabled={!canUndo} onClick={() => useStore.getState().undo()} title="Ctrl+Z">↶ Undo</button>
                    <button className="efs-secondary-button" disabled={!canRedo} onClick={() => useStore.getState().redo()} title="Ctrl+Shift+Z">↷ Redo</button>
                </div>
                <button className="efs-secondary-button mt-2 w-full" onClick={onChangeMode}>Change mode</button>
                </> : (
                    <div className="efs-tool-rail" aria-label="Drawing tool shortcuts">
                        {drawingTools.map(item => {
                            const active = tool === item.tool && (item.tool !== 'polyline' || comment === item.comment)
                            return <button
                                key={item.label}
                                type="button"
                                aria-pressed={active}
                                aria-label={item.label}
                                title={item.label}
                                className={`efs-tool-button efs-tool-rail-button ${active ? 'is-active' : ''}`}
                                onClick={() => choose(item.tool, item.comment)}
                            >
                                <svg className="efs-tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={item.icon} /></svg>
                            </button>
                        })}
                    </div>
                )}
            </div>
            {!calcOpen && (
                <div className="efs-drawing-footer">
                    <button
                        type="button"
                        className="w-full px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-75"
                        onClick={handleOpenCalcs}
                        disabled={isPending}
                        aria-busy={isPending && pendingAction === 'opening'}
                        aria-label="Open calcs"
                        title="Open calculation panel"
                    >
                        {isPending && pendingAction === 'opening' && (
                            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" aria-hidden="true" />
                        )}
                        <span>
                            {isPending && pendingAction === 'opening'
                                ? (drawingOpen ? 'Opening calcs…' : '…')
                                : (drawingOpen ? 'Open calcs' : 'Calcs')}
                        </span>
                    </button>
                </div>
            )}
        </aside>
        {isPending && pendingAction && (
            <div
                role="status"
                aria-live="polite"
                className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-slate-900/90 px-4 py-2 text-xs font-medium text-white shadow-lg"
            >
                <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" aria-hidden="true" />
                <span>{pendingAction === 'opening' ? 'Opening calculations…' : 'Minimizing calculations…'}</span>
            </div>
        )}
        {calcOpen && (
            <aside className={`efs-calculation-panel ${expanded ? 'is-expanded' : ''}`} aria-label="Calculation parameters and results">
                <div className="efs-calculation-heading">
                    <div><div className="efs-panel-eyebrow">ASSESSMENT</div><h2 className="text-lg font-semibold mt-1">Calculation</h2></div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setExportOpen(true)}
                            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold"
                        >
                            Report &amp; Export
                        </button>
                        <button type="button" className="efs-secondary-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Compact' : 'Expand'}</button>
                        <button
                            type="button"
                            className="efs-secondary-button flex items-center gap-1.5"
                            aria-label="Minimize calculation panel"
                            title="Minimize calculation panel"
                            aria-busy={isPending && pendingAction === 'closing'}
                            disabled={isPending}
                            onClick={handleMinimizeCalcs}
                        >
                            {isPending && pendingAction === 'closing' && (
                                <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-slate-500 border-t-transparent" aria-hidden="true" />
                            )}
                            <span>{isPending && pendingAction === 'closing' ? 'Closing…' : 'Minimize'}</span>
                        </button>
                    </div>
                </div>
                <EfsPopup docked />
            </aside>
        )}
        {exportOpen && <EfsExportModal onClose={() => setExportOpen(false)} />}
    </>
}
