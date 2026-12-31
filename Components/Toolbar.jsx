import { prepForRadiationTable } from '@/utils/pointManipulation';
import useStore from '../store/useStore'
import WalkingSpeedPopup from './WalkingSpeedPopup'
import FireInputsPopup from './FireInputsPopup'
import FDSInputsPopup from './FDSInputsPopup.tsx'
import TimeEquivalenceInputPopup from './TimeEquivalenceInputPopup'
import EfsPopup from './EfsPopup'
import EfsWorkspaceTools from './EfsWorkspaceTools'
import {sendFdsData} from './ApiCalls'
import { generateFdsCode } from '@/utils/generateFds'
import { computeAutoSprinklerPositions } from '@/utils/autoSprinklers'
import { computeCenterlinePoints, findCorridorObstruction, computeStairSensorPositions } from '@/utils/corridorCenterline'
import { runFsaAcrossZones } from '@/utils/fsaPathfinding'
import { FDS_VISIBILITY_CATEGORIES } from '@/utils/fdsVisibility'

import { useState } from 'react';
import ErrorPopup from './ErrorPopup';
import { testElements } from '@/utils/mockData';

// TODO: if fds mode, don't show run calc; show create fds button
// TODO: allow wasd to move selected element's closest point to the pointer one cell: point
// send further elements in api call in fdsmode
const Toolbar = ({setShowModePopup}) => {
    // bring below into home i.e. index.jsx
    // TODO: change content depending on mode
    const currentMode = useStore((state) => state.currentMode)
    const tool = useStore((state) => state.tool)
    const setTool = useStore((state) => state.setTool)
    const undo = useStore((state) => state.undo)
    const redo = useStore((state) => state.redo)
    // Subscribe to the stack lengths (not the canUndo/canRedo selectors) so the
    // buttons re-render and enable/disable as the history changes.
    const canUndo = useStore((state) => state.elementsHistory.length > 0)
    const canRedo = useStore((state) => state.elementsFuture.length > 0)
    const comment = useStore((state) => state.comment)
    const setComment = useStore((state) => state.setComment)
    const setConvertedPoints = useStore((state) => state.setConvertedPoints)
    const convertedPoints = useStore((state) => state.convertedPoints)
    const elements = useStore((state) => state.elements)
    // , fireFloorNumber, topStoreyHeight, stairRoofZ
    const fireFloorZ = useStore((state) => state.fireFloorZ)
    const fireFloorNumber = useStore((state) => state.fireFloorNumber)
    // add in below
    const wallHeight = useStore((state) => state.wallHeight)
    const totalFloors = useStore((state) => state.totalFloors)
    const topStoreyHeight = useStore((state) => state.topStoreyHeight)
    // add in above
    const stairRoofZ = useStore((state) => state.stairRoofZ)
    const commonCorridorMode = useStore((state) => state.commonCorridorMode)
    const scenarioType = useStore((state) => state.scenarioType)
    const simEndTime = useStore((state) => state.simEndTime)
    const includeSensors = useStore((state) => state.includeSensors)
    const corridorSensorHeights = useStore((state) => state.corridorSensorHeights)
    const stairSensorHeights = useStore((state) => state.stairSensorHeights)
    const fsaSensorHeights = useStore((state) => state.fsaSensorHeights)
    const isSprinklered = useStore((state) => state.isSprinklered)
    const showRealWidths = useStore((state) => state.showRealWidths)
    const toggleShowRealWidths = useStore((state) => state.toggleShowRealWidths)
    const pixelsPerMesh = useStore((state) => state.pixelsPerMesh)
    const doorLeakagesEnabled = useStore((state) => state.doorLeakagesEnabled)
    const doorLeakageConfig = useStore((state) => state.doorLeakageConfig)
    const doorOpenings = useStore((state) => state.doorOpenings)
    const doorRoles = useStore((state) => state.doorRoles)
    const landingRoles = useStore((state) => state.landingRoles)
    const landingUpSide = useStore((state) => state.landingUpSide)
    const stairStyle = useStore((state) => state.stairStyle)
    const aovMode = useStore((state) => state.aovMode)
    const aovActivationTime = useStore((state) => state.aovActivationTime)
    const extractConfig = useStore((state) => state.extractConfig)
    const inletConfig = useStore((state) => state.inletConfig)
    const zoneConfig = useStore((state) => state.zoneConfig)
    const setSensorTreeElements = useStore((state) => state.setSensorTreeElements)
    const sliceZHeight = useStore((state) => state.sliceZHeight)
    const obstructionTransparency = useStore((state) => state.obstructionTransparency)
    const fireHRR = useStore((state) => state.fireHRR)
    const fireDimension = useStore((state) => state.fireDimension)
    const fireHeightAboveFloor = useStore((state) => state.fireHeightAboveFloor)
    const fireBase = useStore((state) => state.fireBase)
    const fireType = useStore((state) => state.fireType)
    const fireGrowthRate = useStore((state) => state.fireGrowthRate)
    const fireCustomAlpha = useStore((state) => state.fireCustomAlpha)
    // const handleWalkingInput = useStore((state) => state.handleWalkingInput)
    // const [walkingInput, setWalkingInput] = useState(null)
    const [showWalkingPopup, setShowWalkingPopup] = useState(false)
    // const [hasDoor, setHasDoor] = useState(false)
    const setHasDoor = useStore((state) => state.setHasDoor)
    const pdfCanvasRef = useStore((state) => state.pdfCanvasRef)
    const pdfIsGreyscale = useStore((state) => state.pdfIsGreyscale)
    const pdfData = useStore((state) => state.pdfData)
    const toggleIsPdfGreyscale = useStore((state) => state.toggleIsPdfGreyscale)

    const [showFireInputsPopup, setShowFireInputsPopup] = useState(false)
    const [showFDSInputsPopup, setShowFDSInputsPopup] = useState(false)
    const [showLayersMenu, setShowLayersMenu] = useState(false)
    const fdsHiddenCategories = useStore((state) => state.fdsHiddenCategories)
    const fdsIsolatedCategory = useStore((state) => state.fdsIsolatedCategory)
    const toggleFdsCategoryHidden = useStore((state) => state.toggleFdsCategoryHidden)
    const setFdsIsolatedCategory = useStore((state) => state.setFdsIsolatedCategory)
    const resetFdsVisibility = useStore((state) => state.resetFdsVisibility)
    const showEfsPopup = useStore((state) => state.efsPopupOpen)
    const setShowEfsPopup = useStore((state) => state.setEfsPopupOpen)

    const totalHeatFlux = useStore((state) => state.totalHeatFlux)
    const heatEndPoint = useStore((state) => state.heatEndPoint)
    // let showErrorPopup = true
    // only actioned on calc button
    const [showErrorPopup, setShowErrorPopup] = useState(false)
    // const [showTimeEqPopup, setShowTimeEqPopup] = useState(false)
    const showTimeEqPopup = useStore((state) => state.showTimeEqPopup)
    const setShowTimeEqPopup = useStore((state) => state.setShowTimeEqPopup)

    // have errors in zustand; show and setShowPopup
    let defaultErrorList = [ // send in from state
    "2 doors present, please delete one",
    "please include a fire/hob",
    "please include an escape route"
]

const [errorList, setErrorList] = useState(defaultErrorList)


    function handleModeButtonClick() {
        // open popup or drawer
        // allow user to change to radiation
        setShowModePopup(true)
      }
      function handleCalcButtonClick() {
        if (currentMode === 'fdsGen') return

        if (elements) {
          if (elements.length === 0) {
            if (currentMode === 'efs') {
              setErrorList(["please draw a wall line"])
            } else if (currentMode === 'timeEq') {
              setErrorList(["please draw a compartment obstruction"])
            } else {
              // below for radiation mode
              // should access error object dependant on mode
              setErrorList([defaultErrorList[1], defaultErrorList[2]])
            }
            setShowErrorPopup(true)
            return
          }
          if (currentMode === 'radiation') {
            // further errors: if no escape route etc
            // const door = elements.filter(el => el.comments === 'door') // not always required
            let doors = elements.filter(el => el.comments === 'door')
            if (doors.length > 0 && doors[doors.length-1]['points'].length > 1) {
              // check if two points 
                setHasDoor(true)
            }
            
            setConvertedPoints()
            setShowWalkingPopup(true) // TODO: get pop up to action

          } else if (currentMode === 'timeEq') {
            setConvertedPoints()

            setShowTimeEqPopup(true)
            // popup for assignment of wall materials
            // assignment for opening heights
            // cycle through -> point at each one
            // mvp have all walls and opening form lines
          } else if (currentMode === 'efs') {
            const wall = elements.find(el => el.comments === 'efsWall')
            if (!wall) {
              setErrorList(["please draw a wall line"])
              setShowErrorPopup(true)
              return
            }
            setConvertedPoints()
            setShowEfsPopup(true)
          }
        } else {
          setShowErrorPopup(true)
        }
      }
      function handleWalkingInput(userInput) {
        // use user input
        let doorOpeningDuration = (userInput.length > 1 ) ? userInput[1] : 11 
        prepForRadiationTable(userInput[0], convertedPoints, doorOpeningDuration, totalHeatFlux, heatEndPoint)
        setShowWalkingPopup(false)
        // 
      }
      function handleFireButtonClick() {
        setShowFireInputsPopup(true)
        // open modal popup
        
      }
      function handleFireInput(userInput) {
        setShowFireInputsPopup(false)
        // fire size i.e. q
        // fire 
        // 
        
      }

      function handleRegenSensors() {
        const obstructions = elements.filter(el => el.comments === 'obstruction')
        const doorElements = elements.filter(el => el.comments && el.comments.includes('door'))
        const landingElements = elements.filter(el => el.comments === 'landing')
        const stairObstructions = elements.filter(el => el.comments === 'stairObstruction')
        const corridor = findCorridorObstruction(obstructions, doorElements, doorRoles)

        if (corridor) {
            let sensorPoints = []
            const sensorsEnabledZones = Object.values(zoneConfig).filter(
                (z) => z.sensors !== false && z.points && z.points.length >= 3
            )
            if (sensorsEnabledZones.length > 0) {
                for (const zone of sensorsEnabledZones) {
                    const zoneSensors = computeCenterlinePoints(zone.points, doorElements, doorRoles, pixelsPerMesh)
                    sensorPoints.push(...zoneSensors.map(s => ({ ...s, zoneName: zone.name })))
                }
            } else {
                sensorPoints = computeCenterlinePoints(corridor.points, doorElements, doorRoles, pixelsPerMesh)
            }

            // Stair sensors
            const stairDoor = doorElements.find(d => doorRoles[d.id] === 'stair')
            let stairPoints = []
            if (stairDoor && stairObstructions.length > 0 && landingElements.length > 0) {
                stairObstructions.forEach((stairObs, stairIdx) => {
                    const floorLanding = landingElements.find(el => landingRoles[el.id] === 'floor')
                    const landing = floorLanding || landingElements[stairIdx] || landingElements[0]
                    const pts = computeStairSensorPositions(stairDoor, stairObs.points, landing, pixelsPerMesh)
                    const stairName = stairObstructions.length > 1 ? `Stair ${stairIdx + 1}` : 'Stair'
                    stairPoints.push(...pts.map(s => ({ ...s, zoneName: stairName })))
                })
            }

            // FSA sensors
            let fsaPoints = []
            if ((scenarioType === "FSA" || scenarioType === "Both") && corridor) {
                const aptDoor = doorElements.find(d => doorRoles[d.id] === 'apartment')
                const strDoor = doorElements.find(d => doorRoles[d.id] === 'stair')
                if (aptDoor && strDoor) {
                    const pxPerM = pixelsPerMesh * 10
                    const startM = { x: (aptDoor.points[0].x + aptDoor.points[1].x) / 2 / pxPerM, y: (aptDoor.points[0].y + aptDoor.points[1].y) / 2 / pxPerM }
                    const endM = { x: (strDoor.points[0].x + strDoor.points[1].x) / 2 / pxPerM, y: (strDoor.points[0].y + strDoor.points[1].y) / 2 / pxPerM }
                    const fsaResult = runFsaAcrossZones(startM, endM, sensorsEnabledZones, corridor.points, pxPerM)
                    if (fsaResult) {
                        for (const [dist, loc] of Object.entries(fsaResult.sensorLocations)) {
                            fsaPoints.push({ x: Math.round(loc.x * pxPerM), y: Math.round(loc.y * pxPerM), fsaDistance: Number(dist) })
                        }
                    }
                }
            }

            setSensorTreeElements([...sensorPoints, ...stairPoints], fsaPoints)
            console.log(`[FDS] Recomputed sensors: ${sensorPoints.length} corridor/lobby, ${stairPoints.length} stair, ${fsaPoints.length} FSA`)
        }
      }

      function handleFDSClick() {
        // Generate (downloads test.fds as before) and capture the returned text
        // into the store so the 3D / FDS-code view tabs reflect it. All inputs
        // are read off the store inside generateFdsCode — see utils/generateFds.js.
        // (Sensors should already be computed via the Regen Sensors button.)
        generateFdsCode({ download: true })
      }

      function handleFDSInput() {
        setShowFDSInputsPopup(false)
      }

      function handleInputsClick() {
        // open modal
        setShowFDSInputsPopup(true) 
      }

      function handleGreyscaleButtonClick() {
        if (pdfCanvasRef?.current) {
          const canvas = pdfCanvasRef.current;
          const context = canvas.getContext('2d');
          let imageData
          if (pdfIsGreyscale) {
            // apply colour image
            imageData = pdfData["coloured"]
          } else {
            // apply greyscale image
            imageData = pdfData["greyscaled"]
          }
          toggleIsPdfGreyscale(!pdfIsGreyscale)
          context.putImageData(imageData, 0, 0);
        }
      }

    const fdsGenTools = (
        <>
                {/* non stair mesh */}
                <input
                    type="radio"
                    id="mesh"
                    checked={tool === "rect" && comment=== "mesh"}
                    onChange={() => {
                    setTool("rect") 
                    setComment("mesh")
                    }}
                />
               <label htmlFor="rectangle">Mesh</label>
                {/*  stair obstructions */}
                <input type="radio" 
                id="line" 
                checked={tool === "polyline" && comment == 'stairObstruction'} 
                onChange={() => {
                setTool("polyline")
                setComment("stairObstruction")
                }} />
                <label htmlFor="line">Stair Obstruction</label>
                {/* stair mesh */}
                <input
                type="radio"
                id="mesh"
                checked={tool === "rect" && comment=== "stairMesh"}
                onChange={() => {
                    setTool("rect") 
                    setComment("stairMesh")
                }}
                />
                <label htmlFor="rectangle">Stair Mesh</label> 
                {/* stair landing */}
                <input
                type="radio"
                id="landing"
                checked={tool === "rect" && comment=== "landing"}
                onChange={() => {
                    // TODO: add landing tool/comment?
                    setTool("rect") 
                    setComment("landing")
                }}
                />
                <label htmlFor="rectangle">Stair Landing</label>
                {/* Inlet */}
                <input type="radio"
                id="inlet"
                checked={tool === "polyline" && comment == 'inlet'}
                onChange={() => {
                setTool("polyline")
                setComment("inlet")
                }} />
                <label htmlFor="inlet">Inlet</label>
                {/* Extract */}
                <input type="radio"
                id="extract"
                checked={tool === "polyline" && comment == 'extract'}
                onChange={() => {
                setTool("polyline")
                setComment("extract")
                }} />
                <label htmlFor="extract">Extract</label>
                {/* Sprinkler */}
                <input type="radio"
                id="sprinkler"
                checked={tool === "point" && comment == 'sprinkler'}
                onChange={() => {
                setTool("point")
                setComment("sprinkler")
                }} />
                <label htmlFor="sprinkler">Sprinkler</label>

        </>
    )

    const radiationTools = (
        <>
                {/*  escape path */}
                <input type="radio"
                id="line"
                checked={tool === "polyline" && comment == 'escapeRoute'}
                onChange={() => {
                setTool("polyline")
                setComment("escapeRoute")
                }} />
                <label htmlFor="line">Escape Route</label>
        </>
    )

    const efsTools = (
        <>
                {/* external wall / elevation line */}
                <input type="radio"
                id="efsWall"
                checked={tool === "polyline" && comment == 'efsWall'}
                onChange={() => {
                setTool("polyline")
                setComment("efsWall")
                }} />
                <label htmlFor="efsWall">Wall</label>
                <input type="radio" id="efsBay" checked={tool === 'efsBay'} onChange={() => setTool('efsBay')} />
                <label htmlFor="efsBay" title="Click a wall segment to toggle full-height protection and recalculate boundary distance">Toggle bay (P/U)</label>
                {/* relevant-boundary polyline */}
                <input type="radio"
                id="efsBoundary"
                checked={tool === "polyline" && comment == 'efsBoundary'}
                onChange={() => {
                setTool("polyline")
                setComment("efsBoundary")
                }} />
                <label htmlFor="efsBoundary">Boundary</label>
                {/* protected (fire-rated) region polyline */}
                <input type="radio"
                id="efsProtected"
                checked={tool === "polyline" && comment == 'efsProtected'}
                onChange={() => {
                setTool("polyline")
                setComment("efsProtected")
                }} />
                <label htmlFor="efsProtected">Protected</label>
                {/* must-stay-unprotected region polyline */}
                <input type="radio"
                id="efsUnprotected"
                checked={tool === "polyline" && comment == 'efsUnprotected'}
                onChange={() => {
                setTool("polyline")
                setComment("efsUnprotected")
                }} />
                <label htmlFor="efsUnprotected">Unprotected</label>
        </>
    )
    if (currentMode === 'efs') return <EfsWorkspaceTools onChangeMode={handleModeButtonClick} />
    return (
    <>
      {/* perhaps popup can't be located in menu bar? */}
      {showFDSInputsPopup && <FDSInputsPopup handleUserInput={handleFDSInput} onClose={() => setShowFDSInputsPopup(false)}/>}
      {showErrorPopup && <ErrorPopup setShowPopup={setShowErrorPopup} errorList={errorList}/>}
      {showTimeEqPopup && <TimeEquivalenceInputPopup mockData={null}/>}
      {showFireInputsPopup && <FireInputsPopup handleUserInput={handleFireInput}/>}
      {showWalkingPopup && <WalkingSpeedPopup handleUserInput={handleWalkingInput} onClose={() => setShowWalkingPopup(false)}/>}
      {showEfsPopup && <EfsPopup onClose={() => setShowEfsPopup(false)}/>}
        <div className="text-center">
          <button
            onClick={handleModeButtonClick}
            className="text-white bg-blue-700 hover:bg-blue-800 focus:ring-4 focus:ring-blue-300 font-medium rounded-lg text-sm px-5 py-0.1 mr-2 mb-2 dark:bg-blue-600 dark:hover:bg-blue-700 focus:outline-none dark:focus:ring-blue-800"
            type="button"
            >
            Change Mode
          </button>
          <button
            onClick={undo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="text-white bg-gray-600 hover:bg-gray-500 font-medium rounded-lg text-sm px-4 py-0.1 mr-2 mb-2 disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none"
            type="button"
            >
            ↩ Undo
          </button>
          <button
            onClick={redo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
            className="text-white bg-gray-600 hover:bg-gray-500 font-medium rounded-lg text-sm px-4 py-0.1 mr-2 mb-2 disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none"
            type="button"
            >
            ↪ Redo
          </button>
        </div>


              {/* TODO: make overlay content dynamic depending on what mode selected  */}
    {/* 
     * obstruction, mesh, 
      * if stair -> landing, half landing, 
      * if point & stair-> point for stair climb
      * if point & not stair -> fire (can be centre of box), inlet (can be polyline with two points)  
      * doors to be lines
    */}  
   
          <input
            type="radio"
            id="selection"
            checked={tool === "selection"}
            onChange={() => {
              setTool("selection")
              setComment("")
            }}
          />
          <label htmlFor="selection">Selection</label>
          <input
            type="radio"
            id="scale"
            checked={tool === "scale"}
            onChange={() => {
              setTool("scale")
              setComment("scale")
            }}
          />
          <label htmlFor="scale">Scale</label>
          {/* non stair obstructions — not an EFS concept (a wall is drawn with the Wall tool) */}
          { currentMode !== 'efs' && <>
          <input type="radio" id="line"
          checked={tool === "polyline" && comment == 'obstruction'}
          onChange={() => {
            setTool("polyline")
            setComment("obstruction")
            }} />
          <label htmlFor="line">Obstruction</label>
          </> }

          { currentMode === 'fdsGen' ?
            fdsGenTools

            : currentMode === 'radiation' ?
                radiationTools
                : currentMode === 'efs' ?
                efsTools
                : <>
                <input type="radio" id="opening"
                checked={tool === "opening" && comment == 'opening'}
                onChange={() => {
                  setTool("polyline")
                  setComment("opening")
                  }} />
                <label htmlFor="opening">Opening</label>
                </>
          }
          {/* Point  
                * if point & stair-> point for stair climb
                * if point & not stair -> fire (can be centre of box), inlet (can be polyline with two points)
          */}
          {/* fire not needed for timeEq or efs */}
          { currentMode !== 'timeEq' && currentMode !== 'efs' && <>
            <input
              type="radio"
              id="fire"
              checked={tool === "point" && comment === "fire"}
              onChange={() => {
                setTool("point")
                setComment("fire")
              }}
            />
            <label htmlFor="fire">Fire</label>

          {/* Door */}
          <input type="radio" id="line" 
            checked={tool === "polyline" && comment == 'door'} 
            onChange={() => {
              setTool("polyline") // max two points
              setComment("door")
              }} />
            <label htmlFor="line">Door</label>
            </>
          }


          <div className="text-center">
            {currentMode === 'radiation' && (<>
          <button 
              onClick={handleFireButtonClick}
              className="text-white bg-blue-700 hover:bg-blue-800 focus:ring-4 focus:ring-blue-300 font-medium rounded-lg text-sm px-5 py-0.1 mr-2 mb-2 dark:bg-blue-600 dark:hover:bg-blue-700 focus:outline-none dark:focus:ring-blue-800" 
              type="button"
              >
              Fire Inputs
            </button>
            </>
              )}
            {currentMode !== 'fdsGen' ? <>
              <button 
                onClick={handleCalcButtonClick}
                className="text-white bg-blue-700 hover:bg-blue-800 focus:ring-4 focus:ring-blue-300 font-medium rounded-lg text-sm px-5 py-0.1 mr-2 mb-2 dark:bg-blue-600 dark:hover:bg-blue-700 focus:outline-none dark:focus:ring-blue-800" 
                type="button"
                >
                Run Calc
              </button>
            </>
            :
            <>
            <button 
            // show modal with stair list input boxes for z, stair stats
            onClick={handleInputsClick}
            className="text-white bg-blue-700 hover:bg-blue-800 focus:ring-4 focus:ring-blue-300 font-medium rounded-lg text-sm px-5 py-0.1 mr-2 mb-2 dark:bg-blue-600 dark:hover:bg-blue-700 focus:outline-none dark:focus:ring-blue-800" 
            type="button"
            >
            Inputs
          </button>
          <button
            onClick={handleRegenSensors}
            className="text-white bg-yellow-600 hover:bg-yellow-700 focus:ring-4 focus:ring-yellow-300 font-medium rounded-lg text-sm px-5 py-0.1 mr-2 mb-2 focus:outline-none"
            type="button"
            >
            Regen Sensors
          </button>
          <button
            onClick={handleFDSClick}
            className="text-white bg-blue-700 hover:bg-blue-800 focus:ring-4 focus:ring-blue-300 font-medium rounded-lg text-sm px-5 py-0.1 mr-2 mb-2 dark:bg-blue-600 dark:hover:bg-blue-700 focus:outline-none dark:focus:ring-blue-800"
            type="button"
            >
            Generate FDS code
          </button>
          <button
            onClick={toggleShowRealWidths}
            className={`font-medium rounded-lg text-sm px-3 py-0.1 mr-2 mb-2 focus:outline-none ${
              showRealWidths
                ? 'bg-green-700 text-white hover:bg-green-800'
                : 'bg-gray-600 text-white hover:bg-gray-700'
            }`}
            type="button"
            title="Show walls at their 0.2m FDS obstruction width"
            >
            Real Widths
          </button>
          <div className="relative inline-block">
            <button
              onClick={() => setShowLayersMenu((v) => !v)}
              className={`font-medium rounded-lg text-sm px-3 py-0.1 mr-2 mb-2 focus:outline-none ${
                fdsIsolatedCategory || fdsHiddenCategories.length > 0
                  ? 'bg-purple-600 text-white hover:bg-purple-700'
                  : 'bg-gray-600 text-white hover:bg-gray-700'
              }`}
              type="button"
            >
              Layers{fdsIsolatedCategory ? ` (${fdsIsolatedCategory})` : fdsHiddenCategories.length > 0 ? ` (${fdsHiddenCategories.length} hidden)` : ''}
            </button>
            {showLayersMenu && (
              <div className="absolute bottom-full right-0 mb-2 w-64 bg-white text-black rounded-lg shadow-xl border border-gray-200 p-3 z-50">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-bold text-xs uppercase tracking-wide text-gray-600">FDS Layers</span>
                  <button
                    type="button"
                    onClick={resetFdsVisibility}
                    className="text-xs text-blue-600 hover:underline"
                  >
                    Show All
                  </button>
                </div>
                <div className="flex flex-col gap-1.5">
                  {FDS_VISIBILITY_CATEGORIES.map((cat) => {
                    const isIsolated = fdsIsolatedCategory === cat.key
                    const isVisible = fdsIsolatedCategory ? isIsolated : !fdsHiddenCategories.includes(cat.key)
                    return (
                      <div key={cat.key} className="flex items-center justify-between text-sm">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={isVisible}
                            onChange={() => toggleFdsCategoryHidden(cat.key)}
                          />
                          <span>{cat.label}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => setFdsIsolatedCategory(cat.key)}
                          className={`text-xs px-1.5 py-0.5 rounded ${
                            isIsolated ? 'bg-purple-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                          }`}
                        >
                          {isIsolated ? 'Isolated' : 'Only'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
            </>
            }

          </div>

    </>
    );
  };
  
  export default Toolbar;
