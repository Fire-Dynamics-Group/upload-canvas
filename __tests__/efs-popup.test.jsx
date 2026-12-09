// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import useStore from '../store/useStore'
import EfsPopup from '../Components/EfsPopup'
import { calculateEfs, downloadEfsReport } from '../Components/ApiCalls'

// The BRE 135 tab posts to the backend; mock the API layer so the tab can be
// exercised without a server.
vi.mock('../Components/ApiCalls', () => ({
    calculateEfs: vi.fn(),
    downloadEfsReport: vi.fn(),
}))

// The popup reads the converted (metre-space) wall line from the store, runs the
// view-factor sweep, and shows the governing required boundary distance.
describe('EfsPopup — whole-elevation required boundary distance', () => {
    beforeEach(() => {
        useStore.setState({
            convertedPoints: [
                { id: 1, comments: 'efsWall', finalPoints: [{ x: 0, y: 0 }, { x: 96, y: 0 }] },
            ],
            efsCalcDone: false,
            efsHeight: 18,
            efsFireTempC: 1040,
            efsSprinklered: false,
            efsColumnSpacing: 8,
            efsProtectedByElev: {},
            efsEndSpacingByElev: {},
            efsRegionConfig: {},
            efsElevations: [],
            efsElevationSheets: [],
            efsActiveElevation: 0,
        })
    })

    it('converts sprinklered temperature in both directions, including edited values', () => {
        render(<EfsPopup docked />)
        const toggle = screen.getByRole('switch', { name: 'Sprinklered' })
        expect(toggle.getAttribute('aria-checked')).toBe('false')
        fireEvent.click(toggle)
        const expected = (((1040 + 273) ** 4 / 2) ** 0.25) - 273
        expect(useStore.getState().efsFireTempC).toBeCloseTo(expected, 10)
        expect(toggle.getAttribute('aria-checked')).toBe('true')
        fireEvent.click(toggle)
        expect(useStore.getState().efsFireTempC).toBeCloseTo(1040, 10)
        fireEvent.click(toggle)
        fireEvent.change(screen.getByLabelText('Fire temperature (°C)'), { target: { value: '800' } })
        fireEvent.click(toggle)
        expect(useStore.getState().efsFireTempC).toBeCloseTo(((800 + 273) ** 4 * 2) ** 0.25 - 273, 10)
    })

    it('does not convert an empty temperature', () => {
        render(<EfsPopup docked />)
        fireEvent.change(screen.getByLabelText('Fire temperature (°C)'), { target: { value: '' } })
        const toggle = screen.getByRole('switch', { name: 'Sprinklered' })
        expect(toggle.disabled).toBe(true)
        fireEvent.click(toggle)
        expect(useStore.getState().efsSprinklered).toBe(false)
        expect(useStore.getState().efsFireTempC).toBe('')
    })

    it('computes the governing required boundary distance from the drawn wall', () => {
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Run Calc'))
        // width 96, height 18, T 1313 K, spacing 8 -> centre gridline governs at 38.34 m
        expect(screen.getByText(/38\.3\d* m/)).toBeTruthy()
        expect(screen.getByText(/96\.00 m/)).toBeTruthy()
    })

    it('restores its inputs and result after being closed and reopened', async () => {
        const { unmount } = render(<EfsPopup onClose={() => {}} />)
        // Change an input away from its default, then run the calc.
        fireEvent.change(screen.getByDisplayValue('1040'), { target: { value: '900' } })
        fireEvent.click(screen.getByText('Run Calc'))
        expect(screen.getByText(/Governing required boundary distance/)).toBeTruthy()

        // Close (unmount) and reopen (fresh mount) — the popup should come back
        // with the edited input and re-show the result without re-running.
        unmount()
        render(<EfsPopup onClose={() => {}} />)
        expect(screen.getByDisplayValue('900')).toBeTruthy()
        expect(screen.getByText('Loading calculation results…')).toBeTruthy()
        expect(await screen.findByText(/Governing required boundary distance/)).toBeTruthy()
    })

    it('shows column distances and keeps segment protection separate', () => {
        useStore.setState({ efsColumnSpacing: 8, efsProtectedByElev: {}, efsEndSpacingByElev: {} })
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Run Calc'))
        const table = screen.getByRole('table')
        expect(within(table).getByText('Column')).toBeTruthy()
        expect(within(table).getAllByRole('row')).toHaveLength(26)
        const controls = within(table).getAllByRole('checkbox')
        expect(controls).toHaveLength(12)
        controls.forEach((control, index) => {
            const row = control.closest('tr')
            expect(within(row.previousElementSibling).getAllByRole('cell')[0].textContent).toBe(String(index + 1))
            expect(within(row.nextElementSibling).getAllByRole('cell')[0].textContent).toBe(String(index + 2))
        })
        const before = within(table).getAllByRole('row')[1]
        const required = Number(within(before).getAllByRole('cell')[5].textContent)
        fireEvent.click(screen.getByLabelText('Protect bay 1'))
        const after = within(table).getAllByRole('row')[1]
        expect(Number(within(after).getAllByRole('cell')[5].textContent)).toBeLessThan(required)
        expect(screen.getByLabelText('Protect bay 1').checked).toBe(true)
    })

    it('reports interior bay failures even when all columns pass', () => {
        useStore.setState({ convertedPoints: [
            { id: 1, comments: 'efsWall', finalPoints: [{ x: 0, y: 0 }, { x: 16, y: 0 }] },
            { id: 2, comments: 'efsBoundary', finalPoints: [{ x: 0, y: 40 }, { x: 4, y: 1 }, { x: 8, y: 40 }, { x: 16, y: 40 }] },
        ] })
        render(<EfsPopup />)
        fireEvent.click(screen.getByText('Run Calc'))
        expect(screen.getByText('All columns compliant.')).toBeTruthy()
        const warning = screen.getByText('1 bay(s) exceed the 12.6 kW/m² boundary criterion between columns.')
        expect(warning.className).toContain('text-red-700')
        expect(screen.queryByText('All bays compliant.')).toBeNull()
    })

    it('errors when no wall has been drawn', () => {
        useStore.setState({ convertedPoints: [] })
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Run Calc'))
        expect(screen.getByText(/No wall line found/)).toBeTruthy()
    })
})

