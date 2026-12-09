// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import {
    assignElevationFloorNumber,
    calibrateTwoPointScale,
    elevationAreaTotals,
    elevationToCalcInputs,
    elevationsOnSheet,
    linkBoundaryDistance,
    mapElevationsToCalc,
} from '../utils/efsElevationPdf'
import { assessElevationBays, buildEmitter, celsiusToKelvin, splitIntoElevations } from '../utils/efsViewFactor'
import { buildEfsPayload, hydrateEfsState } from '../store/efsPersistence'
import EfsWorkspaceTools from '../Components/EfsWorkspaceTools'
import EfsElevationOverlay from '../Components/EfsElevationOverlay'
import * as renderPdf from '../utils/renderPdfToImageData'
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

        // The protected strip is the left 10 m of the 30 m facade, full height.
        // BRE 135 is posted as that unprotected remainder, not the whole facade.
        expect(inputs.brePayloads).toHaveLength(1)
        expect(inputs.brePayloads[0].boundary_distance).toBeCloseTo(5)
        expect(inputs.brePayloads[0].width).toBeCloseTo(20)
        expect(inputs.brePayloads[0].height).toBeCloseTo(20)
        expect(inputs.brePayloads[0].has_suppression).toBe(false)
        expect(inputs.brePayloads[0].start).toBeCloseTo(10)
        expect(inputs.brePayloads[0].end).toBeCloseTo(30)
        expect(inputs.unprotectedAreaM2).toBeCloseTo(400)
        expect(inputs.protectedAreaM2).toBeCloseTo(200)
        expect(inputs.regions).toHaveLength(1)
        expect(inputs.regions[0].kind).toBe('protected')
        expect(inputs.regions[0].bays).toEqual([1, 2])
        expect(inputs.regions[0].start).toBeCloseTo(0)
        expect(inputs.regions[0].end).toBeCloseTo(10)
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
        // Bay 1 (0–8 m) is fully inside the protected strip. Bay 2 (8–16 m) is
        // only protected from 8–10 m; the rest of the bay still radiates.
        expect(assessment.rows[0].status).toBe('protected')
        expect(assessment.rows[1].status).toBe('partially-protected')
        expect(assessment.rows[2].status).toBe('normal')
        const { pieces } = buildEmitter({
            width: 30,
            spacing: 8,
            height: 20,
            regions: inputs.regions,
        })
        expect(pieces.some((p) => p.a < 12 && p.b > 12 && p.vt > p.vb)).toBe(true)
        expect(pieces.some((p) => p.a < 5 && p.b > 5)).toBe(false)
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
        expect(rows[0].brePayloads[0].has_suppression).toBe(true)
        expect(rows[0].brePayloads[0].boundary_distance).toBeCloseTo(5)
    })
})

