import { useRef, useState } from 'react'
import useStore from '../store/useStore'
import { calibrateTwoPointScale, elevationsOnSheet, normaliseBox } from '../utils/efsElevationPdf'

let idSeq = 0
const nextId = (prefix) => `${prefix}-${Date.now().toString(36)}-${(idSeq += 1).toString(36)}`

const AREA_STROKE = { protected: '#2563eb', unprotected: '#ef4444' }

export default function EfsElevationOverlay({ zoom = 1 }) {
    const activePlan = useStore((s) => s.efsActivePlan)
    const sheetId = useStore((s) => s.efsActiveElevationSheetId)
    const sheets = useStore((s) => s.efsElevationSheets) || []
    const pdfById = useStore((s) => s.efsElevationPdfById) || {}
    const elevations = useStore((s) => s.efsElevations) || []
    const draw = useStore((s) => s.efsElevationDraw)
    const [draft, setDraft] = useState(null)
    const [pendingScale, setPendingScale] = useState(null)
    const scaleInput = useRef(null)

    const sheet = sheets.find((item) => item.id === sheetId)
    const pdf = sheet ? pdfById[sheet.id] : null
    const visible = activePlan === 'elevation' && Boolean(pdf?.pdfData)
    const onSheet = visible ? elevationsOnSheet(elevations, sheet.id) : []

    if (!visible) return null

    const toLocal = (event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const z = zoom || 1
        return {
            x: (event.clientX - rect.left) / z,
            y: (event.clientY - rect.top) / z,
        }
    }

    const onPointerDown = (event) => {
        // A primary press reports button 0. Ignore other buttons. An event that
        // does not carry a button (some pen and test events) is still a press.
        if ((event.button != null && event.button !== 0) || !draw) return
        const pt = toLocal(event)
        if (draw.mode === 'calibrate') {
            if (!draw.pointA) {
                useStore.getState().setEfsElevationDraw({ ...draw, pointA: pt, step: 2 })
            } else {
                setPendingScale({ a: draw.pointA, b: pt, elevationId: draw.elevationId })
                useStore.getState().setEfsElevationDraw(null)
            }
            return
        }
        if (draw.mode === 'region' || draw.mode === 'protected' || draw.mode === 'unprotected') {
            event.currentTarget.setPointerCapture?.(event.pointerId)
            setDraft({ mode: draw.mode, elevationId: draw.elevationId, start: pt, current: pt })
        }
    }

    const onPointerMove = (event) => {
        if (!draft) return
        setDraft({ ...draft, current: toLocal(event) })
    }

    const onPointerUp = () => {
        if (!draft) return
        const box = normaliseBox(draft.start, draft.current)
        setDraft(null)
        if (!box) return
        if (draft.mode === 'region') {
            const count = elevationsOnSheet(useStore.getState().efsElevations, sheet.id).length
            useStore.getState().addEfsDrawnElevation({
                id: nextId('elev'),
                sheetId: sheet.id,
                name: `Elevation ${count + 1}`,
                box,
                scale: null,
                linkedFaceIndex: null,
                boundaryDistance: null,
                areas: [],
            })
            return
        }
        const elevationId = draft.elevationId || useStore.getState().efsActiveDrawnElevationId
        if (!elevationId) return
        useStore.getState().addEfsElevationArea(elevationId, {
            id: nextId('area'),
            kind: draft.mode === 'protected' ? 'protected' : 'unprotected',
            box,
        })
    }

    const commitScale = () => {
        const metres = parseFloat(scaleInput.current?.value)
        const scale = calibrateTwoPointScale(pendingScale.a, pendingScale.b, metres)
        if (!scale) {
            alert('Enter a positive length in metres between two distinct points.')
            return
        }
        useStore.getState().updateEfsDrawnElevation(pendingScale.elevationId, { scale })
        setPendingScale(null)
    }

    const draftBox = draft ? normaliseBox(draft.start, draft.current) : null
    const hint = draw?.mode === 'region'
        ? 'Drag a box around one elevation'
        : draw?.mode === 'calibrate'
            ? `Pick scale point ${draw.pointA ? 2 : 1} of 2`
            : draw?.mode === 'protected'
                ? 'Drag a protected area on this facade'
                : draw?.mode === 'unprotected'
                    ? 'Drag an unprotected area on this facade'
                    : null

    return (
        <div
            data-testid="elevation-overlay"
            className="absolute top-0 left-0 z-20"
            style={{
                width: pdf.width * (zoom || 1),
                height: pdf.height * (zoom || 1),
                cursor: draw ? 'crosshair' : 'default',
                touchAction: 'none',
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
        >
            <svg
                viewBox={`0 0 ${pdf.width} ${pdf.height}`}
                preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full"
                style={{ pointerEvents: 'none' }}
            >
                {onSheet.map((elevation) => (
                    <g key={elevation.id}>
                        <rect
                            x={elevation.box.x}
                            y={elevation.box.y}
                            width={elevation.box.width}
                            height={elevation.box.height}
                            fill="none"
                            stroke="#0f766e"
                            strokeWidth={2}
                            vectorEffect="non-scaling-stroke"
                        />
                        <text x={elevation.box.x + 6} y={elevation.box.y + 16} fill="#0f766e" fontSize={14}>
                            {elevation.name}{elevation.scale ? '' : ' · set scale'}
                        </text>
                        {(elevation.areas || []).map((area) => (
                            <rect
                                key={area.id}
                                x={area.box.x}
                                y={area.box.y}
                                width={area.box.width}
                                height={area.box.height}
                                fill={AREA_STROKE[area.kind] || '#ef4444'}
                                fillOpacity={0.28}
                                stroke={AREA_STROKE[area.kind] || '#ef4444'}
                                strokeWidth={1.5}
                                vectorEffect="non-scaling-stroke"
                            />
                        ))}
                        {elevation.scale && (
                            <line
                                x1={elevation.scale.a.x}
                                y1={elevation.scale.a.y}
                                x2={elevation.scale.b.x}
                                y2={elevation.scale.b.y}
                                stroke="#0891b2"
                                strokeWidth={2}
                                vectorEffect="non-scaling-stroke"
                            />
                        )}
                    </g>
                ))}
                {draftBox && (
                    <rect
                        x={draftBox.x}
                        y={draftBox.y}
                        width={draftBox.width}
                        height={draftBox.height}
                        fill="none"
                        stroke="#0f766e"
                        strokeDasharray="5 4"
                        strokeWidth={1.5}
                        vectorEffect="non-scaling-stroke"
                    />
                )}
            </svg>
            {hint && (
                <div className="pointer-events-none absolute left-3 top-3 rounded border border-teal-300 bg-teal-50 px-2 py-1 text-xs font-semibold text-teal-900">
                    {hint}
                </div>
            )}
            {pendingScale && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
                    <div className="rounded-lg bg-white p-4 text-black shadow-lg">
                        <h2 className="mb-2 text-lg font-bold">Enter Length of Line (m)</h2>
                        <input
                            ref={scaleInput}
                            type="text"
                            aria-label="Elevation scale length (m)"
                            className="mb-4 w-full rounded-md border border-gray-300 px-3 py-2"
                            placeholder="Enter scale line length (m)"
                            onKeyDown={(event) => { if (event.key === 'Enter') commitScale() }}
                        />
                        <div className="flex gap-2">
                            <button type="button" className="rounded-lg bg-blue-500 px-4 py-2 text-white" onClick={commitScale}>
                                Enter
                            </button>
                            <button type="button" className="rounded-lg bg-gray-200 px-4 py-2" onClick={() => setPendingScale(null)}>
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
