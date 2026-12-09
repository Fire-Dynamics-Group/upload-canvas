import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Gridlines from './Gridlines'
import { canvasPoint, canvasClientPoint, canvasSnapThreshold, SNAP_SCREEN_PX } from '../utils/canvasCoordinates'
import { canvasBays, hitCanvasBay, assessCanvasElevation, endOptions } from '../utils/efsCanvasBays'
import { drawEfsOverlay } from '../utils/efsCanvasOverlay'
import {
    columnsInSelectionBox,
    computeMultiDropShadowStations,
    groupDeltaBounds,
    hitColumnStation,
    normaliseInteriorStations,
    remapProtectedBays,
    resolveElevationStations,
    shiftColumnGroup,
    snapMultiStartTarget,
    snapToElevation,
} from '../utils/efsColumnPlacement'
import { computeGaAlignment, projectElementsToGa, transformGaToSite, transformSiteToGa } from '../utils/efsGaAlignment'
import ScalePopup from './ScalePopup'
import FDRobot from './FDRobot'
import { CSVLink } from 'react-csv'
import useStore from '../store/useStore'
import { calcDistance } from '@/utils/helperFunctions'
import { computeShaftRect } from '@/utils/shaftGeometry'
import { computeAutoSprinklerPositions, shouldShowAutoSprinklers } from '@/utils/autoSprinklers'
import { computeTimeEqLabels } from '@/utils/timeEqLabels'
import { boundaryDistanceOutward, gridlineStations, buildRequiredBoundaryLine, projectSpanOntoWall, baysCoveredBySpan, polylineLength, pointAtDistanceAlong, splitIntoElevations, pointToPolylineDistance } from '@/utils/efsViewFactor'
import { canvasKeyAction, shouldCommitSelectionNudge, nextNumericElementId, elementIsHighlighted } from '@/utils/elementIds'
import { selectionAfterPointerUp, shouldNudgeHeldVertex, shouldDropHoldOnPointerEvent } from '@/utils/holdToTargetSelection'
import { isElementAllowedForMode } from '@/utils/modeElements'
import { get } from 'http'

/**
 * 
 * TODO: have indication the mesh aligned with other mesh -> only colour subsections of mesh edge that align
 * bug: addiitonal meshes added when mesh changed size
 * 
 * 
 * bug: only allowing top left and bottom right for rect changing size
*/
const elementConfig = {
    "obstruction": "green",
    "mesh": "green",
    "stairObstruction": "blue",
    "stairMesh": "blue",
    "door": "red",
    "fire": "orange",
    "scale": "green",
    "selection": "orange",
    "escapeRoute": "blue",
    "opening": "blue",
    "inlet": "purple",
    "extract": "cyan",
    "landing": "blue",
    "sprinkler": "#3b82f6",
    "sensorTree": "#00ff88",
    "fsaSensor": "#ff9900",
    "efsWall": "#eab308",
    "efsBoundary": "#f97316",
    "efsProtected": "#2563eb",
    "efsUnprotected": "#ef4444"
}

// --- module-level pure helpers for point-alignment snap (testable from tests) ---
// These are additive siblings of the mesh-snap helpers inside the component.
// Do not merge with the mesh-snap path — that's a hard constraint.

function _isMeshEl(el) {
    return !!(el && el.comments && el.comments.toLowerCase().includes('mesh'))
}

function _distanceToSegment(p, a, b) {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy
    if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y)
    let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2
    t = Math.max(0, Math.min(1, t))
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function _getRectCornersModule(rectPoints) {
    const p1 = rectPoints[0]
    const p3 = rectPoints[1]
    const p2 = { x: p1.x, y: p3.y }
    const p4 = { x: p3.x, y: p1.y }
    let topLeft, bottomLeft, bottomRight, topRight
    if (p1.x > p3.x) {
        if (p1.y > p3.y) {
            topLeft = p1; bottomRight = p3; topRight = p4; bottomLeft = p2
        } else {
            topLeft = p2; bottomRight = p4; topRight = p3; bottomLeft = p1
        }
    } else {
        if (p1.y > p3.y) {
            topLeft = p4; bottomRight = p2; topRight = p1; bottomLeft = p3
        } else {
            topLeft = p3; bottomRight = p1; topRight = p2; bottomLeft = p4
        }
    }
    return [topLeft, bottomLeft, bottomRight, topRight]
}

/**
 * Collect X/Y coordinates from existing elements + in-progress vertices that
 * can act as alignment candidates for the point/polyline/rect tools.
 *
 * Candidate sources:
 *   - polyline vertices (walls, doors, inlets, extracts, openings, etc.)
 *   - single-point elements (sensors, devices)
 *   - all 4 corners of rectangles (mesh AND non-mesh: stair landings,
 *     stair obstructions, sensor boxes, etc.)
 *   - in-progress vertices (currentPoly / currentRect during drawing)
 *
 * `excludeId` filters out the element currently being drawn (if already
 * committed, which normally it's not, but kept as symmetric with mesh snap).
 */
export function collectPointAlignmentCoordinates(elements, excludeId = null, inProgressPoints = []) {
    const xCoords = []
    const yCoords = []
    for (const el of elements || []) {
        if (excludeId !== null && el.id === excludeId) continue
        if (el.type === 'polyline') {
            for (const p of el.points || []) {
                xCoords.push(p.x)
                yCoords.push(p.y)
            }
        } else if (el.type === 'point') {
            for (const p of el.points || []) {
                xCoords.push(p.x)
                yCoords.push(p.y)
            }
        } else if (el.type === 'rect') {
            // All rects contribute 4 corners — mesh rects AND non-mesh rects
            // (stair landings, stair obstructions, sensor boxes, etc.) so the
            // waterfall alignment can guide toward them. Mesh-exclusive edge
            // snapping is handled separately by snapToMeshEdges.
            if (!el.points || el.points.length < 2) continue
            const corners = _getRectCornersModule(el.points)
            for (const c of corners) {
                xCoords.push(c.x)
                yCoords.push(c.y)
            }
        }
    }
    for (const p of inProgressPoints || []) {
        if (p && typeof p.x === 'number' && typeof p.y === 'number') {
            xCoords.push(p.x)
            yCoords.push(p.y)
        }
    }
    return { xCoords, yCoords }
}

/**
 * Collect all elements whose closest vertex to `pointer` is within `threshold`
 * pixels. Returns a sorted list of candidates — nearest first, with bbox
 * diagonal as the tie-breaker so smaller (more specific) elements outrank
 * larger ones at the same cursor distance.
 *
 * Returned shape per candidate:
 *   {
 *     element: <the element itself, reference-equal to input>,
 *     pointerDown: {x, y}  // the closest vertex on the element to the cursor
 *     distance: number,    // px distance from cursor to that vertex
 *     bboxDiagonal: number // px length of the element's axis-aligned bbox diag
 *   }
 *
 * For mesh rects (`type === 'rect'` and comment contains 'mesh') the bbox is
 * computed from all four expanded corners, not the raw two-point diagonal.
 *
 * Sort key: (distance ascending, bboxDiagonal ascending). Stable Array#sort in
 * modern JS means equal-keyed entries keep their input order — so repeated
 * calls with the same inputs return an identical list (cycling needs this).
 */
export function collectSelectionCandidates(pointer, elements, threshold = 40, currentMode = null) {
    const candidates = []
    for (const el of elements || []) {
        if (!el || !el.points || el.points.length === 0) continue
        if (currentMode && !isElementAllowedForMode(currentMode, el)) continue
        const comments = (el.comments || '').toLowerCase()
        const isMeshRect = el.type === 'rect' && comments.includes('mesh')

        // Build the set of vertices to hit-test against for this element.
        const vertices = isMeshRect
            ? _getRectCornersModule(el.points)
            : el.points

        // Find this element's closest vertex to the pointer.
        let bestVertex = null
        let bestDistance = Infinity
        for (const v of vertices) {
            const dx = pointer.x - v.x
            const dy = pointer.y - v.y
            const d = Math.sqrt(dx * dx + dy * dy)
            if (d < bestDistance) {
                bestDistance = d
                bestVertex = v
            }
        }

        // Polylines (walls, doors, obstructions) are also hittable along the
        // stroke, not only at vertices — otherwise a long wall never highlights
        // when you click the body.
        if (bestDistance > threshold && el.type === 'polyline' && vertices.length >= 2) {
            for (let i = 0; i < vertices.length - 1; i++) {
                const a = vertices[i]
                const b = vertices[i + 1]
                const d = _distanceToSegment(pointer, a, b)
                if (d < bestDistance) {
                    bestDistance = d
                    const da = Math.hypot(pointer.x - a.x, pointer.y - a.y)
                    const db = Math.hypot(pointer.x - b.x, pointer.y - b.y)
                    bestVertex = da <= db ? a : b
                }
            }
        }

        if (bestVertex === null || bestDistance > threshold) continue

        // Compute bbox diagonal from the full set of vertices (expanded for
        // mesh rects). For a mesh this gives the true rect diagonal rather
        // than whatever diagonal the two stored points happen to describe.
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
        for (const v of vertices) {
            if (v.x < minX) minX = v.x
            if (v.y < minY) minY = v.y
            if (v.x > maxX) maxX = v.x
            if (v.y > maxY) maxY = v.y
        }
        const bboxDiagonal = Math.sqrt(
            (maxX - minX) * (maxX - minX) + (maxY - minY) * (maxY - minY)
        )

        candidates.push({
            element: el,
            pointerDown: bestVertex,
            distance: bestDistance,
            bboxDiagonal,
        })
    }

    // Primary sort: distance. Secondary: bbox diagonal. Both ascending.
    candidates.sort((a, b) => {
        if (a.distance !== b.distance) return a.distance - b.distance
        return a.bboxDiagonal - b.bboxDiagonal
    })

    return candidates
}

/**
 * Mirror of snapToMeshEdges: picks nearest candidate per-axis within
 * threshold, emits vertical/horizontal guides of the same shape the
 * canvas render block already understands.
 */
// Waterfall tail: any axis with an alignment/mesh guide uses the snapped
// coordinate; any axis without one quantises the raw cursor to the grid.
// Inlined three times in handleMouseMove (mesh-rect, non-mesh-rect,
// polyline-hover); extracted so vertex-1 feedback can share the same path.
export function applyGridFallback({ raw, snapped, guides, pixelsPerMesh }) {
    const hasXSnap = guides.some(g => g.type === 'vertical')
    const hasYSnap = guides.some(g => g.type === 'horizontal')
    return {
        x: hasXSnap ? snapped.x : Math.round(raw.x / pixelsPerMesh) * pixelsPerMesh,
        y: hasYSnap ? snapped.y : Math.round(raw.y / pixelsPerMesh) * pixelsPerMesh,
    }
}

/**
 * EFS wall/boundary drawing stays freehand (Kevin EFS UX). FDS obstruction
 * walls must stay on the point-alignment waterfall — KK's canvas UX had
 * bundled them into the same skip, which removed wall snap in fdsGen.
 */
export function polylineSkipsAlignment(comment) {
    return comment === 'efsWall' || comment === 'efsBoundary'
}

export function snapToPointAlignment(vertex, coordsResult, threshold) {
    const { xCoords, yCoords } = coordsResult
    const guides = []
    let snappedX = vertex.x
    let snappedY = vertex.y
    let bestDx = threshold + 1
    let bestDy = threshold + 1

    for (const x of xCoords) {
        const dx = Math.abs(vertex.x - x)
        if (dx < bestDx && dx <= threshold) {
            bestDx = dx
            snappedX = x
        }
    }
    for (const y of yCoords) {
        const dy = Math.abs(vertex.y - y)
        if (dy < bestDy && dy <= threshold) {
            bestDy = dy
            snappedY = y
        }
    }

    if (bestDx <= threshold) guides.push({ type: 'vertical', x: snappedX })
    if (bestDy <= threshold) guides.push({ type: 'horizontal', y: snappedY })

    return { snapped: { x: snappedX, y: snappedY }, guides }
}

