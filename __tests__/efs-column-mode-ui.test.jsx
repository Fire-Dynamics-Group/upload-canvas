// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import EfsWorkspaceTools from '../Components/EfsWorkspaceTools'
import EfsPopup from '../Components/EfsPopup'
import useStore from '../store/useStore'

describe('EFS Columns mode UI', () => {
    beforeEach(() => {
        useStore.setState({
            currentMode: 'efs',
            tool: 'selection',
            comment: '',
            pixelsPerMesh: 1, // 10 px per metre
            efsColumnSpacing: 8,
            efsActiveElevation: 0,
            efsColumnsByElev: {},
            efsEndSpacingByElev: {},
            efsProtectedByElev: {},
            efsRequiredByElev: {},
            efsColumnSubMode: 'single',
            efsColumnMultiSpacing: 8,
            efsColumnMultiCount: null,
            elements: [
                {
                    id: 1,
                    type: 'polyline',
                    comments: 'efsWall',
                    points: [{ x: 0, y: 0 }, { x: 320, y: 0 }], // 32m elevation
                },
            ],
        })
    })

    it('enters Columns mode, switches to Multi-drop, reduces shadow dots, and drops them', () => {
        render(<EfsWorkspaceTools onChangeMode={() => {}} />)

        fireEvent.click(screen.getByRole('button', { name: /Columns/i }))
        expect(useStore.getState().tool).toBe('efsColumn')

        // Switch to Multi-drop — immediately previews from 0m -> 32m at 8m spacing = 3 candidates (8, 16, 24)
        fireEvent.click(screen.getByRole('button', { name: /Multi-drop/i }))
        expect(useStore.getState().efsColumnSubMode).toBe('multi')
        expect(screen.getByText('3/3')).toBeInTheDocument()

        // Reduce shadow dot count by 1 -> 2/3 (8m, 16m)
        fireEvent.click(screen.getByRole('button', { name: /Reduce column count/i }))
        expect(screen.getByText('2/3')).toBeInTheDocument()

        // Drop those 2 columns
        fireEvent.click(screen.getByRole('button', { name: /Drop 2 columns/i }))
        expect(useStore.getState().efsColumnsByElev[0]).toEqual([8, 16])

        // Wipe columns -> [] + inline Undo banner
        fireEvent.click(screen.getByRole('button', { name: /Wipe columns/i }))
        expect(useStore.getState().efsColumnsByElev[0]).toEqual([])
        expect(screen.getByText(/Columns wiped/i)).toBeInTheDocument()

        // Undo restores [8, 16]
        fireEvent.click(screen.getByRole('button', { name: /^Undo$/i }))
        expect(useStore.getState().efsColumnsByElev[0]).toEqual([8, 16])

        // Reset back to default spacing
        fireEvent.click(screen.getByRole('button', { name: /Reset \(8 m\)/i }))
        expect(useStore.getState().efsColumnsByElev[0]).toBeUndefined()
    })

    it('removes selected columns in Select mode with Undo', () => {
        useStore.setState({
            tool: 'selection',
            efsColumnsByElev: { 0: [4, 8, 12, 20] },
            efsSelectedColumns: { elevIdx: 0, indices: [1, 2] }, // 8m and 12m
        })
        render(<EfsWorkspaceTools onChangeMode={() => {}} />)

        expect(screen.getByText('2 columns selected')).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: /^Remove$/i }))
        expect(useStore.getState().efsColumnsByElev[0]).toEqual([4, 20])
        expect(screen.getByText(/Removed 2 columns/i)).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: /^Undo$/i }))
        expect(useStore.getState().efsColumnsByElev[0]).toEqual([4, 8, 12, 20])
    })

    it('shows Custom columns active in EfsPopup and preserves custom protection on spacing change', () => {
        useStore.setState({
            efsColumnsByElev: { 0: [5, 15] },
            efsProtectedByElev: { 0: [2], 1: [1] },
            convertedPoints: [
                {
                    id: 1,
                    comments: 'efsWall',
                    finalPoints: [{ x: 0, y: 0 }, { x: 32, y: 0 }],
                },
            ],
        })
        render(<EfsPopup docked />)

        expect(screen.getByText(/Custom columns active/i)).toBeInTheDocument()
        expect(screen.getByText(/2 interior · 3 bays/i)).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: /Edit columns/i }))
        expect(useStore.getState().tool).toBe('efsColumn')

        // Changing global spacing preserves custom elevation 0 protection, clears uniform elevation 1
        useStore.getState().setEfsColumnSpacing(10)
        expect(useStore.getState().efsProtectedByElev).toEqual({ 0: [2] })
    })
})
