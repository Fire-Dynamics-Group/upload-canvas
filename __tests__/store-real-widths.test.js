import { describe, it, expect, beforeEach, vi } from 'vitest'
import useStore from '../store/useStore'

if (typeof globalThis.localStorage === 'undefined') {
    globalThis.localStorage = { removeItem: vi.fn(), getItem: vi.fn(), setItem: vi.fn() }
}

describe('Store: Real Widths default', () => {
    beforeEach(() => {
        useStore.getState().resetProject()
    })

    it('defaults showRealWidths to on for a new session and new project', () => {
        expect(useStore.getState().showRealWidths).toBe(true)
    })

    it('resetProject turns Real Widths back on after the user toggles it off', () => {
        useStore.setState({ showRealWidths: true })
        useStore.getState().toggleShowRealWidths()
        expect(useStore.getState().showRealWidths).toBe(false)

        useStore.getState().resetProject()
        expect(useStore.getState().showRealWidths).toBe(true)
    })

    it('toggleShowRealWidths can turn Real Widths off', () => {
        useStore.setState({ showRealWidths: true })
        useStore.getState().toggleShowRealWidths()
        expect(useStore.getState().showRealWidths).toBe(false)
    })
})
