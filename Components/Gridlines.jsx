import { useEffect, useRef } from 'react'
import useStore from '../store/useStore'

// TODO: send in 
// eslint-disable-next-line react/prop-types
function Gridlines({pixelsPerMesh, dimensions, hasScale, zoom = 1}) {
    const canvasRef = useRef(null)
    const currentMode = useStore((state) => state.currentMode)
    const efsShowScaleGrid = useStore((state) => state.efsShowScaleGrid)
    const showGrid = currentMode === 'efs' ? efsShowScaleGrid : true

    const canvasWidth = dimensions.width
    const canvasHeight = dimensions.height
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1
    const scale = zoom * dpr
    const backingWidth = canvasWidth ? Math.max(1, Math.round(canvasWidth * scale)) : 0
    const backingHeight = canvasHeight ? Math.max(1, Math.round(canvasHeight * scale)) : 0

    useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas) return
        const context = canvas.getContext('2d')
        context.clearRect(0, 0, canvas.width, canvas.height)
        if (hasScale && showGrid && Number.isFinite(pixelsPerMesh) && pixelsPerMesh > 1) {
            const stepPx = pixelsPerMesh * scale
            if (stepPx < 2) return
            const rows = Math.floor(canvas.height / stepPx)
            const cols = Math.floor(canvas.width / stepPx)
            const pathParts = []
            // Snap each line to a device-pixel center (+0.5) with 1px stroke
            // so fractional scales never create periodic Moiré / 2px bands.
            for (let i = 0; i < rows; i++) {
                const y = Math.floor((i + 1) * stepPx) + 0.5
                pathParts.push(`M 0,${y} h ${canvas.width}`)
            }
            for (let i = 0; i < cols; i++) {
                const x = Math.floor((i + 1) * stepPx) + 0.5
                pathParts.push(`M ${x},0 v ${canvas.height}`)
            }
            if (pathParts.length > 0) {
                context.lineWidth = 1
                context.strokeStyle = 'rgba(0, 0, 0, 0.14)'
                context.stroke(new Path2D(pathParts.join(' ')))
            }
        }
    }, [pixelsPerMesh, hasScale, currentMode, showGrid, dimensions, zoom, scale, backingWidth, backingHeight])

    return (
        <>
            <canvas 
                ref={canvasRef}
                width={backingWidth}
                height={backingHeight}
                style={{ width: canvasWidth * zoom, height: canvasHeight * zoom }}
                className='bg-transparent top-0 left-0 absolute z-[5] pointer-events-none'
            />
        </>
    )
}

export default Gridlines
