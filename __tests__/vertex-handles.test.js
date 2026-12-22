import { describe, it, expect, beforeEach } from 'vitest'
import useStore from '../store/useStore'
import { getElementHandles, hitVertexHandle, applyVertexHandleDrag } from '../utils/vertexHandles'

describe('Selection Vertex Handles (#87)', () => {
    it('extracts 4 corner handles for a rect and reshapes opposite-corner bounds on drag', () => {
        const rectEl = { id: 'r1', type: 'rect', comments: 'mesh', points: [{ x: 10, y: 20 }, { x: 110, y: 120 }] }
        const handles = getElementHandles(rectEl)
        expect(handles).toHaveLength(4)
        expect(handles[0]).toEqual({ index: 0, x: 10, y: 20 })
        expect(handles[2]).toEqual({ index: 2, x: 110, y: 120 })

        const hit = hitVertexHandle(handles, { x: 13, y: 22 }, 10)
        expect(hit.index).toBe(0)

        // Drag top-left corner (index 0) to (30, 40) -> opposite corner is bottom-right (110, 120)
        const nextPts = applyVertexHandleDrag(rectEl, 0, { x: 30, y: 40 })
        expect(nextPts).toEqual([
            { x: 110, y: 120 },
            { x: 30, y: 40 },
        ])
    })

    it('keeps closed polyline closed when dragging vertex 0', () => {
        const poly = {
            id: 'p1',
            type: 'polyline',
            comments: 'obstruction',
            points: [
                { x: 0, y: 0 },
                { x: 100, y: 0 },
                { x: 100, y: 100 },
                { x: 0, y: 0 },
            ],
        }
        const handles = getElementHandles(poly)
        expect(handles).toHaveLength(3)

        const nextPts = applyVertexHandleDrag(poly, 0, { x: 10, y: 15 })
        expect(nextPts[0]).toEqual({ x: 10, y: 15 })
        expect(nextPts[3]).toEqual({ x: 10, y: 15 })
    })

    it('returns no handles for point elements', () => {
        expect(getElementHandles({ id: 'pt1', type: 'point', points: [{ x: 5, y: 5 }] })).toEqual([])
    })

    describe('undo/redo integration via changeElement', () => {
        beforeEach(() => {
            useStore.setState({
                elements: [{ id: 'w1', type: 'polyline', comments: 'obstruction', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }],
                past: [],
                future: [],
            })
        })

        it('commits reshaped points and supports undo/redo', () => {
            const orig = useStore.getState().elements[0]
            const updatedPts = applyVertexHandleDrag(orig, 1, { x: 150, y: 20 })
            useStore.getState().changeElement({ ...orig, points: updatedPts })

            expect(useStore.getState().elements[0].points[1]).toEqual({ x: 150, y: 20 })

            useStore.getState().undo()
            expect(useStore.getState().elements[0].points[1]).toEqual({ x: 100, y: 0 })

            useStore.getState().redo()
            expect(useStore.getState().elements[0].points[1]).toEqual({ x: 150, y: 20 })
        })
    })
})
