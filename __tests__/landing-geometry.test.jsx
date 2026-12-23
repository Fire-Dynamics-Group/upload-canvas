// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import useStore from '../store/useStore'
import Toolbar from '../Components/Toolbar'
import FDSInputsPopup from '../Components/FDSInputsPopup'
import { getLandingBounds, getLandingPolygon, detectFacingLandingSpan } from '../utils/landingGeometry'
import { computeStairSensorPositions } from '../utils/corridorCenterline'

describe('Polygonal Stair Landings (#89)', () => {
    const lShapeFloor = {
        id: 'land-floor',
        type: 'polyline',
        comments: 'landing',
        points: [
            { x: 210, y: 120 },
            { x: 245, y: 120 },
            { x: 245, y: 40 },
            { x: 315, y: 40 },
            { x: 315, y: 310 },
            { x: 210, y: 310 },
        ],
    }

    const halfRect = {
        id: 'land-half',
        type: 'rect',
        comments: 'landing',
        points: [
            { x: 25, y: 120 },
            { x: 85, y: 310 },
        ],
    }

    it('computes bounds and facing overlap span for polygonal + rect landings', () => {
        const bounds = getLandingBounds(lShapeFloor)
        expect(bounds.minX).toBe(210)
        expect(bounds.maxX).toBe(315)
        expect(bounds.minY).toBe(40)
        expect(bounds.maxY).toBe(310)
        expect(getLandingPolygon(halfRect)).toHaveLength(4)

        const span = detectFacingLandingSpan(lShapeFloor, halfRect)
        expect(span.orientation).toBe('horizontal')
        // Overlapping Y span between [40..310] and [120..310] is [120..310]
        expect(span.overlapMin).toBe(120)
        expect(span.overlapMax).toBe(310)
    })

    it('computeStairSensorPositions works with polygonal landings', () => {
        const stairDoor = { points: [{ x: 315, y: 60 }, { x: 315, y: 90 }] }
        const stairPoly = [
            { x: 20, y: 30 },
            { x: 320, y: 30 },
            { x: 320, y: 320 },
            { x: 20, y: 320 },
        ]
        const pts = computeStairSensorPositions(stairDoor, stairPoly, lShapeFloor, 1)
        expect(pts.length).toBeGreaterThan(0)
    })

    it('Toolbar exposes Stair Landing (Poly) tool setting polyline + landing', () => {
        useStore.setState({ currentMode: 'fdsGen', tool: 'selection', comment: '' })
        render(<Toolbar />)
        fireEvent.click(screen.getByLabelText('Stair Landing (Poly)'))
        expect(useStore.getState().tool).toBe('polyline')
        expect(useStore.getState().comment).toBe('landing')
    })

    it('FDSInputsPopup Stairs tab renders schematic for polygonal + rect landings', () => {
        useStore.setState({
            elements: [lShapeFloor, halfRect],
            landingRoles: { 'land-floor': 'floor', 'land-half': 'half' },
            landingUpSide: 'bottom',
        })
        render(<FDSInputsPopup handleUserInput={() => {}} onClose={() => {}} />)
        fireEvent.click(screen.getByText('Stairs'))
        expect(screen.getByText('Stair Landing Assignment')).toBeInTheDocument()
        expect(screen.getByText('UP')).toBeInTheDocument()
    })
})
