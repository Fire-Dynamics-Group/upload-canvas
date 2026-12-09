// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
    assignElevationFloorNumber,
    calibrateTwoPointScale,
    elevationAreaTotals,
    elevationToCalcInputs,
    elevationsOnSheet,
    linkBoundaryDistance,
    mapElevationsToCalc,
} from '../utils/efsElevationPdf'
import { assessElevationBays, celsiusToKelvin } from '../utils/efsViewFactor'
import { buildEfsPayload, hydrateEfsState } from '../store/efsPersistence'
import EfsWorkspaceTools from '../Components/EfsWorkspaceTools'
import useStore from '../store/useStore'

const northBox = { x: 40, y: 40, width: 300, height: 200 }
const eastBox = { x: 480, y: 40, width: 280, height: 200 }

function elevation(overrides) {
    return {
        id: 'north',
        sheetId: 'sheet-1',
        name: 'North',
        box: northBox,
        scale: null,
        linkedFaceIndex: null,
        boundaryDistance: null,
        areas: [],
        ...overrides,
    }
}

describe('elevation PDF scale, one calibration per elevation', () => {
    it('rejects a zero-length line or a non-positive distance', () => {
        expect(calibrateTwoPointScale({ x: 0, y: 0 }, { x: 1, y: 0 }, 10)).toBeNull()
        expect(calibrateTwoPointScale({ x: 0, y: 0 }, { x: 100, y: 0 }, 0)).toBeNull()
        expect(calibrateTwoPointScale({ x: 0, y: 0 }, { x: 100, y: 0 }, -5)).toBeNull()
    })

    it('keeps an independent px-per-metre scale for each elevation on the same sheet', () => {
        const northScale = calibrateTwoPointScale({ x: 40, y: 80 }, { x: 140, y: 80 }, 10)
        const eastScale = calibrateTwoPointScale({ x: 480, y: 80 }, { x: 730, y: 80 }, 10)
        expect(northScale.pxPerMetre).toBeCloseTo(10)
        expect(eastScale.pxPerMetre).toBeCloseTo(25)
        expect(northScale.metres).toBe(10)
        expect(eastScale.metres).toBe(10)

        const north = elevation({ scale: northScale })
        const east = elevation({
            id: 'east',
            name: 'East',
            box: eastBox,
            scale: eastScale,
        })
        expect(elevationAreaTotals(north).widthM).toBeCloseTo(30)
        expect(elevationAreaTotals(north).heightM).toBeCloseTo(20)
        expect(elevationAreaTotals(east).widthM).toBeCloseTo(11.2)
        expect(elevationAreaTotals(east).heightM).toBeCloseTo(8)
    })
})

describe('multiple elevations on one sheet', () => {
    it('returns every named region on the sheet and ignores other sheets', () => {
        const north = elevation()
        const east = elevation({ id: 'east', name: 'East', box: eastBox })
        const other = elevation({ id: 'south', name: 'South', sheetId: 'sheet-2' })
        const onSheet = elevationsOnSheet([north, east, other], 'sheet-1')
        expect(onSheet.map((e) => e.name)).toEqual(['North', 'East'])
    })

    it('assigns elevation PDF floors after the site plan (0) and GA plan (1)', () => {
        expect(assignElevationFloorNumber([])).toBe(2)
        expect(assignElevationFloorNumber([{ floorNumber: 2 }, { floorNumber: 4 }])).toBe(3)
    })
})

