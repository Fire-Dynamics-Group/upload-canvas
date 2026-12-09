import { describe, it, expect } from 'vitest'
import {
    assessElevationBays,
    buildEmitter,
    celsiusToKelvin,
    emissivePower,
    solveSForTarget,
    solveSForTargetPieces,
} from '../utils/efsViewFactor'

// BR 187 (2014) Case 2, shop front, pp.24–25: intensity is taken at the
// mid-height of the unprotected area, perpendicular to the centre of the
// enclosing rectangle, and it falls off towards the edges. A sweep of receiver
// height that keeps the maximum is the same answer for one band, and it is
// conservative when several bands radiate together.
const T = celsiusToKelvin(1040)
const width = 34.81

function topHalfUnprotected() {
    return assessElevationBays({
        wallPoints: [{ x: 0, y: 0 }, { x: width, y: 0 }],
        boundaryPoints: [],
        height: 18,
        T,
        spacing: width,
        regions: [{ kind: 'protected', bays: [1], base: 0, top: 9 }],
    })
}

describe('BR 187 Case 2 receiver height', () => {
    it('places the worst receiver at the centre of a top-half unprotected band, not at mid-facade', () => {
        // Before the sweep, m was fixed at 9 m and the required boundary was
        // 16.473 m. At that separation the band centre (13.5 m) still receives
        // 13.023 kW/m², above the 12.6 criterion.
        const assessed = topHalfUnprotected()
        const { pieces } = buildEmitter({
            width,
            spacing: width,
            height: 18,
            regions: [{ kind: 'protected', bays: [1], base: 0, top: 9 }],
        })
        const midFacade = solveSForTargetPieces(width / 2, pieces, 9, T) / 2
        const bandCentre = solveSForTargetPieces(
            width / 2,
            [{ a: 0, b: width, vb: 0, vt: 9 }],
            4.5,
            T,
        ) / 2

        expect(assessed.rows[0].receiverHeight).toBeCloseTo(13.5, 1)
        expect(assessed.governingRequiredBoundaryDistance).toBeGreaterThan(midFacade + 0.2)
        expect(assessed.governingRequiredBoundaryDistance).toBeCloseTo(bandCentre, 3)
        const atCriterion = emissivePower(T) * (assessed.rows[0].incident / emissivePower(T))
        expect(atCriterion).toBeCloseTo(12.6, 3)
    })

    it('keeps the full-height 18 m × 34.81 m facade on today\'s 12.6 kW/m² result', () => {
        const assessed = assessElevationBays({
            wallPoints: [{ x: 0, y: 0 }, { x: width, y: 0 }],
            boundaryPoints: [],
            height: 18,
            T,
            spacing: width,
        })
        const { pieces } = buildEmitter({ width, spacing: width, height: 18 })
        const historical = solveSForTargetPieces(width / 2, pieces, 9, T) / 2
        expect(assessed.rows[0].receiverHeight).toBeCloseTo(9, 2)
        expect(assessed.governingRequiredBoundaryDistance).toBeCloseTo(historical, 4)
        expect(assessed.rows[0].incident).toBeCloseTo(12.6, 4)
    })

    it('matches the Case 2 shop front: 6 m × 2.4 m opening, 12.6 kW/m² near 7.35 m separation', () => {
        // Table 3 radiator: 1040 °C, ε = 1, σ = 5.67e-11 → 168.52 kW/m².
        // Sprinklered mode halves that power. It is not this example: the
        // 12.6 kW/m² contour then sits near 4.90 m, not 7.35 m.
        const sprinklerT = (1040 + 273) * 2 ** -0.25 - 273
        const sprinklerS = solveSForTarget(3, 3, 1.2, 1.2, celsiusToKelvin(sprinklerT), 12.6)
        expect(Math.abs(sprinklerS - 7.35)).toBeGreaterThan(1)

        const assessed = assessElevationBays({
            wallPoints: [{ x: 0, y: 0 }, { x: 6, y: 0 }],
            boundaryPoints: [],
            height: 2.4,
            T,
            spacing: 6,
        })
        expect(assessed.rows[0].receiverHeight).toBeCloseTo(1.2, 2)
        expect(assessed.rows[0].S).toBeCloseTo(7.35, 1)
        expect(assessed.rows[0].requiredBoundaryDistance).toBeCloseTo(3.67, 1)
        expect(assessed.rows[0].incident).toBeCloseTo(12.6, 3)
    })
})
