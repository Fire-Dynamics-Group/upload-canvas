import Image from 'next/image';
import { flushSync } from 'react-dom'
import Canvas from '../Components/Canvas'
import EfsElevationOverlay from '../Components/EfsElevationOverlay'
import { useEffect, useRef, useState, useCallback } from 'react'
import FDRobot from '../Components/FDRobot'
import useStore from '../store/useStore'
import ModePopup from '../Components/ModePopup'
import Toolbar from '../Components/Toolbar'
import ErrorPopup from '../Components/ErrorPopup'
import ViewTabs from '../Components/ViewTabs'
import ReliabilityResultsView from '../Components/ReliabilityResultsView'
import ThreeView from '../Components/ThreeView'
import FdsCodeView from '../Components/FdsCodeView'

import ProjectDashboard from '../Components/ProjectDashboard'
import useUserName from '../hooks/useUserName'
import useCanvasPan from '../hooks/useCanvasPan'
import { isDbBacked, autosaveSnapshot } from '../store/persistenceModes'
import { savePdfToIndexedDB, loadPdfFromIndexedDB } from '../utils/pdfStorage'
import { renderPdfToImageData } from '../utils/renderPdfToImageData'
import { computeFramingScroll, elementPixelBox } from '../utils/viewportFraming'
import { useRouter } from 'next/router'
import Link from 'next/link'
import MacsBanner from '../Components/MacsBanner'
import { createHandoffProject, settingsForFloorlessOpen, readHandoffPrefill, formatMacsPrefill } from '../utils/macsHandoff'
import {
  createProject,
  getHandoff,
  getMacsRuns,
  saveProjectToServer,
  loadProject,
  loadFloorDetail,
  uploadFloorPdf,
  getFloorPdfUrl,
} from '../Components/ApiCalls'
import { wouldWipeElements } from '../utils/persistenceSafeguards'
import { describeSaveStatus } from '../utils/saveStatus'



// Check if we're in the browser environment
const isBrowser = typeof window !== "undefined";

// Only import pdfjs if we're in the browser. A failed worker bundle must not
// take the whole page down (tests and odd bundlers surface that as a throw).
let pdfjs;
if (isBrowser) {
  try {
    pdfjs = require('pdfjs-dist/webpack');
    pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.js';
  } catch (err) {
    pdfjs = null
  }
}

// Error thrown by loadPdfDocument with a user-facing `message` already chosen.
class PdfLoadError extends Error {
  constructor(message, cause) {
    super(message)
    this.name = 'PdfLoadError'
    this.cause = cause
  }
}

// A 502/503/504 from the storage edge, or a "Failed to fetch" TypeError from a
// CORS/network failure, both mean the S3/MinIO bucket is unreachable right now
// (e.g. cold-starting or down). These are worth retrying.
const isTransientPdfError = (err) => {
  if (err?.status === 502 || err?.status === 503 || err?.status === 504) return true
  const msg = `${err?.message || ''} ${err?.details || ''}`
  return /failed to fetch|networkerror|load failed|network error/i.test(msg)
}

// Map a raw pdfjs/network error to a message a user can act on. A bucket outage
// surfaces in the browser as a CORS error, which is misleading — say what's
// actually wrong instead.
const friendlyPdfError = (err) => {
  if (isTransientPdfError(err)) {
    return 'The file storage service is temporarily unavailable. Please try again in a moment.'
  }
  if (err?.name === 'MissingPDFException' || err?.status === 404) {
    return 'The plan PDF could not be found in storage.'
  }
  return err?.message || 'Failed to load the plan PDF.'
}

// Load a PDF, retrying transient storage/network failures with a short backoff
// before giving up. On failure throws a PdfLoadError whose message is safe to
// show the user.
const loadPdfDocument = async (pdfjs, source, maxAttempts = 3) => {
  let lastErr
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await pdfjs.getDocument(source).promise
    } catch (err) {
      lastErr = err
      if (!isTransientPdfError(err) || attempt === maxAttempts) break
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
    }
  }
  throw new PdfLoadError(friendlyPdfError(lastErr), lastErr)
}