describe('protected and unprotected area totals', () => {
    const northScale = calibrateTwoPointScale({ x: 0, y: 0 }, { x: 100, y: 0 }, 10)

    it('treats the facade as unprotected until protected areas are drawn', () => {
        const totals = elevationAreaTotals(elevation({ scale: northScale }))
        expect(totals.facadeAreaM2).toBeCloseTo(600)
        expect(totals.protectedAreaM2).toBeCloseTo(0)
        expect(totals.unprotectedAreaM2).toBeCloseTo(600)
    })

    it('subtracts protected area from the facade and keeps elevations independent', () => {
        const north = elevation({
            scale: northScale,
            areas: [
                { id: 'p1', kind: 'protected', box: { x: 40, y: 40, width: 100, height: 200 } },
                { id: 'u1', kind: 'unprotected', box: { x: 200, y: 80, width: 40, height: 40 } },
            ],
        })
        const east = elevation({
            id: 'east',
            name: 'East',
            box: eastBox,
            scale: calibrateTwoPointScale({ x: 0, y: 0 }, { x: 250, y: 0 }, 10),
            areas: [],
        })
        const northTotals = elevationAreaTotals(north)
        const eastTotals = elevationAreaTotals(east)
        // 10 m × 20 m protected, clipped to the facade. Overlap is not double-counted.
        expect(northTotals.protectedAreaM2).toBeCloseTo(200)
        expect(northTotals.unprotectedAreaM2).toBeCloseTo(400)
        expect(northTotals.openingsAreaM2).toBeCloseTo(16)
        expect(eastTotals.protectedAreaM2).toBeCloseTo(0)
        expect(eastTotals.unprotectedAreaM2).toBeCloseTo(eastTotals.facadeAreaM2)
    })

    it('clips areas to the facade and unions overlapping protected rectangles', () => {
        const totals = elevationAreaTotals(elevation({
            scale: northScale,
            areas: [
                { id: 'p1', kind: 'protected', box: { x: 0, y: 0, width: 140, height: 400 } },
                { id: 'p2', kind: 'protected', box: { x: 90, y: 40, width: 100, height: 200 } },
            ],
        }))
        // Clipped union is x=40..190 (150 px) by the full 200 px facade height → 15 m × 20 m.
        expect(totals.protectedAreaM2).toBeCloseTo(300)
        expect(totals.unprotectedAreaM2).toBeCloseTo(300)
    })
})

describe('mapping an elevation sheet into EFS calc inputs', () => {
    const wall = [{ x: 0, y: 0 }, { x: 30, y: 0 }]
    const boundary = [{ x: 0, y: 5 }, { x: 30, y: 5 }]

    it('reuses the plan-face boundary distance and the view-factor region model', () => {
        expect(linkBoundaryDistance(1, wall, boundary)).toBeCloseTo(5)
        expect(linkBoundaryDistance(null, wall, boundary)).toBeNull()

        const scale = calibrateTwoPointScale({ x: 0, y: 0 }, { x: 100, y: 0 }, 10)
        const north = elevation({
            scale,
            linkedFaceIndex: 1,
            areas: [
                { id: 'p1', kind: 'protected', box: { x: 40, y: 40, width: 100, height: 200 } },
            ],
        })
        const inputs = elevationToCalcInputs(north, {
            boundaryDistance: linkBoundaryDistance(north.linkedFaceIndex, wall, boundary),
            hasSuppression: false,
            columnSpacing: 8,
        })

        expect(inputs.brePayload).toEqual({
            boundary_distance: 5,
            width: 30,
            height: 20,
            has_suppression: false,
        })
        expect(inputs.unprotectedAreaM2).toBeCloseTo(400)
        expect(inputs.protectedAreaM2).toBeCloseTo(200)
        expect(inputs.regions).toHaveLength(1)
        expect(inputs.regions[0].kind).toBe('protected')
        expect(inputs.regions[0].bays).toEqual([1, 2])
        expect(inputs.regions[0].base).toBeCloseTo(0)
        expect(inputs.regions[0].top).toBeCloseTo(20)

        const assessment = assessElevationBays({
            wallPoints: inputs.wallPoints,
            boundaryPoints: inputs.boundaryPoints,
            height: inputs.height,
            T: celsiusToKelvin(1040),
            spacing: 8,
            regions: inputs.regions,
        })
        expect(assessment.width).toBeCloseTo(30)
        expect(assessment.rows[0].status).toBe('protected')
        expect(assessment.rows[1].status).toBe('protected')
        expect(assessment.rows[2].status).toBe('normal')
        expect(assessment.governingRequiredBoundaryDistance).toBeGreaterThan(0)
    })

    it('maps every calibrated elevation and skips one that has no scale', () => {
        const scale = calibrateTwoPointScale({ x: 0, y: 0 }, { x: 200, y: 0 }, 20)
        const rows = mapElevationsToCalc([
            elevation({ scale, linkedFaceIndex: 1 }),
            elevation({ id: 'east', name: 'East', box: eastBox, scale: null }),
        ], {
            wallPoints: wall,
            boundaryPoints: boundary,
            hasSuppression: true,
            columnSpacing: 8,
        })
        expect(rows).toHaveLength(1)
        expect(rows[0].name).toBe('North')
        expect(rows[0].brePayload.has_suppression).toBe(true)
        expect(rows[0].brePayload.boundary_distance).toBeCloseTo(5)
    })
})

