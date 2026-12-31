/**
 * Compute a deterministic signature of all inputs that affect generated
 * sensorTree and fsaSensor elements (zoneConfig, doorRoles, and non-sensor geometry).
 */
export function computeSensorInputSignature({ elements = [], zoneConfig = {}, doorRoles = {} } = {}) {
    const geom = (elements || [])
        .filter((el) => el?.comments !== 'sensorTree' && el?.comments !== 'fsaSensor')
        .map((el) => ({
            id: el.id,
            c: el.comments,
            p: (el.points || []).map((pt) => [Math.round(pt.x * 100) / 100, Math.round(pt.y * 100) / 100]),
        }))

    const zones = Object.keys(zoneConfig || {})
        .sort()
        .map((k) => {
            const z = zoneConfig[k] || {}
            return {
                id: k,
                t: z.type,
                n: z.name,
                s: z.sensors !== false,
            }
        })

    const doors = Object.keys(doorRoles || {})
        .sort()
        .map((k) => [k, doorRoles[k]])

    return JSON.stringify({ geom, zones, doors })
}

/**
 * Determine whether existing canvas sensors are stale relative to current inputs
 * or missing zoneName tags.
 */
export function getSensorStaleStatus({
    elements = [],
    zoneConfig = {},
    doorRoles = {},
    sensorInputSignature = null,
} = {}) {
    const sensorTrees = (elements || []).filter((el) => el?.comments === 'sensorTree')
    const fsaSensors = (elements || []).filter((el) => el?.comments === 'fsaSensor')
    const hasSensors = sensorTrees.length > 0 || fsaSensors.length > 0

    if (!hasSensors) {
        return { hasSensors: false, isStale: false, reason: null }
    }

    if (sensorTrees.some((el) => !el?.zoneName)) {
        return { hasSensors: true, isStale: true, reason: 'missing_zone_labels' }
    }

    if (sensorInputSignature) {
        const current = computeSensorInputSignature({ elements, zoneConfig, doorRoles })
        if (current !== sensorInputSignature) {
            return { hasSensors: true, isStale: true, reason: 'inputs_changed' }
        }
    }

    return { hasSensors: true, isStale: false, reason: null }
}
