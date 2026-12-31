// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import useStore from '../store/useStore'
import FDSInputsPopup from '../Components/FDSInputsPopup'
import { computeShaftRect } from '../utils/shaftGeometry'

function setupStoreWithExtract(extractId) {
    const store = useStore.getState()
    store.addElement({
        id: extractId,
        type: 'line',
        points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
        comments: 'extract',
    })
}

function renderAndSwitchToExtractsTab() {
    render(<FDSInputsPopup handleUserInput={() => {}} />)
    const extractsTab = screen.getByText('Extracts')
    fireEvent.click(extractsTab)
}

describe('FDSInputsPopup: extract shaft config', () => {
    beforeEach(() => {
        useStore.setState({
            elements: [],
            extractConfig: {},
            highlightedExtractId: null,
        })
    })

    it('"Extracts" tab button renders', () => {
        render(<FDSInputsPopup handleUserInput={() => {}} />)
        expect(screen.getByText('Extracts')).toBeInTheDocument()
    })

    it('type dropdown has "Natural" and "Mechanical" options', () => {
        setupStoreWithExtract('extract-1')
        renderAndSwitchToExtractsTab()

        expect(screen.getByText('Natural')).toBeInTheDocument()
        expect(screen.getByText('Mechanical')).toBeInTheDocument()
    })

    it('when type is "mechanical", flow rate input appears', () => {
        setupStoreWithExtract('extract-1')
        useStore.setState({
            extractConfig: {
                'extract-1': {
                    type: 'mechanical',
                    flowRate: 3.0,
                    shaftWidth: 0.9,
                    shaftDepth: 0.9,
                    activation: 'always_open',
                    activationTime: null,
                },
            },
        })
        renderAndSwitchToExtractsTab()

        expect(screen.getByText('Flow Rate (m\u00B3/s):')).toBeInTheDocument()
    })

    it('shaft width and depth inputs render', () => {
        setupStoreWithExtract('extract-1')
        renderAndSwitchToExtractsTab()

        expect(screen.getByText('Shaft Width (m):')).toBeInTheDocument()
        expect(screen.getByText('Shaft Depth (m):')).toBeInTheDocument()
    })

    it('activation dropdown has "Always Open", "Timed", "Sprinkler"', () => {
        setupStoreWithExtract('extract-1')
        renderAndSwitchToExtractsTab()

        const options = screen.getAllByRole('option')
        const optionTexts = options.map(o => o.textContent)
        expect(optionTexts).toContain('Always Open')
        expect(optionTexts).toContain('Timed')
        expect(optionTexts).toContain('Sprinkler')
    })

    it('when type is "mechanical", TAU_V input appears', () => {
        setupStoreWithExtract('extract-1')
        useStore.setState({
            extractConfig: {
                'extract-1': {
                    type: 'mechanical',
                    flowRate: 3.0,
                    tauV: -10,
                    shaftWidth: 0.9,
                    shaftDepth: 0.9,
                    activation: 'always_open',
                    activationTime: null,
                },
            },
        })
        renderAndSwitchToExtractsTab()

        expect(screen.getByText('TAU_V (s):')).toBeInTheDocument()
    })

    it('when type is "natural", TAU_V input does not appear', () => {
        setupStoreWithExtract('extract-1')
        useStore.setState({
            extractConfig: {
                'extract-1': {
                    type: 'natural',
                    flowRate: 3.0,
                    shaftWidth: 0.9,
                    shaftDepth: 0.9,
                    activation: 'always_open',
                    activationTime: null,
                },
            },
        })
        renderAndSwitchToExtractsTab()

        expect(screen.queryByText('TAU_V (s):')).not.toBeInTheDocument()
    })

    it('when activation is "timed", activation time input appears', () => {
        setupStoreWithExtract('extract-1')
        useStore.setState({
            extractConfig: {
                'extract-1': {
                    type: 'natural',
                    flowRate: 3.0,
                    shaftWidth: 0.9,
                    shaftDepth: 0.9,
                    activation: 'timed',
                    activationTime: 60,
                },
            },
        })
        renderAndSwitchToExtractsTab()

        expect(screen.getByText('Activation Time (s):')).toBeInTheDocument()
    })

    it('flip shaft direction toggle updates extractConfig.flipDirection', () => {
        setupStoreWithExtract('extract-1')
        renderAndSwitchToExtractsTab()

        const checkbox = screen.getByLabelText('Flip shaft direction')
        expect(checkbox).not.toBeChecked()
        fireEvent.click(checkbox)
        expect(useStore.getState().extractConfig['extract-1'].flipDirection).toBe(true)
    })

    it('computeShaftRect uses shaftWidth and flips direction when flipDirection=true', () => {
        const opening = [{ x: 0, y: 0 }, { x: 100, y: 0 }]
        const centroid = { x: 50, y: 100 } // below opening -> default extends -Y (away)
        const normal = computeShaftRect(opening, 40, centroid, 60, false)
        expect(normal[0].x).toBeCloseTo(20)
        expect(normal[1].x).toBeCloseTo(80)
        expect(normal[2].y).toBeCloseTo(-40)

        const flipped = computeShaftRect(opening, 40, centroid, 60, true)
        expect(flipped[2].y).toBeCloseTo(40)
    })
})
