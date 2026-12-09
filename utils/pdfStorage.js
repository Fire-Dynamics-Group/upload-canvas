import { get, set, del } from 'idb-keyval'

const PDF_KEY = 'project-pdf'

export async function savePdfToIndexedDB(arrayBuffer) {
    try {
        await set(PDF_KEY, arrayBuffer)
    } catch (err) {
        console.warn('Failed to save PDF to IndexedDB:', err)
    }
}

export async function loadPdfFromIndexedDB() {
    try {
        return await get(PDF_KEY) || null
    } catch (err) {
        console.warn('Failed to load PDF from IndexedDB:', err)
        return null
    }
}

export async function clearPdfFromIndexedDB() {
    try {
        await del(PDF_KEY)
    } catch (err) {
        console.warn('Failed to clear PDF from IndexedDB:', err)
    }
}

const gaPdfKey = (projectId) => (projectId ? `project-ga-pdf-${projectId}` : 'project-ga-pdf-scratch')

export async function saveGaPdfToIndexedDB(arrayBuffer, fileName, projectId = null) {
    try {
        await set(gaPdfKey(projectId), { arrayBuffer, fileName })
    } catch (err) {
        console.warn('Failed to save GA PDF to IndexedDB:', err)
    }
}

export async function loadGaPdfFromIndexedDB(projectId = null) {
    try {
        return await get(gaPdfKey(projectId)) || null
    } catch (err) {
        console.warn('Failed to load GA PDF from IndexedDB:', err)
        return null
    }
}

export async function clearGaPdfFromIndexedDB(projectId = null) {
    try {
        await del(gaPdfKey(projectId))
    } catch (err) {
        console.warn('Failed to clear GA PDF from IndexedDB:', err)
    }
}
