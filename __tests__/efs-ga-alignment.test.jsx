// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import {
    computeGaAlignment,
    pickReferenceCorners,
    projectElementsToGa,
    transformGaToSite,
    transformSiteToGa,
} from '../utils/efsGaAlignment'
import { buildEfsPayload, hydrateEfsState } from '../store/efsPersistence'
import EfsWorkspaceTools from '../Components/EfsWorkspaceTools'
import useStore from '../store/useStore'

describe('efsGaAlignment', () => {
    it('picks the farthest corner as the second reference point', () => {
        const rect = [
            { x: 100, y: 100 },
            { x: 300, y: 100 },
            { x: 300, y: 200 },
            { x: 100, y: 200 },
            { x: 100, y: 100 },
        ]
        const refs = pickReferenceCorners(rect)
        expect(refs.siteA).toEqual({ x: 100, y: 100 })
        expect(refs.siteB).toEqual({ x: 300, y: 200 })
    })

    it('computes scale, rotation, and translation and inverts accurately', () => {
        const siteA = { x: 100, y: 100 }
        const siteB = { x: 200, y: 100 } // 100px horizontal
        // On GA: 2.5x larger and rotated +90 deg (vertical downward)
        const gaA = { x: 50, y: 50 }
        const gaB = { x: 50, y: 300 } // 250px vertical

        const align = computeGaAlignment(siteA, siteB, gaA, gaB)
        expect(align.scale).toBeCloseTo(2.5, 5)
        expect(align.angle).toBeCloseTo(Math.PI / 2, 5)

        const midSite = { x: 150, y: 120 }
        const onGa = transformSiteToGa(midSite, align)
        // dx=50, dy=20 -> rotated +90deg: (-20, 50) * 2.5 = (-50, 125) + (50, 50) = (0, 175)
        expect(onGa.x).toBeCloseTo(0, 4)
        expect(onGa.y).toBeCloseTo(175, 4)

        const back = transformGaToSite(onGa, align)
        expect(back.x).toBeCloseTo(midSite.x, 4)
        expect(back.y).toBeCloseTo(midSite.y, 4)
    })

    it('projects only efsWall elements to GA coordinates', () => {
        const align = computeGaAlignment({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 20 }, { x: 210, y: 20 })
        const elements = [
            { id: 1, comments: 'efsWall', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
            { id: 2, comments: 'efsBoundary', points: [{ x: 0, y: 50 }, { x: 100, y: 50 }] },
        ]
        const projected = projectElementsToGa(elements, align)
        expect(projected[0].points).toEqual([{ x: 10, y: 20 }, { x: 210, y: 20 }])
        expect(projected[1].points).toEqual([{ x: 0, y: 50 }, { x: 100, y: 50 }])
    })

    it('persists and hydrates efsGaAlignment and GA floor id', () => {
        const align = computeGaAlignment({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 20 }, { x: 210, y: 20 })
        const payload = buildEfsPayload({
            projectName: 'GA',
            efsGaAlignment: align,
            efsGaPlan: { width: 800, height: 600 },
            elements: [],
            canvasDimensions: { width: 1000, height: 800 },
            pixelsPerMesh: 1,
        })
        expect(payload.floors).toHaveLength(2)
        expect(payload.floors[1]).toMatchObject({ floor_number: 1, name: 'GA Plan', canvas_dimensions: { width: 800, height: 600 } })

        const hydrated = hydrateEfsState(
            { id: 1, name: payload.name, settings: payload.settings, floors: [{ id: 10, floor_number: 0 }, { id: 22, floor_number: 1, name: 'GA Plan' }] },
            { id: 10, elements: [], canvas_dimensions: {}, pixels_per_mesh: 1 },
            {},
        )
        expect(hydrated.efsGaAlignment).toEqual(align)
        expect(hydrated.efsGaFloorId).toBe(22)
    })

    it('switches between Site Plan and GA Plan in EfsWorkspaceTools', () => {
        useStore.setState({
            currentMode: 'efs',
            tool: 'efsColumn',
            efsActivePlan: 'site',
            efsGaPlan: { pdfData: { coloured: {}, greyscaled: {} }, width: 800, height: 600, fileName: 'ga.pdf' },
            efsGaAlignment: null,
            efsGaAlignStep: null,
            elements: [
                { id: 1, type: 'polyline', comments: 'efsWall', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }] },
            ],
        })
        render(<EfsWorkspaceTools onChangeMode={() => {}} />)

        fireEvent.click(screen.getByRole('button', { name: /^GA Plan$/i }))
        expect(useStore.getState().efsActivePlan).toBe('ga')

        fireEvent.click(screen.getByRole('button', { name: /Align GA \(2 clicks\)/i }))
        expect(useStore.getState().efsActivePlan).toBe('site')
        expect(useStore.getState().efsGaAlignStep).toEqual({ phase: 'site', step: 1, mode: 'siteToGa' })

        // Choosing Build wall stays on GA Plan; choosing Build boundary switches to Site Plan
        useStore.getState().setEfsGaAlignStep(null)
        useStore.getState().setEfsActivePlan('ga')
        fireEvent.click(screen.getByRole('button', { name: /Build wall/i }))
        expect(useStore.getState().efsActivePlan).toBe('ga')

        fireEvent.click(screen.getByRole('button', { name: /Build boundary/i }))
        expect(useStore.getState().efsActivePlan).toBe('site')
    })

    it('starts reverse GA->Site alignment when a draft wall is drawn on an unaligned GA', () => {
        useStore.setState({
            currentMode: 'efs',
            tool: 'polyline',
            comment: 'efsWall',
            efsActivePlan: 'ga',
            efsGaPlan: { pdfData: { coloured: {}, greyscaled: {} }, width: 800, height: 600, fileName: 'ga.pdf' },
            efsGaAlignment: null,
            efsGaAlignStep: null,
            efsGaDraftWall: { points: [{ x: 10, y: 10 }, { x: 210, y: 10 }] },
            elements: [],
        })
        render(<EfsWorkspaceTools onChangeMode={() => {}} />)

        fireEvent.click(screen.getByRole('button', { name: /Align GA wall to Site Plan \(2 clicks\)/i }))
        expect(useStore.getState().efsActivePlan).toBe('ga')
        expect(useStore.getState().efsGaAlignStep).toEqual({ phase: 'ga', step: 1, mode: 'gaToSite' })
    })
})
