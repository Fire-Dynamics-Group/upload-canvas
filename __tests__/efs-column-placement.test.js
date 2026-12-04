import { describe, it, expect } from 'vitest'
import {
    adjacentColumnsForStation,
    columnsInSelectionBox,
    computeMultiDropShadowStations,
    hitColumnStation,
    remapProtectedBays,
    resolveElevationStations,
    shiftColumnGroup,
    snapMultiStartTarget,
    snapToElevation,
} from '../utils/efsColumnPlacement'
import { assessElevationBays, celsiusToKelvin } from '../utils/efsViewFactor'
import { buildEfsPayload, hydrateEfsState } from '../store/efsPersistence'

describe('efsColumnPlacement helpers', () => {
    it('resolves explicit interior stations and falls back to uniform spacing when unset', () => {
        expect(resolveElevationStations(24, 8, undefined)).toEqual([0, 8, 16, 24])
        expect(resolveElevationStations(24, 8, [])).toEqual([0, 24])
        expect(resolveElevationStations(24, 8, [5, 19, 11])).toEqual([0, 5, 11, 19, 24])
        // Filters out-of-range and duplicates
        expect(resolveElevationStations(24, 8, [-2, 0, 5, 5.00001, 24, 30])).toEqual([0, 5, 24])
    })

    it('snaps cursor onto the active elevation polyline in metres', () => {
        const face = [{ x: 0, y: 0 }, { x: 200, y: 0 }]
        const snap = snapToElevation(face, { x: 125, y: 40 }, 10)
        expect(snap).not.toBeNull()
        expect(snap.distM).toBeCloseTo(12.5, 4)
        expect(snap.point.x).toBeCloseTo(125, 4)
        expect(snap.point.y).toBeCloseTo(0, 4)
        expect(snap.faceLengthM).toBeCloseTo(20, 4)
    })

    it('computes adjacent left/right columns and extreme distances for single drop', () => {
        const stations = [0, 6, 18, 30]
        const adj = adjacentColumnsForStation(stations, 10)
        expect(adj.leftM).toBe(6)
        expect(adj.rightM).toBe(18)
        expect(adj.leftBayM).toBeCloseTo(4, 5)
        expect(adj.rightBayM).toBeCloseTo(8, 5)
        expect(adj.fromStartM).toBeCloseTo(10, 5)
        expect(adj.fromEndM).toBeCloseTo(20, 5)
    })

    it('computes multi-drop shadow stations from 0 or from last placed column, and reduces count', () => {
        // From 0 on a 32m wall at 8m spacing -> 8, 16, 24
        const full = computeMultiDropShadowStations([], 32, 8)
        expect(full.anchorM).toBe(0)
        expect(full.candidates).toEqual([8, 16, 24])
        expect(full.activeStations).toEqual([8, 16, 24])
        expect(full.dimmedStations).toEqual([])

        // With 2 columns already placed in front (5m, 10m), multi-drop at 6m starts from 10m -> 16, 22, 28
        const afterFront = computeMultiDropShadowStations([5, 10], 32, 6)
        expect(afterFront.anchorM).toBe(10)
        expect(afterFront.candidates).toEqual([16, 22, 28])

        // Cursor sweep at 22m lights up 16 and 22, dims 28
        const swept = computeMultiDropShadowStations([5, 10], 32, 6, 22)
        expect(swept.activeStations).toEqual([16, 22])
        expect(swept.dimmedStations).toEqual([28])

        // Explicit maxCount cap reduces further
        const capped = computeMultiDropShadowStations([5, 10], 32, 6, null, 1)
        expect(capped.activeStations).toEqual([16])
        expect(capped.dimmedStations).toEqual([22, 28])

        // Starting from far extreme (32m) steps backward
        const fromEnd = computeMultiDropShadowStations([], 32, 8, null, null, { distM: 32, dir: -1 })
        expect(fromEnd.dir).toBe(-1)
        expect(fromEnd.candidates).toEqual([24, 16, 8])

        // Stops at adjacent existing column instead of overlapping existing runs
        const stopAtExisting = computeMultiDropShadowStations([20, 26], 32, 3, null, null, { distM: 0, dir: 1 })
        expect(stopAtExisting.candidates).toEqual([3, 6, 9, 12, 15, 18])

        const stopAtExistingReverse = computeMultiDropShadowStations([12, 20], 32, 3, null, null, { distM: 32, dir: -1 })
        expect(stopAtExistingReverse.candidates).toEqual([29, 26, 23])

        // Interior start (16m) aims left or right based on cursor side
        const aimLeft = computeMultiDropShadowStations([], 32, 6, 8, null, { distM: 16, dir: 1 })
        expect(aimLeft.dir).toBe(-1)
        expect(aimLeft.activeStations).toEqual([10])

        const aimRight = computeMultiDropShadowStations([], 32, 6, 24, null, { distM: 16, dir: -1 })
        expect(aimRight.dir).toBe(1)
        expect(aimRight.activeStations).toEqual([22])
    })

    it('snaps multi-drop start target to extremes or existing columns within tolerance', () => {
        const face = [{ x: 0, y: 0 }, { x: 200, y: 0 }]
        const stations = [0, 8, 20]
        // Near far extreme (200px = 20m)
        const endSnap = snapMultiStartTarget(face, stations, { x: 194, y: 3 }, 10, 12)
        expect(endSnap.distM).toBe(20)
        expect(endSnap.dir).toBe(-1)
        // Near existing column (80px = 8m)
        const colSnap = snapMultiStartTarget(face, stations, { x: 85, y: 2 }, 10, 12)
        expect(colSnap.distM).toBe(8)
    })

    it('hit-tests interior column dots within tolerance', () => {
        const face = [{ x: 0, y: 0 }, { x: 200, y: 0 }]
        const interior = [6, 14] // x = 60, x = 140 at 10 px/m
        expect(hitColumnStation(face, interior, { x: 63, y: 4 }, 10, 10)).toMatchObject({
            interiorIndex: 0,
            distM: 6,
        })
        expect(hitColumnStation(face, interior, { x: 0, y: 0 }, 10, 10)).toBeNull()
        expect(hitColumnStation(face, interior, { x: 100, y: 0 }, 10, 10)).toBeNull()
    })

    it('remaps protected bays by midpoint when columns change', () => {
        // Old: [0, 8, 16, 24], bay 2 ([8, 16]) is protected
        // Split bay 1 at 4m -> [0, 4, 8, 16, 24], old bay 2 is now bay 3
        expect(remapProtectedBays([0, 8, 16, 24], [0, 4, 8, 16, 24], [2])).toEqual([3])
    })

    it('assessElevationBays uses customStations for non-uniform column layouts', () => {
        const res = assessElevationBays({
            wallPoints: [{ x: 0, y: 0 }, { x: 24, y: 0 }],
            boundaryPoints: [{ x: 0, y: 20 }, { x: 24, y: 20 }],
            height: 10,
            T: celsiusToKelvin(1040),
            spacing: 8,
            customStations: [4, 15],
        })
        expect(res.nBays).toBe(3)
        expect(res.columnRows.map((r) => r.station)).toEqual([0, 4, 15, 24])
    })

    it('persists and hydrates efsColumnsByElev', () => {
        const payload = buildEfsPayload({
            projectName: 'Cols',
            efsColumnsByElev: { 0: [5, 11], 1: [] },
            elements: [],
            canvasDimensions: { width: 1000, height: 800 },
            pixelsPerMesh: 1,
        })
        const hydrated = hydrateEfsState(
            { id: 1, name: payload.name, settings: payload.settings },
            { id: 2, elements: [], canvas_dimensions: {}, pixels_per_mesh: 1 },
            {},
        )
        expect(hydrated.efsColumnsByElev).toEqual({ 0: [5, 11], 1: [] })
    })

    it('finds columns inside marquee box and shifts selected group without crossing neighbours', () => {
        const face = [{ x: 0, y: 0 }, { x: 300, y: 0 }]
        const interior = [4, 10, 13, 16, 25]
        const inside = columnsInSelectionBox(face, interior, { x1: 90, y1: -10, x2: 170, y2: 10 }, 10)
        expect(inside).toEqual([1, 2, 3]) // 10m, 13m, 16m

        // Shift group [10, 13, 16] right by 15m -> clamped by 25m - 0.1 = 24.9m (max delta = +8.9m)
        const shiftedRight = shiftColumnGroup(interior, [1, 2, 3], 15, 30)
        expect(shiftedRight).toEqual([4, 18.9, 21.9, 24.9, 25])

        // Shift group left by -2m -> [4, 8, 11, 14, 25]
        const shiftedLeft = shiftColumnGroup(interior, [1, 2, 3], -2, 30)
        expect(shiftedLeft).toEqual([4, 8, 11, 14, 25])
    })
})
