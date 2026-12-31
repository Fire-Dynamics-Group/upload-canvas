// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import useStore from '../store/useStore'
import Toolbar from '../Components/Toolbar'
import { isFdsElementVisible, filterVisibleFdsElements } from '../utils/fdsVisibility'

describe('FDS Layer Visibility (#86)', () => {
    const sampleElements = [
        { id: 1, type: 'rect', comments: 'mesh', points: [{ x: 0, y: 0 }, { x: 100, y: 100 }] },
        { id: 2, type: 'polyline', comments: 'obstruction', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
        { id: 3, type: 'point', comments: 'sensorTree', points: [{ x: 50, y: 50 }] },
        { id: 4, type: 'point', comments: 'fsaSensor', points: [{ x: 60, y: 50 }] },
    ]

    beforeEach(() => {
        useStore.setState({
            currentMode: 'fdsGen',
            elements: sampleElements,
            fdsHiddenCategories: [],
            fdsIsolatedCategory: null,
        })
    })

    it('hides specific categories in fdsGen mode and passes through in other modes', () => {
        const visible = filterVisibleFdsElements(sampleElements, 'fdsGen', ['mesh'], null)
        expect(visible.map((el) => el.id)).toEqual([2, 3, 4])

        const sensorsHidden = filterVisibleFdsElements(sampleElements, 'fdsGen', ['sensors'], null)
        expect(sensorsHidden.map((el) => el.id)).toEqual([1, 2])

        const nonFds = filterVisibleFdsElements(sampleElements, 'efs', ['mesh', 'sensors'], null)
        expect(nonFds).toHaveLength(4)
    })

    it('isolates a single category when fdsIsolatedCategory is set', () => {
        expect(isFdsElementVisible(sampleElements[0], 'fdsGen', [], 'mesh')).toBe(true)
        expect(isFdsElementVisible(sampleElements[1], 'fdsGen', [], 'mesh')).toBe(false)
    })

    it('does not strip hidden elements from store elements or FDS save payload', () => {
        useStore.getState().toggleFdsCategoryHidden('mesh')
        expect(useStore.getState().elements).toHaveLength(4)
        const payload = useStore.getState().buildSavePayload()
        expect(payload.floors[0].elements).toHaveLength(4)
    })

    it('Toolbar Layers popover toggles hide and isolate states', () => {
        render(<Toolbar />)
        fireEvent.click(screen.getByRole('button', { name: /Layers/i }))

        const meshesCheckbox = screen.getByLabelText('Meshes')
        expect(meshesCheckbox).toBeChecked()
        fireEvent.click(meshesCheckbox)
        expect(useStore.getState().fdsHiddenCategories).toContain('mesh')

        const onlyButtons = screen.getAllByRole('button', { name: 'Only' })
        fireEvent.click(onlyButtons[0]) // Walls
        expect(useStore.getState().fdsIsolatedCategory).toBe('obstruction')

        fireEvent.click(screen.getByRole('button', { name: 'Show All' }))
        expect(useStore.getState().fdsHiddenCategories).toEqual([])
        expect(useStore.getState().fdsIsolatedCategory).toBeNull()
    })
})