// The BRE 135 (enclosing-rectangle) tab derives elevations from the drawn wall's
// faces, posts the per-elevation inputs to the backend and renders the returned
// unprotected-area table.
describe('EfsPopup — BRE 135 enclosing-rectangle tab', () => {
    beforeEach(() => {
        calculateEfs.mockReset()
        useStore.setState({
            convertedPoints: [
                // L-shaped wall: two faces -> two elevations (60 m, 40 m).
                { id: 1, comments: 'efsWall', finalPoints: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }] },
                // Boundary 10 m off the first face (parallel, in +y).
                { id: 2, comments: 'efsBoundary', finalPoints: [{ x: 0, y: 10 }, { x: 60, y: 10 }] },
            ],
            efsCalcDone: false,
            efsHeight: 18,
            efsFireTempC: 1040,
            efsElevations: [],
            efsElevationSheets: [],
        })
    })

    it('derives elevations from the wall faces and calls calculateEfs', async () => {
        calculateEfs.mockResolvedValue({
            elevations: [
                {
                    elevation_number: 1,
                    boundary_distance: '10.0',
                    er_width: '60.0',
                    er_height: '18.0',
                    bre_width: '60',
                    bre_height: '18',
                    bre_percentage: '22.5%',
                    allowable_area: '243.0',
                    actual_area: '1080.0',
                    actual_protected_area: '837.0',
                    actual_percentage: '77.5%',
                },
            ],
        })

        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Enclosing rectangle (BRE 135)'))
        fireEvent.change(screen.getByPlaceholderText('enter'), { target: { value: '10' } })
        fireEvent.click(screen.getByText('Calc'))

        await waitFor(() => expect(calculateEfs).toHaveBeenCalled())
        const [elevationsArg, isCommercialArg] = calculateEfs.mock.calls[0]
        expect(elevationsArg).toHaveLength(2)
        expect(elevationsArg[0].width).toBeCloseTo(60)
        expect(elevationsArg[1].width).toBeCloseTo(40)
        expect(elevationsArg[0].boundary_distance).toBeCloseTo(10)
        expect(elevationsArg[1].boundary_distance).toBeCloseTo(10)
        expect(isCommercialArg).toBe(true)
        expect(await screen.findByText('22.5%')).toBeTruthy()
    })

    it('posts one elevation for an elevation PDF, with the unprotected remainder in regions', async () => {
        useStore.setState({
            efsElevations: [{
                id: 'north',
                sheetId: 'sheet-1',
                name: 'North',
                box: { x: 0, y: 0, width: 300, height: 200 },
                scale: { pxPerMetre: 10, metres: 10, pixels: 100, a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
                linkedFaceIndex: null,
                boundaryDistance: 5,
                areas: [{ id: 'p', kind: 'protected', box: { x: 0, y: 0, width: 100, height: 200 } }],
            }],
        })
        calculateEfs.mockResolvedValue({ elevations: [] })
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Enclosing rectangle (BRE 135)'))
        fireEvent.click(screen.getByText('Calc'))
        await waitFor(() => expect(calculateEfs).toHaveBeenCalled())
        const [posted] = calculateEfs.mock.calls.at(-1)
        expect(posted).toHaveLength(1)
        expect(posted[0].width).toBeCloseTo(30)
        expect(posted[0].height).toBeCloseTo(20)
        expect(posted[0].start).toBeUndefined()
        expect(posted[0].regions).toHaveLength(1)
        expect(posted[0].regions[0].start).toBeCloseTo(10)
        expect(posted[0].regions[0].end).toBeCloseTo(30)
        expect(posted[0].regions[0].base).toBeCloseTo(0)
        expect(posted[0].regions[0].top).toBeCloseTo(20)
        expect(posted[0].regions[0].width).toBeCloseTo(20)
        expect(posted[0].regions[0].height).toBeCloseTo(20)
        expect(posted[0].boundary_distance).toBeCloseTo(5)
        expect(posted[0].has_suppression).toBe(false)
    })

    // Facade box is 300×200 px at 10 px/m → 30 m × 20 m. PDF y grows downward.
    function facade30x20(areas) {
        return {
            id: 'north',
            sheetId: 'sheet-1',
            name: 'North',
            box: { x: 40, y: 40, width: 300, height: 200 },
            scale: { pxPerMetre: 10, metres: 10, pixels: 100, a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
            linkedFaceIndex: null,
            boundaryDistance: 5,
            areas,
        }
    }

    async function openBreAndCalc() {
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Enclosing rectangle (BRE 135)'))
        fireEvent.click(screen.getByText('Calc'))
        await waitFor(() => expect(calculateEfs).toHaveBeenCalled())
        return calculateEfs.mock.calls.at(-1)
    }

    it('keeps a legacy width and height elevation when the facade has no unprotected pieces', async () => {
        calculateEfs.mockResolvedValue({ elevations: [] })
        useStore.setState({ efsElevations: [facade30x20([])] })
        const [posted, isCommercial] = await openBreAndCalc()
        expect(isCommercial).toBe(true)
        expect(posted).toHaveLength(1)
        expect(Object.keys(posted[0]).sort()).toEqual([
            'boundary_distance', 'has_suppression', 'height', 'width',
        ])
        expect(posted[0].boundary_distance).toBeCloseTo(5)
        expect(posted[0].width).toBeCloseTo(30)
        expect(posted[0].height).toBeCloseTo(20)
        expect(posted[0].has_suppression).toBe(false)
        expect(posted[0].regions).toBeUndefined()
    })

    it('posts one elevation whose regions carry start, end, base and top', async () => {
        calculateEfs.mockResolvedValue({ elevations: [] })
        // Left 10 m protected, full height. One unprotected remainder.
        useStore.setState({
            efsElevations: [facade30x20([
                { id: 'p', kind: 'protected', box: { x: 40, y: 40, width: 100, height: 200 } },
            ])],
        })
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Enclosing rectangle (BRE 135)'))
        expect(screen.queryByText(/ignores where on the facade/)).toBeNull()
        expect(screen.getByText(/sent as regions/)).toBeTruthy()
        fireEvent.click(screen.getByText('Calc'))
        await waitFor(() => expect(calculateEfs).toHaveBeenCalled())
        const [posted] = calculateEfs.mock.calls.at(-1)
        expect(posted).toHaveLength(1)
        expect(posted[0].boundary_distance).toBeCloseTo(5)
        expect(posted[0].has_suppression).toBe(false)
        expect(posted[0].width).toBeCloseTo(30)
        expect(posted[0].height).toBeCloseTo(20)
        expect(posted[0].start).toBeUndefined()
        expect(posted[0].regions).toEqual([
            expect.objectContaining({
                start: expect.closeTo(10),
                end: expect.closeTo(30),
                base: expect.closeTo(0),
                top: expect.closeTo(20),
            }),
        ])
    })

    it('shows the two-piece contract example as one result row', async () => {
        const contractRow = {
            elevation_number: 1,
            boundary_distance: '5.0',
            er_height: '9.0',
            er_width: '20.0',
            bre_height: '9',
            bre_width: '21',
            bre_percentage: '22.5%',
            allowable_area: '42.5',
            actual_area: '160.0',
            actual_protected_area: '117.5',
            actual_percentage: '73.0%',
        }
        calculateEfs.mockImplementation(async (elevations, isCommercial) => {
            const elevation = elevations?.[0]
            const regions = elevation?.regions || []
            const hasPiece = (start, end, base, top) => regions.some((region) => (
                Math.abs(region.start - start) < 1e-6
                && Math.abs(region.end - end) < 1e-6
                && Math.abs(region.base - base) < 1e-6
                && Math.abs(region.top - top) < 1e-6
            ))
            const matches = elevations.length === 1
                && isCommercial === true
                && elevation
                && Math.abs(elevation.width - 30) < 1e-6
                && Math.abs(elevation.height - 20) < 1e-6
                && Math.abs(elevation.boundary_distance - 5) < 1e-6
                && elevation.has_suppression === false
                && regions.length === 2
                && hasPiece(0, 20, 0, 6)
                && hasPiece(0, 20, 7, 9)
            if (!matches) {
                return {
                    elevations: (elevations || []).map((_, index) => ({
                        elevation_number: index + 1,
                        boundary_distance: '5.0',
                        er_width: '0',
                        er_height: '0',
                        bre_width: '0',
                        bre_height: '0',
                        bre_percentage: '0%',
                        allowable_area: '0',
                        actual_area: '0',
                        actual_protected_area: '0',
                        actual_percentage: '0%',
                    })),
                }
            }
            return { elevations: [contractRow] }
        })
        // Protected: right 10 m, the band above 9 m, and the 1 m gap from 6 m to 7 m.
        useStore.setState({
            efsElevations: [facade30x20([
                { id: 'right', kind: 'protected', box: { x: 240, y: 40, width: 100, height: 200 } },
                { id: 'upper', kind: 'protected', box: { x: 40, y: 40, width: 200, height: 110 } },
                { id: 'gap', kind: 'protected', box: { x: 40, y: 170, width: 200, height: 10 } },
            ])],
        })
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Enclosing rectangle (BRE 135)'))
        fireEvent.click(screen.getByText('Calc'))
        await waitFor(() => expect(calculateEfs).toHaveBeenCalled())
        const [posted, isCommercial] = calculateEfs.mock.calls.at(-1)
        expect(isCommercial).toBe(true)
        expect(posted).toHaveLength(1)
        expect(posted[0].width).toBeCloseTo(30)
        expect(posted[0].height).toBeCloseTo(20)
        expect(posted[0].boundary_distance).toBeCloseTo(5)
        expect(posted[0].has_suppression).toBe(false)
        expect(posted[0].regions).toHaveLength(2)
        const piece = (start, end, base, top) => posted[0].regions.find((region) => (
            Math.abs(region.start - start) < 1e-6 && Math.abs(region.top - top) < 1e-6
        ))
        expect(piece(0, 20, 0, 6)).toEqual(expect.objectContaining({
            start: expect.closeTo(0),
            end: expect.closeTo(20),
            base: expect.closeTo(0),
            top: expect.closeTo(6),
        }))
        expect(piece(0, 20, 7, 9)).toEqual(expect.objectContaining({
            start: expect.closeTo(0),
            end: expect.closeTo(20),
            base: expect.closeTo(7),
            top: expect.closeTo(9),
        }))
        const heading = await screen.findByRole('heading', { name: 'Results per elevation' })
        const table = heading.parentElement.querySelector('table')
        expect(within(table).getAllByRole('row')).toHaveLength(2)
        expect(within(table).getByText('160.0')).toBeTruthy()
        expect(within(table).getByText('20.0')).toBeTruthy()
        expect(within(table).getByText('9.0')).toBeTruthy()
        expect(within(table).getByText('22.5%')).toBeTruthy()
        expect(within(table).getByText('73.0%')).toBeTruthy()
    })

    it('posts the same one-elevation regions body to the BRE 135 report when pieces exist', async () => {
        downloadEfsReport.mockResolvedValue(undefined)
        useStore.setState({
            efsElevations: [facade30x20([
                { id: 'p', kind: 'protected', box: { x: 40, y: 40, width: 100, height: 200 } },
            ])],
        })
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Enclosing rectangle (BRE 135)'))
        fireEvent.click(screen.getByText('Download report'))
        await waitFor(() => expect(downloadEfsReport).toHaveBeenCalled())
        const [posted, isCommercial] = downloadEfsReport.mock.calls.at(-1)
        expect(isCommercial).toBe(true)
        expect(posted).toHaveLength(1)
        expect(posted[0].boundary_distance).toBeCloseTo(5)
        expect(posted[0].has_suppression).toBe(false)
        expect(posted[0].width).toBeCloseTo(30)
        expect(posted[0].height).toBeCloseTo(20)
        expect(posted[0].start).toBeUndefined()
        expect(posted[0].regions).toEqual([
            expect.objectContaining({
                start: expect.closeTo(10),
                end: expect.closeTo(30),
                base: expect.closeTo(0),
                top: expect.closeTo(20),
                width: expect.closeTo(20),
                height: expect.closeTo(20),
            }),
        ])
    })

    it('posts the legacy width and height body to the BRE 135 report when the facade has no unprotected pieces', async () => {
        downloadEfsReport.mockResolvedValue(undefined)
        useStore.setState({ efsElevations: [facade30x20([])] })
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Enclosing rectangle (BRE 135)'))
        fireEvent.click(screen.getByText('Download report'))
        await waitFor(() => expect(downloadEfsReport).toHaveBeenCalled())
        const [posted, isCommercial] = downloadEfsReport.mock.calls.at(-1)
        expect(isCommercial).toBe(true)
        expect(posted).toHaveLength(1)
        expect(Object.keys(posted[0]).sort()).toEqual([
            'boundary_distance', 'has_suppression', 'height', 'width',
        ])
        expect(posted[0].boundary_distance).toBeCloseTo(5)
        expect(posted[0].width).toBeCloseTo(30)
        expect(posted[0].height).toBeCloseTo(20)
        expect(posted[0].has_suppression).toBe(false)
        expect(posted[0].regions).toBeUndefined()
    })

    it('shows guidance when no wall has been drawn', () => {
        useStore.setState({ convertedPoints: [] })
        render(<EfsPopup onClose={() => {}} />)
        fireEvent.click(screen.getByText('Enclosing rectangle (BRE 135)'))
        expect(screen.getByText(/Draw a wall polyline first/)).toBeTruthy()
    })

    it('toggles screenshot mode when multiple elevations are present', () => {
        useStore.setState({
            efsScreenshotMode: false,
            convertedPoints: [
                {
                    id: 1,
                    type: 'polyline',
                    comments: 'efsWall',
                    finalPoints: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
                },
            ],
        })
        render(<EfsPopup onClose={() => {}} />)
        const toggle = screen.getByRole('button', { name: /Screenshot mode/i })
        expect(toggle.getAttribute('aria-pressed')).toBe('false')
        fireEvent.click(toggle)
        expect(useStore.getState().efsScreenshotMode).toBe(true)
    })
})
