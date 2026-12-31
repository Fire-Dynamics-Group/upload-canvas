export const MESH_DIM_OUTSIDE_ALPHA = 0.22

function rectBounds(points) {
    if (!Array.isArray(points) || points.length < 2) return null
    const [p1, p2] = points
    if (!p1 || !p2) return null
    return {
        x: Math.min(p1.x, p2.x),
        y: Math.min(p1.y, p2.y),
        w: Math.abs(p2.x - p1.x),
        h: Math.abs(p2.y - p1.y),
    }
}

/**
 * Collect bounding boxes of all committed and in-progress mesh / stairMesh
 * rectangles so Canvas can dim non-meshed areas while keeping meshed regions bright.
 */
export function collectMeshDimBoxes({
    elements = [],
    isDrawing = false,
    tool = null,
    currentRect = [],
    guideLine = null,
    comment = null,
} = {}) {
    const dimBoxes = []
    for (const el of elements || []) {
        if (el?.type === 'rect' && el?.comments && el.comments.toLowerCase().includes('mesh')) {
            const box = rectBounds(el.points)
            if (box) dimBoxes.push(box)
        }
    }
    if (
        isDrawing &&
        tool === 'rect' &&
        Array.isArray(currentRect) &&
        currentRect.length === 1 &&
        guideLine &&
        comment &&
        comment.toLowerCase().includes('mesh')
    ) {
        const box = rectBounds([currentRect[0], guideLine])
        if (box) dimBoxes.push(box)
    }
    return dimBoxes
}