// eslint-disable-next-line react/prop-types
function Canvas({dimensions, isDevMode, zoom = 1}) {
    // TODO: have currentElement array with {} including type etc like elements
    const [currentPoly, setCurrentPoly] = useState([])
    const [currentRect, setCurrentRect] = useState([])
    const [currentPoint, setCurrentPoint] = useState([])

    const elements = useStore((state) => state.elements)
    const addElement = useStore((state) => state.addElement)
    const removeElement = useStore((state) => state.removeElement)
    const changeElement = useStore((state) => state.changeElement)
    const undo = useStore((state) => state.undo)
    const redo = useStore((state) => state.redo)
    const comment = useStore((state) => state.comment)
    const setComment = useStore((state) => state.setComment)
    const currentMode = useStore((state) => state.currentMode)
    const highlightedDoorId = useStore((state) => state.highlightedDoorId)
    const doorRoles = useStore((state) => state.doorRoles)
    const highlightedLandingId = useStore((state) => state.highlightedLandingId)
    const landingRoles = useStore((state) => state.landingRoles)
    const extractConfig = useStore((state) => state.extractConfig)
    const highlightedExtractId = useStore((state) => state.highlightedExtractId)
    const highlightedInletId = useStore((state) => state.highlightedInletId)
    const isSprinklered = useStore((state) => state.isSprinklered)
    const debugRects = useStore((state) => state.debugRects)
    const pixelsPerMesh = useStore((state) => state.pixelsPerMesh)
    const efsColumnSpacing = useStore((state) => state.efsColumnSpacing)
    const efsPopupOpen = useStore((state) => state.efsPopupOpen)
    const efsCalcDone = useStore((state) => state.efsCalcDone)
    const efsActiveElevation = useStore((state) => state.efsActiveElevation)
    const efsProtectedByElev = useStore((state) => state.efsProtectedByElev)
    const efsRequiredByElev = useStore((state) => state.efsRequiredByElev)
    const efsEndSpacingByElev = useStore((state) => state.efsEndSpacingByElev)
    const efsColumnsByElev = useStore((state) => state.efsColumnsByElev)
    const efsColumnSubMode = useStore((state) => state.efsColumnSubMode)
    const efsColumnMultiSpacing = useStore((state) => state.efsColumnMultiSpacing)
    const efsColumnMultiCount = useStore((state) => state.efsColumnMultiCount)
    const efsColumnMultiStart = useStore((state) => state.efsColumnMultiStart)
    const efsColumnPickingStart = useStore((state) => state.efsColumnPickingStart)
    const efsSelectedColumns = useStore((state) => state.efsSelectedColumns)
    const efsActivePlan = useStore((state) => state.efsActivePlan)
    const efsGaPlan = useStore((state) => state.efsGaPlan)
    const efsGaAlignment = useStore((state) => state.efsGaAlignment)
    const efsGaAlignStep = useStore((state) => state.efsGaAlignStep)
    const efsGaDraftWall = useStore((state) => state.efsGaDraftWall)
    const efsShowDistanceArrows = useStore((state) => state.efsShowDistanceArrows)
    const efsShowDistances = useStore((state) => state.efsShowDistances)
    const efsShowGridSquares = useStore((state) => state.efsShowGridSquares)
    const efsShowGridNumbers = useStore((state) => state.efsShowGridNumbers)
    const efsShowBayLabels = useStore((state) => state.efsShowBayLabels)
    const efsWallLineWidth = useStore((state) => state.efsWallLineWidth)
    const efsBoundaryLineWidth = useStore((state) => state.efsBoundaryLineWidth)
    const efsNeededBoundaryLineWidth = useStore((state) => state.efsNeededBoundaryLineWidth)
    const efsArrowLineWidth = useStore((state) => state.efsArrowLineWidth)
    const efsRadiationFillOpacity = useStore((state) => state.efsRadiationFillOpacity)
    const efsScreenshotMode = useStore((state) => state.efsScreenshotMode)
    const setPixelsPerMesh = useStore((state) => state.setPixelsPerMesh)


    const [isDrawing, setIsDrawing] = useState(false)
    
    // TODO: have a keyPressed useState -> with which key
    const [isUpPressed, setIsUpPressed] = useState(false)

    const [isCtrlPressed, setIsCtrlPressed] = useState(false)
    const [isShiftPressed, setIsShiftPressed] = useState(false)
    const [isEscapePressed, setIsEscapePressed] = useState(false)
    // on enter -> isDrawing = false
    // add polyline to state
    // add type of line -> include in useLayoutEffect canvas rendering
    const [isEnterPressed, setIsEnterPressed] = useState(false)
    const canvasRef = useRef(null)
    const [hasScale, setHasScale] = useState(false)
    const [efsColumnHoverPt, setEfsColumnHoverPt] = useState(null)
    const [efsColumnDrag, setEfsColumnDrag] = useState(null)
    const [efsColumnStartDrag, setEfsColumnStartDrag] = useState(null)
    const [efsColumnMarquee, setEfsColumnMarquee] = useState(null)
    const [efsWallVertexDrag, setEfsWallVertexDrag] = useState(null)
    const [scalePoints, setScalePoints] = useState([])
    const canvasWidth = dimensions.width
    const canvasHeight = dimensions.height
    // TODO: if drawing have line between penultimate point and cursor
    // have state that is true when drawing is true and mouse moving -> store mouse
    const [guideLine, setGuideLine] = useState(null)
    const [snapGuides, setSnapGuides] = useState([])
    // Selection disambiguation: when a click finds multiple candidates
    // under the cursor, keep the full sorted list around so the user can
    // Alt+click to cycle or click a chip in the picker overlay.
    const [candidateCycleState, setCandidateCycleState] = useState(null)
    const [currentId, setCurrentId] = useState(() => nextNumericElementId(elements))
    const [xCounter, setXCounter] = useState(0)
    const [yCounter, setYCounter] = useState(0)

    // below logic for popup
    const [showPopup, setShowPopup] = useState(false)
    const [scaleDistance, setScaleDistance] = useState(null)
    const selectedElement = useStore((state) => state.selectedElement)
    const setSelectedElement = useStore((state) => state.setSelectedElement)
    const selectedElementRef = useRef(selectedElement)
    selectedElementRef.current = selectedElement
    const pointerHeldRef = useRef(false)
    const holdTargetRef = useRef(null)
    const assignSelection = (payload) => {
        selectedElementRef.current = payload
        holdTargetRef.current = payload
        setSelectedElement(payload)
    }

    const beingEditedElement = useStore((state) => state.beingEditedElement)
    const nullSelectedAndEditedElements = useStore((state) => state.nullSelectedAndEditedElements)


    const tool = useStore((state) => state.tool)
    const setTool = useStore((state) => state.setTool)



    // useCallback return memoized version of function -> only changes if dep val changes
    // therefore, not re-ran each re-render of useEffect
    const returnElementObject = useCallback((type, pointsArray, comments) => {
        let id = currentId 
        setCurrentId(prev => prev + 1)
        return {
            "type": type,
            "points": pointsArray,
            "comments": comments,
            "id": id,
            // "beingEdited": false // not rendered from elements if true -> editedElement in current logic e.g. currentPoly etc
        }          
    }, [currentId])

    // Sync hasScale with persisted pixelsPerMesh (rehydration + reset)
    useEffect(() => {
        setHasScale(pixelsPerMesh !== 1)
    }, [pixelsPerMesh])

    // Test hook: expose the zustand store on window in non-production builds so
    // e2e tests can inspect committed elements directly. No-op in prod bundle.
    useEffect(() => {
        if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
            window.__store = useStore
        }
    }, [])

    useEffect(() => {
        if (elements.length > 0) {
            setCurrentId(prev => Math.max(prev, nextNumericElementId(elements)))
        }
    }, [elements])

    // event listener for ctrl button
    // lines to be ortho -> check if closer to x or y ortho
    // LATER: move keypress to own component -> send back keys pressed or keyup
    useEffect(() => {


        const handleKeyPress = (e) => {
            const { key } = e
            // Undo / redo. Ctrl/Cmd+Z undoes; Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y
            // redoes. While a polyline is in progress, Ctrl+Z drops the last
            // placed vertex (like a pen tool) instead of undoing a committed
            // element; once the in-progress poly is empty it falls through to the
            // committed-element history.
            const mod = e.ctrlKey || e.metaKey
            if (mod && (key === 'z' || key === 'Z')) {
                e.preventDefault()
                if (e.shiftKey) {
                    redo()
                } else if (currentPoly.length > 0) {
                    const next = currentPoly.slice(0, -1)
                    setCurrentPoly(next)
                    if (next.length === 0) setIsDrawing(false)
                } else {
                    undo()
                }
                return
            }
            if (mod && (key === 'y' || key === 'Y')) {
                e.preventDefault()
                redo()
                return
            }
            // have arrow keys for controlling element location
            if (key == 'ArrowUp') {
                event.preventDefault();
                setIsUpPressed(true)
            }        
            if (key == 'Control') {
                setIsCtrlPressed(true)
            }
            if (key == 'Shift') {
                setIsShiftPressed(true)
            }
            const typing = !!(e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable))
            if (!typing && currentMode === 'efs') {
                const st = useStore.getState()
                const selCols = st.efsSelectedColumns
                if ((key === 'Delete' || key === 'Backspace') && selCols?.indices?.length > 0) {
                    e.preventDefault()
                    const { viewElements, viewPxPerM } = getEfsView(st)
                    const wall = viewElements.find((el) => el.comments === 'efsWall')
                    const elevs = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
                    const face = elevs[selCols.elevIdx]
                    if (face) {
                        const faceWidthM = polylineLength(face.points) / viewPxPerM
                        if (faceWidthM > 0) {
                            const opts = endOptions(st.efsEndSpacingByElev?.[selCols.elevIdx])
                            const oldXs = resolveElevationStations(faceWidthM, Number(st.efsColumnSpacing) || 8, st.efsColumnsByElev?.[selCols.elevIdx], opts)
                            const oldInterior = oldXs.slice(1, -1)
                            const delSet = new Set(selCols.indices)
                            const nextInterior = oldInterior.filter((_, idx) => !delSet.has(idx))
                            const newXs = [0, ...nextInterior, faceWidthM]
                            const remappedProt = remapProtectedBays(oldXs, newXs, st.efsProtectedByElev?.[selCols.elevIdx] || [])
                            st.setEfsColumnsForElev(selCols.elevIdx, nextInterior, remappedProt)
                            if (st.efsCalcDone) {
                                st.setConvertedPoints()
                                const res = assessCanvasElevation(useStore.getState(), selCols.elevIdx)
                                if (res) st.setEfsRequiredForElev(selCols.elevIdx, res.requiredByStation)
                            }
                        }
                    }
                    return
                }
                if (key === 'Escape' && st.efsGaAlignStep) {
                    st.setEfsGaAlignStep(null)
                    return
                }
                if (key === 'Escape' && selCols) {
                    st.setEfsSelectedColumns(null)
                }
            }
            const action = canvasKeyAction({
                key,
                tool,
                showScalePopup: showPopup,
                selectedElement: selectedElementRef.current,
                currentPoly,
                currentRect,
                typing,
                pointerHeld: pointerHeldRef.current,
                holdTarget: holdTargetRef.current,
            })
            if (action.type === 'restartScale') {
                if (!showPopup) {
                    e.preventDefault()
                    setScalePoints([])
                    setIsDrawing(false)
                    setSnapGuides([])
                }
                return
            }
            if (key === 'Escape') {
                setIsEscapePressed(true)
            }
            if (action.type === 'deleteSelection') {
                e.preventDefault()
                removeElement(action.element ?? action.id)
                assignSelection(null)
                setCandidateCycleState(null)
                setGuideLine(null)
                return
            }
            if (action.type === 'cancelPoly') {
                e.preventDefault()
                setCurrentPoly([])
                setIsDrawing(false)
                setSnapGuides([])
                setGuideLine(null)
                return
            }
            if (action.type === 'cancelRect') {
                e.preventDefault()
                setCurrentRect([])
                setIsDrawing(false)
                setSnapGuides([])
                setGuideLine(null)
                return
            }
            // "Enter"
            if (key == 'Enter') {
                function addElementToState() {
                    // only needed for polyline?
                    if (tool == 'polyline') {
                        // if selection == true; then finalise position
                        if (currentPoly.length > 0 ) {
                            const st = useStore.getState()
                            const isGaWall = st.currentMode === 'efs' && st.efsActivePlan === 'ga' && comment === 'efsWall'
                            if (isGaWall && !st.efsGaAlignment) {
                                st.setEfsGaDraftWall({ points: currentPoly })
                            } else {
                                const isGaAligned = isGaWall && Boolean(st.efsGaAlignment)
                                const pts = isGaAligned ? currentPoly.map((p) => transformGaToSite(p, st.efsGaAlignment)) : currentPoly
                                if (isGaAligned) {
                                    (st.elements || []).filter((el) => el.comments === 'efsWall').forEach((el) => removeElement(el.id))
                                }
                                let current_el = returnElementObject(tool, pts, comment)
                                addElement(current_el)
                            }
                        }
                        // actions when first one drawn -> will guide be removed?
                        setIsDrawing(false)
                        setCurrentPoly([])
                    } 
                }

                // action adding polyline to state if applicable
                // clear current poly
                // comments to be added from user selection of drop down
                addElementToState()
                setIsEnterPressed(true)
                
              }
        };
        const handleCtrlRelease = ({key}) => {
            // console.log("keyup event: ",key)
            if (key == 'Control') {
                setIsCtrlPressed(false)
            }
            if (key == 'Shift') {
                setIsShiftPressed(false)
            }
            if (key == 'Escape') {
                setIsEscapePressed(false)
            }
            // "Enter"
            if (key == 'Enter') {
                setIsEnterPressed(false)
                }
        };

        window.addEventListener("keydown", handleKeyPress, true)
        window.addEventListener("keyup", handleCtrlRelease)
        const clearModifiers = () => {
            setIsCtrlPressed(false)
            setIsShiftPressed(false)
        }
        window.addEventListener('blur', clearModifiers)
        // If pointerup misses the canvas, stop vertex-follow. Keep the
        // highlight so Escape still deletes after a normal click.
        // Do not treat pointercancel as mouse-up: Escape while captured fires
        // cancel, and that used to wipe the hold before delete ran.
        const dropStuckHighlight = (event) => {
            if (!shouldDropHoldOnPointerEvent(event.type)) return
            if (event.button != null && event.button !== 0) return
            pointerHeldRef.current = false
            setGuideLine(null)
        }
        window.addEventListener('pointerup', dropStuckHighlight)

        return () => {
            window.removeEventListener("keydown", handleKeyPress, true)
            window.removeEventListener("keyup", handleCtrlRelease)
            window.removeEventListener('blur', clearModifiers)
            window.removeEventListener('pointerup', dropStuckHighlight)
        }
    }, [elements, currentPoly, currentRect, tool, setTool, comment, addElement, selectedElement, currentId, removeElement, returnElementObject, setSelectedElement, undo, redo, showPopup])

    // LATER: move to own component -> sends back null or position object
    useEffect(() => {
        // Waterfall hover used by point / polyline / non-mesh rect. Matches
        // snapVertexWithPointPriority's click-side logic axis-for-axis so the
        // marker always lands where a click would. Per docs/first-click-feedback.md.
        //   - Shift: alignment suppressed, grid-only → marker + axis guides
        //            at the nearest grid intersection
        //   - default: full waterfall → alignment guides + marker at snapped
        //            cursor (grid fallback per axis)
        // Snapping is active in every mode (fdsGen, radiation, timeEq).
        const computeHoverFromCursor = (raw, inProgress) => {
            if (isShiftPressed) {
                const grid = applyGridFallback({ raw, snapped: raw, guides: [], pixelsPerMesh })
                return {
                    guideLine: grid,
                    snapGuides: [
                        { type: 'vertical', x: grid.x },
                        { type: 'horizontal', y: grid.y },
                    ],
                }
            }
            const coords = collectPointAlignmentCoordinates(elements, null, inProgress)
            const { snapped, guides } = snapToPointAlignment(raw, coords, MESH_SNAP_THRESHOLD)
            return {
                guideLine: applyGridFallback({ raw, snapped, guides, pixelsPerMesh }),
                snapGuides: guides,
            }
        }

        // Mesh-only hover — mesh-isolation rule (see docs/fds-mesh-alignment-rules.md).
        // Shift held is the opt-in escape hatch for the 1/10 case where the
        // mesh isn't meant to interface with another edge: snaps to grid only.
        // Default (no Shift) keeps the mesh-edge magnet on.
        const computeMeshHoverFromCursor = (raw) => {
            if (isShiftPressed) {
                const grid = applyGridFallback({ raw, snapped: raw, guides: [], pixelsPerMesh })
                return {
                    guideLine: grid,
                    snapGuides: [
                        { type: 'vertical', x: grid.x },
                        { type: 'horizontal', y: grid.y },
                    ],
                }
            }
            const { snapped, guides } = snapToMeshEdges(raw)
            return {
                guideLine: applyGridFallback({ raw, snapped, guides, pixelsPerMesh }),
                snapGuides: guides,
            }
        }

        // Scale tool: no alignment candidates (calibration runs before elements
        // exist, and scale isn't on the waterfall — see docs/scale-tool-ux.md #4).
        // Grid-only, matching snapVertexToGrid's click-side behaviour so the
        // cyan crosshair and the landed dot coincide.
        const computeScaleHoverFromCursor = (raw, orthoActive = isCtrlPressed) => {
            let pt = raw
            if (orthoActive && scalePoints.length === 1) {
                pt = snapVertexOrtho(raw, scalePoints[0])
            }
            return {
                guideLine: applyGridFallback({ raw: pt, snapped: pt, guides: [], pixelsPerMesh }),
                snapGuides: [],
            }
        }

        const handleMouseMove = (event) => {
            // Calibration is complete after two clicks. Keep the segment fixed
            // while the user enters its real-world length.
            if (tool === 'scale' && scalePoints.length >= 2) return
            const raw = canvasPoint(event, canvasRef.current)
            setIsCtrlPressed(event.ctrlKey)
            setIsShiftPressed(event.shiftKey)
            if (currentMode === 'efs' && efsGaAlignStep) {
                let pt = raw
                if (efsGaAlignStep.phase === 'site') {
                    const wall = elements.find((el) => el.comments === 'efsWall')
                    const thresh = canvasSnapThreshold(14, zoom)
                    let bestD = thresh
                    for (const v of (wall?.points || [])) {
                        const d = Math.hypot(raw.x - v.x, raw.y - v.y)
                        if (d < bestD) { bestD = d; pt = { x: v.x, y: v.y } }
                    }
                } else if (efsGaAlignStep.phase === 'ga' && efsGaDraftWall?.points?.length) {
                    const thresh = canvasSnapThreshold(14, zoom)
                    let bestD = thresh
                    for (const v of efsGaDraftWall.points) {
                        const d = Math.hypot(raw.x - v.x, raw.y - v.y)
                        if (d < bestD) { bestD = d; pt = { x: v.x, y: v.y } }
                    }
                }
                setEfsColumnHoverPt(pt)
                return
            }
            if (currentMode === 'efs' && efsWallVertexDrag) {
                let pt = raw
                if (event.ctrlKey && efsWallVertexDrag.adjPt) {
                    const dx = Math.abs(raw.x - efsWallVertexDrag.adjPt.x)
                    const dy = Math.abs(raw.y - efsWallVertexDrag.adjPt.y)
                    pt = dx < dy ? { x: efsWallVertexDrag.adjPt.x, y: raw.y } : { x: raw.x, y: efsWallVertexDrag.adjPt.y }
                }
                setEfsWallVertexDrag((prev) => (prev ? { ...prev, pt } : null))
                return
            }
            if (currentMode === 'efs' && efsColumnMarquee) {
                setEfsColumnMarquee((prev) => (prev ? { ...prev, x2: raw.x, y2: raw.y } : null))
                return
            }
            if (currentMode === 'efs' && tool === 'selection' && efsColumnDrag) {
                const { viewElements, viewPxPerM } = getEfsView()
                const wall = viewElements.find((el) => el.comments === 'efsWall')
                const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
                const face = elevations[efsColumnDrag.elevIdx]
                const snapped = face ? snapToElevation(face.points, raw, viewPxPerM) : null
                if (snapped) {
                    const deltaM = Math.max(efsColumnDrag.minDeltaM, Math.min(efsColumnDrag.maxDeltaM, snapped.distM - efsColumnDrag.anchorDistM))
                    setEfsColumnDrag((prev) => (prev ? { ...prev, deltaM, moved: prev.moved || Math.abs(deltaM) > 0.03 } : null))
                }
                return
            }
            if (currentMode === 'efs' && tool === 'efsColumn') {
                const { viewElements, viewPxPerM } = getEfsView()
                if (efsColumnDrag) {
                    const wall = viewElements.find((el) => el.comments === 'efsWall')
                    const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
                    const face = elevations[efsColumnDrag.elevIdx]
                    const snapped = face ? snapToElevation(face.points, raw, viewPxPerM) : null
                    if (snapped) {
                        const clamped = Math.max(efsColumnDrag.minM, Math.min(efsColumnDrag.maxM, snapped.distM))
                        setEfsColumnDrag((prev) => (prev ? { ...prev, distM: clamped, moved: prev.moved || Math.abs(clamped - prev.origDistM) > 0.03 } : null))
                    }
                } else if (efsColumnStartDrag) {
                    const state = useStore.getState()
                    const wall = viewElements.find((el) => el.comments === 'efsWall')
                    const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
                    const face = elevations[efsColumnStartDrag.elevIdx]
                    const faceWidthM = face ? polylineLength(face.points) / viewPxPerM : 0
                    if (faceWidthM > 0) {
                        const opts = endOptions(state.efsEndSpacingByElev?.[efsColumnStartDrag.elevIdx])
                        const stationsM = resolveElevationStations(faceWidthM, Number(state.efsColumnSpacing) || 8, state.efsColumnsByElev?.[efsColumnStartDrag.elevIdx], opts)
                        const target = snapMultiStartTarget(face.points, stationsM, raw, viewPxPerM, canvasSnapThreshold(12, zoom))
                        if (target) {
                            setEfsColumnStartDrag((prev) => (prev ? { ...prev, distM: target.distM, dir: target.dir } : null))
                        }
                    }
                } else {
                    setEfsColumnHoverPt(raw)
                }
                return
            }
            if (tool === 'polyline' && polylineSkipsAlignment(comment)) {
                setGuideLine(event.shiftKey ? {
                    x: Math.round(raw.x / pixelsPerMesh) * pixelsPerMesh,
                    y: Math.round(raw.y / pixelsPerMesh) * pixelsPerMesh,
                } : raw)
                setSnapGuides([])
                return
            }
            const isPolylineHover = tool === 'polyline' && isDrawing && currentPoly.length > 0
            const isPointHover = tool === 'point' && hasScale
            const isMeshRect = tool === 'rect' && comment && comment.toLowerCase().includes('mesh')

            // In-progress (post-first-click) branch.
            if (selectedElement || (isDrawing && currentPoly.length > 0) || (tool === 'scale' && scalePoints.length === 1) || (tool === 'rect' && currentRect.length === 1)) {
                event.preventDefault()
                if (tool === 'rect' && currentRect.length === 1 && isMeshRect) {
                    const { guideLine, snapGuides } = computeMeshHoverFromCursor(raw)
                    setGuideLine(guideLine)
                    setSnapGuides(snapGuides)
                } else if (tool === 'rect' && currentRect.length === 1) {
                    const { guideLine, snapGuides } = computeHoverFromCursor(raw, currentRect)
                    setGuideLine(guideLine)
                    setSnapGuides(snapGuides)
                } else if (isPolylineHover) {
                    const { guideLine, snapGuides } = computeHoverFromCursor(raw, currentPoly)
                    setGuideLine(guideLine)
                    setSnapGuides(snapGuides)
                } else if (tool === 'scale' && scalePoints.length === 1) {
                    const { guideLine, snapGuides } = computeScaleHoverFromCursor(raw, event.ctrlKey)
                    setGuideLine(guideLine)
                    setSnapGuides(snapGuides)
                } else if (shouldNudgeHeldVertex({
                    pointerHeld: pointerHeldRef.current,
                    buttons: event.buttons,
                })) {
                    // Vertex nudge only while the button is held. After mouse-up
                    // the highlight stays so Escape can delete; this must not
                    // drag the wall around under the cursor.
                    setGuideLine(raw)
                    setSnapGuides([])
                } else {
                    setGuideLine(null)
                    setSnapGuides([])
                }
                return
            }

            // Pre-first-click branch — same helpers, empty inProgress.
            if (isPointHover) {
                event.preventDefault()
                const { guideLine, snapGuides } = computeHoverFromCursor(raw, [])
                setGuideLine(guideLine)
                setSnapGuides(snapGuides)
            } else if (tool === 'rect') {
                event.preventDefault()
                const { guideLine, snapGuides } = isMeshRect
                    ? computeMeshHoverFromCursor(raw)
                    : computeHoverFromCursor(raw, [])
                setGuideLine(guideLine)
                setSnapGuides(snapGuides)
            } else if (tool === 'polyline') {
                event.preventDefault()
                const { guideLine, snapGuides } = computeHoverFromCursor(raw, [])
                setGuideLine(guideLine)
                setSnapGuides(snapGuides)
            } else if (tool === 'scale') {
                const { guideLine, snapGuides } = computeScaleHoverFromCursor(raw, event.ctrlKey)
                setGuideLine(guideLine)
                setSnapGuides(snapGuides)
            } else {
                setGuideLine(null)
                setSnapGuides([])
            }
        }

        window.addEventListener("mousemove", handleMouseMove)

        return () => {
            window.removeEventListener("mousemove", handleMouseMove)
        }
    }, [isDrawing, currentPoly, scalePoints, tool, currentRect, selectedElement, comment, pixelsPerMesh, elements, isShiftPressed, isCtrlPressed, currentMode, hasScale, zoom, efsColumnDrag, efsColumnStartDrag, efsColumnMarquee, efsWallVertexDrag, efsActivePlan, efsGaAlignStep, efsGaDraftWall])

    function deltaGridlines(pxPerMesh, tool) { // actioned if debug mode and after scale set normally
        setPixelsPerMesh(pxPerMesh)
        setHasScale(true)
        setShowPopup(false)
        // change from scale mode to drawing mode
        setTool(tool)
        setComment(currentMode === 'efs' ? 'efsWall' : 'obstruction')
        // Scale click 1 set isDrawing=true and never reset it — a latent bug
        // that the first-click-feedback hover pipeline exposed via
        // drawPolyAndGuide(currentPoly=[]). Reset here so the newly-selected
        // tool starts from a clean pre-first-click state.
        setIsDrawing(false)
        setCurrentPoly([])
    }

    function handleScaleInput(inputDistance) {
        let scaleDistance = parseFloat(inputDistance)
        if (!Number.isFinite(scaleDistance) || scaleDistance <= 0) {
            alert('Please enter a valid positive distance in metres.')
            return
        }
        let desiredScale = 0.1 //m - later be changeable
        let pixels = calcDistance(scalePoints[0], scalePoints[1])
        if (!Number.isFinite(pixels) || pixels < 2) {
            alert('The two points clicked are too close together. Please draw two distinct points.')
            setScalePoints([])
            setIsDrawing(false)
            return
        }
        let temp = pixels / (scaleDistance / desiredScale)
        if (!Number.isFinite(temp) || temp <= 0) {
            alert('Calculated scale is invalid. Please try again.')
            return
        }
        deltaGridlines(temp, 'polyline')
    }
 
    useLayoutEffect(() => {
        // TODO: render selectedElement
        // TODO: need to add finished polygon or points to object array
        const canvas = canvasRef.current
        const context = canvas.getContext('2d')
        
        context.clearRect(0, 0, canvas.width, canvas.height)

        function drawRect(points, context, comments, dotted=false) {
            let p1 = points[0]
            let p2 = points[1]
            let deltaX = p2.x - p1.x
            let deltaY = p2.y - p1.y
            context.strokeStyle = elementConfig[comments] 
            context.lineWidth = 1.5;
            if (dotted) {
                context.setLineDash([5, 15])
                context.lineWidth = 2;
            }
            context.strokeRect(p1.x, p1.y, deltaX, deltaY)

            context.lineWidth = 1;
            context.setLineDash([])


        }

        function drawRectAndGuide(points, context, comments, dotted=true) { 
            // need if beingEdited
            if (selectedElement) {
                // change polypoints before drawing
                // if beingEdited
                // use guideLine for selectedPoint
                
                
                // TODO: overule mouse move if one of wasd are pressed 
                let startingPointPosition = selectedElement["pointerDown"]
                if (guideLine != null && pointerHeldRef.current) {
                    let current = guideLine
                    // bug: top right and bottom left corners change whilst mouse is close to corner but not after that??
                    // below get 4 corners of rect
                    // then offset corners accordingly to mouse movement
                    // before sending back top left and bottom right corners to be drawn
                    let rectPoints = getRectCorners(points)
                    // if wasd pressed: offset by one cell in appropriate direction
                    let isWasdPressed = true
                    let offsetPoints
                    if (isWasdPressed) {
                        // how much is one cell: test up
                        setXCounter(prev => prev + 1)
                        offsetPoints = addOffsetToRectPoints(rectPoints, 0, 100, startingPointPosition.x, startingPointPosition.y)

                    } else {

                        offsetPoints = addOffsetToRectPoints(rectPoints, current.x - startingPointPosition.x, current.y - startingPointPosition.y, startingPointPosition.x, startingPointPosition.y)
                    }
                    points = offsetPoints
                }
                drawRect(points, context, comments, dotted)

            } else {
                // unclear when guidline would not be null and not selectedElement - when drawing and not in state yet
                let rectPoints = getRectCorners(points)
                points = [rectPoints[0], rectPoints[2]]
                drawRect(points, context, comments, dotted)

                if (guideLine != null) {
                    // line from last rect point to guideline
                    let prev = points[points.length-1]
                    let current = guideLine
                    // check if current is maxX, minX, maxY, minY
                    if (isCtrlPressed){
                        current = snapVertexOrtho(current, prev)
                    }
                    context.moveTo(prev.x, prev.y)
                    context.lineTo(current.x, current.y)
                    context.stroke()            
                }

            }
        }

        function drawPolyline(points, context, comments) {
            // TODO: have all the options in an object, not just colours
            for (let i=0; i<points.length; i++) {
                // draw vertex
                if (currentMode === 'fdsGen' || comments === 'fire') {

                    let dimension = 10
                    // bug when fire point selected and shifted
                    // no comments available
                    context.fillStyle = elementConfig[comments] // have config depending on comment
                    context.fillRect(points[i].x - dimension/2, points[i].y - dimension/2, dimension, dimension)  
                }
    
                // if i> 0 draw lines between points
                if (i == 0){
                context.beginPath()}
                if (i > 0) {
                    let prev = points[i-1]
                    let current = points[i]
                    let strokeColor = (currentMode === 'fdsGen') ? 'black' : elementConfig[comments] // depending on mode if radiation use comment for optionsObject
                    if (currentMode === 'efs' && efsScreenshotMode && (comments === 'efsProtected' || comments === 'efsUnprotected') && points.length >= 1) {
                        const efsWall = elements.find((el) => el.comments === 'efsWall')
                        if (efsWall?.points?.length >= 2) {
                            const elevs = splitIntoElevations(efsWall.points)
                            const actIdx = elevs.length ? Math.min(efsActiveElevation, elevs.length - 1) : 0
                            const mid = points.reduce((acc, p) => ({ x: acc.x + p.x / points.length, y: acc.y + p.y / points.length }), { x: 0, y: 0 })
                            let bestIdx = 0
                            let bestD = Infinity
                            elevs.forEach((e, idx) => {
                                const d = pointToPolylineDistance(mid, e.points)
                                if (d < bestD) { bestD = d; bestIdx = idx }
                            })
                            if (bestIdx !== actIdx) strokeColor = '#94a3b8'
                        }
                    }
                    context.strokeStyle = strokeColor
                    context.lineWidth = (currentMode === 'fdsGen')
                        ? 1
                        : (currentMode === 'efs'
                            ? (comments === 'efsBoundary' ? efsBoundaryLineWidth : efsWallLineWidth)
                            : 4); // depending on mode if radiation use 2 else 1
                    const isColumnFocusWall = currentMode === 'efs' && tool === 'efsColumn' && comments === 'efsWall'
                    if (isColumnFocusWall) {
                        const elevs = splitIntoElevations(points)
                        const actIdx = elevs.length ? Math.min(efsActiveElevation, elevs.length - 1) : 0
                        const isFocusSeg = (i - 1) === actIdx
                        context.save()
                        if (isFocusSeg) context.globalAlpha = 0.3
                        context.beginPath()
                        context.moveTo(prev.x, prev.y)
                        context.lineTo(current.x, current.y)
                        context.stroke()
                        context.restore()
                    } else {
                        context.moveTo(prev.x, prev.y)
                        context.lineTo(current.x, current.y)
                        context.stroke()
                    }
                }
    
            }            
        }
        function drawPolyAndGuide(poly, comment, context) {
            // Defensive: caller sometimes passes currentPoly while isDrawing is
            // stale (e.g. orphaned isDrawing=true after non-polyline flows).
            // Drawing a rubber-band from poly[-1] crashes — bail early.
            if (!poly || poly.length === 0) return

            // need if beingEdited
            if (selectedElement) {
                // change polypoints before drawing
                // if beingEdited
                // use guideLine for selectedPoint
                // 
                let startingPointPosition = selectedElement["pointerDown"]
                if (guideLine != null && pointerHeldRef.current) {
                    let current = guideLine
                    for (let i = 0; i < poly.length; i++) {
                        let point = poly[i]
                        if (point == startingPointPosition) {
                            poly[i].x = current.x
                            poly[i].y = current.y 
                        }
                    }
                }
                drawPolyline(poly, context, comment)

            } else {
                drawPolyline(poly, context, comment)

                // Draw a larger circle on the first point when >= 3 points
                // to indicate the close target
                if (poly.length >= 3) {
                    context.beginPath()
                    context.arc(poly[0].x, poly[0].y, 6, 0, Math.PI * 2)
                    context.fillStyle = '#00ff00'
                    context.fill()
                }

                if (guideLine != null) {
                    // line from last polypoint to guideline
                    let prev = poly[poly.length-1]
                    let current = guideLine
                    if (isCtrlPressed){
                        current = snapVertexOrtho(current, prev)
                    }
                    context.moveTo(prev.x, prev.y)
                    context.lineTo(current.x, current.y)
                    context.stroke()

                    // Snap-to-close indicator: when cursor is near the first
                    // point with >= 3 points drawn, show a green circle and
                    // dashed line to signal the polygon will close on click
                    const CLOSE_SNAP_PX = canvasSnapThreshold(SNAP_SCREEN_PX, zoom)
                    if (poly.length >= 3 && calcDistance(current, poly[0]) < CLOSE_SNAP_PX) {
                        // Highlight the start point with a snap circle
                        context.beginPath()
                        context.arc(poly[0].x, poly[0].y, 8, 0, Math.PI * 2)
                        context.strokeStyle = '#00ff00'
                        context.lineWidth = 2
                        context.stroke()
                        // Dashed line from last point to start
                        context.beginPath()
                        context.setLineDash([4, 4])
                        context.moveTo(prev.x, prev.y)
                        context.lineTo(poly[0].x, poly[0].y)
                        context.strokeStyle = '#00ff00'
                        context.stroke()
                        context.setLineDash([])
                    }
                }

            }
        }
        if (selectedElement) {
            // draw dashed box around element
            const isGaWallSel = currentMode === 'efs' && efsActivePlan === 'ga' && Boolean(efsGaAlignment) && selectedElement["element"]["comments"] === 'efsWall'
            let selectedPoints = isGaWallSel
                ? selectedElement["element"]["points"].map((p) => transformSiteToGa(p, efsGaAlignment))
                : selectedElement["element"]["points"]
            let selectedType = selectedElement["element"]["type"]
            let rectOutlinePoints = (selectedType === 'rect') ? selectedPoints : [selectedElement["pointerDown"]]
            // if mesh/rect then needs to use delta for max and min y
            // find points
            let maxX = null
            let minX = null
            let maxY = null
            let minY = null

            if (selectedType === 'rect') {
                rectOutlinePoints = getRectCorners(rectOutlinePoints)
            }
            // find bottom left, right, top left and right
            for (let i = 0; i < rectOutlinePoints.length; i++) {
                let currentX = rectOutlinePoints[i].x
                let currentY = rectOutlinePoints[i].y
                if (maxX == null || maxX < currentX) {
                    maxX = currentX
                }
                if (maxY == null || maxY < currentY) {
                    maxY = currentY
                }
                if (minX == null || minX > currentX) {
                    minX = currentX
                }
                if (minY == null || minY > currentY) {
                    minY = currentY
                }                
            }

            let buffer = 10
            maxX += buffer
            maxY += buffer
            minX -= buffer
            minY -= buffer
            // add buffer
            // draw dotted line rect
            let selectedRectPoints = [{"x": maxX, "y": maxY}, {"x": minX, "y": minY}]
            let comments = "selection"
            drawRect(selectedRectPoints, context, comments, true)

            // draw intermediate for selected shape
            // let selectedType = selectedElement["element"]["type"]

            // Bolder selection stroke: save the context, force contrasting
            // selection-orange stroke + fat width, redraw the element, then
            // restore so the rest of the scene renders as usual.
            context.save()
            context.strokeStyle = '#ff6600'
            context.fillStyle = '#ff6600'
            context.lineWidth = 3

            // need to setComment when selection
            if (selectedType === 'polyline') {
                drawPolyAndGuide(selectedPoints, comment, context)
            } else if (selectedType === 'point'){
                // should use guide
                drawPolyAndGuide(selectedPoints, "fire", context)
                // drawPolyline(selectedPoints, context,"fire") // should just add to state
            } else if (selectedType == 'rect') {

                drawRectAndGuide(selectedPoints, context, comment)


        //     if (selectedElement["element"]["type"] === 'polyline') {
        //         drawPolyAndGuide(currentPoly, comment)
        //     // later have contrasting colour
        }
            context.restore()

            // Floating label near the click anchor so the user can read what
            // Delete / Backspace / Escape will remove. Title-cases the comment (or falls
            // back to the element type) and appends a "(1 of N)" suffix when
            // multiple candidates are stacked under the cursor.
            const anchor = selectedElement["pointerDown"]
            if (anchor && typeof anchor.x === 'number') {
                const rawLabel =
                    selectedElement["element"]["comments"] ||
                    selectedElement["element"]["type"] ||
                    'Element'
                const titleCased =
                    rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1)
                let suffix = ''
                if (
                    candidateCycleState &&
                    candidateCycleState.candidates &&
                    candidateCycleState.candidates.length > 1
                ) {
                    suffix = ` (${candidateCycleState.index + 1} of ${candidateCycleState.candidates.length})`
                }
                const labelText = titleCased + suffix

                context.save()
                context.font = '12px sans-serif'
                const textMetrics = context.measureText(labelText)
                const padX = 8
                const padY = 4
                const boxW = textMetrics.width + padX * 2
                const boxH = 12 + padY * 2
                const boxX = anchor.x + 14
                const boxY = anchor.y - 14 - boxH
                // White background with dark border
                context.fillStyle = 'white'
                context.strokeStyle = '#333'
                context.lineWidth = 1
                if (typeof context.roundRect === 'function') {
                    context.beginPath()
                    context.roundRect(boxX, boxY, boxW, boxH, 4)
                    context.fill()
                    context.stroke()
                } else {
                    context.fillRect(boxX, boxY, boxW, boxH)
                    context.strokeRect(boxX, boxY, boxW, boxH)
                }
                // Dark label text
                context.fillStyle = '#222'
                context.textBaseline = 'top'
                context.fillText(labelText, boxX + padX, boxY + padY)
                context.restore()
            }
    }

        // Pre-compute indices for numbered labels
        const doorElements = elements.filter(el => el.comments === 'door')
        const extractElements = elements.filter(el => el.comments === 'extract')
        const inletElements = elements.filter(el => el.comments === 'inlet')

        // all historical elements
        // later have different logic for different line types
        const isElevationView = currentMode === 'efs' && efsActivePlan === 'elevation'
        const isGaView = !isElevationView && currentMode === 'efs' && efsActivePlan === 'ga' && Boolean(efsGaPlan?.pdfData)
        const renderElements = isElevationView ? [] : isGaView
            ? (efsGaAlignment ? projectElementsToGa(elements.filter((el) => el.comments === 'efsWall'), efsGaAlignment) : [])
            : elements

        renderElements.forEach(element => {
            if (!selectedElement ||selectedElement && element.id != selectedElement.id) { // if element is selected -> include in current poly etc

                // later access comment -> different line colour etc
                if (element.type == 'polyline' || element.type == 'scale') {   
                    drawPolyline(element.points, context, element.comments)
                } else if (element.type == 'rect') {
                    drawRect(element.points, context, element.comments)
                } else if (element.type == 'point') {
                    if (element.comments === 'sensorTree') {
                        // Draw bullseye icon (concentric circles)
                        const p = element.points[0]
                        const color = elementConfig['sensorTree']
                        // Outer ring
                        context.beginPath()
                        context.arc(p.x, p.y, 8, 0, Math.PI * 2)
                        context.strokeStyle = color
                        context.lineWidth = 1.5
                        context.stroke()
                        // Middle ring
                        context.beginPath()
                        context.arc(p.x, p.y, 5, 0, Math.PI * 2)
                        context.stroke()
                        // Centre dot
                        context.beginPath()
                        context.arc(p.x, p.y, 2, 0, Math.PI * 2)
                        context.fillStyle = color
                        context.fill()
                        context.lineWidth = 1
                    } else if (element.comments === 'fsaSensor') {
                        // Draw FSA sensor as diamond with distance label
                        const p = element.points[0]
                        const color = elementConfig['fsaSensor']
                        const size = 10
                        // Diamond shape
                        context.beginPath()
                        context.moveTo(p.x, p.y - size)
                        context.lineTo(p.x + size, p.y)
                        context.lineTo(p.x, p.y + size)
                        context.lineTo(p.x - size, p.y)
                        context.closePath()
                        context.strokeStyle = color
                        context.lineWidth = 2
                        context.stroke()
                        context.fillStyle = color
                        context.globalAlpha = 0.3
                        context.fill()
                        context.globalAlpha = 1.0
                        // Distance label
                        if (element.fsaDistance) {
                            context.font = 'bold 11px sans-serif'
                            context.fillStyle = color
                            context.fillText(`${element.fsaDistance}m`, p.x + size + 3, p.y + 4)
                        }
                        context.lineWidth = 1
                    } else {
                        drawPolyline(element.points, context, element.comments)
                    }
                }

                // Draw highlight ring + role label for highlighted or role-assigned doors
                if (element.comments === 'door') {
                    const isHighlighted = highlightedDoorId === element.id
                    const role = doorRoles[element.id]

                    // Always-open doors: redraw with green solid line
                    if (role === 'always_open') {
                        const pts = element.points
                        context.beginPath()
                        context.strokeStyle = 'green'
                        context.lineWidth = 3
                        context.moveTo(pts[0].x, pts[0].y)
                        context.lineTo(pts[1].x, pts[1].y)
                        context.stroke()
                        context.lineWidth = 1
                    }

                    // Leakage-only doors: redraw with orange dashed line
                    if (role === 'leakage' && element.points.length >= 2) {
                        const pts = element.points
                        context.beginPath()
                        context.setLineDash([6, 4])
                        context.strokeStyle = 'orange'
                        context.lineWidth = 3
                        context.moveTo(pts[0].x, pts[0].y)
                        context.lineTo(pts[1].x, pts[1].y)
                        context.stroke()
                        context.setLineDash([])
                        context.lineWidth = 1
                    }

                    if (element.points.length >= 2) {
                        const pts = element.points
                        const cx = (pts[0].x + pts[1].x) / 2
                        const cy = (pts[0].y + pts[1].y) / 2
                        const doorIdx = doorElements.indexOf(element) + 1
                        if (isHighlighted) {
                            context.beginPath()
                            context.arc(cx, cy, 20, 0, Math.PI * 2)
                            context.strokeStyle = 'yellow'
                            context.lineWidth = 3
                            context.stroke()
                            context.lineWidth = 1
                        }
                        // Always show numbered label; append role if assigned
                        const roleText = role === 'leakage' ? 'Leakage' : role === 'always_open' ? 'Always Open' : role ? role.charAt(0).toUpperCase() + role.slice(1) : ''
                        const label = `Door ${doorIdx}${roleText ? ' - ' + roleText : ''}`
                        context.font = '11px sans-serif'
                        context.fillStyle = isHighlighted ? 'yellow' : (role === 'leakage' ? 'orange' : role === 'always_open' ? 'green' : 'white')
                        context.strokeStyle = 'black'
                        context.lineWidth = 3
                        context.strokeText(label, cx + 12, cy - 12)
                        context.fillText(label, cx + 12, cy - 12)
                        context.lineWidth = 1
                    }
                }

                // Draw extract label + shaft rectangle
                if (element.comments === 'extract') {
                    const pts = element.points
                    const cx = (pts[0].x + pts[1].x) / 2
                    const cy = (pts[0].y + pts[1].y) / 2
                    const extractIdx = extractElements.indexOf(element) + 1
                    const isExtHighlighted = highlightedExtractId === element.id
                    const config = extractConfig[element.id] || {}
                    const shaftDepthM = config.shaftDepth || 0.9
                    // Convert metres to pixels: pixelsPerMesh * 10 gives px per metre
                    const pxPerM = pixelsPerMesh * 10
                    const shaftDepthPx = shaftDepthM * pxPerM

                    // Compute corridor centroid for shaft direction
                    const obstructions = elements.filter(el => el.comments === 'obstruction')
                    let corridorCentroid = null
                    if (obstructions.length > 0) {
                        let sumX = 0, sumY = 0, count = 0
                        obstructions.forEach(obs => {
                            obs.points.forEach(p => { sumX += p.x; sumY += p.y; count++ })
                        })
                        corridorCentroid = { x: sumX / count, y: sumY / count }
                    }

                    // Draw shaft rectangle
                    const shaftRect = computeShaftRect(pts, shaftDepthPx, corridorCentroid)
                    if (shaftRect) {
                        context.beginPath()
                        context.moveTo(shaftRect[0].x, shaftRect[0].y)
                        context.lineTo(shaftRect[1].x, shaftRect[1].y)
                        context.lineTo(shaftRect[2].x, shaftRect[2].y)
                        context.lineTo(shaftRect[3].x, shaftRect[3].y)
                        context.closePath()
                        context.fillStyle = 'rgba(6, 182, 212, 0.15)'
                        context.fill()
                        context.strokeStyle = isExtHighlighted ? 'yellow' : 'cyan'
                        context.lineWidth = isExtHighlighted ? 3 : 1
                        context.stroke()
                        context.lineWidth = 1
                    }

                    // Highlight ring
                    if (isExtHighlighted) {
                        context.beginPath()
                        context.arc(cx, cy, 20, 0, Math.PI * 2)
                        context.strokeStyle = 'yellow'
                        context.lineWidth = 3
                        context.stroke()
                        context.lineWidth = 1
                    }

                    // Label
                    const typeLabel = config.type === 'mechanical' ? 'Mech' : 'Nat'
                    const label = `Extract ${extractIdx} (${typeLabel})`
                    context.font = '11px sans-serif'
                    context.fillStyle = isExtHighlighted ? 'yellow' : 'cyan'
                    context.strokeStyle = 'black'
                    context.lineWidth = 3
                    context.strokeText(label, cx + 12, cy - 12)
                    context.fillText(label, cx + 12, cy - 12)
                    context.lineWidth = 1
                }

                // Draw inlet label
                if (element.comments === 'inlet') {
                    const pts = element.points
                    const cx = (pts[0].x + pts[1].x) / 2
                    const cy = (pts[0].y + pts[1].y) / 2
                    const inletIdx = inletElements.indexOf(element) + 1
                    const isInletHighlighted = highlightedInletId === element.id

                    if (isInletHighlighted) {
                        context.beginPath()
                        context.arc(cx, cy, 20, 0, Math.PI * 2)
                        context.strokeStyle = 'yellow'
                        context.lineWidth = 3
                        context.stroke()
                        context.lineWidth = 1
                    }

                    const label = `Inlet ${inletIdx}`
                    context.font = '11px sans-serif'
                    context.fillStyle = isInletHighlighted ? 'yellow' : '#a855f7'
                    context.strokeStyle = 'black'
                    context.lineWidth = 3
                    context.strokeText(label, cx + 12, cy - 12)
                    context.fillText(label, cx + 12, cy - 12)
                    context.lineWidth = 1
                }

                // Draw manually-placed sprinkler with circle+cross icon
                if (element.comments === 'sprinkler') {
                    const pt = element.points[0]
                    const sprinklerElements = elements.filter(el => el.comments === 'sprinkler')
                    const sprIdx = sprinklerElements.indexOf(element) + 1
                    // Blue circle with cross
                    context.beginPath()
                    context.arc(pt.x, pt.y, 8, 0, Math.PI * 2)
                    context.strokeStyle = '#3b82f6'
                    context.lineWidth = 2
                    context.stroke()
                    context.beginPath()
                    context.moveTo(pt.x - 5, pt.y)
                    context.lineTo(pt.x + 5, pt.y)
                    context.moveTo(pt.x, pt.y - 5)
                    context.lineTo(pt.x, pt.y + 5)
                    context.stroke()
                    context.lineWidth = 1
                    // Label
                    context.font = '9px sans-serif'
                    context.fillStyle = '#3b82f6'
                    context.strokeStyle = 'black'
                    context.lineWidth = 2
                    context.strokeText(`SPRK${sprIdx}`, pt.x + 10, pt.y + 3)
                    context.fillText(`SPRK${sprIdx}`, pt.x + 10, pt.y + 3)
                    context.lineWidth = 1
                }

                // Draw highlight ring + role label for highlighted or role-assigned landings
                if (element.comments === 'landing') {
                    const isHighlighted = highlightedLandingId === element.id
                    const role = landingRoles[element.id]
                    if (isHighlighted || role) {
                        const pts = element.points
                        const cx = (pts[0].x + pts[1].x) / 2
                        const cy = (pts[0].y + pts[1].y) / 2
                        if (isHighlighted) {
                            context.beginPath()
                            context.arc(cx, cy, 20, 0, Math.PI * 2)
                            context.strokeStyle = 'yellow'
                            context.lineWidth = 3
                            context.stroke()
                            context.lineWidth = 1
                        }
                        if (role) {
                            const label = role === 'floor' ? 'Floor Landing' : 'Half Landing'
                            context.font = '11px sans-serif'
                            context.fillStyle = isHighlighted ? 'yellow' : 'white'
                            context.strokeStyle = 'black'
                            context.lineWidth = 3
                            context.strokeText(label, cx + 12, cy - 12)
                            context.fillText(label, cx + 12, cy - 12)
                            context.lineWidth = 1
                        }
                    }
                }
            }
        })

        // Draw the in-progress shape AFTER committed elements so the line
        // being drawn (e.g. an opening over a wall) is never hidden behind a
        // committed obstruction line.
        if (tool === 'scale' && scalePoints.length === 2) {
            drawPolyline(scalePoints, context, 'scale')
        }
        if (isDrawing) {
            if (tool === 'polyline') {
                drawPolyAndGuide(currentPoly, comment, context)
            } else if (tool === 'scale') {
                drawPolyAndGuide(scalePoints, tool, context)
            } else if (tool === 'point') {
                drawPolyline(currentPoint, context, comment)
            } else if (tool == 'rect') {
                if (currentRect.length == 1) {
                    if (guideLine != null) {
                        let rectPoints = [currentRect[0], guideLine]
                        drawRect(rectPoints, context, comment)
                    }
                }
            }
        }

        // Time-equivalence mode: label each wall (segment of the first
        // obstruction polygon) and each opening so they line up with the
        // "Wall N" / "Opening N" inputs in the Time Equivalence popup.
        if (currentMode === 'timeEq') {
            const drawTimeEqLabel = (text, x, y, color) => {
                context.save()
                context.font = 'bold 12px sans-serif'
                context.fillStyle = color
                context.strokeStyle = 'black'
                context.lineWidth = 3
                context.strokeText(text, x + 6, y - 6)
                context.fillText(text, x + 6, y - 6)
                context.restore()
            }
            const { walls, openings } = computeTimeEqLabels(elements)
            walls.forEach((w) => drawTimeEqLabel(w.text, w.x, w.y, elementConfig['obstruction']))
            openings.forEach((o) => drawTimeEqLabel(o.text, o.x, o.y, elementConfig['opening']))
        }

        // External Fire Spread mode: mark each column gridline on the wall, and
        // (if a boundary is drawn) draw an arrow from each column outward to the
        // boundary, labelled with the distance in metres. Elevation sheets draw
        // their own facades, so the site-plan overlay stays off that view.
        if (currentMode === 'efs' && !isElevationView) {
            if (isGaView && !efsGaAlignment) {
                if (efsGaDraftWall?.points?.length >= 2) {
                    context.save()
                    context.strokeStyle = '#eab308'
                    context.lineWidth = efsWallLineWidth
                    context.lineJoin = 'round'
                    context.lineCap = 'round'
                    context.beginPath()
                    context.moveTo(efsGaDraftWall.points[0].x, efsGaDraftWall.points[0].y)
                    for (let i = 1; i < efsGaDraftWall.points.length; i++) {
                        context.lineTo(efsGaDraftWall.points[i].x, efsGaDraftWall.points[i].y)
                    }
                    context.stroke()
                    context.restore()
                }
                if (efsGaAlignStep) {
                    const drawCornerPin = (pt, label) => {
                        context.save()
                        context.beginPath()
                        context.arc(pt.x, pt.y, 10, 0, Math.PI * 2)
                        context.fillStyle = '#059669'
                        context.fill()
                        context.strokeStyle = '#ffffff'
                        context.lineWidth = 2
                        context.stroke()
                        context.fillStyle = '#ffffff'
                        context.font = 'bold 12px sans-serif'
                        context.textAlign = 'center'
                        context.textBaseline = 'middle'
                        context.fillText(label, pt.x, pt.y)
                        context.restore()
                    }
                    if (efsGaAlignStep.gaA) drawCornerPin(efsGaAlignStep.gaA, '1')
                    if (efsColumnHoverPt) {
                        context.save()
                        context.strokeStyle = '#059669'
                        context.lineWidth = 1.5
                        context.setLineDash([4, 3])
                        context.beginPath()
                        context.moveTo(efsColumnHoverPt.x - 14, efsColumnHoverPt.y)
                        context.lineTo(efsColumnHoverPt.x + 14, efsColumnHoverPt.y)
                        context.moveTo(efsColumnHoverPt.x, efsColumnHoverPt.y - 14)
                        context.lineTo(efsColumnHoverPt.x, efsColumnHoverPt.y + 14)
                        context.stroke()
                        context.restore()
                    }
                }
            } else {
                const viewElements = isGaView && efsGaAlignment ? projectElementsToGa(elements, efsGaAlignment) : elements
                const viewPxPerMesh = isGaView && efsGaAlignment ? (pixelsPerMesh || 1) * efsGaAlignment.scale : pixelsPerMesh
                drawEfsOverlay(context, {
                    elements: viewElements,
                    pixelsPerMesh: viewPxPerMesh,
                    efsColumnSpacing,
                    efsPopupOpen,
                    efsCalcDone,
                    efsActiveElevation,
                    efsProtectedByElev,
                    efsRequiredByElev,
                    efsEndSpacingByElev,
                    efsColumnsByElev,
                    efsColumnToolActive: currentMode === 'efs' && tool === 'efsColumn',
                    efsColumnSubMode,
                    efsColumnMultiSpacing,
                    efsColumnMultiCount,
                    efsColumnMultiStart,
                    efsColumnPickingStart,
                    efsColumnStartDrag,
                    efsColumnHoverPt,
                    efsColumnDrag,
                    efsSelectedColumns,
                    efsColumnMarquee,
                    efsShowDistanceArrows,
                    efsShowDistances,
                    efsShowGridSquares,
                    efsShowGridNumbers,
                    efsShowBayLabels,
                    efsWallLineWidth,
                    efsArrowLineWidth,
                    efsNeededBoundaryLineWidth,
                    efsRadiationFillOpacity,
                    efsScreenshotMode,
                })
                if (!isGaView && efsGaAlignStep && efsGaAlignStep.phase === 'site') {
                    const drawRefBadge = (pt, label) => {
                        if (!pt) return
                        context.save()
                        context.beginPath()
                        context.arc(pt.x, pt.y, 11, 0, Math.PI * 2)
                        context.fillStyle = '#059669'
                        context.fill()
                        context.strokeStyle = '#ffffff'
                        context.lineWidth = 2
                        context.stroke()
                        context.fillStyle = '#ffffff'
                        context.font = 'bold 12px sans-serif'
                        context.textAlign = 'center'
                        context.textBaseline = 'middle'
                        context.fillText(label, pt.x, pt.y)
                        context.restore()
                    }
                    drawRefBadge(efsGaAlignStep.siteA, '1')
                    drawRefBadge(efsGaAlignStep.siteB, '2')
                    if (efsColumnHoverPt) {
                        context.save()
                        context.strokeStyle = '#059669'
                        context.lineWidth = 1.5
                        context.setLineDash([4, 3])
                        context.beginPath()
                        context.moveTo(efsColumnHoverPt.x - 14, efsColumnHoverPt.y)
                        context.lineTo(efsColumnHoverPt.x + 14, efsColumnHoverPt.y)
                        context.moveTo(efsColumnHoverPt.x, efsColumnHoverPt.y - 14)
                        context.lineTo(efsColumnHoverPt.x, efsColumnHoverPt.y + 14)
                        context.stroke()
                        context.restore()
                    }
                }
                if (efsWallVertexDrag && isGaView) {
                    const wall = viewElements.find((el) => el.id === efsWallVertexDrag.elId)
                    if (wall?.points?.length >= 2) {
                        const previewPts = wall.points.map((p, idx) =>
                            efsWallVertexDrag.indices.includes(idx) ? efsWallVertexDrag.pt : p,
                        )
                        context.save()
                        context.strokeStyle = '#f97316'
                        context.lineWidth = 3
                        context.setLineDash([6, 4])
                        context.beginPath()
                        context.moveTo(previewPts[0].x, previewPts[0].y)
                        for (let i = 1; i < previewPts.length; i++) context.lineTo(previewPts[i].x, previewPts[i].y)
                        context.stroke()
                        context.setLineDash([])
                        context.fillStyle = '#f97316'
                        context.beginPath()
                        context.arc(efsWallVertexDrag.pt.x, efsWallVertexDrag.pt.y, 7, 0, Math.PI * 2)
                        context.fill()
                        context.restore()
                    }
                }
            }
        }

        // Debug: draw decomposed rectangles
        if (debugRects && debugRects.length >= 4) {
            const colors = ['rgba(255,0,0,0.3)', 'rgba(0,0,255,0.3)', 'rgba(255,255,0,0.3)', 'rgba(0,255,255,0.3)', 'rgba(255,0,255,0.3)', 'rgba(128,255,0,0.3)']
            for (let i = 0; i < debugRects.length; i += 4) {
                const x = debugRects[i]
                const xMax = debugRects[i + 1]
                const y = debugRects[i + 2]
                const yMax = debugRects[i + 3]
                const color = colors[(i / 4) % colors.length]
                context.fillStyle = color
                context.fillRect(x, y, xMax - x, yMax - y)
                context.strokeStyle = 'red'
                context.lineWidth = 1
                context.strokeRect(x, y, xMax - x, yMax - y)
            }
        }

        // Draw auto-placed sprinkler markers only in FDS gen mode, when no manual sprinklers exist
        if (shouldShowAutoSprinklers(currentMode, isSprinklered, elements)) {
            const sprinklerPositions = computeAutoSprinklerPositions(elements, pixelsPerMesh)
            if (sprinklerPositions.length > 0) {
                sprinklerPositions.forEach((sp, i) => {
                    // Blue circle with cross
                    context.beginPath()
                    context.arc(sp.x, sp.y, 8, 0, Math.PI * 2)
                    context.strokeStyle = '#3b82f6'
                    context.lineWidth = 2
                    context.stroke()
                    // Cross inside
                    context.beginPath()
                    context.moveTo(sp.x - 5, sp.y)
                    context.lineTo(sp.x + 5, sp.y)
                    context.moveTo(sp.x, sp.y - 5)
                    context.lineTo(sp.x, sp.y + 5)
                    context.stroke()
                    context.lineWidth = 1
                    // Label
                    context.font = '9px sans-serif'
                    context.fillStyle = '#3b82f6'
                    context.strokeStyle = 'black'
                    context.lineWidth = 2
                    context.strokeText(`SPRK${i + 1}`, sp.x + 10, sp.y + 3)
                    context.fillText(`SPRK${i + 1}`, sp.x + 10, sp.y + 3)
                    context.lineWidth = 1
                })
            }
        }

        // Draw mesh snap guide lines
        if (snapGuides.length > 0) {
            context.save()
            context.setLineDash([4, 4])
            context.strokeStyle = '#ff00ff'
            context.lineWidth = 1
            for (const guide of snapGuides) {
                context.beginPath()
                if (guide.type === 'vertical') {
                    context.moveTo(guide.x, 0)
                    context.lineTo(guide.x, canvas.height)
                } else if (guide.type === 'horizontal') {
                    context.moveTo(0, guide.y)
                    context.lineTo(canvas.width, guide.y)
                }
                context.stroke()
            }
            context.restore()
        }

        // First-click marker: magenta dot at the snapped cursor, showing
        // exactly where the next click will land. Fires for every drawing
        // tool (point, polyline, rect, scale). Suppressed when an element is
        // selected, since clicks in that state manipulate the selection
        // rather than placing a new element. Per docs/first-click-feedback.md.
        const DRAWING_TOOLS_FOR_MARKER = ['point', 'polyline', 'rect', 'scale']
        let markerPoint = guideLine
        if (guideLine && isCtrlPressed) {
            if (tool === 'scale' && scalePoints.length === 1) {
                markerPoint = snapVertexOrtho(guideLine, scalePoints[0])
            } else if (tool === 'polyline' && currentPoly.length > 0) {
                markerPoint = snapVertexOrtho(guideLine, currentPoly[currentPoly.length - 1])
            }
        }
        if (DRAWING_TOOLS_FOR_MARKER.includes(tool) && markerPoint && !selectedElement) {
            context.save()
            context.fillStyle = '#ff00ff'
            context.beginPath()
            context.arc(markerPoint.x, markerPoint.y, 4, 0, Math.PI * 2)
            context.fill()
            context.restore()
        }

        // Scale-tool crosshair: full-canvas horizontal + vertical lines through
        // the cursor + live px distance from the first click. Bluebeam/AutoCAD
        // convention for precise calibration pointing.
        if (tool === 'scale' && scalePoints.length < 2 && markerPoint) {
            context.save()
            context.setLineDash([6, 4])
            context.strokeStyle = 'rgba(0, 150, 200, 0.6)'
            context.lineWidth = 1
            context.beginPath()
            context.moveTo(markerPoint.x, 0)
            context.lineTo(markerPoint.x, canvas.height)
            context.moveTo(0, markerPoint.y)
            context.lineTo(canvas.width, markerPoint.y)
            context.stroke()
            context.setLineDash([])

            if (scalePoints.length === 1) {
                const p0 = scalePoints[0]
                const dx = markerPoint.x - p0.x
                const dy = markerPoint.y - p0.y
                const dist = Math.sqrt(dx * dx + dy * dy)
                const label = `${dist.toFixed(0)} px`
                context.font = '12px sans-serif'
                const metrics = context.measureText(label)
                const padX = 6, padY = 4
                const boxW = metrics.width + padX * 2
                const boxH = 18
                const boxX = markerPoint.x + 14
                const boxY = markerPoint.y + 14
                context.fillStyle = 'rgba(255, 255, 255, 0.95)'
                context.strokeStyle = 'rgba(0, 150, 200, 0.8)'
                context.lineWidth = 1
                context.fillRect(boxX, boxY, boxW, boxH)
                context.strokeRect(boxX, boxY, boxW, boxH)
                context.fillStyle = '#222'
                context.fillText(label, boxX + padX, boxY + padY + 10)

                // Dashed line from first click to cursor so the user sees the
                // measured segment as a live preview.
                context.setLineDash([4, 4])
                context.strokeStyle = 'rgba(0, 150, 200, 0.8)'
                context.beginPath()
                context.moveTo(p0.x, p0.y)
                context.lineTo(markerPoint.x, markerPoint.y)
                context.stroke()
                context.setLineDash([])
            }
            context.restore()
        }

    }, [canvasWidth, canvasHeight, currentPoly, guideLine, isCtrlPressed, isDrawing, elements, scalePoints, tool, currentRect, currentPoint, comment, selectedElement, currentMode, highlightedDoorId, doorRoles, highlightedLandingId, landingRoles, extractConfig, highlightedExtractId, highlightedInletId, isSprinklered, pixelsPerMesh, efsColumnSpacing, efsPopupOpen, efsCalcDone, efsActiveElevation, efsProtectedByElev, efsRequiredByElev, efsEndSpacingByElev, efsColumnsByElev, efsColumnSubMode, efsColumnMultiSpacing, efsColumnMultiCount, efsColumnMultiStart, efsColumnPickingStart, efsColumnStartDrag, efsColumnHoverPt, efsColumnDrag, efsSelectedColumns, efsColumnMarquee, efsWallVertexDrag, efsActivePlan, efsGaPlan, efsGaAlignment, efsGaAlignStep, efsGaDraftWall, efsShowDistanceArrows, efsShowDistances, efsShowGridSquares, efsShowGridNumbers, efsShowBayLabels, efsWallLineWidth, efsBoundaryLineWidth, efsNeededBoundaryLineWidth, efsArrowLineWidth, efsRadiationFillOpacity, efsScreenshotMode, debugRects, snapGuides, candidateCycleState, zoom])

    // Generate thumbnail by compositing PDF + drawing canvases
    const thumbnailTimerRef = useRef(null)
    const pdfCanvasRef = useStore((state) => state.pdfCanvasRef)
    const setThumbnail = useStore((state) => state.setThumbnail)

    useEffect(() => {
        if (!canvasRef.current || !pdfCanvasRef?.current) return
        // Debounce thumbnail generation to avoid doing it on every frame
        if (thumbnailTimerRef.current) clearTimeout(thumbnailTimerRef.current)
        thumbnailTimerRef.current = setTimeout(() => {
            try {
                const pdfCanvas = pdfCanvasRef.current
                const drawCanvas = canvasRef.current
                const thumbWidth = 400
                const aspect = pdfCanvas.height / pdfCanvas.width
                const thumbHeight = Math.round(thumbWidth * aspect)

                const offscreen = document.createElement('canvas')
                offscreen.width = thumbWidth
                offscreen.height = thumbHeight
                const ctx = offscreen.getContext('2d')
                ctx.drawImage(pdfCanvas, 0, 0, thumbWidth, thumbHeight)
                ctx.drawImage(drawCanvas, 0, 0, thumbWidth, thumbHeight)

                const dataUrl = offscreen.toDataURL('image/jpeg', 0.6)
                setThumbnail(dataUrl)
            } catch (e) {
                // Silently fail — thumbnail is non-critical
            }
        }, 1000)
        return () => { if (thumbnailTimerRef.current) clearTimeout(thumbnailTimerRef.current) }
    }, [elements, pdfCanvasRef, setThumbnail])

    const getEfsView = (st = useStore.getState()) => {
        const isGaView = st.currentMode === 'efs' && st.efsActivePlan === 'ga' && Boolean(st.efsGaPlan?.pdfData)
        const align = isGaView ? st.efsGaAlignment : null
        const viewElements = align ? projectElementsToGa(st.elements || [], align) : (st.elements || [])
        const viewPxPerMesh = align ? (st.pixelsPerMesh || 1) * align.scale : (st.pixelsPerMesh || 1)
        return { isGaView, align, viewElements, viewPxPerMesh, viewPxPerM: viewPxPerMesh * 10 }
    }
    function isMesh(currentEl) {
        if (currentEl["comments"].toLowerCase().includes("mesh")) {                       
            return true
        }        
        return false
    }

    function getRectCorners(rectPoints) {
        // works when first point is top left
        let p1 = rectPoints[0]
        let p3 = rectPoints[1]
        let p2 = {"x":p1.x, "y": p3.y}
        let p4 = {"x":p3.x, "y": p1.y}
        let topLeft, bottomLeft, bottomRight, topRight = null
        if (p1.x > p3.x) {
            if (p1.y > p3.y) {
                topLeft = p1
                bottomRight = p3
                topRight = p4
                bottomLeft = p2
            } else {
                topLeft = p2
                bottomRight = p4
                topRight = p3
                bottomLeft = p1
            
            }
        } else {
            if (p1.y > p3.y) {
                topLeft = p4
                bottomRight = p2
                topRight = p1
                bottomLeft = p3
            } else {
                topLeft = p3
                bottomRight = p1
                topRight = p2
                bottomLeft = p4
            }
        }
        // return top left, bottom left, bottom right, top right
        return [topLeft, bottomLeft, bottomRight, topRight]
    }

    function snapVertexOrtho(vertex, prevVertex) {
        // Rendering must not mutate the raw cursor: releasing Ctrl should
        // immediately restore the unconstrained preview.
        vertex = { ...vertex }
        // check if diff is greater in x or y between vertices
        const deltaX = Math.abs(prevVertex.x - vertex.x)
        const deltaY = Math.abs(prevVertex.y - vertex.y)

        if (deltaX < deltaY) {
            vertex.x = prevVertex.x
        } else {
            vertex.y = prevVertex.y
        }
        return vertex

    }
    function snapVertexToGrid(vertex) {
        // snap to grid using pixels per mesh -> use 1
        vertex.x = (Math.round(vertex.x / pixelsPerMesh)) * pixelsPerMesh
        vertex.y = (Math.round(vertex.y / pixelsPerMesh)) * pixelsPerMesh

        return vertex
    }

    const MESH_SNAP_THRESHOLD = canvasSnapThreshold(SNAP_SCREEN_PX, zoom)

    function collectMeshEdgeCoordinates(excludeId = null) {
        const xCoords = []
        const yCoords = []
        for (const el of elements) {
            if (!isMesh(el)) continue
            if (excludeId !== null && el.id === excludeId) continue
            const corners = getRectCorners(el.points)
            const minX = Math.min(corners[0].x, corners[2].x)
            const maxX = Math.max(corners[0].x, corners[2].x)
            const minY = Math.min(corners[0].y, corners[2].y)
            const maxY = Math.max(corners[0].y, corners[2].y)
            xCoords.push(minX, maxX)
            yCoords.push(minY, maxY)
        }
        return { xCoords, yCoords }
    }

    function snapToMeshEdges(vertex, excludeId = null) {
        const { xCoords, yCoords } = collectMeshEdgeCoordinates(excludeId)
        const guides = []
        let snappedX = vertex.x
        let snappedY = vertex.y
        let bestDx = MESH_SNAP_THRESHOLD + 1
        let bestDy = MESH_SNAP_THRESHOLD + 1

        for (const x of xCoords) {
            const dx = Math.abs(vertex.x - x)
            if (dx < bestDx && dx <= MESH_SNAP_THRESHOLD) {
                bestDx = dx
                snappedX = x
            }
        }
        for (const y of yCoords) {
            const dy = Math.abs(vertex.y - y)
            if (dy < bestDy && dy <= MESH_SNAP_THRESHOLD) {
                bestDy = dy
                snappedY = y
            }
        }

        if (bestDx <= MESH_SNAP_THRESHOLD) guides.push({ type: 'vertical', x: snappedX })
        if (bestDy <= MESH_SNAP_THRESHOLD) guides.push({ type: 'horizontal', y: snappedY })

        return { snapped: { x: snappedX, y: snappedY }, guides }
    }

    // Shift-held escape hatch (opt-in, 1/10 case): go straight to the grid,
    // bypassing mesh-edge snap. Default path (99% usage) is unchanged — mesh
    // edges still magnetise so abutting meshes share exact coordinates per
    // docs/fds-mesh-alignment-rules.md. Use Shift when the mesh is deliberately
    // NOT meant to interface with another mesh edge.
    function snapVertexWithMeshPriority(vertex, excludeId = null, suppressAlignment = false) {
        if (suppressAlignment) {
            vertex.x = Math.round(vertex.x / pixelsPerMesh) * pixelsPerMesh
            vertex.y = Math.round(vertex.y / pixelsPerMesh) * pixelsPerMesh
            setSnapGuides([])
            return vertex
        }
        const { snapped, guides } = snapToMeshEdges(vertex, excludeId)
        const hasXSnap = guides.some(g => g.type === 'vertical')
        const hasYSnap = guides.some(g => g.type === 'horizontal')
        if (!hasXSnap) snapped.x = (Math.round(snapped.x / pixelsPerMesh)) * pixelsPerMesh
        if (!hasYSnap) snapped.y = (Math.round(snapped.y / pixelsPerMesh)) * pixelsPerMesh
        setSnapGuides(guides)
        return snapped
    }

    // Sibling of snapVertexWithMeshPriority for the polyline/point tools.
    // Tries alignment with existing element vertices + in-progress points
    // (enabling the 2nd door click / Nth polyline vertex to align with
    // earlier clicks of the same draw), then falls back to grid per-axis.
    //
    // Shift-held suppresses alignment and goes straight to grid.
    // Snapping is active in every mode (fdsGen, radiation, timeEq).
    function snapVertexWithPointPriority(vertex, excludeId = null, inProgressPoints = [], suppressAlignment = false) {
        if (suppressAlignment) {
            vertex.x = (Math.round(vertex.x / pixelsPerMesh)) * pixelsPerMesh
            vertex.y = (Math.round(vertex.y / pixelsPerMesh)) * pixelsPerMesh
            setSnapGuides([])
            return vertex
        }
        const coords = collectPointAlignmentCoordinates(elements, excludeId, inProgressPoints)
        const { snapped, guides } = snapToPointAlignment(vertex, coords, MESH_SNAP_THRESHOLD)
        const hasXSnap = guides.some(g => g.type === 'vertical')
        const hasYSnap = guides.some(g => g.type === 'horizontal')
        if (!hasXSnap) snapped.x = (Math.round(snapped.x / pixelsPerMesh)) * pixelsPerMesh
        if (!hasYSnap) snapped.y = (Math.round(snapped.y / pixelsPerMesh)) * pixelsPerMesh
        setSnapGuides(guides)
        return snapped
    }

    //   TODO: polyline and mark point tools
    function handlePointerDown(event) { // should this be handle mouse down?
        if (event.button !== 0) return
        pointerHeldRef.current = true
        // Take focus so Escape hits the highlighted drawing after a click.
        if (canvasRef.current && typeof canvasRef.current.focus === 'function') {
            canvasRef.current.focus({ preventScroll: true })
        }
        if (canvasRef.current && event.pointerId != null && typeof canvasRef.current.setPointerCapture === 'function') {
            try { canvasRef.current.setPointerCapture(event.pointerId) } catch (_) { /* already captured / unsupported */ }
        }
        if (currentMode === 'efs' && efsGaAlignStep) {
            let pt = canvasPoint(event, canvasRef.current)
            const state = useStore.getState()
            const isReverse = efsGaAlignStep.mode === 'gaToSite'
            if (efsGaAlignStep.phase === 'site') {
                const wall = elements.find((el) => el.comments === 'efsWall')
                const thresh = canvasSnapThreshold(14, zoom)
                let bestD = thresh
                for (const v of (wall?.points || [])) {
                    const d = Math.hypot(pt.x - v.x, pt.y - v.y)
                    if (d < bestD) { bestD = d; pt = { x: v.x, y: v.y } }
                }
                if (!isReverse) {
                    if (efsGaAlignStep.step === 1) {
                        state.setEfsGaAlignStep({ phase: 'site', step: 2, mode: 'siteToGa', siteA: pt })
                    } else {
                        state.setEfsActivePlan('ga')
                        state.setEfsGaAlignStep({ phase: 'ga', step: 1, mode: 'siteToGa', siteA: efsGaAlignStep.siteA, siteB: pt })
                    }
                } else {
                    if (efsGaAlignStep.step === 1) {
                        state.setEfsGaAlignStep({ ...efsGaAlignStep, step: 2, siteA: pt })
                    } else {
                        const alignment = computeGaAlignment(efsGaAlignStep.siteA, pt, efsGaAlignStep.gaA, efsGaAlignStep.gaB)
                        if (alignment) {
                            const draft = state.efsGaDraftWall
                            if (draft?.points?.length >= 2) {
                                (state.elements || []).filter((el) => el.comments === 'efsWall').forEach((el) => removeElement(el.id))
                                const sitePts = draft.points.map((p) => transformGaToSite(p, alignment))
                                addElement(returnElementObject('polyline', sitePts, 'efsWall'))
                                state.setEfsGaDraftWall(null)
                            }
                            state.setEfsGaAlignment(alignment)
                            state.setEfsActivePlan('ga')
                            state.setTool('efsColumn')
                        }
                    }
                }
            } else {
                if (isReverse && state.efsGaDraftWall?.points?.length) {
                    const thresh = canvasSnapThreshold(14, zoom)
                    let bestD = thresh
                    for (const v of state.efsGaDraftWall.points) {
                        const d = Math.hypot(pt.x - v.x, pt.y - v.y)
                        if (d < bestD) { bestD = d; pt = { x: v.x, y: v.y } }
                    }
                }
                if (!isReverse) {
                    if (efsGaAlignStep.step === 1) {
                        state.setEfsGaAlignStep({ ...efsGaAlignStep, step: 2, gaA: pt })
                    } else {
                        const alignment = computeGaAlignment(efsGaAlignStep.siteA, efsGaAlignStep.siteB, efsGaAlignStep.gaA, pt)
                        if (alignment) {
                            state.setEfsGaAlignment(alignment)
                            state.setTool('efsColumn')
                        }
                    }
                } else {
                    if (efsGaAlignStep.step === 1) {
                        state.setEfsGaAlignStep({ phase: 'ga', step: 2, mode: 'gaToSite', gaA: pt })
                    } else {
                        state.setEfsActivePlan('site')
                        state.setEfsGaAlignStep({ phase: 'site', step: 1, mode: 'gaToSite', gaA: efsGaAlignStep.gaA, gaB: pt })
                    }
                }
            }
            return
        }
        if (currentMode === 'efs' && tool === 'efsColumn') {
            const state = useStore.getState()
            const { isGaView, align, viewElements, viewPxPerM } = getEfsView(state)
            if (isGaView && !align) return
            const wall = viewElements.find((el) => el.comments === 'efsWall')
            const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
            if (!elevations.length) return
            const activeIdx = Math.min(state.efsActiveElevation || 0, elevations.length - 1)
            const face = elevations[activeIdx]
            const faceWidthM = polylineLength(face.points) / viewPxPerM
            if (!(faceWidthM > 0)) return
            const opts = endOptions(state.efsEndSpacingByElev?.[activeIdx])
            const oldXs = resolveElevationStations(faceWidthM, Number(state.efsColumnSpacing) || 8, state.efsColumnsByElev?.[activeIdx], opts)
            const existingInteriorM = oldXs.slice(1, -1)
            const pt = canvasPoint(event, canvasRef.current)

            const commitStations = (nextInterior) => {
                const clean = normaliseInteriorStations(nextInterior, faceWidthM)
                const newXs = [0, ...clean, faceWidthM]
                const remappedProt = remapProtectedBays(oldXs, newXs, state.efsProtectedByElev?.[activeIdx] || [])
                state.setEfsColumnsForElev(activeIdx, clean, remappedProt)
                if (state.efsCalcDone) {
                    state.setConvertedPoints()
                    const res = assessCanvasElevation(useStore.getState(), activeIdx)
                    if (res) state.setEfsRequiredForElev(activeIdx, res.requiredByStation)
                }
            }

            if (state.efsColumnSubMode === 'multi') {
                if (state.efsColumnPickingStart) {
                    const target = snapMultiStartTarget(face.points, oldXs, pt, viewPxPerM, canvasSnapThreshold(12, zoom))
                    if (target) {
                        state.setEfsColumnMultiStart({ distM: target.distM, dir: target.dir })
                    }
                    return
                }
                const multiSp = Number(state.efsColumnMultiSpacing) > 0 ? Number(state.efsColumnMultiSpacing) : (Number(state.efsColumnSpacing) || 8)
                const snapped = snapToElevation(face.points, pt, viewPxPerM)
                const isCustomized = Array.isArray(state.efsColumnsByElev?.[activeIdx])
                const anchorInteriorM = isCustomized ? existingInteriorM : []
                const preview = computeMultiDropShadowStations(
                    anchorInteriorM,
                    faceWidthM,
                    multiSp,
                    snapped ? snapped.distM : null,
                    state.efsColumnMultiCount,
                    state.efsColumnMultiStart,
                )
                const startPt = pointAtDistanceAlong(face.points, preview.anchorM * viewPxPerM)
                if (Math.hypot(pt.x - startPt.x, pt.y - startPt.y) <= canvasSnapThreshold(12, zoom)) {
                    setEfsColumnStartDrag({ elevIdx: activeIdx, distM: preview.anchorM, dir: preview.dir })
                    return
                }
                if (preview.activeStations.length > 0) {
                    commitStations([...anchorInteriorM, ...preview.activeStations])
                    state.setEfsColumnMultiCount(null)
                    state.setEfsColumnMultiStart(null)
                }
                return
            }

            const hit = hitColumnStation(face.points, existingInteriorM, pt, viewPxPerM, canvasSnapThreshold(12, zoom))
            if (hit) {
                const prevM = hit.interiorIndex > 0 ? existingInteriorM[hit.interiorIndex - 1] : 0
                const nextM = hit.interiorIndex < existingInteriorM.length - 1 ? existingInteriorM[hit.interiorIndex + 1] : faceWidthM
                setEfsColumnDrag({
                    elevIdx: activeIdx,
                    interiorIndex: hit.interiorIndex,
                    distM: hit.distM,
                    origDistM: hit.distM,
                    moved: false,
                    minM: prevM + 0.1,
                    maxM: nextM - 0.1,
                })
                return
            }

            const snapped = snapToElevation(face.points, pt, viewPxPerM)
            if (snapped && snapped.distM > 0.05 && snapped.distM < faceWidthM - 0.05) {
                commitStations([...existingInteriorM, snapped.distM])
            }
            return
        }
        if (currentMode === 'efs' && tool === 'efsBay') {
            const wall = elements.find(el => el.comments === 'efsWall')
            const bay = hitCanvasBay(canvasBays(wall?.points || [], Number(efsColumnSpacing), pixelsPerMesh * 10, efsEndSpacingByElev, efsColumnsByElev), canvasPoint(event, canvasRef.current), canvasSnapThreshold(10, zoom))
            if (bay) {
                const state = useStore.getState()
                state.setEfsActiveElevation(bay.elevation)
                state.toggleEfsProtectedForElev(bay.elevation, bay.bay)
                state.setConvertedPoints()
                const result = assessCanvasElevation(useStore.getState(), bay.elevation)
                if (result) {
                    state.setEfsRequiredForElev(bay.elevation, result.requiredByStation)
                    state.setEfsCalcDone(true)
                }
            }
            return
        }
        // event.preventDefault(); 
        const canvas = canvasRef.current
        const context = canvas.getContext('2d')
        if (tool === 'point') {
            context.fillStyle = 'blue'

            let dimension = 5

            let newP = canvasPoint(event, canvasRef.current)
            newP = snapVertexWithPointPriority(newP, null, [], isShiftPressed)
            let currentEl = returnElementObject(tool, [newP], comment) // comment from props
            // setElements(prev => [...prev, currentEl])
            addElement(currentEl)
            context.fillRect(newP.x - dimension/2, newP.y - dimension/2, dimension, dimension)        
        }
        else if (tool === 'polyline') {
            if (comment === 'door' || comment === 'inlet' || comment === 'extract') {
                if (currentPoly.length < 2) {
                    let prevIndex = currentPoly.length
                    setIsDrawing(true) 
                    let dimension = 10
                    context.fillStyle = elementConfig[comment] || elementConfig["door"]
                    // // draw vertex
                    let newP = canvasPoint(event, canvasRef.current)
                    // if ctrl pressed -> next point ortho
                    if (isCtrlPressed && currentPoly.length > 0) { // and not first point
                        newP = snapVertexOrtho(newP, currentPoly[currentPoly.length-1])
                    }
                    newP = snapVertexWithPointPriority(newP, null, currentPoly, isShiftPressed)
                    context.fillRect(newP.x - dimension/2, newP.y - dimension/2, dimension, dimension)
                    if (prevIndex === 1) {
                        const st = useStore.getState()
                        const isGaWall = st.currentMode === 'efs' && st.efsActivePlan === 'ga' && comment === 'efsWall'
                        const rawPts = [currentPoly[0], newP]
                        if (isGaWall && !st.efsGaAlignment) {
                            st.setEfsGaDraftWall({ points: rawPts })
                        } else {
                            const isGaAligned = isGaWall && Boolean(st.efsGaAlignment)
                            const pts = isGaAligned ? rawPts.map((p) => transformGaToSite(p, st.efsGaAlignment)) : rawPts
                            if (isGaAligned) {
                                (st.elements || []).filter((el) => el.comments === 'efsWall').forEach((el) => removeElement(el.id))
                            }
                            let current_el = returnElementObject(tool, pts, comment)
                            addElement(current_el)
                        }
                        setIsDrawing(false)
                        setCurrentPoly([])
                        setSnapGuides([])
                    } else {
                        setCurrentPoly((prev) => [...prev, newP])
                    }
                }
            } else {
                setIsDrawing(true)
                // draw vertex
                let dimension = 10
                context.fillStyle = 'green'
                let newP = canvasPoint(event, canvasRef.current)
                const freePolyline = polylineSkipsAlignment(comment)
                if (freePolyline) {
                    if (event.shiftKey) newP = snapVertexToGrid(newP)
                    setSnapGuides([])
                } else {
                    newP = snapVertexWithPointPriority(newP, null, currentPoly, isShiftPressed)
                }
                if (event.ctrlKey && currentPoly.length > 0) {
                    newP = snapVertexOrtho(newP, currentPoly[currentPoly.length - 1])
                }

                // Snap-to-close: if clicking near the first point with >= 3 points,
                // close the polygon and finalize (like Figma/Bluebeam)
                const CLOSE_SNAP_PX = canvasSnapThreshold(SNAP_SCREEN_PX, zoom)
                if (currentPoly.length >= 3 && calcDistance(newP, currentPoly[0]) < CLOSE_SNAP_PX) {
                    const st = useStore.getState()
                    const isGaWall = st.currentMode === 'efs' && st.efsActivePlan === 'ga' && comment === 'efsWall'
                    const closedPoly = [...currentPoly, currentPoly[0]]
                    if (isGaWall && !st.efsGaAlignment) {
                        st.setEfsGaDraftWall({ points: closedPoly })
                    } else {
                        const isGaAligned = isGaWall && Boolean(st.efsGaAlignment)
                        const pts = isGaAligned ? closedPoly.map((p) => transformGaToSite(p, st.efsGaAlignment)) : closedPoly
                        if (isGaAligned) {
                            (st.elements || []).filter((el) => el.comments === 'efsWall').forEach((el) => removeElement(el.id))
                        }
                        let current_el = returnElementObject(tool, pts, comment)
                        addElement(current_el)
                    }
                    setIsDrawing(false)
                    setCurrentPoly([])
                    setSnapGuides([])
                } else {
                    context.fillRect(newP.x - dimension/2, newP.y - dimension/2, dimension, dimension)
                    // add point to currentPoly
                    setCurrentPoly((prev) => [...prev, newP])
                }
            }
        } else if(tool === 'rect') {
            setIsDrawing(true)
            context.fillStyle = 'blue'

            let dimension = 5

            let newP = canvasPoint(event, canvasRef.current)
            const isMeshRect = comment && comment.toLowerCase().includes('mesh')
            if (currentRect.length == 0) {
                // Mesh rects keep their mesh-only edge priority (byte-identical).
                // Non-mesh rects go through the full waterfall: point/vertex
                // alignment -> in-progress alignment -> grid fallback,
                // with shift suppressing alignment (grid-only).
                newP = isMeshRect
                    ? snapVertexWithMeshPriority(newP, null, isShiftPressed)
                    : snapVertexWithPointPriority(newP, null, currentRect, isShiftPressed)

                // on first point
                    // add first point to state
                    // guidelines of rect
                setCurrentRect([newP])
            } else if (currentRect.length > 0){
            // on second point
            // newP = snapVertexOrtho(newP, currentRect[0])
                // Same waterfall for the 2nd corner of a non-mesh rect;
                // currentRect carries the 1st corner so the 2nd snaps to it.
                newP = isMeshRect
                    ? snapVertexWithMeshPriority(newP, null, isShiftPressed)
                    : snapVertexWithPointPriority(newP, null, currentRect, isShiftPressed)

                let pointsArray = [currentRect[0], newP]
                // add to elements state
                let currentEl = returnElementObject(tool, pointsArray, comment) // comment from props
                addElement(currentEl)
                // set current rect to []
                setCurrentRect([])
                setSnapGuides([])
                setIsDrawing(false)
            }

            context.fillRect(newP.x - dimension/2, newP.y - dimension/2, dimension, dimension)        
        } else if (tool === 'selection') {
            const pointer = canvasPoint(event, canvasRef.current)

            // Alt+click near the previous selection anchor cycles through
            // stacked candidates without rebuilding the list. Matches
            // Figma / Illustrator / Inkscape muscle memory.
            const ALT_CYCLE_TOLERANCE_PX = 4
            if (
                event.altKey &&
                candidateCycleState &&
                candidateCycleState.candidates.length > 1
            ) {
                const anchor = candidateCycleState.anchor
                const dx = pointer.x - anchor.x
                const dy = pointer.y - anchor.y
                if (Math.sqrt(dx * dx + dy * dy) <= ALT_CYCLE_TOLERANCE_PX) {
                    const nextIndex =
                        (candidateCycleState.index + 1) %
                        candidateCycleState.candidates.length
                    const picked = candidateCycleState.candidates[nextIndex]
                    assignSelection({
                        element: picked.element,
                        pointerDown: picked.pointerDown,
                    })
                    setCandidateCycleState({
                        ...candidateCycleState,
                        index: nextIndex,
                    })
                    event.preventDefault()
                    return
                }
            }

            if (currentMode === 'efs') {
                const st = useStore.getState()
                const { isGaView, align, viewElements, viewPxPerM } = getEfsView(st)
                const trySelectColumnToColumnMode = () => {
                    const wall = viewElements.find((el) => el.comments === 'efsWall')
                    const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
                    if (!elevations.length || !(viewPxPerM > 0)) return false
                    const activeIdx = Math.min(st.efsActiveElevation || 0, elevations.length - 1)
                    const order = [activeIdx, ...elevations.map((_, i) => i).filter((i) => i !== activeIdx)]
                    for (const elevIdx of order) {
                        const face = elevations[elevIdx]
                        const faceWidthM = polylineLength(face.points) / viewPxPerM
                        if (!(faceWidthM > 0)) continue
                        const opts = endOptions(st.efsEndSpacingByElev?.[elevIdx])
                        const stationsM = resolveElevationStations(faceWidthM, Number(st.efsColumnSpacing) || 8, st.efsColumnsByElev?.[elevIdx], opts)
                        const existingInteriorM = stationsM.slice(1, -1)
                        const hit = hitColumnStation(face.points, existingInteriorM, pointer, viewPxPerM, canvasSnapThreshold(12, zoom))
                        if (hit) {
                            assignSelection(null)
                            setCandidateCycleState(null)
                            st.setEfsActiveElevation(elevIdx)
                            st.setTool('efsColumn')
                            st.setEfsColumnSubMode('single')
                            st.setEfsSelectedColumns({ elevIdx, indices: [hit.interiorIndex] })
                            return true
                        }
                    }
                    return false
                }
                if (isGaView) {
                    if (!align) return
                    const gaWall = viewElements.find((el) => el.comments === 'efsWall')
                    if (gaWall?.points?.length >= 2) {
                        const vThresh = canvasSnapThreshold(16, zoom)
                        let hitIdx = -1
                        let bestD = vThresh
                        gaWall.points.forEach((p, idx) => {
                            const d = Math.hypot(pointer.x - p.x, pointer.y - p.y)
                            if (d < bestD) { bestD = d; hitIdx = idx }
                        })
                        if (hitIdx >= 0) {
                            const targetPt = gaWall.points[hitIdx]
                            const indices = gaWall.points
                                .map((p, idx) => (Math.hypot(p.x - targetPt.x, p.y - targetPt.y) < 1e-4 ? idx : -1))
                                .filter((idx) => idx >= 0)
                            const adjPt = gaWall.points[hitIdx > 0 ? hitIdx - 1 : 1] || null
                            st.setEfsSelectedColumns(null)
                            setEfsWallVertexDrag({ elId: gaWall.id, indices, pt: { x: targetPt.x, y: targetPt.y }, adjPt })
                            event.preventDefault()
                            return
                        }
                        const wallCands = collectSelectionCandidates(pointer, [gaWall], 40, currentMode)
                        if (wallCands.length > 0) {
                            const origWall = (st.elements || []).find((el) => el.id === gaWall.id)
                            if (origWall) {
                                st.setEfsSelectedColumns(null)
                                assignSelection({ element: origWall, pointerDown: wallCands[0].pointerDown })
                                setCandidateCycleState(null)
                                event.preventDefault()
                                return
                            }
                        }
                    }
                    if (trySelectColumnToColumnMode()) {
                        event.preventDefault()
                        return
                    }
                    assignSelection(null)
                    setCandidateCycleState(null)
                    st.setEfsSelectedColumns(null)
                    event.preventDefault()
                    return
                }
                const siteCands = collectSelectionCandidates(pointer, elements, 40, currentMode)
                if (siteCands.length === 0 && trySelectColumnToColumnMode()) {
                    event.preventDefault()
                    return
                }
            }

            const candidates = collectSelectionCandidates(pointer, elements, 40, currentMode)
            if (candidates.length > 0) {
                if (currentMode === 'efs') useStore.getState().setEfsSelectedColumns(null)
                const picked = candidates[0]
                assignSelection({
                    element: picked.element,
                    pointerDown: picked.pointerDown,
                })
                setCandidateCycleState({
                    anchor: pointer,
                    candidates,
                    index: 0,
                })
            } else {
                assignSelection(null)
                setCandidateCycleState(null)
                if (currentMode === 'efs') {
                    useStore.getState().setEfsSelectedColumns(null)
                    setEfsColumnMarquee({ x1: pointer.x, y1: pointer.y, x2: pointer.x, y2: pointer.y })
                }
            }
            event.preventDefault()

        } else if (tool === 'scale') {
            if (scalePoints.length < 2) {
                // if (scalePoints.length == 1) {
                    
                // }
                let prevIndex = scalePoints.length
                setIsDrawing(true) // drawing set to false on press of enter or return to origin
                let dimension = 10
                context.fillStyle = 'red'
                let newP = canvasPoint(event, canvasRef.current)
                // if ctrl pressed -> next point ortho
                if ((event.ctrlKey || isCtrlPressed) && scalePoints.length > 0) {
                    newP = snapVertexOrtho(newP, scalePoints[scalePoints.length - 1])
                }
                newP = snapVertexToGrid(newP)
                context.fillRect(newP.x - dimension/2, newP.y - dimension/2, dimension, dimension)  
                // add point to currentPoly
                setScalePoints((prev) => [...prev, newP]) 
                // hopefully second point has registered
                if (prevIndex == 1) {
                    setIsDrawing(false)
                    setGuideLine(null)
                    setSnapGuides([])
                    setShowPopup(true)
                }

            }
            // else allow to restart scale process
        }
    }
    function isRect(el) {
        if (el["type"] === 'rect') {
            return true
        }
        return false
    }
    function addOffsetToRectPoints(rectPoints, offsetX, offsetY, startingX, startingY) {
        for (let i = 0; i < rectPoints.length; i++) {
            let point = rectPoints[i]
            if (point.x == startingX && point.y == startingY) {
                // if bottom left -> change top left in x and bottom right in y
                // if top right -> change bottom right in x and top left in y
                // if top left or bottom right; change only that point
                // works when first point is top left
                let pointX = point.x + offsetX
                let pointY = point.y + offsetY
                rectPoints[i].x = pointX
                rectPoints[i].y = pointY
                rectPoints[((i-1)+4)%4].x += offsetX
                rectPoints[((i+1)+4)%4].y += offsetY
            }

        }
        return [rectPoints[0], rectPoints[2]]
    }
    function handlePointerCancel() {
        // Escape-while-held releases pointer capture. Keep holdTargetRef so
        // the keydown can still delete; do not treat this as mouse-up.
        pointerHeldRef.current = false
    }
    function handlePointerUp(event){
        if (currentMode === 'efs' && efsWallVertexDrag) {
            pointerHeldRef.current = false
            const drag = efsWallVertexDrag
            setEfsWallVertexDrag(null)
            const st = useStore.getState()
            if (st.efsGaAlignment) {
                const sitePt = transformGaToSite(drag.pt, st.efsGaAlignment)
                const origEl = (st.elements || []).find((el) => el.id === drag.elId)
                if (origEl?.points) {
                    const nextPoints = origEl.points.map((p, idx) => (drag.indices.includes(idx) ? sitePt : p))
                    changeElement({ ...origEl, points: nextPoints })
                }
            }
            return
        }
        if (currentMode === 'efs' && efsColumnMarquee) {
            pointerHeldRef.current = false
            const box = efsColumnMarquee
            setEfsColumnMarquee(null)
            if (Math.hypot(box.x2 - box.x1, box.y2 - box.y1) > 5) {
                const st = useStore.getState()
                const { viewElements, viewPxPerM } = getEfsView(st)
                const wall = viewElements.find((el) => el.comments === 'efsWall')
                const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
                if (elevations.length && viewPxPerM > 0) {
                    const activeIdx = Math.min(st.efsActiveElevation || 0, elevations.length - 1)
                    const order = [activeIdx, ...elevations.map((_, i) => i).filter((i) => i !== activeIdx)]
                    for (const elevIdx of order) {
                        const face = elevations[elevIdx]
                        const faceWidthM = polylineLength(face.points) / viewPxPerM
                        if (!(faceWidthM > 0)) continue
                        const opts = endOptions(st.efsEndSpacingByElev?.[elevIdx])
                        const stationsM = resolveElevationStations(faceWidthM, Number(st.efsColumnSpacing) || 8, st.efsColumnsByElev?.[elevIdx], opts)
                        const existingInteriorM = stationsM.slice(1, -1)
                        const indices = columnsInSelectionBox(face.points, existingInteriorM, box, viewPxPerM)
                        if (indices.length > 0) {
                            st.setEfsActiveElevation(elevIdx)
                            st.setEfsSelectedColumns({ elevIdx, indices })
                            break
                        }
                    }
                }
            }
            return
        }
        if (currentMode === 'efs' && tool === 'selection' && efsColumnDrag) {
            pointerHeldRef.current = false
            const drag = efsColumnDrag
            setEfsColumnDrag(null)
            if (drag.moved && Math.abs(drag.deltaM) > 1e-4) {
                const st = useStore.getState()
                const { viewElements, viewPxPerM } = getEfsView(st)
                const wall = viewElements.find((el) => el.comments === 'efsWall')
                const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
                const face = elevations[drag.elevIdx]
                const faceWidthM = face ? polylineLength(face.points) / viewPxPerM : 0
                if (faceWidthM > 0) {
                    const opts = endOptions(st.efsEndSpacingByElev?.[drag.elevIdx])
                    const oldXs = resolveElevationStations(faceWidthM, Number(st.efsColumnSpacing) || 8, st.efsColumnsByElev?.[drag.elevIdx], opts)
                    const existingInteriorM = oldXs.slice(1, -1)
                    const shifted = shiftColumnGroup(existingInteriorM, drag.indices, drag.deltaM, faceWidthM)
                    const clean = normaliseInteriorStations(shifted, faceWidthM)
                    const newXs = [0, ...clean, faceWidthM]
                    const remappedProt = remapProtectedBays(oldXs, newXs, st.efsProtectedByElev?.[drag.elevIdx] || [])
                    st.setEfsColumnsForElev(drag.elevIdx, clean, remappedProt)
                    if (st.efsCalcDone) {
                        st.setConvertedPoints()
                        const res = assessCanvasElevation(useStore.getState(), drag.elevIdx)
                        if (res) st.setEfsRequiredForElev(drag.elevIdx, res.requiredByStation)
                    }
                }
            }
            return
        }
        if (currentMode === 'efs' && tool === 'efsColumn') {
            pointerHeldRef.current = false
            if (efsColumnStartDrag) {
                useStore.getState().setEfsColumnMultiStart({
                    distM: efsColumnStartDrag.distM,
                    dir: efsColumnStartDrag.dir,
                })
                setEfsColumnStartDrag(null)
                return
            }
            if (efsColumnDrag) {
                const drag = efsColumnDrag
                setEfsColumnDrag(null)
                const state = useStore.getState()
                if (!drag.moved) {
                    state.setEfsSelectedColumns({ elevIdx: drag.elevIdx, indices: [drag.interiorIndex] })
                    return
                }
                const { viewElements, viewPxPerM } = getEfsView(state)
                const wall = viewElements.find((el) => el.comments === 'efsWall')
                const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
                const face = elevations[drag.elevIdx]
                const faceWidthM = face ? polylineLength(face.points) / viewPxPerM : 0
                if (faceWidthM > 0) {
                    const opts = endOptions(state.efsEndSpacingByElev?.[drag.elevIdx])
                    const oldXs = resolveElevationStations(faceWidthM, Number(state.efsColumnSpacing) || 8, state.efsColumnsByElev?.[drag.elevIdx], opts)
                    const existingInteriorM = oldXs.slice(1, -1)
                    const nextInterior = existingInteriorM.map((s, idx) => (idx === drag.interiorIndex ? drag.distM : s))
                    const clean = normaliseInteriorStations(nextInterior, faceWidthM)
                    const newXs = [0, ...clean, faceWidthM]
                    const remappedProt = remapProtectedBays(oldXs, newXs, state.efsProtectedByElev?.[drag.elevIdx] || [])
                    state.setEfsColumnsForElev(drag.elevIdx, clean, remappedProt)
                    if (state.efsCalcDone) {
                        state.setConvertedPoints()
                        const res = assessCanvasElevation(useStore.getState(), drag.elevIdx)
                        if (res) state.setEfsRequiredForElev(drag.elevIdx, res.requiredByStation)
                    }
                }
            }
            return
        }
        if (currentMode === 'efs' && tool === 'efsBay') return
        if (!shouldDropHoldOnPointerEvent(event.type || 'pointerup')) {
            handlePointerCancel()
            return
        }
        if (event.button !== 0) return
        pointerHeldRef.current = false
        setGuideLine(null)
        // event.preventDefault(); 
        let pointer = canvasPoint(event, canvasRef.current)
        const held = selectedElementRef.current
        if (held) {
            let el = held["element"] // needs id added to state
            // Escape-while-held already removed this wall. Don't keep mutating it.
            const live = useStore.getState().elements || []
            if (!el || !live.some((item) => elementIsHighlighted(item, el))) {
                assignSelection(selectionAfterPointerUp(null))
                setCandidateCycleState(null)
                setSnapGuides([])
                setXCounter(0)
                setYCounter(0)
                return
            }
            let startingPointPosition = held["pointerDown"]
            // should be amount of times wasd clicked if this had been the case
            // let yCounter = 1
            // let xCounter = 0

            // TODO: use one cells distance
            let offsetY = 10*yCounter 
            let offsetX = 10*xCounter
            if (shouldCommitSelectionNudge(offsetX, offsetY)) {
                if (isRect(el)) {
                    let rectPoints = getRectCorners(el.points) // returns points in order of top left, bottom left, bottom right, top right
                    for (let i = 0; i < rectPoints.length; i++) {
                        let point = rectPoints[i]
                        if (point.x == startingPointPosition.x && point.y == startingPointPosition.y) {
                            // if bottom left -> change top left in x and bottom right in y
                            // if top right -> change bottom right in x and top left in y
                            // if top left or bottom right; change only that point
                            // works when first point is top left
                            let pointX = point.x + offsetX
                            let pointY = point.y + offsetY
                            rectPoints[i].x = pointX
                            rectPoints[i].y = pointY
                            rectPoints[((i-1)+4)%4].x += offsetX
                            rectPoints[((i+1)+4)%4].y += offsetY
                        }

                    }
                    el.points = [rectPoints[0], rectPoints[2]]
                } else {

                    for (let i = 0; i < el.points.length; i++) {
                        let point = el.points[i]
                        if (point == startingPointPosition) {
                            el.points[i].x = point.x + offsetX
                            el.points[i].y = point.y + offsetY 
                        }
                    }
                }
                changeElement(el)
            }
            // Keep the highlight after mouse-up so Escape/Delete still work.
            // Vertex follow is gated on pointerHeld, already false here.
            assignSelection(selectionAfterPointerUp(held))
            setCandidateCycleState(null)
            setSnapGuides([])
            setXCounter(0)
            setYCounter(0)
        }
    }


  return (
  <>
    {showPopup && (
        <ScalePopup handleScaleInput={handleScaleInput} />
      )}   
    {currentMode === 'efs' && efsActivePlan === 'elevation' ? null : <Gridlines zoom={zoom} pixelsPerMesh={pixelsPerMesh} dimensions={dimensions} hasScale={hasScale}/>}
    {/* fdrobot should be on top of everything else */}
    {/* {menuOverlay} */}
    {tool == 'scale' ? <FDRobot hintText={'Set scale: Draw two points where the distance between is known. Hold ctrl to activate ortho mode.'}/> : <>
    </>
    }
    
      <canvas
      ref={canvasRef}
      width={canvasWidth} // pass in width and height as props
      height={canvasHeight}
      style={{ width: canvasWidth * zoom, height: canvasHeight * zoom }}
      tabIndex={0}
      className={`bg-transparent top-0 left-0 absolute z-10 outline-none ${selectedElement ? 'select-none' : ''}`}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onContextMenu={event => {
          if (tool === 'scale') {
              event.preventDefault()
              return
          }
          if (currentMode === 'efs' && tool === 'efsColumn') {
              event.preventDefault()
              const state = useStore.getState()
              const { isGaView, align, viewElements, viewPxPerM } = getEfsView(state)
              if (isGaView && !align) return
              const wall = viewElements.find((el) => el.comments === 'efsWall')
              const elevations = wall?.points?.length >= 2 ? splitIntoElevations(wall.points) : []
              if (!elevations.length) return
              const activeIdx = Math.min(state.efsActiveElevation || 0, elevations.length - 1)
              const face = elevations[activeIdx]
              const faceWidthM = polylineLength(face.points) / viewPxPerM
              if (!(faceWidthM > 0)) return
              const opts = endOptions(state.efsEndSpacingByElev?.[activeIdx])
              const oldXs = resolveElevationStations(faceWidthM, Number(state.efsColumnSpacing) || 8, state.efsColumnsByElev?.[activeIdx], opts)
              const existingInteriorM = oldXs.slice(1, -1)
              const pt = canvasPoint(event, canvasRef.current)
              if (state.efsColumnSubMode === 'multi') {
                  const target = snapMultiStartTarget(face.points, oldXs, pt, viewPxPerM, canvasSnapThreshold(12, zoom))
                  if (target) {
                      state.setEfsColumnMultiStart({ distM: target.distM, dir: target.dir })
                  }
                  return
              }
              const hit = hitColumnStation(face.points, existingInteriorM, pt, viewPxPerM, canvasSnapThreshold(12, zoom))
              if (hit) {
                  const clean = existingInteriorM.filter((_, idx) => idx !== hit.interiorIndex)
                  const newXs = [0, ...clean, faceWidthM]
                  const remappedProt = remapProtectedBays(oldXs, newXs, state.efsProtectedByElev?.[activeIdx] || [])
                  state.setEfsColumnsForElev(activeIdx, clean, remappedProt)
                  if (state.efsCalcDone) {
                      state.setConvertedPoints()
                      const res = assessCanvasElevation(useStore.getState(), activeIdx)
                      if (res) state.setEfsRequiredForElev(activeIdx, res.requiredByStation)
                  }
              }
          }
      }}
      />
      {currentMode === 'efs' && efsGaAlignStep && efsColumnHoverPt && (
        <div
          role="status"
          style={{
            position: 'absolute',
            left: Math.max(0, Math.min(efsColumnHoverPt.x * zoom + 18, canvasWidth * zoom - 270)),
            top: Math.max(0, efsColumnHoverPt.y * zoom - 88),
            zIndex: 20,
            pointerEvents: 'none',
            background: 'rgba(255, 255, 255, 0.97)',
            color: '#0f172a',
            border: '1px solid #059669',
            borderRadius: 8,
            padding: '8px 12px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
            fontSize: 13,
          }}
        >
          <div style={{ color: '#047857', fontSize: 11, fontWeight: 600 }}>
            {efsGaAlignStep.mode === 'gaToSite'
              ? (efsGaAlignStep.phase === 'ga' ? 'Align GA Wall · Step 1 of 2 (GA Plan)' : 'Align GA Wall · Step 2 of 2 (Site Plan)')
              : (efsGaAlignStep.phase === 'site' ? 'Align GA · Step 1 of 2 (Site Plan)' : 'Align GA · Step 2 of 2 (GA Plan)')}
          </div>
          <strong>
            {efsGaAlignStep.mode === 'gaToSite'
              ? (efsGaAlignStep.phase === 'ga'
                  ? (efsGaAlignStep.step === 1 ? 'Click corner 1 on GA wall' : 'Click corner 2 on GA wall')
                  : (efsGaAlignStep.step === 1 ? 'Click matching corner 1 on Site Plan' : 'Click matching corner 2 on Site Plan'))
              : (efsGaAlignStep.phase === 'site'
                  ? (efsGaAlignStep.step === 1 ? 'Click reference corner 1' : 'Click reference corner 2')
                  : (efsGaAlignStep.step === 1 ? 'Click matching corner 1 on GA' : 'Click matching corner 2 on GA'))}
          </strong>
          <div style={{ fontSize: 11, marginTop: 3, color: '#475569' }}>
            {efsGaAlignStep.phase === 'site' ? 'Snaps to wall corners · ' : ''}Esc to cancel · Middle mouse to pan
          </div>
        </div>
      )}
      {tool === 'scale' && !showPopup && scalePoints.length < 2 && guideLine && (
        <div
          role="status"
          style={{
            position: 'absolute',
            left: Math.max(0, Math.min(guideLine.x * zoom + 18, canvasWidth * zoom - 250)),
            top: Math.max(0, guideLine.y * zoom - 88),
            zIndex: 20,
            pointerEvents: 'none',
            background: 'rgba(255, 255, 255, 0.97)',
            color: '#0f172a',
            border: '1px solid #0891b2',
            borderRadius: 8,
            padding: '8px 12px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
            fontSize: 13,
          }}
        >
          <div style={{ color: '#0e7490', fontSize: 11 }}>Set drawing scale</div>
          <strong>{scalePoints.length === 0 ? 'Select the first point' : 'Select the second point'}</strong>
          <div style={{ fontSize: 11, marginTop: 3 }}>
            {scalePoints.length === 1 ? 'Esc to restart · ' : ''}Middle mouse or two-finger scroll to pan · Ctrl + wheel to zoom
          </div>
        </div>
      )}
      {candidateCycleState && candidateCycleState.candidates.length > 1 && (
        <div
          data-testid="selection-chip-list"
          style={{
            position: 'fixed',
            left:
              canvasClientPoint(candidateCycleState.anchor, canvasRef.current).x +
              20,
            top:
              canvasClientPoint(candidateCycleState.anchor, canvasRef.current).y +
              20,
            zIndex: 20,
            display: 'flex',
            gap: 4,
            padding: 4,
            background: 'white',
            border: '1px solid #ccc',
            borderRadius: 4,
            boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
            fontSize: 12,
          }}
        >
          {candidateCycleState.candidates.map((c, i) => {
            const raw = c.element.comments || c.element.type || 'Element'
            const label = raw.charAt(0).toUpperCase() + raw.slice(1)
            const active = i === candidateCycleState.index
            return (
              <button
                key={c.element.id}
                data-testid={`selection-chip-${i}`}
                onClick={() => {
                  assignSelection({
                    element: c.element,
                    pointerDown: c.pointerDown,
                  })
                  setCandidateCycleState({
                    ...candidateCycleState,
                    index: i,
                  })
                }}
                style={{
                  padding: '2px 8px',
                  background: active ? '#ff6600' : '#f5f5f5',
                  color: active ? 'white' : 'black',
                  border: '1px solid #ccc',
                  borderRadius: 3,
                  cursor: 'pointer',
                  font: 'inherit',
                }}
              >
                {label}
              </button>
            )
          })}
        </div>
      )}
  </>
  )
}

export default Canvas
