import { serialiseElevation, serialiseElevationSheet } from '../utils/efsElevationPdf'

// Per-mode persistence handlers for efs — pure functions registered on the
// MODE_PERSISTENCE registry (see persistenceModes.js), mirroring timeEqPersistence.
//
// An External Fire Spread (EFS) project is a site plan / building outline drawn
// on one plan: the wall, boundary, and region polylines (floor 0 elements),
// the scale calibration (floor 0 canvas/scale fields), and the EFS inputs,
// per-elevation protection/end-spacing/region config, and report-display
// options (project settings.efsSettings). A GA plan is floor 1. Elevation PDF
// sheets are floors 2+, with facade regions, per-facade scales, and tagged
// areas stored in efsSettings (the PDF bytes stay in IndexedDB / S3, like GA).

export const EFS_SETTINGS_DEFAULTS = {
    efsColumnSpacing: 8,
    efsHeight: 18,
    efsFireTempC: 1040,
    efsSprinklered: false,
    efsCornersFirst: true,
    efsActiveElevation: 0,
    efsProtectedByElev: {},
    efsRequiredByElev: {},
    efsEndSpacingByElev: {},
    efsColumnsByElev: {},
    efsGaAlignment: null,
    efsElevationSheets: [],
    efsElevations: [],
    efsRegionConfig: {},
    efsCalcDone: false,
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
}

const toElementIn = (el, i) => ({
    element_index: el.id ?? i,
    type: el.type,
    points: el.points,
    comments: el.comments,
})

const fromElementOut = (el) => ({
    id: el.element_index,
    type: el.type,
    points: el.points,
    comments: el.comments,
})

const pickEfsSettings = (source) => {
    const out = {}
    for (const [key, fallback] of Object.entries(EFS_SETTINGS_DEFAULTS)) {
        out[key] = source?.[key] !== undefined ? source[key] : fallback
    }
    return out
}

// Build the bulk-save payload for the projects API from store state.
export function buildEfsPayload(s) {
    const floors = [
        {
            floor_number: 0,
            name: 'Site Plan',
            canvas_dimensions: s.canvasDimensions,
            pixels_per_mesh: s.pixelsPerMesh,
            origin_pixels: s.originPixels,
            settings: {},
            elements: (s.elements || []).map(toElementIn),
        },
    ]
    if (s.efsGaPlan || s.efsGaFloorId || s.efsGaAlignment) {
        floors.push({
            floor_number: 1,
            name: 'GA Plan',
            canvas_dimensions: s.efsGaPlan ? { width: s.efsGaPlan.width, height: s.efsGaPlan.height } : {},
            pixels_per_mesh: 1,
            origin_pixels: null,
            settings: {},
            elements: [],
        })
    }
    for (const sheet of s.efsElevationSheets || []) {
        const meta = serialiseElevationSheet(sheet)
        if (!meta || !(meta.floorNumber >= 2)) continue
        floors.push({
            floor_number: meta.floorNumber,
            name: `Elevation: ${meta.fileName}`,
            canvas_dimensions: { width: meta.width, height: meta.height },
            pixels_per_mesh: 1,
            origin_pixels: null,
            settings: { elevationSheetId: meta.id },
            elements: [],
        })
    }
    const efsSettings = pickEfsSettings(s)
    efsSettings.efsElevationSheets = (s.efsElevationSheets || []).map(serialiseElevationSheet).filter(Boolean)
    efsSettings.efsElevations = (s.efsElevations || []).map(serialiseElevation).filter(Boolean)
    return {
        name: s.projectName || 'Untitled Project',
        settings: {
            efsSettings,
            thumbnail: s.thumbnail ?? null,
        },
        floors,
    }
}

// Reconstruct the partial store state from a loaded project + floor detail.
// `state` is the current store state (for the per-mode geometry bucket spread).
export function hydrateEfsState(project, floorDetail, state) {
    const ps = project.settings || {}
    const loadedElements = (floorDetail.elements || []).map(fromElementOut)
    const gaFloor = (project.floors || []).find((f) => f.floor_number === 1 || f.name === 'GA Plan')
    const settings = pickEfsSettings(ps.efsSettings)
    settings.efsElevationSheets = (settings.efsElevationSheets || []).map((sheet) => ({
        ...serialiseElevationSheet(sheet),
        floorId: (project.floors || []).find((f) => f.floor_number === sheet.floorNumber)?.id ?? null,
    }))
    settings.efsElevations = (settings.efsElevations || []).map(serialiseElevation).filter(Boolean)
    return {
        projectId: project.id,
        projectName: project.name,
        floorId: floorDetail.id,
        efsGaFloorId: gaFloor?.id ?? null,
        ...settings,
        canvasDimensions: floorDetail.canvas_dimensions || {},
        pixelsPerMesh: floorDetail.pixels_per_mesh || 1,
        originPixels: floorDetail.origin_pixels || null,
        elements: loadedElements,
        elementsByMode: { ...state.elementsByMode, [state.currentMode]: loadedElements },
    }
}

// The subset of state whose change should arm the debounced autosave.
export function efsAutosaveSnapshot(s) {
    return {
        elements: s.elements,
        pixelsPerMesh: s.pixelsPerMesh,
        canvasDimensions: s.canvasDimensions,
        originPixels: s.originPixels,
        ...pickEfsSettings(s),
    }
}