describe('elevation PDF persistence follows the GA floor pattern', () => {
    it('persists sheet metadata and elevations, and hydrates the server floor id', () => {
        const scale = calibrateTwoPointScale({ x: 0, y: 0 }, { x: 100, y: 0 }, 10)
        const payload = buildEfsPayload({
            projectName: 'Elevations',
            elements: [],
            canvasDimensions: { width: 1000, height: 800 },
            pixelsPerMesh: 1,
            efsElevationSheets: [{
                id: 'sheet-1',
                fileName: 'elevations.pdf',
                width: 900,
                height: 500,
                floorNumber: 2,
                pdfData: { coloured: { data: [1, 2, 3] } },
            }],
            efsElevations: [elevation({ scale, linkedFaceIndex: 1 })],
        })
        expect(payload.floors.map((f) => f.floor_number)).toEqual([0, 2])
        expect(payload.floors[1]).toMatchObject({
            floor_number: 2,
            name: 'Elevation: elevations.pdf',
            canvas_dimensions: { width: 900, height: 500 },
        })
        expect(payload.settings.efsSettings.efsElevations[0].name).toBe('North')
        expect(payload.settings.efsSettings.efsElevations[0].scale.pxPerMetre).toBeCloseTo(10)
        expect(JSON.stringify(payload)).not.toContain('pdfData')

        const hydrated = hydrateEfsState(
            {
                id: 'proj',
                name: payload.name,
                settings: payload.settings,
                floors: [
                    { id: 'floor-site', floor_number: 0 },
                    { id: 'floor-elev', floor_number: 2, name: 'Elevation: elevations.pdf' },
                ],
            },
            { id: 'floor-site', elements: [], canvas_dimensions: {}, pixels_per_mesh: 1 },
            { currentMode: 'efs', elementsByMode: { efs: [] } },
        )
        expect(hydrated.efsElevationSheets[0]).toMatchObject({
            id: 'sheet-1',
            floorNumber: 2,
            floorId: 'floor-elev',
        })
        expect(hydrated.efsElevations[0].linkedFaceIndex).toBe(1)
        expect(hydrated.efsElevations[0].box).toEqual(northBox)
    })
})

describe('elevation PDF panel', () => {
    beforeEach(() => {
        const scale = calibrateTwoPointScale({ x: 0, y: 0 }, { x: 100, y: 0 }, 10)
        useStore.setState({
            currentMode: 'efs',
            tool: 'selection',
            comment: '',
            efsActivePlan: 'elevation',
            efsActiveElevationSheetId: 'sheet-1',
            efsElevationSheets: [{ id: 'sheet-1', fileName: 'elevations.pdf', width: 900, height: 500, floorNumber: 2 }],
            efsElevations: [
                elevation({
                    scale,
                    linkedFaceIndex: 1,
                    areas: [{ id: 'p1', kind: 'protected', box: { x: 40, y: 40, width: 100, height: 200 } }],
                }),
                elevation({ id: 'east', name: 'East', box: eastBox, scale }),
            ],
            efsElevationDraw: null,
            canvasDimensions: { width: 1000, height: 800 },
            // 10 px/m. Wall along y=100 is 30 m; boundary 50 px above it is 5 m away.
            elements: [
                { id: 1, type: 'polyline', comments: 'efsWall', points: [{ x: 0, y: 100 }, { x: 300, y: 100 }] },
                { id: 2, type: 'polyline', comments: 'efsBoundary', points: [{ x: 0, y: 50 }, { x: 300, y: 50 }] },
            ],
            pixelsPerMesh: 1,
            efsColumnSpacing: 8,
            efsFireTempC: 1040,
            efsHeight: 18,
        })
    })

    it('shows both elevations on the sheet and their calc readouts', () => {
        render(<EfsWorkspaceTools onChangeMode={() => {}} />)
        expect(screen.getByDisplayValue('North')).toBeTruthy()
        expect(screen.getByDisplayValue('East')).toBeTruthy()
        expect(screen.getByTestId('elevation-calc-North').textContent).toMatch(/Unprotected 400\.0 m²/)
        expect(screen.getByTestId('elevation-calc-North').textContent).toMatch(/Protected 200\.0 m²/)
        expect(screen.getByTestId('elevation-calc-North').textContent).toMatch(/boundary 5\.0 m/)
        expect(screen.getByTestId('elevation-calc-East').textContent).toMatch(/Protected 0\.0 m²/)
        expect(screen.getByTestId('elevation-calc-North').textContent).toMatch(/required boundary/)
    })
})

afterEach(() => {
    useStore.setState({
        efsElevations: [],
        efsElevationSheets: [],
        efsElevationPdfById: {},
        efsActivePlan: 'site',
        efsActiveElevationSheetId: null,
        efsElevationDraw: null,
    })
})
