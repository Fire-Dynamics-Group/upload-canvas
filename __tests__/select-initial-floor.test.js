import { describe, it, expect } from 'vitest'
import { selectInitialFloor } from '../utils/selectInitialFloor'

describe('selectInitialFloor', () => {
    it('prefers the first floor with pdf_s3_key when floors[0] has no PDF', () => {
        const floors = [
            { id: 'f0', name: 'Level 1', pdf_s3_key: null },
            { id: 'f1', name: 'Fire Floor', pdf_s3_key: 'projects/p1/floors/f1/plan.pdf' },
        ]
        expect(selectInitialFloor(floors)?.id).toBe('f1')
    })

    it('honours requestedFloorId when provided', () => {
        const floors = [
            { id: 'f0', name: 'Level 1', pdf_s3_key: null },
            { id: 'f1', name: 'Fire Floor', pdf_s3_key: 'projects/p1/floors/f1/plan.pdf' },
        ]
        expect(selectInitialFloor(floors, 'f0')?.id).toBe('f0')
    })

    it('falls back to floors[0] when no floor has a PDF, and null when empty', () => {
        expect(selectInitialFloor([{ id: 'f0', pdf_s3_key: null }])?.id).toBe('f0')
        expect(selectInitialFloor([])).toBeNull()
    })
})
