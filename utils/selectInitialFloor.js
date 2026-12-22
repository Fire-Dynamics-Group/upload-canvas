/**
 * Pick the initial floor to open when loading a project:
 * 1. Explicit requestedFloorId (if provided and found)
 * 2. First floor with a persisted PDF (pdf_s3_key)
 * 3. First floor (floors[0]) or null
 */
export function selectInitialFloor(floors, requestedFloorId = null) {
    if (!Array.isArray(floors) || floors.length === 0) return null
    if (requestedFloorId) {
        const match = floors.find((f) => String(f.id) === String(requestedFloorId))
        if (match) return match
    }
    return floors.find((f) => Boolean(f?.pdf_s3_key)) || floors[0]
}
