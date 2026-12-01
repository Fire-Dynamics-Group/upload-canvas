import { describe, it, expect } from 'vitest'
import {
    suggestCompassLabel,
    shouldRotateHorizontal,
    computeElevationCropBox,
    computeSitePlanCropBox,
    sanitizeFilename,
    draftElevationNarrative,
} from '../utils/efsExport'
import { buildEfsPayload, hydrateEfsState, efsAutosaveSnapshot } from '../store/efsPersistence'

describe('efsExport helpers', () => {
    const building = [
        { x: 200, y: 200 },
        { x: 600, y: 200 },
        { x: 600, y: 400 },
        { x: 200, y: 400 },
        { x: 200, y: 200 },
    ]

    it('suggests cardinal compass labels from face position relative to building centroid', () => {
        expect(suggestCompassLabel([{ x: 200, y: 200 }, { x: 600, y: 200 }], building)).toBe('North')
        expect(suggestCompassLabel([{ x: 600, y: 200 }, { x: 600, y: 400 }], building)).toBe('East')
        expect(suggestCompassLabel([{ x: 600, y: 400 }, { x: 200, y: 400 }], building)).toBe('South')
        expect(suggestCompassLabel([{ x: 200, y: 400 }, { x: 200, y: 200 }], building)).toBe('West')
    })

    it('detects vertical elevations that benefit from 90-degree horizontal rotation', () => {
        expect(shouldRotateHorizontal([{ x: 600, y: 200 }, { x: 600, y: 400 }])).toBe(true)
        expect(shouldRotateHorizontal([{ x: 200, y: 200 }, { x: 600, y: 200 }])).toBe(false)
    })

    it('computes a clamped crop box including the elevation and its facing boundary', () => {
        const boundary = [
            { x: 100, y: 120 },
            { x: 700, y: 120 },
            { x: 700, y: 500 },
            { x: 100, y: 500 },
            { x: 100, y: 120 },
        ]
        const crop = computeElevationCropBox({
            facePoints: [{ x: 200, y: 200 }, { x: 600, y: 200 }],
            boundaryPoints: boundary,
            buildingPoints: building,
            spacingPx: 100,
            canvasDimensions: { width: 1000, height: 800 },
            paddingRatio: 0.1,
        })

        expect(crop.x).toBeLessThanOrEqual(200)
        expect(crop.y).toBeLessThanOrEqual(120)
        expect(crop.x + crop.width).toBeGreaterThanOrEqual(600)
        expect(crop.y + crop.height).toBeGreaterThanOrEqual(200)
        // Should not include the far south boundary (y = 500)
        expect(crop.y + crop.height).toBeLessThan(350)
    })

    it('computes a site plan crop box framing both wall and boundary', () => {
        const crop = computeSitePlanCropBox({
            wallPoints: building,
            boundaryPoints: [{ x: 100, y: 100 }, { x: 700, y: 500 }],
            canvasDimensions: { width: 1000, height: 800 },
            paddingRatio: 0.05,
        })
        expect(crop.x).toBeLessThanOrEqual(100)
        expect(crop.y).toBeLessThanOrEqual(100)
        expect(crop.x + crop.width).toBeGreaterThanOrEqual(700)
        expect(crop.y + crop.height).toBeGreaterThanOrEqual(500)
    })

    it('sanitizes elevation names for ZIP filenames', () => {
        expect(sanitizeFilename('North-West (Office)')).toBe('North-West_Office')
        expect(sanitizeFilename('   ')).toBe('Elevation')
    })

    it('persists and hydrates efsExportConfig (checked elevations, custom labels, options)', () => {
        const exportCfg = {
            includeOverview: false,
            rotateHorizontal: false,
            paddingRatio: 0.25,
            elevations: {
                0: { checked: true, label: 'North-East (Warehouse)' },
                1: { checked: false, label: 'Office Return' },
            },
        }
        const payload = buildEfsPayload({
            projectName: 'EFS Export Test',
            canvasDimensions: { width: 1000, height: 800 },
            pixelsPerMesh: 1,
            originPixels: { x: 0, y: 0 },
            elements: [],
            efsExportConfig: exportCfg,
        })

        expect(payload.settings.efsSettings.efsExportConfig).toEqual(exportCfg)

        const hydrated = hydrateEfsState(
            { id: 42, name: 'EFS Export Test', settings: payload.settings },
            { id: 7, elements: [], canvas_dimensions: { width: 1000, height: 800 }, pixels_per_mesh: 1 },
            { currentMode: 'efs', elementsByMode: {} },
        )
        expect(hydrated.efsExportConfig).toEqual(exportCfg)

        const snap = efsAutosaveSnapshot({ elements: [], pixelsPerMesh: 1, canvasDimensions: {}, originPixels: null, efsExportConfig: exportCfg })
        expect(snap.efsExportConfig).toEqual(exportCfg)
    })

    it('drafts accurate BR 187 elevation narratives for unprotected and protected faces', () => {
        expect(draftElevationNarrative({ label: 'North-West', protectedBays: [], allPass: true, hasBoundary: true }))
            .toContain('100% unprotected')
        expect(draftElevationNarrative({ label: 'South-East', protectedBays: [4, 2], allPass: true, hasBoundary: true }))
            .toContain('bay(s) 2, 4')
    })
})
