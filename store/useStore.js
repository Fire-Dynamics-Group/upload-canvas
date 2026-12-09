import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {findOriginPixels, returnFinalCoordinates} from '../utils/pointManipulation'
import { clearElevationPdfFromIndexedDB, clearPdfFromIndexedDB } from '../utils/pdfStorage'
import { defaultDoorTimings } from './defaultDoorTimings'
import { isDbBacked, MODE_PERSISTENCE, PERSIST_VERSION, migratePersistedState, mergePersistedState, partializeState } from './persistenceModes'
import { fdsElementSignature } from '../utils/fdsSignature'
import { elementIsHighlighted } from '../utils/elementIds'
import { isElementAllowedForMode, sanitizeCommentForMode, sanitizeToolForMode } from '../utils/modeElements'

const useStore = create(persist((set, get) => {
    const defaultStairObject = {"fire_floor": 0, "total_floors": 5, "stair_roof_z": 25, "top_storey_height": 21}

    // Write the active mode's geometry: update the live `elements` array AND keep
    // the active mode's bucket (elementsByMode[currentMode]) in sync. The bucket
    // is the source of truth across reloads; `elements` is its live checkout.
    const writeElements = (state, nextElements) => ({
        elements: nextElements,
        elementsByMode: { ...state.elementsByMode, [state.currentMode]: nextElements },
    })

    // Undo/redo history depth (number of committed-element snapshots kept).
    const HISTORY_LIMIT = 50

    // Like writeElements, but records the prior elements on the undo stack and
    // clears the redo stack. Used for undoable user edits (add/remove/change).
    // Non-edit element writes (mode switch, hydrate, reset) use writeElements and
    // reset history themselves, so switching context never leaves a stale undo.
    const commitElements = (state, nextElements) => ({
        ...writeElements(state, nextElements),
        elementsHistory: [...state.elementsHistory, state.elements].slice(-HISTORY_LIMIT),
        elementsFuture: [],
    })

    return {

        // Project persistence
        projectId: null,
        floorId: null,
        projectName: null,
        saveStatus: null, // null | "saving" | "saved" | "error"

        // Time-equivalence popup inputs + last Monte Carlo result. Lifted out
        // of the popup's local state so they save with the project
        // (settings.timeEqInputs / settings.timeEqResult, see timeEqPersistence).
        timeEqInputs: {},
        timeEqResult: null,
        macsBatch: null,
        handoffId: null,
        macsRuns: [],
        macsNotice: null,

        elements: [],
        // Undo/redo stacks of committed-element snapshots (see commitElements).
        elementsHistory: [],
        elementsFuture: [],
        // Per-mode geometry buckets. `elements` is the live "checkout" of the
        // active mode's bucket; setCurrentMode stashes/restores between them so
        // modes can't clobber each other's shapes. See docs/phase2-*.md.
        elementsByMode: { fdsGen: [], radiation: [], timeEq: [], efs: [] },
        tool: "scale",
        selectedElement: null,
        currentMode: "fdsGen",
        comment: "",
        canvasDimensions: {},
        pixelsPerMesh: 1,
        originPixels: null,
        convertedPoints: [],
        hasDoor: false,
        pdfData: null,
        pdfIsGreyscale: false,
        pdfCanvasRef: null,
        thumbnail: null,
        totalHeatFlux: 476,
        heatEndpoint: 1.3333,
        // EFS view-factor mode: column spacing (m) along the elevation. Shared by
        // the EFS popup and the canvas boundary-distance overlay.
        efsColumnSpacing: 8,
        // Elevation height + fire temperature inputs. Held in the store (not local
        // popup state) so they survive closing and reopening the popup.
        efsHeight: 18,
        efsFireTempC: 1040,
        efsSprinklered: false,
        // Whether the EFS popup is open, and whether a calc has been run — either
        // shows the gridline number labels on the canvas.
        efsPopupOpen: false,
        efsCalcDone: false,
        // EFS auto-protect (issue #8): scratch set of protected (fire-rated) bay
        // indices, and whether the auto-suggester protects corner bays first.
        efsCornersFirst: true,
        // Multiple elevations (issue #10): the drawn outline is split into faces;
        // the active tab index and per-elevation state keyed by face index.
        efsActiveElevation: 0,
        efsProtectedByElev: {},   // { [elevIdx]: number[] } protected bays per face
        efsRequiredByElev: {},    // { [elevIdx]: number[] } needed-boundary locus
        // Optional custom end-bay spacing per elevation (tick-box driven):
        // { [elevIdx]: { firstEnabled, firstSpacing, lastEnabled, lastSpacing } }.
        efsEndSpacingByElev: {},
        // Optional explicit interior column stations (metres) per elevation:
        // { [elevIdx]: number[] }. When unset, falls back to uniform spacing.
        efsColumnsByElev: {},
        // Ephemeral UI state for Columns placement mode:
        efsColumnSubMode: 'single', // 'single' | 'multi'
        efsColumnMultiSpacing: 8,
        efsColumnMultiCount: null, // null = all remaining shadow dots
        efsColumnMultiStart: null, // null = auto, or { distM, dir: 1 | -1 }
        efsColumnPickingStart: false, // true when clicking canvas to choose multi-drop start
        efsSelectedColumns: null, // null or { elevIdx, indices: number[] }
        // Warehouse GA plan overlay/switcher for EFS column placement:
        efsActivePlan: 'site', // 'site' | 'ga'
        efsGaPlan: null, // { pdfData, width, height, fileName }
        efsGaFloorId: null, // backend floor id for floor_number 1 (GA Plan)
        efsGaAlignment: null, // { siteA, siteB, gaA, gaB, scale, angle }
        efsGaAlignStep: null, // null | { phase: 'site' | 'ga', step: 1 | 2, mode?: 'siteToGa' | 'gaToSite', siteA?, siteB?, gaA?, gaB? }
        efsGaDraftWall: null, // null | { points } wall drawn on unaligned GA before GA->Site align
        // Elevation PDF sheets (metadata only; rendered pixels live in efsElevationPdfById
        // and IndexedDB, same split as the GA plan). Elevations are named facade
        // regions on a sheet, each with its own 2-point scale and tagged areas.
        efsElevationSheets: [],
        efsElevationPdfById: {},
        efsElevations: [],
        efsActiveElevationSheetId: null,
        efsActiveDrawnElevationId: null,
        efsElevationDraw: null, // { mode: 'region'|'calibrate'|'protected'|'unprotected', elevationId?, step?, pointA? }
        // Per-region vertical band (issue #11), keyed by the drawn region
        // element's id: { base, top } in metres (default 0..elevation height).
        efsRegionConfig: {},
        // EFS report-image display options (canvas overlay visibility & line widths).
        efsShowScaleGrid: true,
        efsShowDistanceArrows: true,
        efsShowDistances: true,
        efsShowGridSquares: true,
        efsShowGridNumbers: true,
        efsShowBayLabels: true,
        efsWallLineWidth: 12,
        efsBoundaryLineWidth: 12,
        efsNeededBoundaryLineWidth: 12,
        efsArrowLineWidth: 1.5,
        efsRadiationFillOpacity: 0.3,
        efsScreenshotMode: false,
        efsExportConfig: {
            includeOverview: true,
            rotateHorizontal: true,
            paddingRatio: 0.15,
            fireResistance: '60/15 minutes',
            overviewText: '',
            elevations: {},
        },

        // Fire configuration
        fireHRR: 1000,              // kW
        fireDimension: 1.4,         // m (square fire side length)
        fireHeightAboveFloor: 0.5,  // m
        fireBase: 0.0,              // m
        fireType: "growing",        // "growing" or "steady_state"
        fireGrowthRate: "medium",   // "slow", "medium", "fast", "ultra_fast", "custom"
        fireCustomAlpha: null,      // kW/s², only used when fireGrowthRate is "custom"

        fireFloorZ: 0,
        fireFloorNumber: 0,
        showTimeEqPopup: false,
        numberOfStairs: 0,
        totalFloors: 8,
        stairRoofZ: 25,
        wallHeight: 3,
        topStoreyHeight: 20,

        // Common corridor mode
        commonCorridorMode: false,

        // Scenario settings (common corridor only)
        scenarioType: "MOE", // "MOE", "FSA", or "Both"
        simEndTime: 300,

        // Device settings
        includeSensors: true,
        corridorSensorHeights: [2.0], // above fire floor, all types (temp, pressure, vis, velocity)
        stairSensorHeights: [0.5, 1.0, 1.5, 2.0], // above fire floor, tree of sensors at each stair position
        fsaSensorHeights: [1.5], // above fire floor, FSA path sensors (2m/4m/15m from apt door)
        isSprinklered: true,

        // Door role assignment: { [doorId]: "apartment" | "stair" | "lobby" | "other" }
        doorRoles: {},
        highlightedDoorId: null,

        // Door leakage settings
        doorLeakagesEnabled: true,
        doorLeakageConfig: {}, // per-door: { [doorId]: { enabled: true, doorType: "single_smoke_sealed", bothSides: false } }

        // Door openings - defaults per scenario type
        doorOpenings: { ...defaultDoorTimings.MOE },

        // Landing role assignment: { [landingId]: "floor" | "half" }
        landingRoles: {},
        highlightedLandingId: null,
        // Which half of the floor landing goes up: "left"|"right"|"top"|"bottom"
        landingUpSide: null,
        // Stair step style: "overlapping" (full landing width shifted) | "individual" (single tread width)
        stairStyle: "individual",

        // Extract shaft settings
        extractConfig: {}, // per-extract: { [extractId]: { type, flowRate, tauV, shaftWidth, shaftDepth, activation, activationTime } }
        highlightedExtractId: null,

        // Inlet settings
        inletConfig: {}, // per-inlet: { [inletId]: { type, flowRate, tauV, openingHeight, openingBase } }
        highlightedInletId: null,

        // Zone assignment: { [elementId]: { type, name, slices, sensors, points } }
        // types: "corridor"|"lobby"|"fire_room"|"internal_corridor"|"other"
        zoneConfig: {},
        sliceZHeight: 2.0, // Z slice height above fire floor (m)

        // --- View tabs (2D draw / 3D model / FDS code) ---
        // Both the 3D view and the FDS-code view are derived from the FDS text
        // the backend returns (`fdsCode`), so they show ground truth — what FDS
        // will actually simulate — rather than a re-extrusion of the 2D elements.
        // `fdsGenSig` records the element signature at generation time so the
        // views can flag themselves stale once the drawing is edited further.
        viewMode: '2d',   // '2d' | '3d' | 'fds'
        fdsCode: '',      // last FDS text returned by the backend
        fdsGenSig: '',    // element signature captured when fdsCode was generated

        // Debug: decomposed rectangles for sensor visualization (pixel coords)
        debugRects: [], // flat array [x1,y1,x2,y2, ...] of rect corners in pixels

        // AOV settings
        aovMode: "always_open", // "always_open" | "timed" | "sprinkler"
        aovActivationTime: null, // seconds, used when aovMode is "timed"
        aovType: "hole", // "hole" (just a roof opening) | "shaft" (1.4m shaft 2m above roof)

        // Obstruction transparency settings (0 = opaque, 1 = fully transparent)
        obstructionTransparency: {
            stairWalls: 0.25,
            stairRoof: 0.25,
            fireFloorWalls: 0.0,
        },

        stairObject: [],
        mapStairObject: () => set((state) => ({
            stairObject: state.stairObject.map((stair, index) => {
                return {
                    ...defaultStairObject,
                    index: index
                }
            })
        })),
        // have local state and update object only when user clicks okay
        changeStairObject: (newStairObject) => set(() => ({
            stairObject: newStairObject
        })),
        
        addElement: (newEl) => set((state) => {
            if (!isElementAllowedForMode(state.currentMode, newEl)) return {}
            return commitElements(state, [...state.elements, newEl])
        }),

        // Undo/redo over committed elements. undo() steps back to the previous
        // snapshot (pushing the current onto the redo stack); redo() reverses it.
        // Both are no-ops at the ends of the stacks.
        undo: () => set((state) => {
            if (state.elementsHistory.length === 0) return {}
            const prev = state.elementsHistory[state.elementsHistory.length - 1]
            return {
                ...writeElements(state, prev),
                elementsHistory: state.elementsHistory.slice(0, -1),
                elementsFuture: [state.elements, ...state.elementsFuture].slice(0, HISTORY_LIMIT),
            }
        }),
        redo: () => set((state) => {
            if (state.elementsFuture.length === 0) return {}
            const next = state.elementsFuture[0]
            return {
                ...writeElements(state, next),
                elementsHistory: [...state.elementsHistory, state.elements].slice(-HISTORY_LIMIT),
                elementsFuture: state.elementsFuture.slice(1),
            }
        }),
        canUndo: () => get().elementsHistory.length > 0,
        canRedo: () => get().elementsFuture.length > 0,
        // Replace all sensorTree and fsaSensor elements with new ones
        setSensorTreeElements: (sensorPoints, fsaPoints = []) => set((state) => {
            const withoutSensors = state.elements.filter(el => el.comments !== 'sensorTree' && el.comments !== 'fsaSensor')
            const maxId = withoutSensors.length > 0
                ? Math.max(...withoutSensors.map(el => el.id))
                : -1
            const newSensors = sensorPoints.map((pt, i) => ({
                type: 'point',
                points: [pt],
                comments: 'sensorTree',
                id: maxId + 1 + i,
                ...(pt.zoneName ? { zoneName: pt.zoneName } : {}),
            }))
            const newFsa = fsaPoints.map((pt, i) => ({
                type: 'point',
                points: [pt],
                comments: 'fsaSensor',
                fsaDistance: pt.fsaDistance, // 2, 4, or 15 metres from apt door
                id: maxId + 1 + sensorPoints.length + i,
            }))
            return writeElements(state, [...withoutSensors, ...newSensors, ...newFsa])
        }),
        changeElement: (changedEl) => set((state) => commitElements(
            state,
            state.elements.map(element => element.id === changedEl.id ? changedEl : element)
        )),
        removeElement: (selected) => set((state) => commitElements(
            state,
            state.elements.filter((element) => !elementIsHighlighted(element, selected))
        )),
        // change tool to incoming
        // if tool not selection; set selection to null
        setTool: (newTool) => {
            set(() => {
                const keepColSel = newTool === 'selection' || newTool === 'efsColumn'
                if (newTool != 'selection')
                return {
                    tool: sanitizeToolForMode(get().currentMode, newTool),
                    comment: sanitizeCommentForMode(get().currentMode, get().comment),
                    selectedElement: null,
                    efsSelectedColumns: keepColSel ? get().efsSelectedColumns : null,
                }
                return {
                    tool: sanitizeToolForMode(get().currentMode, newTool),
                    comment: sanitizeCommentForMode(get().currentMode, get().comment),
                    efsSelectedColumns: keepColSel ? get().efsSelectedColumns : null,
                }
            }
            )
        },

        setSelectedElement: (newEl) => set(() => ({
            selectedElement: newEl
        })),
        // Switching modes checks out the new mode's geometry bucket into the
        // live `elements` array. The outgoing mode's bucket is already current
        // (writeElements keeps it in sync), so no stash step is needed.
        //
        // A project belongs to exactly one mode (projects.mode), so the open
        // project is DETACHED on every switch: otherwise shouldAutoSave() would
        // stay true in the new mode and its first edit would POST that mode's
        // payload onto the old mode's project. DB-backed modes land on their
        // own dashboard and re-attach by selecting a project.
        //
        // The PDF + scale (pdfData, pixelsPerMesh, canvasDimensions,
        // convertedPoints, originPixels) are global, not bucketed, and are
        // cleared too: a scratch mode (radiation/efs) starts from a fresh
        // upload + scale step, and a DB-backed mode re-hydrates them from the
        // project it opens. See persistenceModes.js.
        setCurrentMode: (newMode) => set((state) => {
            if (newMode === state.currentMode) return {}
            return {
                currentMode: newMode,
                elements: state.elementsByMode?.[newMode] ?? [],
                // Undo history is per editing context; don't let an undo reach
                // back across a mode switch into another mode's geometry.
                elementsHistory: [],
                elementsFuture: [],
                // EFS has no view switcher (ViewTabs hides itself there), so
                // land on the 2D canvas rather than a stranded 3D/FDS overlay.
                ...(newMode === 'efs' ? { viewMode: '2d' } : {}),
                projectId: null,
                floorId: null,
                projectName: null,
                saveStatus: null,
                pdfData: null,
                pdfIsGreyscale: false,
                pixelsPerMesh: 1,
                canvasDimensions: {},
                convertedPoints: [],
                originPixels: null,
                hasDoor: false,
                tool: 'scale',
                comment: newMode === 'efs' ? '' : state.comment,
                selectedElement: null,
            }
        }),
        setComment: (newComment) => set(() => ({
            comment: sanitizeCommentForMode(get().currentMode, newComment)
        })),
        setCanvasDimensions: (dimensions) => set(() => ({
            canvasDimensions: dimensions
        })),
        setPixelsPerMesh: (pxPerMesh) => set(() => ({
            pixelsPerMesh: pxPerMesh
        })),
        // Changing the column spacing re-lays the bays on uniform elevations, so clear
        // protected/required state only for elevations without custom columns.
        setEfsColumnSpacing: (v) => set((state) => {
            const nextProt = {}
            const nextReq = {}
            for (const [k, cols] of Object.entries(state.efsColumnsByElev || {})) {
                if (Array.isArray(cols)) {
                    if (state.efsProtectedByElev?.[k] !== undefined) nextProt[k] = state.efsProtectedByElev[k]
                    if (state.efsRequiredByElev?.[k] !== undefined) nextReq[k] = state.efsRequiredByElev[k]
                }
            }
            return { efsColumnSpacing: v, efsProtectedByElev: nextProt, efsRequiredByElev: nextReq }
        }),
        setEfsHeight: (v) => set(() => ({ efsHeight: v })),
        setEfsFireTempC: (v) => set(() => ({ efsFireTempC: v })),
        setEfsSprinklered: (enabled) => set((state) => {
            const next = Boolean(enabled)
            const temperature = Number(state.efsFireTempC)
            if (next === state.efsSprinklered || String(state.efsFireTempC).trim() === '' || !Number.isFinite(temperature) || temperature <= -273) return {}
            // Equivalent to ((T + 273)^4 / 2)^0.25 - 273; invert when off.
            // Keep full precision so repeated toggles do not accumulate rounding.
            return {
                efsSprinklered: next,
                efsFireTempC: (temperature + 273) * (next ? 2 ** -0.25 : 2 ** 0.25) - 273,
            }
        }),
        // (efsRegionConfig is keyed by element id, so it survives a spacing change;
        // regions re-snap to the new bays on the next assessment.)
        setEfsPopupOpen: (v) => set(() => ({ efsPopupOpen: v })),
        setEfsCalcDone: (v) => set(() => ({ efsCalcDone: v })),
        setEfsActiveElevation: (i) => set(() => ({
            efsActiveElevation: i,
            efsColumnMultiStart: null,
            efsColumnPickingStart: false,
            efsSelectedColumns: null,
        })),
        // Protected bays per elevation (issues #8/#10): the shared set the manual
        // table toggles and the auto-suggester read/write, keyed by face index.
        setEfsProtectedForElev: (i, bays) => set((state) => ({
            efsProtectedByElev: { ...state.efsProtectedByElev, [i]: [...bays].sort((a, b) => a - b) },
        })),
        toggleEfsProtectedForElev: (i, bay) => set((state) => {
            const cur = state.efsProtectedByElev[i] || []
            const next = cur.includes(bay)
                ? cur.filter((b) => b !== bay)
                : [...cur, bay].sort((a, b) => a - b)
            return { efsProtectedByElev: { ...state.efsProtectedByElev, [i]: next } }
        }),
        setEfsRequiredForElev: (i, arr) => set((state) => ({
            efsRequiredByElev: { ...state.efsRequiredByElev, [i]: arr },
        })),
        setEfsCornersFirst: (v) => set(() => ({ efsCornersFirst: v })),
        setEfsEndSpacingForElev: (i, patch) => set((state) => ({
            efsEndSpacingByElev: { ...state.efsEndSpacingByElev, [i]: { ...state.efsEndSpacingByElev[i], ...patch } },
        })),
        setEfsColumnsForElev: (i, stations, protectedRemapped = undefined) => set((state) => {
            const nextCols = { ...state.efsColumnsByElev, [i]: stations }
            const nextReq = { ...state.efsRequiredByElev }
            delete nextReq[i]
            const nextProt = protectedRemapped !== undefined
                ? { ...state.efsProtectedByElev, [i]: protectedRemapped }
                : state.efsProtectedByElev
            return {
                efsColumnsByElev: nextCols,
                efsRequiredByElev: nextReq,
                efsProtectedByElev: nextProt,
                efsSelectedColumns: null,
            }
        }),
        resetEfsColumnsForElev: (i) => set((state) => {
            const nextCols = { ...state.efsColumnsByElev }
            delete nextCols[i]
            const nextReq = { ...state.efsRequiredByElev }
            delete nextReq[i]
            const nextProt = { ...state.efsProtectedByElev }
            delete nextProt[i]
            return {
                efsColumnsByElev: nextCols,
                efsRequiredByElev: nextReq,
                efsProtectedByElev: nextProt,
                efsSelectedColumns: null,
            }
        }),
        setEfsSelectedColumns: (sel) => set(() => ({
            efsSelectedColumns: sel,
        })),
        setEfsActivePlan: (plan) => set(() => ({
            efsActivePlan: plan === 'ga' || plan === 'elevation' ? plan : 'site',
        })),
        setEfsGaPlan: (gaPlan) => set(() => ({
            efsGaPlan: gaPlan,
        })),
        setEfsGaFloorId: (id) => set(() => ({
            efsGaFloorId: id,
        })),
        setEfsGaAlignment: (alignment) => set(() => ({
            efsGaAlignment: alignment,
            efsGaAlignStep: null,
        })),
        setEfsGaAlignStep: (step) => set(() => ({
            efsGaAlignStep: step,
        })),
        setEfsGaDraftWall: (draft) => set(() => ({
            efsGaDraftWall: draft,
        })),
        clearEfsGaPlan: () => set(() => ({
            efsActivePlan: 'site',
            efsGaPlan: null,
            efsGaFloorId: null,
            efsGaAlignment: null,
            efsGaAlignStep: null,
            efsGaDraftWall: null,
        })),
        addEfsElevationSheet: (sheet) => set((state) => ({
            efsElevationSheets: [...(state.efsElevationSheets || []), {
                id: sheet.id,
                fileName: sheet.fileName,
                width: sheet.width,
                height: sheet.height,
                floorNumber: sheet.floorNumber,
                floorId: sheet.floorId ?? null,
            }],
            efsElevationPdfById: {
                ...(state.efsElevationPdfById || {}),
                [sheet.id]: { pdfData: sheet.pdfData, width: sheet.width, height: sheet.height },
            },
            efsActiveElevationSheetId: sheet.id,
            efsActivePlan: 'elevation',
            efsElevationDraw: { mode: 'region' },
        })),
        setEfsElevationSheetFloorId: (id, floorId) => set((state) => ({
            efsElevationSheets: (state.efsElevationSheets || []).map((sheet) => (
                sheet.id === id ? { ...sheet, floorId } : sheet
            )),
        })),
        setEfsElevationPdf: (id, pdf) => set((state) => ({
            efsElevationPdfById: { ...(state.efsElevationPdfById || {}), [id]: pdf },
        })),
        removeEfsElevationSheet: (id) => set((state) => {
            const nextPdf = { ...(state.efsElevationPdfById || {}) }
            delete nextPdf[id]
            const remaining = (state.efsElevationSheets || []).filter((sheet) => sheet.id !== id)
            const activeGone = state.efsActiveElevationSheetId === id
            return {
                efsElevationSheets: remaining,
                efsElevationPdfById: nextPdf,
                efsElevations: (state.efsElevations || []).filter((e) => e.sheetId !== id),
                efsActiveElevationSheetId: activeGone ? (remaining[0]?.id ?? null) : state.efsActiveElevationSheetId,
                efsActivePlan: activeGone && !remaining.length ? 'site' : state.efsActivePlan,
                efsElevationDraw: null,
            }
        }),
        setEfsActiveElevationSheet: (id) => set(() => ({
            efsActiveElevationSheetId: id,
            efsActivePlan: 'elevation',
        })),
        addEfsDrawnElevation: (elevation) => set((state) => {
            const mode = state.efsElevationDraw?.mode
            const keepDrawing = mode === 'region' || mode === 'protected' || mode === 'unprotected'
            return {
                efsElevations: [...(state.efsElevations || []), elevation],
                efsActiveDrawnElevationId: elevation.id,
                // Stay armed so the next drag adds another facade. Clearing the
                // tool here made every drag after the first one do nothing.
                efsElevationDraw: keepDrawing
                    ? { mode, elevationId: mode === 'region' ? undefined : state.efsElevationDraw.elevationId }
                    : null,
            }
        }),
        updateEfsDrawnElevation: (id, patch) => set((state) => ({
            efsElevations: (state.efsElevations || []).map((e) => (e.id === id ? { ...e, ...patch } : e)),
        })),
        removeEfsDrawnElevation: (id) => set((state) => ({
            efsElevations: (state.efsElevations || []).filter((e) => e.id !== id),
            efsActiveDrawnElevationId: state.efsActiveDrawnElevationId === id ? null : state.efsActiveDrawnElevationId,
        })),
        addEfsElevationArea: (elevationId, area) => set((state) => ({
            efsElevations: (state.efsElevations || []).map((e) => (
                e.id === elevationId ? { ...e, areas: [...(e.areas || []), area] } : e
            )),
        })),
        setEfsActiveDrawnElevation: (id) => set(() => ({ efsActiveDrawnElevationId: id })),
        setEfsElevationDraw: (draw) => set(() => ({ efsElevationDraw: draw })),
        setEfsColumnSubMode: (mode) => set(() => ({
            efsColumnSubMode: mode === 'multi' ? 'multi' : 'single',
        })),
        setEfsColumnMultiSpacing: (v) => set(() => ({
            efsColumnMultiSpacing: v,
            efsColumnMultiCount: null,
        })),
        setEfsColumnMultiCount: (v) => set(() => ({
            efsColumnMultiCount: v == null ? null : Math.max(1, Math.floor(Number(v))),
        })),
        setEfsColumnMultiStart: (start) => set(() => ({
            efsColumnMultiStart: start,
            efsColumnMultiCount: null,
            efsColumnPickingStart: false,
        })),
        setEfsColumnPickingStart: (v) => set(() => ({
            efsColumnPickingStart: Boolean(v),
        })),
        setEfsRegionBand: (id, band) => set((state) => ({
            efsRegionConfig: { ...state.efsRegionConfig, [id]: { ...state.efsRegionConfig[id], ...band } },
        })),

        setEfsShowScaleGrid: (v) => set(() => ({ efsShowScaleGrid: Boolean(v) })),
        setEfsShowDistanceArrows: (v) => set(() => ({ efsShowDistanceArrows: Boolean(v) })),
        setEfsShowDistances: (v) => set(() => ({ efsShowDistances: Boolean(v) })),
        setEfsShowGridSquares: (v) => set(() => ({ efsShowGridSquares: Boolean(v) })),
        setEfsShowGridNumbers: (v) => set(() => ({ efsShowGridNumbers: Boolean(v) })),
        setEfsShowBayLabels: (v) => set(() => ({ efsShowBayLabels: Boolean(v) })),
        setEfsWallLineWidth: (v) => set(() => {
            const n = Number(v)
            return { efsWallLineWidth: Number.isFinite(n) && n >= 0.5 ? n : 12 }
        }),
        setEfsBoundaryLineWidth: (v) => set(() => {
            const n = Number(v)
            return { efsBoundaryLineWidth: Number.isFinite(n) && n >= 0.5 ? n : 12 }
        }),
        setEfsNeededBoundaryLineWidth: (v) => set(() => {
            const n = Number(v)
            return { efsNeededBoundaryLineWidth: Number.isFinite(n) && n >= 0.5 ? n : 12 }
        }),
        setEfsArrowLineWidth: (v) => set(() => {
            const n = Number(v)
            return { efsArrowLineWidth: Number.isFinite(n) && n >= 0.5 ? n : 1.5 }
        }),
        setEfsRadiationFillOpacity: (v) => set(() => {
            const n = Number(v)
            return { efsRadiationFillOpacity: Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.3 }
        }),
        setEfsScreenshotMode: (v) => set(() => ({ efsScreenshotMode: Boolean(v) })),
        setEfsExportConfig: (updater) => set((state) => {
            const current = state.efsExportConfig || {
                includeOverview: true,
                rotateHorizontal: true,
                paddingRatio: 0.15,
                fireResistance: '60/15 minutes',
                overviewText: '',
                elevations: {},
            }
            const next = typeof updater === 'function' ? updater(current) : { ...current, ...updater }
            return { efsExportConfig: next }
        }),

        setConvertedPoints: () => set((state) => {
            let tempOrigin = findOriginPixels(state.elements, state.canvasDimensions.height)
            console.log("tempOrigin: ", tempOrigin)
            return{
                originPixels: tempOrigin,
                convertedPoints: returnFinalCoordinates(state.pixelsPerMesh * 10 , state.elements, tempOrigin, state.canvasDimensions.height)
            }
        }),
        mockConvertedPoints: (mockedConvertedPoints) => set(() => ({
                convertedPoints: mockedConvertedPoints
        })),

        setHasDoor: (newBool) => set(() => ({
            hasDoor: newBool
        })),

        setPdfData: (newPdfData) => set(() => ({
            pdfData: newPdfData
        })),
        toggleIsPdfGreyscale: (newBool) => set(() => ({
            pdfIsGreyscale: newBool
        })),
        setPdfCanvasRef: (newRef) => set(() => ({
            pdfCanvasRef: newRef
        })),
        setThumbnail: (dataUrl) => set(() => ({
            thumbnail: dataUrl
        })),
        // Replace (not merge): the popup owns the full inputs object, and the
        // per-wall arrays must never be left half-updated from a previous draw.
        setTimeEqInputs: (inputs) => set(() => ({ timeEqInputs: inputs || {} })),
        setTimeEqResult: (result) => set(() => ({ timeEqResult: result ?? null })),
        setMacsBatch: (batch) => set(() => ({ macsBatch: batch ?? null })),
        setHandoffId: (id) => set(() => ({ handoffId: id ?? null })),
        setMacsRuns: (runs) => set(() => ({ macsRuns: Array.isArray(runs) ? runs : [] })),
        setMacsNotice: (notice) => set(() => ({ macsNotice: notice ?? null })),
        setTotalHeatFlux: (newVal) => set(() => ({
            totalHeatFlux: newVal
        })),
        setHeatEndpoint: (newVal) => set(() => ({
            heatEndpoint: newVal
        })),

        // Fire configuration setters
        setFireHRR: (newVal) => set(() => ({ fireHRR: newVal })),
        setFireDimension: (newVal) => set(() => ({ fireDimension: newVal })),
        setFireHeightAboveFloor: (newVal) => set(() => ({ fireHeightAboveFloor: newVal })),
        setFireBase: (newVal) => set(() => ({ fireBase: newVal })),
        setFireType: (newVal) => set(() => ({ fireType: newVal })),
        setFireGrowthRate: (newVal) => set(() => ({ fireGrowthRate: newVal })),
        setFireCustomAlpha: (newVal) => set(() => ({ fireCustomAlpha: newVal })),

        setShowTimeEqPopup: (newBool) => set(() => ({
            showTimeEqPopup: newBool
        })),
        setFireFloorZ: (newVal) => set(() => ({
            fireFloorZ: newVal
        })),
        // setFireFloorZ: (newVal) => set(() => ({
        //     fireFloorZ: newVal
        // })),
        setFireFloorNumber: (newVal) => set(() => ({
            fireFloorNumber: newVal
        })),
        setTotalFloors: (newVal) => set(() => ({
            totalFloors: newVal
        })),
        setWallHeight: (newVal) => set(() => ({
            wallHeight: newVal
        })),
        setStairRoofZ: (newVal) => set(() => ({
            stairRoofZ: newVal
        })),
        setTopStoreyHeight: (newVal) => set(() => ({
            topStoreyHeight: newVal
        })),

        setAovMode: (newVal) => set(() => ({
            aovMode: newVal,
            // Clear activation time when switching away from timed
            ...(newVal !== "timed" ? { aovActivationTime: null } : {}),
        })),
        setAovActivationTime: (newVal) => set(() => ({
            aovActivationTime: newVal
        })),
        setAovType: (newVal) => set(() => ({
            aovType: newVal
        })),

        setCommonCorridorMode: (newVal) => set(() => ({
            commonCorridorMode: newVal,
            // Reset scenario defaults when toggling on
            ...(newVal ? {
                scenarioType: "MOE",
                doorOpenings: { ...defaultDoorTimings.MOE },
                simEndTime: 300,
            } : {
                scenarioType: null,
                doorOpenings: {},
            }),
        })),

        // Scenario setters (common corridor only)
        setScenarioType: (newVal) => set(() => ({
            scenarioType: newVal,
            doorOpenings: { ...defaultDoorTimings[newVal] },
            simEndTime: newVal === "Both" ? 1800 : 300,
        })),
        setSimEndTime: (newVal) => set(() => ({
            simEndTime: newVal
        })),

        // Device setters
        setIncludeSensors: (newVal) => set(() => ({
            includeSensors: newVal
        })),
        setCorridorSensorHeights: (newVal) => set(() => ({
            corridorSensorHeights: newVal
        })),
        setStairSensorHeights: (newVal) => set(() => ({
            stairSensorHeights: newVal
        })),
        setFsaSensorHeights: (newVal) => set(() => ({
            fsaSensorHeights: newVal
        })),
        setIsSprinklered: (newVal) => set(() => ({
            isSprinklered: newVal
        })),

        // Door role setters
        setDoorRoles: (newVal) => set(() => ({
            doorRoles: newVal
        })),
        setHighlightedDoorId: (newVal) => set(() => ({
            highlightedDoorId: newVal
        })),

        // Door leakage setters
        setDoorLeakagesEnabled: (newVal) => set(() => ({
            doorLeakagesEnabled: newVal
        })),
        setDoorLeakageConfig: (newVal) => set(() => ({
            doorLeakageConfig: newVal
        })),

        // Door openings setter
        setDoorOpenings: (newVal) => set(() => ({
            doorOpenings: newVal
        })),

        // Extract shaft setters
        setExtractConfig: (newVal) => set(() => ({
            extractConfig: newVal
        })),
        setHighlightedExtractId: (newVal) => set(() => ({
            highlightedExtractId: newVal
        })),

        // Inlet setters
        setInletConfig: (newVal) => set(() => ({ inletConfig: newVal })),
        setHighlightedInletId: (newVal) => set(() => ({ highlightedInletId: newVal })),

        // Zone setters
        setZoneConfig: (newVal) => set(() => ({ zoneConfig: newVal })),
        setSliceZHeight: (newVal) => set(() => ({ sliceZHeight: newVal })),

        // Landing role setters
        setLandingRoles: (newVal) => set(() => ({ landingRoles: newVal })),
        setHighlightedLandingId: (newVal) => set(() => ({ highlightedLandingId: newVal })),
        setLandingUpSide: (newVal) => set(() => ({ landingUpSide: newVal })),
        setStairStyle: (newVal) => set(() => ({ stairStyle: newVal })),

        // Obstruction transparency setter
        setObstructionTransparency: (newVal) => set(() => ({ obstructionTransparency: newVal })),
        setDebugRects: (newVal) => set(() => ({ debugRects: newVal })),

        // --- View tabs + captured FDS text ---
        setViewMode: (newVal) => set(() => ({ viewMode: newVal })),
        // Store the FDS text the backend returned, tagging it with the current
        // element signature so the 3D/FDS views know when they've gone stale.
        captureFds: (text) => set((state) => ({
            fdsCode: typeof text === 'string' ? text : '',
            fdsGenSig: fdsElementSignature(state.elements),
        })),
        // True once fdsCode exists and the drawing has changed since it was made.
        isFdsStale: () => {
            const s = get()
            return Boolean(s.fdsCode) && fdsElementSignature(s.elements) !== s.fdsGenSig
        },

        // Project persistence setters
        setProjectId: (newVal) => set(() => ({ projectId: newVal })),
        setFloorId: (newVal) => set(() => ({ floorId: newVal })),
        setProjectName: (newVal) => set(() => ({ projectName: newVal })),
        setSaveStatus: (newVal) => set(() => ({ saveStatus: newVal })),

        // Auto-save only fires for DB-backed modes (see persistenceModes.js).
        // Otherwise scratch geometry from a non-DB mode (radiation/timeEq) could
        // overwrite the loaded project. Registry-driven so new modes opt in by
        // flipping a flag, not by editing this check.
        shouldAutoSave: () => {
            const s = get()
            return Boolean(s.projectId) && isDbBacked(s.currentMode)
        },

        // Build the bulk-save payload via the active mode's registry handler.
        // Returns null for modes that aren't DB-backed (no handler).
        buildSavePayload: () => {
            const s = get()
            const handler = MODE_PERSISTENCE[s.currentMode]
            return handler?.buildPayload ? handler.buildPayload(s) : null
        },

        // Hydrate the store from a loaded project + floor detail via the active
        // mode's registry handler. No-op for modes that aren't DB-backed.
        hydrateFromServer: (project, floorDetail) => {
            const handler = MODE_PERSISTENCE[get().currentMode]
            if (!handler?.hydrate) return
            set((state) => handler.hydrate(project, floorDetail, state))
        },

        // Reset all persisted state for a new project
        resetProject: () => {
            localStorage.removeItem('upload-canvas-fds')
            clearPdfFromIndexedDB()
            const previous = get()
            for (const sheet of previous.efsElevationSheets || []) {
                clearElevationPdfFromIndexedDB(sheet.id, previous.projectId)
            }
            set(() => ({
                projectId: null,
                floorId: null,
                projectName: null,
                saveStatus: null,
                timeEqInputs: {},
                timeEqResult: null,
        macsBatch: null,
                handoffId: null,
                macsRuns: [],
                macsNotice: null,
                elements: [],
                elementsByMode: { fdsGen: [], radiation: [], timeEq: [], efs: [] },
                viewMode: '2d',
                fdsCode: '',
                fdsGenSig: '',
                tool: "scale",
                selectedElement: null,
                comment: "",
                canvasDimensions: {},
                pixelsPerMesh: 1,
                originPixels: null,
                convertedPoints: [],
                hasDoor: false,
                efsActiveElevation: 0,
                efsProtectedByElev: {},
                efsRequiredByElev: {},
                efsEndSpacingByElev: {},
                efsColumnsByElev: {},
                efsSelectedColumns: null,
                efsActivePlan: 'site',
                efsGaPlan: null,
                efsGaFloorId: null,
                efsGaAlignment: null,
                efsGaAlignStep: null,
                efsGaDraftWall: null,
                efsElevationSheets: [],
                efsElevationPdfById: {},
                efsElevations: [],
                efsActiveElevationSheetId: null,
                efsActiveDrawnElevationId: null,
                efsElevationDraw: null,
                efsRegionConfig: {},
        // EFS report-image display options (canvas overlay visibility & line widths).
        efsShowScaleGrid: true,
        efsShowDistanceArrows: true,
        efsShowDistances: true,
        efsShowGridSquares: true,
        efsShowGridNumbers: true,
        efsShowBayLabels: true,
        efsWallLineWidth: 12,
        efsBoundaryLineWidth: 12,
        efsNeededBoundaryLineWidth: 12,
        efsArrowLineWidth: 1.5,
        efsRadiationFillOpacity: 0.3,
        efsScreenshotMode: false,
        efsExportConfig: {
            includeOverview: true,
            rotateHorizontal: true,
            paddingRatio: 0.15,
            fireResistance: '60/15 minutes',
            overviewText: '',
            elevations: {},
        },
                efsCalcDone: false,
                pdfData: null,
                pdfIsGreyscale: false,
                totalHeatFlux: 476,
                heatEndpoint: 1.3333,
                fireHRR: 1000,
                fireDimension: 1.4,
                fireHeightAboveFloor: 0.5,
                fireBase: 0.0,
                fireType: "growing",
                fireGrowthRate: "medium",
                fireCustomAlpha: null,
                fireFloorZ: 0,
                fireFloorNumber: 0,
                numberOfStairs: 0,
                totalFloors: 8,
                stairRoofZ: 25,
                wallHeight: 3,
                topStoreyHeight: 20,
                commonCorridorMode: false,
                scenarioType: "MOE",
                simEndTime: 300,
                includeSensors: true,
                corridorSensorHeights: [2.0],
                stairSensorHeights: [0.5, 1.0, 1.5, 2.0],
                fsaSensorHeights: [1.5],
                isSprinklered: true,
                doorRoles: {},
                highlightedDoorId: null,
                doorLeakagesEnabled: true,
                doorLeakageConfig: {},
                doorOpenings: { ...defaultDoorTimings.MOE },
                landingRoles: {},
                highlightedLandingId: null,
                landingUpSide: null,
                stairStyle: "individual",
                extractConfig: {},
                highlightedExtractId: null,
                inletConfig: {},
                highlightedInletId: null,
                zoneConfig: {},
                sliceZHeight: 2.0,
                aovMode: "always_open",
                aovActivationTime: null,
                aovType: "hole",
                obstructionTransparency: { stairWalls: 0.25, stairRoof: 0.25, fireFloorWalls: 0.0 },
                stairObject: [],
            }))
        },
}
}, {
    name: 'upload-canvas-fds',
    version: PERSIST_VERSION,
    migrate: migratePersistedState,
    merge: mergePersistedState,
    // Registry-driven: non-DB modes leave nothing behind to restore on reload.
    partialize: partializeState,
}))

// Dev/test only: expose the store so Playwright e2e can read/seed state.
// Never attached in production builds.
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
    window.__useStore = useStore
}

export { defaultDoorTimings }
export default useStore
