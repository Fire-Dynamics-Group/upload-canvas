export const FDS_VISIBILITY_CATEGORIES = [
    { key: 'obstruction', label: 'Walls', comments: ['obstruction'] },
    { key: 'mesh', label: 'Meshes', comments: ['mesh'] },
    { key: 'stairObstruction', label: 'Stair Walls', comments: ['stairObstruction'] },
    { key: 'stairMesh', label: 'Stair Meshes', comments: ['stairMesh'] },
    { key: 'landing', label: 'Landings', comments: ['landing'] },
    { key: 'door', label: 'Doors', comments: ['door'] },
    { key: 'fire', label: 'Fire', comments: ['fire'] },
    { key: 'extract', label: 'Extracts', comments: ['extract'] },
    { key: 'inlet', label: 'Inlets', comments: ['inlet'] },
    { key: 'sensors', label: 'Sensors', comments: ['sensorTree', 'fsaSensor'] },
]

const COMMENT_TO_CATEGORY = {}
for (const cat of FDS_VISIBILITY_CATEGORIES) {
    for (const c of cat.comments) {
        COMMENT_TO_CATEGORY[c] = cat.key
    }
}

export function getFdsElementCategory(comment) {
    return COMMENT_TO_CATEGORY[comment] || null
}

export function isFdsElementVisible(element, currentMode, hiddenCategories = [], isolatedCategory = null) {
    if (currentMode !== 'fdsGen') return true
    const cat = getFdsElementCategory(element?.comments)
    if (!cat) return true
    if (isolatedCategory) return cat === isolatedCategory
    return !hiddenCategories.includes(cat)
}

export function filterVisibleFdsElements(elements, currentMode, hiddenCategories = [], isolatedCategory = null) {
    if (currentMode !== 'fdsGen') return elements
    if (!isolatedCategory && (!hiddenCategories || hiddenCategories.length === 0)) return elements
    return elements.filter((el) => isFdsElementVisible(el, currentMode, hiddenCategories, isolatedCategory))
}
