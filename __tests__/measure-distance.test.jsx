// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import useStore from '../store/useStore'
import Toolbar from '../Components/Toolbar'
import { formatMeasuredDistance } from '../utils/measureDistance'

describe('Non-destructive Measure Tool (#88)', () => {
    beforeEach(() => {
        useStore.setState({
            currentMode: 'fdsGen',
            tool: 'selection',
            comment: '',
            elements: [],
            pixelsPerMesh: 2.5,
            hasScale: true,
        })
    })

    it('computes calibrated metres from pixelsPerMesh without mutating scale', () => {
        // pixelsPerMesh = 2.5 -> pxPerM = 25 -> 100 px = 4.00 m
        const res = formatMeasuredDistance({ x: 0, y: 0 }, { x: 60, y: 80 }, 2.5, true)
        expect(res.distPx).toBe(100)
        expect(res.meters).toBeCloseTo(4.0, 5)
        expect(res.label).toBe('4.00 m')
    })

    it('flags uncalibrated drawings instead of inventing a metre value', () => {
        const res = formatMeasuredDistance({ x: 0, y: 0 }, { x: 30, y: 40 }, 1, false)
        expect(res.distPx).toBe(50)
        expect(res.meters).toBeNull()
        expect(res.label).toBe('50 px (uncalibrated)')
    })

    it('Toolbar Measure radio selects measure tool without adding elements or changing scale', () => {
        render(<Toolbar />)
        const measureRadio = screen.getByLabelText('Measure')
        fireEvent.click(measureRadio)
        expect(useStore.getState().tool).toBe('measure')
        expect(useStore.getState().elements).toHaveLength(0)
        expect(useStore.getState().pixelsPerMesh).toBe(2.5)
    })
})
