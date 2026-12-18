// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import useStore from '../store/useStore'
import FDSInputsPopup from '../Components/FDSInputsPopup'

function getInputAfterHeading(headingText) {
    const heading = screen.getByText(headingText)
    const input = heading.nextElementSibling
    if (!input || input.tagName !== 'INPUT') {
        throw new Error(`Expected <input> immediately after "${headingText}", got ${input?.tagName}`)
    }
    return input
}

describe('FDSInputsPopup: inputs preserve focus and allow smooth numeric editing', () => {
    beforeEach(() => {
        useStore.setState({
            fireFloorZ: '0',
            wallHeight: '2.7',
            fireFloorNumber: '1',
            totalFloors: '3',
            stairRoofZ: '10',
            topStoreyHeight: '2.7',
            aovMode: 'always_open',
            aovActivationTime: null,
            fireHRR: 1000,
            fireDimension: 1.5,
            fireHeightAboveFloor: 0.5,
            fireBase: 0.0,
            fireType: 'growing',
            fireGrowthRate: 'medium',
            fireCustomAlpha: null,
            commonCorridorMode: true,
            scenarioType: 'FSA',
            simEndTime: 1200,
            doorOpenings: { stair_open: 30 },
            includeSensors: true,
            corridorSensorHeights: [2.0],
            stairSensorHeights: [1.5, 2.0],
            fsaSensorHeights: [1.5],
            obstructionTransparency: { stairWalls: 0.25, stairRoof: 0.25, fireFloorWalls: 0.0 },
            extractConfig: {},
            inletConfig: {},
            elements: [
                { id: 'extract-1', type: 'line', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], comments: 'extract' },
                { id: 'inlet-1', type: 'line', points: [{ x: 0, y: 10 }, { x: 100, y: 10 }], comments: 'inlet' },
            ],
        })
    })

    it('General tab inputs keep focus across keystrokes', () => {
        render(<FDSInputsPopup handleUserInput={() => {}} onClose={() => {}} />)

        const wallHeightInput = getInputAfterHeading('Wall Height (m):')
        wallHeightInput.focus()
        expect(document.activeElement).toBe(wallHeightInput)

        fireEvent.change(wallHeightInput, { target: { value: '3' } })
        expect(document.activeElement).toBe(wallHeightInput)

        fireEvent.change(wallHeightInput, { target: { value: '3.' } })
        expect(document.activeElement).toBe(wallHeightInput)

        fireEvent.change(wallHeightInput, { target: { value: '3.2' } })
        expect(document.activeElement).toBe(wallHeightInput)
        expect(useStore.getState().wallHeight).toBe('3.2')
    })

    it('Fire tab numeric inputs keep focus and allow clearing / decimals before blur', () => {
        render(<FDSInputsPopup handleUserInput={() => {}} onClose={() => {}} />)
        fireEvent.click(screen.getByText('Fire'))

        const dimHeading = screen.getByText('Fire Dimension (m)')
        const dimInput = dimHeading.nextElementSibling.nextElementSibling
        expect(dimInput.tagName).toBe('INPUT')

        dimInput.focus()
        expect(document.activeElement).toBe(dimInput)

        // Clearing the field should not snap to "0" while typing
        fireEvent.change(dimInput, { target: { value: '' } })
        expect(document.activeElement).toBe(dimInput)
        expect(dimInput.value).toBe('')

        fireEvent.change(dimInput, { target: { value: '2.' } })
        expect(document.activeElement).toBe(dimInput)
        expect(dimInput.value).toBe('2.')

        fireEvent.change(dimInput, { target: { value: '2.4' } })
        fireEvent.blur(dimInput)
        expect(useStore.getState().fireDimension).toBe(2.4)
    })

    it('Scenario tab Sim End Time keeps focus across keystrokes', () => {
        render(<FDSInputsPopup handleUserInput={() => {}} onClose={() => {}} />)
        fireEvent.click(screen.getByText('Scenario'))

        const simInput = getInputAfterHeading('Simulation End Time (s):')
        simInput.focus()
        fireEvent.change(simInput, { target: { value: '' } })
        expect(document.activeElement).toBe(simInput)
        expect(simInput.value).toBe('')

        fireEvent.change(simInput, { target: { value: '1800' } })
        expect(document.activeElement).toBe(simInput)
        fireEvent.blur(simInput)
        expect(useStore.getState().simEndTime).toBe(1800)
    })

    it('Doors tab TimingInput keeps focus across keystrokes', () => {
        render(<FDSInputsPopup handleUserInput={() => {}} onClose={() => {}} />)
        fireEvent.click(screen.getByText('Doors'))

        const label = screen.getByText('Stair door open:')
        const input = label.nextElementSibling
        expect(input.tagName).toBe('INPUT')

        input.focus()
        fireEvent.change(input, { target: { value: '4' } })
        expect(document.activeElement).toBe(input)
        fireEvent.change(input, { target: { value: '45' } })
        expect(document.activeElement).toBe(input)
        fireEvent.blur(input)
        expect(useStore.getState().doorOpenings.stair_open).toBe(45)
    })

    it('Devices tab Corridor Sensor Heights keeps focus and allows typing comma-separated values', () => {
        render(<FDSInputsPopup handleUserInput={() => {}} onClose={() => {}} />)
        fireEvent.click(screen.getByText('Devices'))

        const input = screen.getByPlaceholderText('e.g. 2.0')
        input.focus()
        fireEvent.change(input, { target: { value: '1.5, ' } })
        expect(document.activeElement).toBe(input)
        expect(input.value).toBe('1.5, ')

        fireEvent.change(input, { target: { value: '1.5, 2.5' } })
        fireEvent.blur(input)
        expect(useStore.getState().corridorSensorHeights).toEqual([1.5, 2.5])
    })

    it('Extracts tab numeric inputs keep focus and allow negative TAU_V typing', () => {
        useStore.setState({
            extractConfig: {
                'extract-1': {
                    type: 'mechanical',
                    flowRate: 3.0,
                    tauV: -10,
                    shaftWidth: 0.9,
                    shaftDepth: 0.9,
                    openingHeight: 1.3,
                    openingBase: 0.9,
                    activation: 'always_open',
                    activationTime: null,
                },
            },
        })
        render(<FDSInputsPopup handleUserInput={() => {}} onClose={() => {}} />)
        fireEvent.click(screen.getByText('Extracts'))

        const tauLabel = screen.getByText('TAU_V (s):')
        const tauInput = tauLabel.querySelector('input')
        expect(tauInput).not.toBeNull()

        tauInput.focus()
        fireEvent.change(tauInput, { target: { value: '-' } })
        expect(document.activeElement).toBe(tauInput)
        expect(tauInput.value).toBe('-')

        fireEvent.change(tauInput, { target: { value: '-15' } })
        expect(document.activeElement).toBe(tauInput)
        fireEvent.blur(tauInput)
        expect(useStore.getState().extractConfig['extract-1'].tauV).toBe(-15)
    })

    it('Display tab transparency inputs keep focus across keystrokes', () => {
        render(<FDSInputsPopup handleUserInput={() => {}} onClose={() => {}} />)
        fireEvent.click(screen.getByText('Display'))

        const label = screen.getByText('Stair Walls:')
        const input = label.nextElementSibling
        input.focus()
        fireEvent.change(input, { target: { value: '0.' } })
        expect(document.activeElement).toBe(input)
        expect(input.value).toBe('0.')

        fireEvent.change(input, { target: { value: '0.5' } })
        fireEvent.blur(input)
        expect(useStore.getState().obstructionTransparency.stairWalls).toBe(0.5)
    })
})