export default function Home() {
  const router = useRouter()
  let dev_mode = true
  const [hasMounted, setHasMounted] = useState(false)
  const stageRef = useRef(null)
  const [canvasZoom, setCanvasZoom] = useState(1)
  const zoomRef = useRef(1)
  const toolbarRef = useRef(null)
  const [bottomClearance, setBottomClearance] = useState(144)
  useEffect(() => { setHasMounted(true) }, [])
  const { userName, userId, needsName } = useUserName()
  const [uploading, setUploading] = useState(false)
  const [selectedImage, setSelectedImage] = useState("")
  const [selectedFile, setSelectedFile] = useState()
  const [isContinuing, setIsContinuing] = useState(false)
  const [isLoadingFromServer, setIsLoadingFromServer] = useState(false)
  const canvasDimensions = useStore((state) => state.canvasDimensions)
  const setCanvasDimensions = useStore((state) => state.setCanvasDimensions)
  const comment = useStore((state) => state.comment)
  const setComment = useStore((state) => state.setComment)

  const [showModePopup, setShowModePopup] = useState(false)
  const currentMode = useStore((state) => state.currentMode)
  const viewMode = useStore((state) => state.viewMode)
  useCanvasPan(stageRef, Boolean(selectedFile) && viewMode === '2d')
  const setPdfCanvasRef = useStore((state) => state.setPdfCanvasRef)
  const pdfCanvasRefLocal = useRef(null)
  useEffect(() => { setPdfCanvasRef(pdfCanvasRefLocal) }, [setPdfCanvasRef])

  const pdfCanvasRef = useStore((state) => state.pdfCanvasRef)

  const tool = useStore((state) => state.tool)
  useEffect(() => {
    zoomRef.current = 1
    setCanvasZoom(1)
  }, [selectedFile, canvasDimensions.width, canvasDimensions.height])
  useEffect(() => {
    const stage = stageRef.current
    if (!stage || !selectedFile || viewMode !== '2d') return
    const handleWheel = (event) => {
      if (!event.ctrlKey || event.target.tagName !== 'CANVAS') return
      event.preventDefault()
      const previous = zoomRef.current
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1)
      const next = Math.min(4, Math.max(0.25, previous * Math.exp(-delta * 0.002)))
      const rect = stage.getBoundingClientRect()
      const x = (event.clientX - rect.left) / previous
      const y = (event.clientY - rect.top) / previous
      const left = window.scrollX + x * (next - previous)
      const top = window.scrollY + y * (next - previous)
      zoomRef.current = next
      flushSync(() => setCanvasZoom(next))
      window.scrollTo({ left, top, behavior: 'instant' })
    }
    stage.addEventListener('wheel', handleWheel, { passive: false })
    return () => stage.removeEventListener('wheel', handleWheel)
  }, [selectedFile, viewMode])
  useEffect(() => {
    const toolbar = toolbarRef.current
    if (!toolbar) return
    const observer = new ResizeObserver(() => {
      setBottomClearance(Math.max(144, toolbar.getBoundingClientRect().height + 32))
    })
    observer.observe(toolbar)
    return () => observer.disconnect()
  }, [selectedFile, tool, viewMode])
  const setTool = useStore((state) => state.setTool)

  const elements = useStore((state) => state.elements)
  const pixelsPerMesh = useStore((state) => state.pixelsPerMesh)
  // Highlighted element ids — set while configuring a specific element in the
  // docked inputs panel. Used to auto-frame that element beside the panel.
  const highlightedDoorId = useStore((state) => state.highlightedDoorId)
  const highlightedExtractId = useStore((state) => state.highlightedExtractId)
  const highlightedInletId = useStore((state) => state.highlightedInletId)
  const highlightedLandingId = useStore((state) => state.highlightedLandingId)
  const setPdfData = useStore((state) => state.setPdfData)
  const pdfData = useStore((state) => state.pdfData)
  const isPdfGreyscale = useStore((state) => state.isPdfGreyscale)
  const toggleIsPdfGreyscale = useStore((state) => state.toggleIsPdfGreyscale)
  const efsActivePlan = useStore((state) => state.efsActivePlan)
  const efsGaPlan = useStore((state) => state.efsGaPlan)
  const efsElevationSheets = useStore((state) => state.efsElevationSheets)
  const efsActiveElevationSheetId = useStore((state) => state.efsActiveElevationSheetId)
  const efsElevationPdfById = useStore((state) => state.efsElevationPdfById)
  const resetProject = useStore((state) => state.resetProject)

  // Project persistence state
  const projectId = useStore((state) => state.projectId)
  const floorId = useStore((state) => state.floorId)
  const projectName = useStore((state) => state.projectName)
  const saveStatus = useStore((state) => state.saveStatus)
  const setProjectId = useStore((state) => state.setProjectId)
  const setFloorId = useStore((state) => state.setFloorId)
  const setProjectName = useStore((state) => state.setProjectName)
  const setSaveStatus = useStore((state) => state.setSaveStatus)
  const buildSavePayload = useStore((state) => state.buildSavePayload)
  const hydrateFromServer = useStore((state) => state.hydrateFromServer)
  const timeEqInputs = useStore((state) => state.timeEqInputs)
  const macsPrefill = formatMacsPrefill(timeEqInputs)


  // --- Consume MACs handoff from query (?handoff=<id>) ---
  const hasProcessedHandoff = useRef(false)
  useEffect(() => {
    const handoffParam = router.query?.handoff || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('handoff') : null)
    if (!handoffParam || hasProcessedHandoff.current) return
    hasProcessedHandoff.current = true

    async function processHandoff() {
      try {
        useStore.getState().setCurrentMode('timeEq')
        const handoff = await getHandoff(handoffParam)
        if (handoff?.run) {
          const run = handoff.run
          const batch = run?.outputs?.macs_batch || handoff.macs_batch
          const defaultName = (
            batch?.project_name?.trim() ||
            run?.project_name?.trim() ||
            (run?.label && run.label !== 'MACS Run' ? run.label.trim() : null) ||
            batch?.name?.trim() ||
            (run?.section ? `Structural Fire - ${run.section}` : 'Structural Fire Assessment')
          )
          const result = await createHandoffProject({
            name: defaultName,
            createdBy: userName || userId || run?.windows_user || null,
            handoffId: handoffParam,
            run,
            batch,
          })
          useStore.getState().setTimeEqInputs(result.applied)
          useStore.getState().setMacsBatch(result.batch ?? null)
          const dest = result.alreadyClaimed
            ? `/structural-fire?project=${result.projectId}`
            : `/?project=${result.projectId}`
          router.replace(dest)
          return
        }
      } catch (err) {
        if (err.status === 409 && err.claimedByProjectId) {
          router.replace(`/structural-fire?project=${err.claimedByProjectId}`)
          return
        } else if (err.status === 404) {
          useStore.getState().setMacsNotice({
            type: 'error',
            message: 'MACS handoff not found.',
          })
        } else if (err.status === 410) {
          useStore.getState().setMacsNotice({
            type: 'error',
            message: 'MACS handoff has expired. Please run MACs in i-macs and send again.',
          })
        } else {
          useStore.getState().setMacsNotice({
            type: 'error',
            message: err.message || 'Failed to process MACs handoff.',
          })
        }
      }
    }
    processHandoff()
  }, [router.query])

  // --- Consume project deep-link from query (?project=<id> or ?projectId=<id>) ---
  const hasProcessedProject = useRef(false)
  useEffect(() => {
    const projectParam = router.query?.project || router.query?.projectId ||
      (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('project') || new URLSearchParams(window.location.search).get('projectId') : null)
    if (!projectParam || hasProcessedProject.current) return
    hasProcessedProject.current = true

    async function processProjectDeepLink() {
      useStore.getState().setCurrentMode('timeEq')
      await handleSelectProject(projectParam)
    }
    processProjectDeepLink()
  }, [router.query])


    // --- Clear stale legacy localStorage (elements exist but no projectId) ---
  const hasCheckedLegacy = useRef(false)
  useEffect(() => {
    if (hasCheckedLegacy.current) return
    hasCheckedLegacy.current = true
    if (!projectId && elements.length > 0) {
      console.log('Clearing stale legacy localStorage (no projectId but elements exist)')
      resetProject()
    }
  }, [projectId, elements, resetProject])

  // Auto-load removed — users now pick projects from the dashboard

  // --- Debounced auto-save ---
  const saveTimerRef = useRef(null)
  const lastSavedRef = useRef(null)

  // Memoize the auto-save function
  const triggerAutoSave = useCallback(() => {
    // Only DB-backed modes with a project attached auto-save (see persistenceModes.js)
    if (!useStore.getState().shouldAutoSave()) return
    const currentProjectId = useStore.getState().projectId

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(async () => {
      const payload = useStore.getState().buildSavePayload()

      // Safeguard: the save endpoint is a delete-then-recreate of the floor, so
      // an empty-elements autosave deletes saved geometry. Skip a save that
      // would wipe a floor previously saved with elements (a transient in-memory
      // blank), comparing against the last successfully-saved payload.
      const previousSaved = lastSavedRef.current ? JSON.parse(lastSavedRef.current) : null
      if (wouldWipeElements(payload, previousSaved)) {
        console.warn('Skipping autosave: would wipe saved geometry with an empty floor')
        return
      }

      const payloadStr = JSON.stringify(payload)

      // Skip if nothing changed
      if (payloadStr === lastSavedRef.current) return

      useStore.getState().setSaveStatus("saving")
      try {
        await saveProjectToServer(currentProjectId, payload)
        lastSavedRef.current = payloadStr
        useStore.getState().setSaveStatus("saved")
        // Clear "saved" indicator after 2s
        setTimeout(() => useStore.getState().setSaveStatus(null), 2000)
      } catch (err) {
        console.error('Auto-save failed:', err)
        useStore.getState().setSaveStatus("error")
      }
    }, 2000)
  }, [])

  // Subscribe to state changes for auto-save (debounced)
  useEffect(() => {
    let prevSnapshot = null
    const unsub = useStore.subscribe((state) => {
      // Skip while no project is attached or the mode is scratch (radiation/efs)
      if (!state.shouldAutoSave()) return
      // The active mode's registry handler says which fields count as a change
      const fields = autosaveSnapshot(state)
      if (!fields) return
      const snapshot = JSON.stringify(fields)
      if (snapshot !== prevSnapshot) {
        prevSnapshot = snapshot
        triggerAutoSave()
      }
    })
    return () => unsub()
  }, [triggerAutoSave])

  // Auto-frame the element being configured. When a door/extract/inlet/landing
  // is highlighted from the docked inputs panel, scroll so it sits in the clear
  // area beside the panel instead of behind it. window.scrollTo today; this is
  // the seam the planned canvas pan/zoom will replace (see computeFramingScroll).
  useEffect(() => {
    const id = highlightedDoorId ?? highlightedExtractId ?? highlightedInletId ?? highlightedLandingId
    if (id == null || typeof window === 'undefined') return
    const box = elementPixelBox(elements.find((el) => el.id === id))
    if (!box) return
    const panelWidth = Math.min(384, window.innerWidth * 0.9) // SidePanel w-96 / max-w-90vw
    const { left, top } = computeFramingScroll(
      { x: box.x * zoomRef.current, y: box.y * zoomRef.current, width: box.width * zoomRef.current, height: box.height * zoomRef.current },
      { width: window.innerWidth, height: window.innerHeight },
      { side: 'right', width: panelWidth },
    )
    window.scrollTo({ left, top, behavior: 'smooth' })
  }, [highlightedDoorId, highlightedExtractId, highlightedInletId, highlightedLandingId, elements])

  const activeElevationSheet = (efsElevationSheets || []).find((sheet) => sheet.id === efsActiveElevationSheetId)
  const activeElevationPdf = activeElevationSheet ? efsElevationPdfById?.[activeElevationSheet.id] : null
  const showingElevation = currentMode === 'efs' && efsActivePlan === 'elevation' && Boolean(activeElevationPdf?.pdfData)
  const showingGaPlan = !showingElevation && currentMode === 'efs' && efsActivePlan === 'ga' && Boolean(efsGaPlan?.pdfData)
  const activeDimensions = showingElevation
    ? { width: activeElevationPdf.width, height: activeElevationPdf.height }
    : showingGaPlan
    ? { width: efsGaPlan.width, height: efsGaPlan.height }
    : canvasDimensions

  useEffect(() => {
    const canvas = pdfCanvasRefLocal.current
    if (!canvas) return
    const activePdf = showingElevation ? activeElevationPdf?.pdfData : showingGaPlan ? efsGaPlan?.pdfData : pdfData
    const img = activePdf ? (isPdfGreyscale ? activePdf.greyscaled : activePdf.coloured) : null
    if (!img) return
    if (canvas.width !== img.width) canvas.width = img.width
    if (canvas.height !== img.height) canvas.height = img.height
    const ctx = canvas.getContext('2d')
    if (ctx) ctx.putImageData(img, 0, 0)
  }, [showingElevation, activeElevationPdf, showingGaPlan, efsGaPlan, pdfData, isPdfGreyscale])

  console.log("elements log: ", elements)

  // Shared function to render a PDF onto the canvas from any source
  const renderPdf = async (pdfSource, skipScale = false) => {
    const pdfjs = await import('pdfjs-dist/build/pdf')

    // pdfjs accepts a URL string or {data: ArrayBuffer}
    const source = typeof pdfSource === 'string' ? pdfSource : { data: pdfSource }
    const pdf = await loadPdfDocument(pdfjs, source)
    const page = await pdf.getPage(1)

    const getCanvas = () => pdfCanvasRefLocal.current || pdfCanvasRef?.current || useStore.getState().pdfCanvasRef?.current
    let canvas = getCanvas()
    if (!canvas) {
      for (let i = 0; i < 20 && !getCanvas(); i++) {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      canvas = getCanvas()
    }
    if (!canvas) {
      console.warn('pdfCanvasRef is not mounted yet; skipping canvas render')
      return
    }
    const context = canvas.getContext('2d')
    const scale = 1.5
    const viewport = page.getViewport({ scale })

    canvas.height = viewport.height
    canvas.width = viewport.width
    setCanvasDimensions({ width: canvas.width, height: canvas.height })

    // Ensure solid white background before rendering PDF
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)

    await page.render({ canvasContext: context, viewport }).promise
    console.log('Page rendered')

    const colouredImageData = context.getImageData(0, 0, canvas.width, canvas.height)
    const cdata = colouredImageData.data
    for (let i = 0; i < cdata.length; i += 4) {
      const a = cdata[i + 3]
      if (a < 255) {
        const alpha = a / 255
        cdata[i] = Math.round(cdata[i] * alpha + 255 * (1 - alpha))
        cdata[i + 1] = Math.round(cdata[i + 1] * alpha + 255 * (1 - alpha))
        cdata[i + 2] = Math.round(cdata[i + 2] * alpha + 255 * (1 - alpha))
        cdata[i + 3] = 255
      }
    }
    const greyScaledImageData = context.getImageData(0, 0, canvas.width, canvas.height)
    const data = greyScaledImageData.data
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3]
      let r = data[i]
      let g = data[i + 1]
      let b = data[i + 2]
      if (a < 255) {
        const alpha = a / 255
        r = Math.round(r * alpha + 255 * (1 - alpha))
        g = Math.round(g * alpha + 255 * (1 - alpha))
        b = Math.round(b * alpha + 255 * (1 - alpha))
      }
      const avg = (r + g + b) / 3
      data[i] = avg
      data[i + 1] = avg
      data[i + 2] = avg
      data[i + 3] = 255
    }
    context.putImageData(greyScaledImageData, 0, 0)
    toggleIsPdfGreyscale(true)
    setSelectedFile(true)
    setShowUploadScreen(false)
    setPdfData({ coloured: colouredImageData, greyscaled: greyScaledImageData })

    if (skipScale) {
      setTool("selection")
      setComment(useStore.getState().currentMode === 'efs' ? '' : 'obstruction')
    }
  }

  const handleFileChange = async (event) => {
    const file = event.target.files[0]
    if (!file) return

    const arrayBuffer = await file.arrayBuffer()
    const hasCalibratedScale = useStore.getState().pixelsPerMesh !== 1

    // Render using a URL (pdfjs prefers this for File objects)
    await renderPdf(URL.createObjectURL(file), isContinuing && hasCalibratedScale)

    // Only persist/upload the PDF for DB-backed modes. Non-DB modes
    // (radiation/efs) are scratch — the plan must not survive a reload, so
    // it never reaches IndexedDB or S3. See persistenceModes.js.
    const mode = useStore.getState().currentMode
    if (isDbBacked(mode)) {
      // Cache raw PDF bytes in IndexedDB for later restore
      savePdfToIndexedDB(arrayBuffer)

      let currentProjectId = useStore.getState().projectId
      let currentFloorId = useStore.getState().floorId

      // A handoff project exists before the plan does. Create the floor from
      // the store so the prefilled member inputs are what gets saved.
      if (currentProjectId && !currentFloorId) {
        try {
          const saved = await saveProjectToServer(currentProjectId, useStore.getState().buildSavePayload())
          currentFloorId = saved?.floors?.[0]?.id || null
          if (currentFloorId) setFloorId(currentFloorId)
          lastSavedRef.current = JSON.stringify(useStore.getState().buildSavePayload())
        } catch (err) {
          console.error('Failed to create floor for PDF upload:', err)
          setSaveStatus('create-failed')
          return
        }
      }

      // If no project yet, create one + initial floor via bulk save
      if (!currentProjectId) {
        try {
          const name = useStore.getState().projectName || "Untitled Project"
          const handoffId = useStore.getState().handoffId
          const project = await createProject(name, userId, mode, handoffId)
          currentProjectId = project.id
          if (handoffId) {
            useStore.getState().setHandoffId(null)
          }
          // Do an initial save to create floor 0
          const saved = await saveProjectToServer(currentProjectId, {
            name,
            settings: {},
            floors: [{ floor_number: 0, name: "Fire Floor", elements: [] }],
          })
          currentFloorId = saved.floors[0]?.id
          setProjectId(currentProjectId)
          setFloorId(currentFloorId)
          setProjectName(name)
          if (mode === 'timeEq') {
            try {
              const runs = await getMacsRuns(currentProjectId)
              useStore.getState().setMacsRuns(runs)
            } catch (_) {}
          }
        } catch (err) {
          console.error('Failed to create project:', err)
          // Surface it: without a projectId autosave never arms, so the user
          // would otherwise draw a whole plan that is never persisted (issue #3).
          setSaveStatus('create-failed')
          return
        }
      }

      // Upload to S3
      if (currentProjectId && currentFloorId) {
        try {
          const pdfFile = new File([arrayBuffer], 'plan.pdf', { type: 'application/pdf' })
          await uploadFloorPdf(currentProjectId, currentFloorId, pdfFile)
          console.log('PDF uploaded to S3')
        } catch (err) {
          console.error('Failed to upload PDF to S3:', err)
          setSaveStatus('pdf-failed')
        }
      }
    }
  }

  const handleButtonClick = (e) => {
    e.stopPropagation();
  };


  const menuOverlay = currentMode === 'efs' ? <Toolbar setShowModePopup={setShowModePopup} /> : (<>

<div className="fixed bottom-0 left-0 right-0 bg-gray-800 text-white z-30 h-5vh" onClick={handleButtonClick}>
  <svg
    className="w-full h-1"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 1440 320"
    style={{ zIndex: -1 }}
  >
    <polygon
      points="0 0 1440 0 1440 120"
      className="fill-current bg-gray-900"
    />
    <polygon
      points="1440 0 0 0 0 120"
      className="fill-current bg-gray-800"
    />
  </svg>
  {/* Pin the toolbar as a true fixed overlay anchored to the viewport bottom,
      so it can't drift off-screen (the old `relative absolute` with no anchors
      did). It carries its own solid background so the tools always sit on a bar.
      flex-wrap lets it reflow rather than overflow on small/zoomed views. */}
  <div ref={toolbarRef} className="fixed bottom-0 left-0 right-0 flex flex-wrap justify-center items-center gap-1 py-2 z-[100] bg-gray-800 text-white">
    <Toolbar setShowModePopup={setShowModePopup}/>
  </div>
</div>

    </>
)


  const handleModeSelected = (mode) => {
    // Just navigate — the store has already detached the project (setCurrentMode).
    // DB-backed modes land on their own dashboard; scratch modes go to upload.
    setSelectedFile(undefined)
    setIsContinuing(false)
    setShowUploadScreen(!isDbBacked(mode))
  }

  const handleBackToDashboard = () => {
    // Go back to dashboard without destroying project data
    setSelectedFile(undefined)
    setIsContinuing(false)
    setShowUploadScreen(false)
  }

  const [showUploadScreen, setShowUploadScreen] = useState(false)

  const handleNewProject = async (name) => {
    if (selectedFile) {
      if (!window.confirm('Start a new project? All current progress will be cleared.')) return
    }
    resetProject()
    setSelectedFile(undefined)
    setIsContinuing(false)
    if (name) setProjectName(name)

    if (currentMode === 'timeEq') {
      try {
        const created = await createProject(name || 'Structural Fire Assessment', userId, 'timeEq')
        router.push(`/structural-fire?project=${created.id}`)
        return
      } catch (err) {
        console.error('Failed to create structural fire project:', err)
      }
    }

    setShowUploadScreen(true)
  }

  const handleSelectProject = async (projectId) => {
    setIsLoadingFromServer(true)
    try {
      const project = await loadProject(projectId)
      const floor = project.floors?.[0]

      if (project.mode) {
        useStore.getState().setCurrentMode(project.mode)
      }

      if (!floor) {
        // Project exists (e.g. from MACS handoff) but has no floor or drawing yet.
        // Hydrate this project's settings in the same update that attaches it,
        // so autosave cannot post another project's inputs or an empty store.
        const prefill = readHandoffPrefill(project.id)
        const hydrated = settingsForFloorlessOpen(project, prefill)
        const current = useStore.getState()
        useStore.setState({
          projectId,
          floorId: null,
          projectName: project.name,
          timeEqInputs: hydrated.timeEqInputs,
          timeEqResult: hydrated.timeEqResult,
          macsBatch: hydrated.macsBatch,
          elements: [],
          elementsByMode: { ...(current.elementsByMode || {}), [current.currentMode]: [] },
          pixelsPerMesh: 1,
          originPixels: null,
        })
        lastSavedRef.current = JSON.stringify(useStore.getState().buildSavePayload())
        setSelectedFile(null)
        setIsContinuing(true)
        setShowUploadScreen(true)
        if (project.mode === 'timeEq') {
          try {
            const runs = await getMacsRuns(projectId)
            useStore.getState().setMacsRuns(runs)
          } catch (_) {}
        }
        return
      }

      const floorDetail = await loadFloorDetail(projectId, floor.id)
      hydrateFromServer(project, floorDetail)

      // Seed the last-saved baseline with what we just loaded, so the empty-save
      // guard knows the DB already holds geometry. Without this, an empty-elements
      // autosave fired before the first real save (previousSaved === null) could
      // wipe the loaded floor.
      lastSavedRef.current = JSON.stringify(useStore.getState().buildSavePayload())

      if (project.mode === 'timeEq') {
        try {
          const runs = await getMacsRuns(projectId)
          useStore.getState().setMacsRuns(runs)
        } catch (_) {}
      }

      if (floor.pdf_s3_key) {
        const { url } = await getFloorPdfUrl(projectId, floor.id)
        const hasCalibratedScale = typeof floorDetail?.pixels_per_mesh === 'number' && floorDetail.pixels_per_mesh > 0 && floorDetail.pixels_per_mesh !== 1.0
        await renderPdf(url, hasCalibratedScale)
      } else {
        // No PDF yet - go to upload screen
        setIsContinuing(true)
      }
      if (project.mode === 'efs') {
        const gaFloor = (project.floors || []).find((f) => f.floor_number === 1 || f.name === 'GA Plan')
        if (gaFloor?.pdf_s3_key) {
          try {
            const { url: gaUrl } = await getFloorPdfUrl(projectId, gaFloor.id)
            const gaRendered = await renderPdfToImageData(gaUrl)
            useStore.getState().setEfsGaPlan({ ...gaRendered, fileName: 'ga-plan.pdf' })
          } catch (gaErr) {
            console.warn('Failed to load GA PDF from S3:', gaErr)
          }
        }
        const elevSheets = useStore.getState().efsElevationSheets || []
        for (const sheet of elevSheets) {
          const elevFloor = (project.floors || []).find((f) => f.floor_number === sheet.floorNumber)
          if (!elevFloor?.pdf_s3_key) continue
          try {
            const { url: elevUrl } = await getFloorPdfUrl(projectId, elevFloor.id)
            const rendered = await renderPdfToImageData(elevUrl)
            useStore.getState().setEfsElevationPdf(sheet.id, {
              pdfData: rendered.pdfData,
              width: rendered.width,
              height: rendered.height,
            })
          } catch (elevErr) {
            console.warn('Failed to load elevation PDF from S3:', elevErr)
          }
        }
      }
    } catch (err) {
      console.error('Failed to load project:', err)
      // PdfLoadError.message is already user-facing; other errors get a prefix.
      alert(err instanceof PdfLoadError ? err.message : 'Failed to load project: ' + err.message)
    } finally {
      setIsLoadingFromServer(false)
    }
  }


  const showDashboard = isDbBacked(currentMode) && !selectedFile && !isContinuing && !isLoadingFromServer && !showUploadScreen

  if (!hasMounted) return null

  return (
    <>
      {/* Save status indicator */}
      {describeSaveStatus(saveStatus) && (
        <div className={`fixed top-2 left-1/2 -translate-x-1/2 z-50 text-xs px-3 py-1 rounded-full text-white ${
          describeSaveStatus(saveStatus).tone === "pending" ? "bg-yellow-600" :
          describeSaveStatus(saveStatus).tone === "success" ? "bg-green-600" :
          "bg-red-600"
        }`}>
          {describeSaveStatus(saveStatus).label}
        </div>
      )}
      {/* Top bar - visible when working on a project */}
      {selectedFile && (
        <div className="fixed top-2 right-2 z-50 flex gap-2">
          {isDbBacked(currentMode) && (
            <>
              {(router.query?.returnTo === 'structural-fire' || currentMode === 'timeEq') && projectId && (
            <Link
              href={`/structural-fire?project=${projectId}`}
              className="text-white bg-indigo-600 hover:bg-indigo-700 font-medium rounded-lg text-sm px-4 py-2 flex items-center gap-1.5 shadow"
            >
              <span>←</span>
              <span>Back to Assessment</span>
            </Link>
          )}
          <button
                onClick={handleBackToDashboard}
                className="text-white bg-gray-700 hover:bg-gray-600 font-medium rounded-lg text-sm px-4 py-2"
                type="button"
              >
                All Projects
              </button>
              <button
                onClick={() => handleNewProject()}
                className="text-white bg-red-700 hover:bg-red-800 focus:ring-4 focus:ring-red-300 font-medium rounded-lg text-sm px-4 py-2"
                type="button"
              >
                New Project
              </button>
            </>
          )}
        </div>
      )}
      {/* Toolbar belongs to the canvas — only show it when a plan is open, not
          on the dashboard / upload / loading screens (it's a fixed overlay now).
          Hidden in the 3D / FDS views, which are read-only. */}
      {selectedFile && viewMode === '2d' ? (<>
      {menuOverlay}
      </>
      )
      :null}
      {/* View switcher (2D / 3D / FDS) + the 3D / FDS overlays. The 2D Canvas
          stays mounted underneath so its in-progress state survives a toggle;
          the overlays simply cover it. */}
      {selectedFile && (<>
        <ViewTabs />
        {viewMode === '3d' && <ThreeView />}
        {viewMode === 'fds' && <FdsCodeView />}
        {viewMode === 'results' && <ReliabilityResultsView />}
      </>)}
      {showModePopup && <ModePopup setToggleShowPopup={setShowModePopup} onModeSelected={handleModeSelected}/>}
      {currentMode === 'timeEq' && <MacsBanner />}
      <div
        ref={stageRef}
        className={selectedFile ? `relative ${currentMode === 'efs' && tool !== 'scale' && viewMode === '2d' ? 'efs-canvas-stage' : ''}` : undefined}
        style={selectedFile ? { width: activeDimensions.width * canvasZoom, height: activeDimensions.height * canvasZoom } : undefined}
      >
        { isLoadingFromServer ? (
          <div className="flex flex-col items-center justify-center min-h-screen gap-4">
            <FDRobot hintText={'Loading project...'} />
          </div>
        ) : showDashboard && !needsName ? (
          <ProjectDashboard
            userName={userName}
            userId={userId}
            onSelectProject={handleSelectProject}
            onNewProject={handleNewProject}
            onModeSwitch={handleModeSelected}
          />
        ) : selectedFile ? (<>
          <Canvas
            zoom={canvasZoom}
            dimensions={activeDimensions}
            isDevMode={dev_mode}
            />
          {showingElevation && <EfsElevationOverlay zoom={canvasZoom} />}
        </>
        ) :
            <>
      <div>
        {macsPrefill && (
          <p className="text-sm text-slate-700 mb-2">MACs member: {macsPrefill}. Upload the plan PDF.</p>
        )}
        <label>
          <input
            id="image"
            name="image"
            type="file"
            accept=".pdf"
            onChange={handleFileChange}
          />
        </label>
      </div>
              <FDRobot hintText={isContinuing ? 'Upload the same PDF to continue' : 'Please upload PDF'} />
            </>

              }
        {/* The PDF canvas stays mounted (renderPdf draws to it before
            setSelectedFile flips, so the ref must exist), but is hidden whenever
            no project is open — otherwise the previous project's PDF lingers
            behind the dashboard and the user has to scroll past it. */}
        <canvas
        ref={pdfCanvasRefLocal}
        style={selectedFile ? { width: activeDimensions.width * canvasZoom, height: activeDimensions.height * canvasZoom } : undefined}
        className={selectedFile ? 'absolute top-0 left-0 z-0 block pointer-events-none' : 'hidden'}
        />
      </div>
      {selectedFile && <div aria-hidden="true" style={{ height: bottomClearance }} />}
    </>
)
}