describe('linked plan geometry, exact spans, and orientation', () => {
    const ppm = calibrateTwoPointScale({ x: 0, y: 0 }, { x: 100, y: 0 }, 10)
    const ccw = [
        { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }, { x: 0, y: 0 },
    ]
    const cw = [
        { x: 0, y: 0 }, { x: 0, y: 20 }, { x: 40, y: 20 }, { x: 40, y: 0 }, { x: 0, y: 0 },
    ]
    // East side slants out, so a linked east face does not have one constant distance.
    const boundary = [
        { x: -6, y: -4 }, { x: 46, y: -4 }, { x: 54, y: 24 }, { x: -6, y: 24 }, { x: -6, y: -4 },
    ]

    function drawn(box, areas, extra) {
        return elevation({
            box,
            scale: ppm,
            areas,
            boundaryDistance: null,
            ...extra,
        })
    }

    it('keeps a straight synthetic wall only when the facade is not linked', () => {
        const inputs = elevationToCalcInputs(drawn(
            { x: 0, y: 0, width: 300, height: 200 },
            [],
            { boundaryDistance: 6 },
        ), { columnSpacing: 8 })
        expect(inputs.usesPlanGeometry).toBe(false)
        expect(inputs.wallPoints).toEqual([{ x: 0, y: 0 }, { x: 30, y: 0 }])
        expect(inputs.boundaryPoints).toEqual([{ x: 0, y: 6 }, { x: 30, y: 6 }])
        expect(inputs.buildingPoints).toBeNull()
    })

    it('uses the linked face polyline, the real boundary, the building outline, and that face\'s column stations', () => {
        // East face of the clockwise-opposite (CCW) block is index 2, 20 m long.
        const face = splitIntoElevations(ccw)[1]
        expect(face.index).toBe(2)
        const inputs = elevationToCalcInputs(drawn(
            { x: 0, y: 0, width: 200, height: 180 },
            [{ id: 'p', kind: 'protected', box: { x: 0, y: 0, width: 40, height: 180 } }],
            { linkedFaceIndex: 2 },
        ), {
            wallPoints: ccw,
            boundaryPoints: boundary,
            columnSpacing: 8,
            columnsByElev: { 1: [6] },
            endSpacingByElev: { 1: { firstEnabled: true, firstSpacing: 3, lastEnabled: false } },
        })
        expect(inputs.usesPlanGeometry).toBe(true)
        expect(inputs.wallPoints).toEqual(face.points)
        expect(inputs.boundaryPoints).toEqual(boundary)
        expect(inputs.buildingPoints).toEqual(ccw)
        expect(inputs.customStations).toEqual([6])
        expect(inputs.firstSpacing).toBe(3)
        expect(inputs.regions[0].start).toBeCloseTo(0)
        expect(inputs.regions[0].end).toBeCloseTo(4)
        const assessment = assessElevationBays({
            wallPoints: inputs.wallPoints,
            boundaryPoints: inputs.boundaryPoints,
            buildingPoints: inputs.buildingPoints,
            height: inputs.height,
            T: celsiusToKelvin(1040),
            spacing: 8,
            regions: inputs.regions,
            customStations: inputs.customStations,
            firstSpacing: inputs.firstSpacing,
        })
        // Stations [0, 6, 20], not the default 8 m grid (which would be three bays).
        expect(assessment.nBays).toBe(2)
        expect(assessment.rows[0].actualBoundaryDistance).not.toBeCloseTo(
            assessment.rows[assessment.rows.length - 1].actualBoundaryDistance,
            0,
        )
    })

    it('mirrors a protected area when the linked polyline runs opposite the outside view', () => {
        const south = splitIntoElevations(cw).find((face) => face.points[0].y === 0 && face.points[1].y === 0)
        expect(south.points[0].x).toBeCloseTo(40)
        const inputs = elevationToCalcInputs(drawn(
            { x: 0, y: 0, width: 400, height: 180 },
            [{ id: 'p', kind: 'protected', box: { x: 0, y: 0, width: 50, height: 180 } }],
            { linkedFaceIndex: south.index },
        ), {
            wallPoints: cw,
            boundaryPoints: boundary,
            columnSpacing: 8,
        })
        expect(inputs.flip).toBe(true)
        // Left 5 m of the drawing is the viewer's left, the west end of this reversed face.
        expect(inputs.regions[0].start).toBeCloseTo(35)
        expect(inputs.regions[0].end).toBeCloseTo(40)
    })

    it('lets the per-facade flip toggle override the detected direction', () => {
        const south = splitIntoElevations(cw).find((face) => face.points[0].y === 0 && face.points[1].y === 0)
        const held = elevationToCalcInputs(drawn(
            { x: 0, y: 0, width: 400, height: 180 },
            [{ id: 'p', kind: 'protected', box: { x: 0, y: 0, width: 50, height: 180 } }],
            { linkedFaceIndex: south.index, flip: false },
        ), { wallPoints: cw, boundaryPoints: boundary, columnSpacing: 8 })
        expect(held.flip).toBe(false)
        expect(held.regions[0].start).toBeCloseTo(0)
        expect(held.regions[0].end).toBeCloseTo(5)

        const forced = elevationToCalcInputs(drawn(
            { x: 0, y: 0, width: 400, height: 180 },
            [{ id: 'p', kind: 'protected', box: { x: 0, y: 0, width: 50, height: 180 } }],
            { linkedFaceIndex: 1, flip: true },
        ), { wallPoints: ccw, boundaryPoints: boundary, columnSpacing: 8 })
        expect(forced.flip).toBe(true)
        expect(forced.regions[0].start).toBeCloseTo(35)
        expect(forced.regions[0].end).toBeCloseTo(40)
    })
})

