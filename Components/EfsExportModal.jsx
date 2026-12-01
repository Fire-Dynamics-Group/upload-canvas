import { useEffect, useMemo, useState } from 'react'
import useStore from '../store/useStore'
import { splitIntoElevations, polylineLength } from '../utils/efsViewFactor'
import { assessCanvasElevation } from '../utils/efsCanvasBays'
import { downloadEfsBr187Report } from './ApiCalls'
import {
    suggestCompassLabel,
    shouldRotateHorizontal,
    renderSitePlanOverview,
    renderElevationImage,
    exportEfsImagesZip,
    sanitizeFilename,
    draftElevationNarrative,
} from '../utils/efsExport'

const PADDING_OPTIONS = [
    { label: 'Tight', value: 0.08 },
    { label: 'Medium', value: 0.15 },
    { label: 'Wide', value: 0.25 },
]

export default function EfsExportModal({ onClose }) {
    const elements = useStore((s) => s.elements)
    const pixelsPerMesh = useStore((s) => s.pixelsPerMesh)
    const pdfCanvasRef = useStore((s) => s.pdfCanvasRef)
    const exportConfig = useStore((s) => s.efsExportConfig) || {}
    const setExportConfig = useStore((s) => s.setEfsExportConfig)

    const wall = useMemo(() => (elements || []).find((el) => el.comments === 'efsWall'), [elements])
    const elevations = useMemo(
        () => (wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []),
        [wall],
    )
    const pxPerM = (pixelsPerMesh || 1) * 10

    const includeOverview = exportConfig.includeOverview ?? true
    const rotateHorizontal = exportConfig.rotateHorizontal ?? true
    const paddingRatio = exportConfig.paddingRatio ?? 0.15
    const fireResistance = exportConfig.fireResistance ?? '60/15 minutes'
    const overviewText = exportConfig.overviewText ?? ''
    const savedElevs = exportConfig.elevations || {}
    const protectedByElev = useStore((s) => s.efsProtectedByElev) || {}
    const projectName = useStore((s) => s.projectName)

    const items = useMemo(
        () =>
            elevations.map((e, i) => {
                const saved = savedElevs[i] || {}
                const label = saved.label !== undefined ? saved.label : suggestCompassLabel(e.points, wall?.points || [])
                const protectedBays = protectedByElev[i] || []
                let allPass = true
                let hasBoundary = false
                try {
                    const calc = assessCanvasElevation(useStore.getState(), i)
                    if (calc) {
                        allPass = Boolean(calc.allPass)
                        hasBoundary = Boolean(calc.hasBoundary)
                    }
                } catch (_) {
                    // Fallback to defaults if convertedPoints isn't ready
                }
                const autoNarrative = draftElevationNarrative({ label, protectedBays, allPass, hasBoundary })
                return {
                    index: i,
                    checked: saved.checked ?? true,
                    label,
                    lengthM: polylineLength(e.points) / pxPerM,
                    willRotate: shouldRotateHorizontal(e.points),
                    hasProtection: protectedBays.length > 0,
                    autoNarrative,
                    narrative: saved.narrative !== undefined ? saved.narrative : autoNarrative,
                    assumption: saved.assumption ?? '',
                }
            }),
        [elevations, savedElevs, wall, pxPerM, protectedByElev],
    )

    const [activeTab, setActiveTab] = useState('images')
    const [docxLoading, setDocxLoading] = useState(false)

    const setIncludeOverview = (v) => setExportConfig((prev) => ({ ...prev, includeOverview: Boolean(v) }))
    const setRotateHorizontal = (v) => setExportConfig((prev) => ({ ...prev, rotateHorizontal: Boolean(v) }))
    const setPaddingRatio = (v) => setExportConfig((prev) => ({ ...prev, paddingRatio: Number(v) }))
    const setFireResistance = (v) => setExportConfig((prev) => ({ ...prev, fireResistance: v }))
    const setOverviewText = (v) => setExportConfig((prev) => ({ ...prev, overviewText: v }))

    const [overviewPreview, setOverviewPreview] = useState(null)
    const [elevPreviews, setElevPreviews] = useState({})
    const [lightbox, setLightbox] = useState(null)
    const [exporting, setExporting] = useState(false)
    const [error, setError] = useState(null)

    const selectedElevations = useMemo(() => items.filter((it) => it.checked), [items])
    const totalSelected = (includeOverview ? 1 : 0) + selectedElevations.length

    // Render elevation thumbnail previews whenever orientation or padding changes.
    useEffect(() => {
        let cancelled = false
        async function buildElevationPreviews() {
            const state = useStore.getState()
            const pdfCanvas = pdfCanvasRef?.current || null
            const next = {}
            for (const item of items) {
                try {
                    const res = await renderElevationImage({
                        pdfCanvas,
                        state,
                        elevationIndex: item.index,
                        rotateHorizontal,
                        paddingRatio,
                        maxDim: 640,
                    })
                    if (cancelled) return
                    next[item.index] = res.dataUrl
                } catch (err) {
                    // Leave missing thumbnail blank if geometry is incomplete
                }
            }
            if (!cancelled) setElevPreviews(next)
        }
        if (items.length > 0) buildElevationPreviews()
        return () => { cancelled = true }
    }, [items.length, rotateHorizontal, paddingRatio, pdfCanvasRef])

    // Render Site Plan Overview preview whenever checked elevations or labels change.
    useEffect(() => {
        let cancelled = false
        async function buildOverview() {
            const state = useStore.getState()
            const pdfCanvas = pdfCanvasRef?.current || null
            try {
                const res = await renderSitePlanOverview({
                    pdfCanvas,
                    state,
                    selectedElevations,
                    maxDim: 900,
                })
                if (!cancelled) setOverviewPreview(res.dataUrl)
            } catch (err) {
                if (!cancelled) setOverviewPreview(null)
            }
        }
        if (elevations.length > 0) buildOverview()
        return () => { cancelled = true }
    }, [selectedElevations, elevations.length, pdfCanvasRef])

    const updateItem = (idx, patch) => {
        setExportConfig((prev) => {
            const prevElevs = prev.elevations || {}
            const current = items.find((it) => it.index === idx) || {}
            return {
                ...prev,
                elevations: {
                    ...prevElevs,
                    [idx]: {
                        checked: current.checked ?? true,
                        label: current.label ?? '',
                        ...(prevElevs[idx] || {}),
                        ...patch,
                    },
                },
            }
        })
    }

    const setAllChecked = (checked) => {
        setExportConfig((prev) => {
            const nextElevs = { ...(prev.elevations || {}) }
            for (const it of items) {
                nextElevs[it.index] = {
                    label: it.label,
                    ...(nextElevs[it.index] || {}),
                    checked,
                }
            }
            return { ...prev, elevations: nextElevs }
        })
    }

    const handleDownload = async () => {
        if (totalSelected === 0) return
        setError(null)
        setExporting(true)
        try {
            const state = useStore.getState()
            const pdfCanvas = pdfCanvasRef?.current || null
            const files = []

            if (includeOverview) {
                const ov = await renderSitePlanOverview({
                    pdfCanvas,
                    state,
                    selectedElevations,
                    maxDim: 2200,
                })
                files.push({ filename: '00_Site_Plan_Overview.png', blob: ov.blob })
            }

            for (let i = 0; i < selectedElevations.length; i++) {
                const item = selectedElevations[i]
                const res = await renderElevationImage({
                    pdfCanvas,
                    state,
                    elevationIndex: item.index,
                    rotateHorizontal,
                    paddingRatio,
                    maxDim: 2200,
                })
                const num = String(i + 1).padStart(2, '0')
                files.push({
                    filename: `${num}_${sanitizeFilename(item.label)}.png`,
                    blob: res.blob,
                })
            }

            await exportEfsImagesZip(files)
        } catch (err) {
            setError(err?.message || 'Failed to export images.')
        } finally {
            setExporting(false)
        }
    }

    const handleDownloadDocx = async () => {
        if (totalSelected === 0) return
        setError(null)
        setDocxLoading(true)
        try {
            const state = useStore.getState()
            const pdfCanvas = pdfCanvasRef?.current || null

            let overviewB64 = null
            if (includeOverview) {
                const ov = await renderSitePlanOverview({
                    pdfCanvas,
                    state,
                    selectedElevations,
                    maxDim: 2000,
                })
                overviewB64 = ov.dataUrl
            }

            const elevPayloads = []
            for (const item of selectedElevations) {
                const res = await renderElevationImage({
                    pdfCanvas,
                    state,
                    elevationIndex: item.index,
                    rotateHorizontal,
                    paddingRatio,
                    maxDim: 2000,
                })
                elevPayloads.push({
                    label: item.label,
                    narrative: item.narrative,
                    assumption: item.assumption,
                    has_protection: item.hasProtection,
                    image_b64: res.dataUrl,
                })
            }

            await downloadEfsBr187Report({
                project_name: projectName || 'External Fire Spread Assessment',
                fire_resistance: fireResistance,
                overview_text: overviewText,
                overview_image_b64: overviewB64,
                elevations: elevPayloads,
            })
        } catch (err) {
            setError(err?.message || 'Failed to generate Word report.')
        } finally {
            setDocxLoading(false)
        }
    }

    return (
        <div
            className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Export EFS report images"
        >
            <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden text-slate-900">
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
                    <div>
                        <h2 className="text-base font-semibold">Export Report &amp; Images</h2>
                        <p className="text-xs text-slate-500">
                            Select elevations to include, preview crops, or build the External Fire Spread Word section (.docx).
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100"
                    >
                        Close
                    </button>
                </div>

                {/* Modal tabs */}
                <div className="flex items-center gap-1 px-5 pt-2 border-b border-slate-200 bg-white text-xs font-semibold">
                    <button
                        type="button"
                        onClick={() => setActiveTab('images')}
                        className={`px-3 py-2 border-b-2 -mb-px ${
                            activeTab === 'images'
                                ? 'border-blue-600 text-blue-700'
                                : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                    >
                        Images &amp; Selection
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('report')}
                        className={`px-3 py-2 border-b-2 -mb-px ${
                            activeTab === 'report'
                                ? 'border-blue-600 text-blue-700'
                                : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                    >
                        Report Section (.docx)
                    </button>
                </div>

                {activeTab === 'images' ? (
                <>
                {/* Controls bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 border-b border-slate-200 bg-white text-xs">
                    <div className="flex items-center gap-4">
                        <label className="flex items-center gap-2 cursor-pointer font-medium">
                            <input
                                type="checkbox"
                                checked={rotateHorizontal}
                                onChange={(e) => setRotateHorizontal(e.target.checked)}
                            />
                            <span>Rotate vertical walls to horizontal</span>
                        </label>
                        <div className="flex items-center gap-1.5">
                            <span className="text-slate-500 font-medium">Crop margin:</span>
                            {PADDING_OPTIONS.map((opt) => (
                                <button
                                    key={opt.label}
                                    type="button"
                                    onClick={() => setPaddingRatio(opt.value)}
                                    className={`px-2 py-0.5 rounded border ${
                                        paddingRatio === opt.value
                                            ? 'bg-blue-600 text-white border-blue-600'
                                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                    }`}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setAllChecked(true)}
                            className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100"
                        >
                            Select all
                        </button>
                        <button
                            type="button"
                            onClick={() => setAllChecked(false)}
                            className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100"
                        >
                            Clear
                        </button>
                    </div>
                </div>

                {/* Preview grid */}
                <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50/60">
                    {elevations.length === 0 ? (
                        <p className="text-sm text-slate-600">Draw a building outline (Build wall) first to export elevations.</p>
                    ) : (
                        <>
                            {/* Site Plan Overview */}
                            <div className={`rounded-lg border p-3 bg-white ${includeOverview ? 'border-blue-300 shadow-sm' : 'border-slate-200 opacity-65'}`}>
                                <div className="flex items-center justify-between mb-2">
                                    <label className="flex items-center gap-2 cursor-pointer text-sm font-semibold">
                                        <input
                                            type="checkbox"
                                            checked={includeOverview}
                                            onChange={(e) => setIncludeOverview(e.target.checked)}
                                        />
                                        <span>Site Plan Overview (00_Site_Plan_Overview.png)</span>
                                    </label>
                                    {overviewPreview && (
                                        <button
                                            type="button"
                                            onClick={() => setLightbox({ title: 'Site Plan Overview', src: overviewPreview })}
                                            className="text-xs text-blue-600 hover:underline font-medium"
                                        >
                                            Enlarge
                                        </button>
                                    )}
                                </div>
                                {overviewPreview ? (
                                    <button
                                        type="button"
                                        onClick={() => setLightbox({ title: 'Site Plan Overview', src: overviewPreview })}
                                        className="block w-full bg-slate-100 rounded border border-slate-200 overflow-hidden"
                                    >
                                        <img
                                            src={overviewPreview}
                                            alt="Site Plan Overview preview"
                                            className="w-full max-h-56 object-contain mx-auto"
                                        />
                                    </button>
                                ) : (
                                    <div className="h-32 flex items-center justify-center text-xs text-slate-400 bg-slate-100 rounded">
                                        Rendering preview…
                                    </div>
                                )}
                            </div>

                            {/* Individual Elevations */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {items.map((item) => {
                                    const src = elevPreviews[item.index]
                                    return (
                                        <div
                                            key={item.index}
                                            className={`rounded-lg border p-3 bg-white flex flex-col gap-2 ${
                                                item.checked ? 'border-blue-300 shadow-sm' : 'border-slate-200 opacity-60'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold shrink-0">
                                                    <input
                                                        type="checkbox"
                                                        checked={item.checked}
                                                        onChange={(e) => updateItem(item.index, { checked: e.target.checked })}
                                                    />
                                                    <span>Elev {item.index + 1}</span>
                                                </label>
                                                <input
                                                    type="text"
                                                    value={item.label}
                                                    onChange={(e) => updateItem(item.index, { label: e.target.value })}
                                                    aria-label={`Elevation ${item.index + 1} name`}
                                                    className="flex-1 min-w-0 border border-slate-300 rounded px-2 py-0.5 text-xs font-medium"
                                                />
                                                <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                                                    {item.lengthM.toFixed(1)} m
                                                </span>
                                            </div>

                                            {src ? (
                                                <button
                                                    type="button"
                                                    onClick={() => setLightbox({ title: `${item.label} (Elevation ${item.index + 1})`, src })}
                                                    className="block w-full bg-slate-100 rounded border border-slate-200 overflow-hidden"
                                                >
                                                    <img
                                                        src={src}
                                                        alt={`${item.label} preview`}
                                                        className="w-full h-40 object-contain mx-auto"
                                                    />
                                                </button>
                                            ) : (
                                                <div className="h-40 flex items-center justify-center text-xs text-slate-400 bg-slate-100 rounded">
                                                    Rendering preview…
                                                </div>
                                            )}

                                            <div className="flex items-center justify-between text-[11px] text-slate-500">
                                                <span>
                                                    {item.willRotate && rotateHorizontal ? 'Rotated horizontal' : 'Plan orientation'}
                                                </span>
                                                {src && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setLightbox({ title: `${item.label} (Elevation ${item.index + 1})`, src })}
                                                        className="text-blue-600 hover:underline font-medium"
                                                    >
                                                        Enlarge
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>
                        </>
                    )}
                </div>
                </>
                ) : (
                <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50/60 text-xs">
                    <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <h3 className="text-sm font-semibold text-slate-900">Space Separation - Overview</h3>
                                <p className="text-slate-500">Uses your house Word template styles (`Numbered Heading`, `Numbered Sub-Heading`, `Caption`).</p>
                            </div>
                            <label className="flex items-center gap-2 font-medium">
                                <span>Fire resistance:</span>
                                <input
                                    type="text"
                                    value={fireResistance}
                                    onChange={(e) => setFireResistance(e.target.value)}
                                    className="w-32 border border-slate-300 rounded px-2 py-1 text-xs"
                                />
                            </label>
                        </div>
                        <label className="block">
                            <span className="font-medium text-slate-700 block mb-1">Overview introduction (leave blank for standard BR 187 text)</span>
                            <textarea
                                rows={2}
                                value={overviewText}
                                onChange={(e) => setOverviewText(e.target.value)}
                                placeholder="The external fire spread design has been carried out using the radiation intensity method described in BR 187..."
                                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                            />
                        </label>
                    </div>

                    {selectedElevations.length === 0 ? (
                        <p className="text-sm text-slate-600">Select at least one elevation in the Images &amp; Selection tab.</p>
                    ) : (
                        selectedElevations.map((item) => (
                            <div key={item.index} className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm font-semibold">{item.label}</span>
                                        <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                            item.hasProtection ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'
                                        }`}>
                                            {item.hasProtection ? 'Protection Required (Blue)' : '100% Unprotected'}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => updateItem(item.index, { narrative: item.autoNarrative })}
                                        className="text-blue-600 hover:underline font-medium"
                                    >
                                        Reset to auto
                                    </button>
                                </div>
                                <label className="block">
                                    <span className="text-slate-600 font-medium block mb-1">Optional assumption note</span>
                                    <input
                                        type="text"
                                        value={item.assumption}
                                        onChange={(e) => updateItem(item.index, { assumption: e.target.value })}
                                        placeholder="e.g. Conservatively assumed that the office elevation radiates at warehouse intensity."
                                        className="w-full border border-slate-300 rounded px-2.5 py-1 text-xs"
                                    />
                                </label>
                                <label className="block">
                                    <span className="text-slate-600 font-medium block mb-1">Assessment narrative</span>
                                    <textarea
                                        rows={2}
                                        value={item.narrative}
                                        onChange={(e) => updateItem(item.index, { narrative: e.target.value })}
                                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                                    />
                                </label>
                            </div>
                        ))
                    )}
                </div>
                )}

                {/* Footer */}
                <div className="flex items-center justify-between px-5 py-3 border-t border-slate-200 bg-white">
                    <div className="text-xs text-red-600">{error}</div>
                    <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-500">
                            {totalSelected} image{totalSelected === 1 ? '' : 's'} selected
                        </span>
                        <button
                            type="button"
                            onClick={handleDownload}
                            disabled={totalSelected === 0 || exporting || docxLoading}
                            className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold"
                        >
                            {exporting
                                ? 'Generating PNGs…'
                                : totalSelected === 1
                                ? 'Download PNG'
                                : `Download ZIP (${totalSelected} PNGs)`}
                        </button>
                        <button
                            type="button"
                            onClick={handleDownloadDocx}
                            disabled={totalSelected === 0 || exporting || docxLoading}
                            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                        >
                            {docxLoading ? 'Building .docx…' : 'Download EFS Section (.docx)'}
                        </button>
                    </div>
                </div>
            </div>

            {lightbox && (
                <div
                    className="fixed inset-0 z-[60] bg-black/80 flex flex-col items-center justify-center p-6"
                    onClick={() => setLightbox(null)}
                >
                    <div className="flex items-center justify-between w-full max-w-5xl mb-2 text-white">
                        <span className="text-sm font-semibold">{lightbox.title}</span>
                        <button
                            type="button"
                            onClick={() => setLightbox(null)}
                            className="px-3 py-1 rounded bg-white/15 hover:bg-white/25 text-xs"
                        >
                            Close
                        </button>
                    </div>
                    <img
                        src={lightbox.src}
                        alt={lightbox.title}
                        className="max-w-5xl max-h-[82vh] object-contain rounded bg-white"
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>
            )}
        </div>
    )
}
