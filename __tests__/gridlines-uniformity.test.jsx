// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render } from '@testing-library/react'
import Gridlines from '../Components/Gridlines'

describe('Gridlines pixel-snapping & Moiré prevention', () => {
    let drawnPaths
    let strokeWidth

    beforeEach(() => {
        drawnPaths = []
        strokeWidth = 0
        class RecordingPath2D {
            constructor(d = '') {
                this.d = d
            }
        }
        global.Path2D = RecordingPath2D
        HTMLCanvasElement.prototype.getContext = () => ({
            clearRect() {},
            stroke(path) {
                if (path && typeof path.d === 'string') drawnPaths.push(path.d)
            },
            set lineWidth(v) { strokeWidth = v },
            get lineWidth() { return strokeWidth },
            strokeStyle: '',
        })
    })

    it('snaps all line coordinates to .5 pixel centers with 1px stroke at fractional pixelsPerMesh', () => {
        render(
            <Gridlines
                pixelsPerMesh={6.83}
                dimensions={{ width: 200, height: 200 }}
                hasScale
                zoom={1}
            />,
        )

        expect(strokeWidth).toBe(1)
        const coords = drawnPaths.join(' ').match(/M [^ ]+/g) || []
        expect(coords.length).toBeGreaterThan(20)
        for (const cmd of coords) {
            const [, xy] = cmd.split(' ')
            const [x, y] = xy.split(',').map(Number)
            // Either x is 0 (horizontal line) with y ending in .5, or y is 0 (vertical line) with x ending in .5
            if (x === 0) {
                expect(y % 1).toBe(0.5)
            } else {
                expect(x % 1).toBe(0.5)
            }
        }
    })
})