describe('protected-bay sideways spill stays visible without changing the pass', () => {
    it('keeps a fully protected bay as a pass and still reports the spill from its neighbours', () => {
        const wall = [{ x: 0, y: 0 }, { x: 24, y: 0 }]
        const boundary = [{ x: 0, y: -2 }, { x: 24, y: -2 }]
        const result = assessElevationBays({
            wallPoints: wall,
            boundaryPoints: boundary,
            height: 18,
            T: celsiusToKelvin(1040),
            spacing: 8,
            protectedBays: [1],
        })
        const bay = result.rows.find((row) => row.bay === 1)
        expect(bay.pass).toBe(true)
        expect(bay.protected).toBe(true)
        expect(bay.sidewaysSpill).toBeGreaterThan(bay.actualBoundaryDistance)
        expect(bay.sidewaysSpill).toBeCloseTo(bay.requiredBoundaryDistance)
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
            efsElevations: [elevation({ scale, linkedFaceIndex: 1, flip: true })],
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
        expect(hydrated.efsElevations[0].flip).toBe(true)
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
        const flip = screen.getByRole('checkbox', { name: 'Flip North' })
        const wasChecked = flip.checked
        fireEvent.click(flip)
        expect(useStore.getState().efsElevations.find((item) => item.name === 'North').flip).toBe(!wasChecked)
    })

    it('keeps facade drawing armed so the next drag adds another elevation', () => {
        useStore.setState({
            efsElevations: [],
            efsElevationDraw: { mode: 'region' },
            efsElevationPdfById: {
                'sheet-1': { pdfData: { coloured: { data: [] } }, width: 900, height: 500 },
            },
        })
        const previousCapture = HTMLElement.prototype.setPointerCapture
        HTMLElement.prototype.setPointerCapture = () => {}
        try {
            render(<EfsElevationOverlay zoom={1} />)
            const overlay = screen.getByTestId('elevation-overlay')
            const drag = (x1, y1, x2, y2) => {
                const pointer = (type, x, y) => act(() => {
                    const event = new Event(type, { bubbles: true, cancelable: true })
                    Object.defineProperties(event, {
                        button: { value: 0 },
                        pointerId: { value: 1 },
                        clientX: { value: x },
                        clientY: { value: y },
                    })
                    overlay.dispatchEvent(event)
                })
                pointer('pointerdown', x1, y1)
                pointer('pointermove', x2, y2)
                pointer('pointerup', x2, y2)
            }
            drag(20, 30, 200, 180)
            drag(300, 30, 520, 180)
            const drawn = useStore.getState().efsElevations
            expect(drawn.map((item) => item.name)).toEqual(['Elevation 1', 'Elevation 2'])
            expect(drawn[0].box.width).toBeGreaterThan(10)
            expect(drawn[1].box.width).toBeGreaterThan(10)
            expect(useStore.getState().efsElevationDraw).toEqual({ mode: 'region' })
        } finally {
            HTMLElement.prototype.setPointerCapture = previousCapture
        }
    })

    it('adds an elevation sheet when a PDF is dropped on the panel', async () => {
        useStore.setState({
            projectId: null,
            efsActivePlan: 'site',
            efsActiveElevationSheetId: null,
            efsElevationSheets: [],
            efsElevations: [],
        })
        const spy = vi.spyOn(renderPdf, 'renderPdfToImageData').mockResolvedValue({
            pdfData: { coloured: { data: [1] } },
            width: 120,
            height: 80,
        })
        try {
            render(<EfsWorkspaceTools onChangeMode={() => {}} />)
            const zone = screen.getByText('Elevation PDFs').parentElement.parentElement
            const file = {
                name: 'west-elevation.pdf',
                type: 'application/pdf',
                arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer,
            }
            fireEvent.drop(zone, { dataTransfer: { files: [file] } })
            await waitFor(() => {
                expect(useStore.getState().efsElevationSheets.map((sheet) => sheet.fileName)).toContain('west-elevation.pdf')
            })
            expect(useStore.getState().efsActivePlan).toBe('elevation')
            expect(useStore.getState().efsElevationDraw).toEqual({ mode: 'region' })
        } finally {
            spy.mockRestore()
        }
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
