/**
 * Determine which side of the wall obstruction a door's single-side leakage vent
 * sits on in canvas/FDS coordinates (+x right, +y down), matching
 * `points_to_fds_wall_points` and `generate_door_leakage_vents`.
 *
 * Horizontal walls span [y - wt, y]: default (flipSide=false) is y (+Y / Bottom),
 * flipped (flipSide=true) is y - wt (-Y / Top).
 * Vertical walls span [x, x + wt]: default (flipSide=false) is x (-X / Left),
 * flipped (flipSide=true) is x + wt (+X / Right).
 */
export function getDoorLeakageSideInfo(door, config = {}) {
    const pts = door?.points
    if (!Array.isArray(pts) || pts.length < 2) return null

    const dx = Math.abs(pts[1].x - pts[0].x)
    const dy = Math.abs(pts[1].y - pts[0].y)
    const horizontal = dx > dy
    const flipSide = Boolean(config?.flipSide)
    const bothSides = Boolean(config?.bothSides)

    if (bothSides) {
        return {
            orientation: horizontal ? 'horizontal' : 'vertical',
            bothSides: true,
            flipSide,
            sideLabel: 'Both sides',
            normals: horizontal
                ? [{ nx: 0, ny: 1 }, { nx: 0, ny: -1 }]
                : [{ nx: -1, ny: 0 }, { nx: 1, ny: 0 }],
        }
    }

    if (horizontal) {
        const ny = flipSide ? -1 : 1
        return {
            orientation: 'horizontal',
            bothSides: false,
            flipSide,
            sideLabel: flipSide ? 'Top (-Y)' : 'Bottom (+Y)',
            normals: [{ nx: 0, ny }],
        }
    }

    const nx = flipSide ? 1 : -1
    return {
        orientation: 'vertical',
        bothSides: false,
        flipSide,
        sideLabel: flipSide ? 'Right (+X)' : 'Left (-X)',
        normals: [{ nx, ny: 0 }],
    }
}
