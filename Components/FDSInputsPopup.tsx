import useStore from '../store/useStore'
import { defaultDoorTimings } from '../store/useStore'
import { useState, useMemo, useRef, useCallback, useEffect } from "react";
import { computeCenterlinePoints, findCorridorObstruction, computeStairSensorPositions } from '../utils/corridorCenterline'
import { findEnclosedRegions } from '../utils/findEnclosedRegions'
import { getDoorLeakageSideInfo } from '../utils/doorLeakageSide'
import { runFsaAcrossZones } from '../utils/fsaPathfinding'
// @ts-ignore — JS component, no type declarations
import SidePanel from './SidePanel'

/**
 * Text input that uses local state while typing, only syncing to store on blur (or Enter).
 * Defined OUTSIDE FDSInputsPopup to avoid remount on every parent render.
 */
// @ts-ignore
const BlurInput = ({ value, onChange, className = '', ...props }) => {
    const [local, setLocal] = useState(String(value ?? ''))
    const prev = useRef(value)
    if (prev.current !== value && String(value) !== local) {
        setLocal(String(value ?? ''))
    }
    prev.current = value
    return (
        <input
            {...props}
            className={className}
            value={local}
            onChange={(e: any) => setLocal(e.target.value)}
            onKeyDown={(e: any) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                props.onKeyDown?.(e)
            }}
            onBlur={() => onChange(local)}
        />
    )
}

/**
 * Numeric input that keeps raw string state while typing (allowing empty, '-', '0.', etc.)
 * and parses/commits on blur (or Enter). Defined OUTSIDE FDSInputsPopup to avoid remounting.
 */
// @ts-ignore
const NumberInput = ({
    value,
    onChange,
    nullable = false,
    min,
    max,
    className = '',
    ...props
}: {
    value: any,
    onChange: (val: any) => void,
    nullable?: boolean,
    min?: number,
    max?: number,
    className?: string,
    [key: string]: any,
}) => {
    const [local, setLocal] = useState(value === null || value === undefined ? '' : String(value))
    const prev = useRef(value)
    const formatted = value === null || value === undefined ? '' : String(value)
    if (prev.current !== value && formatted !== local) {
        setLocal(formatted)
    }
    prev.current = value

    const commit = () => {
        const trimmed = local.trim()
        if (trimmed === '') {
            if (nullable) {
                setLocal('')
                if (value !== null) onChange(null)
            } else {
                setLocal(formatted)
            }
            return
        }
        const parsed = Number(trimmed)
        if (!Number.isFinite(parsed)) {
            setLocal(formatted)
            return
        }
        let next = parsed
        if (min !== undefined) next = Math.max(min, next)
        if (max !== undefined) next = Math.min(max, next)
        setLocal(String(next))
        if (next !== value) onChange(next)
    }

    return (
        <input
            type="text"
            inputMode="decimal"
            {...props}
            className={className}
            value={local}
            onChange={(e: any) => setLocal(e.target.value)}
            onKeyDown={(e: any) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                props.onKeyDown?.(e)
            }}
            onBlur={commit}
        />
    )
}

// @ts-ignore
const FDSInputsPopup = ({handleUserInput, onClose}) => {
    const fireFloorZ = useStore((state) => state.fireFloorZ)
    const setFireFloorZ = useStore((state) => state.setFireFloorZ)
    const fireFloorNumber = useStore((state) => state.fireFloorNumber)
    const setFireFloorNumber = useStore((state) => state.setFireFloorNumber)
    const stairsObject = useStore((state) => state.stairsObject)
    const totalFloors = useStore((state) => state.totalFloors)
    const setTotalFloors = useStore((state) => state.setTotalFloors)
    const stairRoofZ = useStore((state) => state.stairRoofZ)
    const setStairRoofZ = useStore((state) => state.setStairRoofZ)
    const wallHeight = useStore((state) => state.wallHeight)
    const setWallHeight = useStore((state) => state.setWallHeight)
    const topStoreyHeight = useStore((state) => state.topStoreyHeight)
    const setTopStoreyHeight = useStore((state) => state.setTopStoreyHeight)

    // AOV settings
    const aovMode = useStore((state) => state.aovMode)
    const setAovMode = useStore((state) => state.setAovMode)
    const aovActivationTime = useStore((state) => state.aovActivationTime)
    const setAovActivationTime = useStore((state) => state.setAovActivationTime)
    const aovType = useStore((state) => state.aovType)
    const setAovType = useStore((state) => state.setAovType)

    // Common corridor mode
    const commonCorridorMode = useStore((state) => state.commonCorridorMode)
    const setCommonCorridorMode = useStore((state) => state.setCommonCorridorMode)

    // Scenario settings (common corridor only)
    const scenarioType = useStore((state) => state.scenarioType)
    const setScenarioType = useStore((state) => state.setScenarioType)
    const simEndTime = useStore((state) => state.simEndTime)
    const setSimEndTime = useStore((state) => state.setSimEndTime)

    // Device settings
    const includeSensors = useStore((state) => state.includeSensors)
    const setIncludeSensors = useStore((state) => state.setIncludeSensors)
    const isSprinklered = useStore((state) => state.isSprinklered)
    const setIsSprinklered = useStore((state) => state.setIsSprinklered)
    const corridorSensorHeights = useStore((state) => state.corridorSensorHeights)
    const setCorridorSensorHeights = useStore((state) => state.setCorridorSensorHeights)
    const stairSensorHeights = useStore((state) => state.stairSensorHeights)
    const setStairSensorHeights = useStore((state) => state.setStairSensorHeights)
    const fsaSensorHeights = useStore((state) => state.fsaSensorHeights)
    const setFsaSensorHeights = useStore((state) => state.setFsaSensorHeights)

    // Door leakage settings
    const doorLeakagesEnabled = useStore((state) => state.doorLeakagesEnabled)
    const setDoorLeakagesEnabled = useStore((state) => state.setDoorLeakagesEnabled)
    const doorLeakageConfig = useStore((state) => state.doorLeakageConfig)
    const setDoorLeakageConfig = useStore((state) => state.setDoorLeakageConfig)

    // Door openings
    const doorOpenings = useStore((state) => state.doorOpenings)
    const setDoorOpenings = useStore((state) => state.setDoorOpenings)

    // Door roles & highlighting
    const doorRoles = useStore((state) => state.doorRoles)
    const setDoorRoles = useStore((state) => state.setDoorRoles)
    const setHighlightedDoorId = useStore((state) => state.setHighlightedDoorId)

    // Landing roles & highlighting
    const landingRoles = useStore((state) => state.landingRoles)
    const setLandingRoles = useStore((state) => state.setLandingRoles)
    const setHighlightedLandingId = useStore((state) => state.setHighlightedLandingId)
    const landingUpSide = useStore((state) => state.landingUpSide)
    const setLandingUpSide = useStore((state) => state.setLandingUpSide)
    const stairStyle = useStore((state) => state.stairStyle)
    const setStairStyle = useStore((state) => state.setStairStyle)

    // Obstruction transparency
    const obstructionTransparency = useStore((state) => state.obstructionTransparency)
    const setObstructionTransparency = useStore((state) => state.setObstructionTransparency)

    // Extract config
    const extractConfig = useStore((state) => state.extractConfig)
    const setExtractConfig = useStore((state) => state.setExtractConfig)
    const setHighlightedExtractId = useStore((state) => state.setHighlightedExtractId)

    // Inlet config
    const inletConfig = useStore((state) => state.inletConfig)
    const setInletConfig = useStore((state) => state.setInletConfig)
    const setHighlightedInletId = useStore((state) => state.setHighlightedInletId)

    // Zone config
    const zoneConfig = useStore((state) => state.zoneConfig)
    const setZoneConfig = useStore((state) => state.setZoneConfig)

    const elements = useStore((state) => state.elements)
    const setSensorTreeElements = useStore((state) => state.setSensorTreeElements)
    const setDebugRects = useStore((state) => state.setDebugRects)
    const pixelsPerMesh = useStore((state) => state.pixelsPerMesh)
    // @ts-ignore
    const doorElements = elements.filter(element => element.comments === 'door')
    // @ts-ignore
    const landingElements = elements.filter(element => element.comments === 'landing')
    // @ts-ignore
    const extractElements = elements.filter(element => element.comments === 'extract')
    // @ts-ignore
    const inletElements = elements.filter(element => element.comments === 'inlet')

    const handleExtractConfigChange = (extractId: string, field: string, value: any) => {
        setExtractConfig({
            ...extractConfig,
            [extractId]: {
                ...(extractConfig[extractId] || { type: "natural", flowRate: 3.0, tauV: -10, shaftWidth: 0.9, shaftDepth: 0.9, openingHeight: 1.3, openingBase: 0.9, activation: "always_open", activationTime: null }),
                [field]: value
            }
        })
    }

    const handleInletConfigChange = (inletId: string, field: string, value: any) => {
        setInletConfig({
            ...inletConfig,
            [inletId]: {
                ...(inletConfig[inletId] || { type: "natural", flowRate: 3.0, tauV: -10, openingHeight: 0.8, openingBase: 0.0 }),
                [field]: value
            }
        })
    }

    const handleLeakageConfigChange = (doorId: string, field: string, value: any) => {
        setDoorLeakageConfig({
            ...doorLeakageConfig,
            [doorId]: {
                ...(doorLeakageConfig[doorId] || { enabled: true, doorType: "single_smoke_sealed", bothSides: false }),
                [field]: value
            }
        })
    }

    const handleTransparencyChange = (key: string, value: string) => {
        const numVal = Math.min(1, Math.max(0, parseFloat(value) || 0))
        setObstructionTransparency({ ...obstructionTransparency, [key]: numVal })
    }

    // Fire config
    const fireHRR = useStore((state) => state.fireHRR)
    const setFireHRR = useStore((state) => state.setFireHRR)
    const fireDimension = useStore((state) => state.fireDimension)
    const setFireDimension = useStore((state) => state.setFireDimension)
    const fireHeightAboveFloor = useStore((state) => state.fireHeightAboveFloor)
    const setFireHeightAboveFloor = useStore((state) => state.setFireHeightAboveFloor)
    const fireBase = useStore((state) => state.fireBase)
    const setFireBase = useStore((state) => state.setFireBase)
    const fireType = useStore((state) => state.fireType)
    const setFireType = useStore((state) => state.setFireType)
    const fireGrowthRate = useStore((state) => state.fireGrowthRate)
    const setFireGrowthRate = useStore((state) => state.setFireGrowthRate)
    const fireCustomAlpha = useStore((state) => state.fireCustomAlpha)
    const setFireCustomAlpha = useStore((state) => state.setFireCustomAlpha)

    type TabType = 'general' | 'scenario' | 'fire' | 'doors' | 'devices' | 'stairs' | 'extracts' | 'zones' | 'display'
    const [activeTab, setActiveTab] = useState<TabType>('general')
    const [fsaStatus, setFsaStatus] = useState<{walkingDistance: number, placed: number[], missed: number[]} | null>(null)
    const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null)
    const scrollRef = useRef<HTMLDivElement>(null)
    const scrollTop = useRef(0)

    // Preserve scroll position across re-renders
    useEffect(() => {
        const el = scrollRef.current
        if (!el) return
        el.scrollTop = scrollTop.current
        const onScroll = () => { scrollTop.current = el.scrollTop }
        el.addEventListener('scroll', onScroll)
        return () => el.removeEventListener('scroll', onScroll)
    })

    const renderTabButton = (tab: TabType, label: string) => (
        <button
            key={tab}
            className={`px-4 py-2 ${activeTab === tab
                ? 'bg-blue-500 text-white'
                : 'bg-gray-200 text-gray-700'} rounded-t-lg mr-2`}
            onClick={() => setActiveTab(tab)}
        >
            {label}
        </button>
    )

    const handleTimingChange = (key: string, value: number) => {
        setDoorOpenings({ ...doorOpenings, [key]: value })
    }

    const renderGeneralInputs = () => (
        <>
            <h2 className="text-lg font-bold mb-2">Enter Fire Floor Height (m):</h2>
            <input
                type="text"
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={fireFloorZ}
                onChange={(e) => setFireFloorZ(e.target.value)}
            />
            <h2 className="text-lg font-bold mb-2">Wall Height (m):</h2>
            <input
                type="text"
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={wallHeight}
                onChange={(e) => setWallHeight(e.target.value)}
            />
            <h2 className="text-lg font-bold mb-2">Enter Fire Floor Number:</h2>
            <input
                type="text"
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={fireFloorNumber}
                onChange={(e) => setFireFloorNumber(e.target.value)}
            />
            <h2 className="text-lg font-bold mb-2">Total Number of Storeys:</h2>
            <input
                type="text"
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={totalFloors}
                onChange={(e) => setTotalFloors(e.target.value)}
            />
            <h2 className="text-lg font-bold mb-2">Stair top storey height (m):</h2>
            <input
                type="text"
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={topStoreyHeight}
                onChange={(e) => setTopStoreyHeight(e.target.value)}
            />
            <h2 className="text-lg font-bold mb-2">Stair roof height (m):</h2>
            <input
                type="text"
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={stairRoofZ}
                onChange={(e) => setStairRoofZ(e.target.value)}
            />

            <h2 className="text-lg font-bold mb-2">AOV Roof Termination</h2>
            <div className="flex flex-col gap-2 mb-4">
                {[
                    { value: "hole", label: "Hole only (roof opening)" },
                    { value: "shaft", label: "Shaft (1.4m, 2m above roof)" },
                ].map((option) => (
                    <label key={option.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="radio"
                            name="aovType"
                            value={option.value}
                            checked={aovType === option.value}
                            onChange={(e) => setAovType(e.target.value)}
                        />
                        <span>{option.label}</span>
                    </label>
                ))}
            </div>

            <h2 className="text-lg font-bold mb-2">AOV Activation</h2>
            <div className="flex flex-col gap-2 mb-4">
                {[
                    { value: "always_open", label: "Always Open" },
                    { value: "timed", label: "Timed" },
                    { value: "sprinkler", label: "Sprinkler Detection" },
                ].map((option) => (
                    <label key={option.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="radio"
                            name="aovMode"
                            value={option.value}
                            checked={aovMode === option.value}
                            onChange={(e) => setAovMode(e.target.value)}
                        />
                        <span>{option.label}</span>
                    </label>
                ))}
            </div>
            {aovMode === "timed" && (
                <>
                    <h2 className="text-lg font-bold mb-2">AOV Activation Time (s):</h2>
                    <NumberInput
                        nullable
                        className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                        value={aovActivationTime}
                        placeholder="e.g. 40"
                        onChange={(v: number | null) => setAovActivationTime(v)}
                    />
                </>
            )}
        </>
    )

    const fireHRRPresets = [
        { label: "Chip Pan (476 kW)", value: 476 },
        { label: "Chip Pan Banned (150.5 kW)", value: 150.5 },
        { label: "1 MW Design Fire", value: 1000 },
        { label: "Custom", value: "custom" },
    ]

    const growthRateOptions = [
        { label: "Slow (0.00293 kW/s\u00B2)", value: "slow" },
        { label: "Medium (0.01172 kW/s\u00B2)", value: "medium" },
        { label: "Fast (0.04689 kW/s\u00B2)", value: "fast" },
        { label: "Ultra Fast (0.1876 kW/s\u00B2)", value: "ultra_fast" },
        { label: "Custom", value: "custom" },
    ]

    const [customHRR, setCustomHRR] = useState(!fireHRRPresets.some(p => p.value === fireHRR))
    const [fireInputMode, setFireInputMode] = useState<"hrr_dimension" | "mw_hrrpua">("hrr_dimension")
    const [fireMW, setFireMW] = useState(fireHRR / 1000)
    const [targetHRRPUA, setTargetHRRPUA] = useState(445)

    const renderFireInputs = () => (
        <>
            <div className="flex gap-4 mb-4">
                {[
                    { value: "hrr_dimension" as const, label: "HRR + Dimension" },
                    { value: "mw_hrrpua" as const, label: "MW + HRRPUA" },
                ].map((option) => (
                    <label key={option.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="radio"
                            name="fireInputMode"
                            value={option.value}
                            checked={fireInputMode === option.value}
                            onChange={() => {
                                setFireInputMode(option.value)
                                if (option.value === "mw_hrrpua") {
                                    setFireMW(fireHRR / 1000)
                                }
                            }}
                        />
                        <span className="text-sm">{option.label}</span>
                    </label>
                ))}
            </div>

            {fireInputMode === "hrr_dimension" ? (
            <>
            <h2 className="text-lg font-bold mb-2">Fire HRR (kW)</h2>
            <select
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-2"
                value={customHRR ? "custom" : fireHRR}
                onChange={(e) => {
                    if (e.target.value === "custom") {
                        setCustomHRR(true)
                    } else {
                        setCustomHRR(false)
                        setFireHRR(Number(e.target.value))
                    }
                }}
            >
                {fireHRRPresets.map((p) => (
                    <option key={String(p.value)} value={p.value}>{p.label}</option>
                ))}
            </select>
            {customHRR && (
                <NumberInput
                    className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                    value={fireHRR}
                    placeholder="Enter HRR in kW"
                    onChange={(v: number) => setFireHRR(v)}
                />
            )}

            <h2 className="text-lg font-bold mb-2">Fire Dimension (m)</h2>
            <p className="text-sm text-gray-500 mb-1">Square fire footprint side length. Area: {(fireDimension * fireDimension).toFixed(2)} m²</p>
            <NumberInput
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={fireDimension}
                onChange={(v: number) => setFireDimension(v)}
            />

            <p className="text-sm text-gray-500 mb-1">HRRPUA: {(fireHRR / (fireDimension * fireDimension)).toFixed(1)} kW/m²</p>
            </>
            ) : (
            <>
            <h2 className="text-lg font-bold mb-2">Total HRR (MW)</h2>
            <NumberInput
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={fireMW}
                placeholder="e.g. 2.5"
                onChange={(mw: number) => {
                    setFireMW(mw)
                    const hrrKW = mw * 1000
                    setFireHRR(hrrKW)
                    if (targetHRRPUA > 0) {
                        setFireDimension(parseFloat(Math.sqrt(hrrKW / targetHRRPUA).toFixed(2)))
                    }
                }}
            />

            <h2 className="text-lg font-bold mb-2">Target HRRPUA (kW/m²)</h2>
            <NumberInput
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={targetHRRPUA}
                placeholder="e.g. 445"
                onChange={(hrrpua: number) => {
                    setTargetHRRPUA(hrrpua)
                    if (hrrpua > 0) {
                        setFireDimension(parseFloat(Math.sqrt(fireHRR / hrrpua).toFixed(2)))
                    }
                }}
            />

            <p className="text-sm text-gray-500 mb-1">Calculated dimension: {fireDimension} m (area: {(fireDimension * fireDimension).toFixed(2)} m²)</p>
            <p className="text-sm text-gray-500 mb-1">Actual HRRPUA: {(fireHRR / (fireDimension * fireDimension)).toFixed(1)} kW/m²</p>
            </>
            )}

            <h2 className="text-lg font-bold mb-2">Fire Height Above Floor (m)</h2>
            <NumberInput
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={fireHeightAboveFloor}
                onChange={(v: number) => setFireHeightAboveFloor(v)}
            />

            <h2 className="text-lg font-bold mb-2">Fire Base Height (m)</h2>
            <NumberInput
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={fireBase}
                onChange={(v: number) => setFireBase(v)}
            />

            <h2 className="text-lg font-bold mb-2">Fire Type</h2>
            <div className="flex flex-col gap-2 mb-4">
                {[
                    { value: "growing", label: "Growing (t² ramp)" },
                    { value: "steady_state", label: "Steady State (constant)" },
                ].map((option) => (
                    <label key={option.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="radio"
                            name="fireType"
                            value={option.value}
                            checked={fireType === option.value}
                            onChange={(e) => setFireType(e.target.value)}
                        />
                        <span>{option.label}</span>
                    </label>
                ))}
            </div>

            {fireType === "growing" && (
                <>
                    <h2 className="text-lg font-bold mb-2">Growth Rate</h2>
                    <select
                        className="w-full border border-gray-300 px-3 py-2 rounded-md mb-2"
                        value={fireGrowthRate}
                        onChange={(e) => setFireGrowthRate(e.target.value)}
                    >
                        {growthRateOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                    </select>
                    {fireGrowthRate === "custom" && (
                        <>
                            <h2 className="text-lg font-bold mb-2">Custom Alpha (kW/s²)</h2>
                            <NumberInput
                                nullable
                                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                                value={fireCustomAlpha}
                                placeholder="e.g. 0.01172"
                                onChange={(v: number | null) => setFireCustomAlpha(v)}
                            />
                        </>
                    )}
                    <p className="text-sm text-gray-500 mb-4">
                        Time to reach {fireHRR} kW: {(() => {
                            const alphaMap: Record<string, number> = { slow: 0.00293, medium: 0.01172, fast: 0.04689, ultra_fast: 0.1876 }
                            const alpha = fireGrowthRate === "custom" ? (fireCustomAlpha || 0.01172) : (alphaMap[fireGrowthRate] || 0.01172)
                            return Math.round(Math.sqrt(fireHRR / alpha))
                        })()} s
                    </p>
                </>
            )}
        </>
    )

    const renderScenarioInputs = () => (
        <>
            <label className="flex items-center gap-2 mb-4 cursor-pointer">
                <input
                    type="checkbox"
                    checked={commonCorridorMode}
                    onChange={(e) => setCommonCorridorMode(e.target.checked)}
                />
                <span className="text-lg font-bold">Common Corridor Mode</span>
            </label>

            {commonCorridorMode ? (
                <>
                    <h2 className="text-lg font-bold mb-4">Scenario Type</h2>
                    <div className="flex flex-col gap-2 mb-4">
                        {["FSA", "MOE", "Both"].map((type) => (
                            <label key={type} className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="scenarioType"
                                    checked={scenarioType === type}
                                    onChange={() => setScenarioType(type)}
                                />
                                <span>{type === "Both" ? "Both (MOE + FSA)" : type}</span>
                            </label>
                        ))}
                    </div>
                </>
            ) : (
                <p className="text-sm text-gray-500">Enable Common Corridor Mode for scenario-specific door controls and timings.</p>
            )}

            <h2 className="text-lg font-bold mb-2">Simulation End Time (s):</h2>
            <NumberInput
                className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                value={simEndTime}
                onChange={(v: number) => setSimEndTime(v)}
            />
        </>
    )

    const renderTimingInput = (label: string, timingKey: string) => (
        <div key={timingKey} className="flex items-center gap-2 mb-2">
            <label className="min-w-[180px] text-sm">{label}</label>
            <NumberInput
                className="w-full border border-gray-300 px-3 py-2 rounded-md"
                value={doorOpenings[timingKey] ?? ''}
                onChange={(v: number) => handleTimingChange(timingKey, v)}
            />
            <span className="text-sm text-gray-500">s</span>
        </div>
    )

    const renderDoorInputs = () => (
        <>
            {commonCorridorMode && scenarioType && (
                <>
                    <h2 className="text-lg font-bold mb-2">Door Timings ({scenarioType})</h2>
                    <p className="text-sm text-gray-500 mb-4">Defaults loaded from scenario. Edit as needed.</p>

                    {scenarioType === "FSA" && (
                        <div className="mb-4">
                            {renderTimingInput("Stair door open:", "stair_open")}
                            {renderTimingInput("Apartment door open:", "apartment_open")}
                        </div>
                    )}

                    {scenarioType === "MOE" && (
                        <div className="mb-4">
                            {renderTimingInput("Apartment door open:", "apartment_open")}
                            {renderTimingInput("Apartment door close:", "apartment_close")}
                            {renderTimingInput("Stair door open:", "stair_open")}
                            {renderTimingInput("Stair door close:", "stair_close")}
                        </div>
                    )}

                    {scenarioType === "Both" && (
                        <div className="mb-4">
                            <h3 className="font-bold text-sm mb-2 mt-2">MOE Phase</h3>
                            {renderTimingInput("Apartment door open:", "apartment_open")}
                            {renderTimingInput("Apartment door close:", "apartment_close")}
                            {renderTimingInput("Stair door open:", "stair_open")}
                            {renderTimingInput("Stair door close:", "stair_close")}
                            <h3 className="font-bold text-sm mb-2 mt-4">FSA Phase</h3>
                            {renderTimingInput("Apartment door open:", "fsa_apartment_open")}
                            {renderTimingInput("Stair door open:", "fsa_stair_open")}
                        </div>
                    )}
                </>
            )}

            {/* Door assignment & settings */}
            {doorElements.length > 0 ? (
                <>
                    <h2 className="text-lg font-bold mb-2 mt-4">Door Assignment</h2>
                    <p className="text-sm text-gray-500 mb-3">Hover to highlight on canvas. Assign each door a role.</p>
                    <div className="mb-4">
                        {/* @ts-ignore */}
                        {doorElements.map((door, idx) => (
                            <div
                                key={door.id}
                                className="mb-3 border-l-4 pl-3 py-1 cursor-pointer transition-colors"
                                style={{ borderColor: doorRoles[door.id] ? '#3b82f6' : '#d1d5db' }}
                                onMouseEnter={() => setHighlightedDoorId(door.id)}
                                onMouseLeave={() => setHighlightedDoorId(null)}
                            >
                                <div className="flex items-center gap-2 mb-1">
                                    <span className="font-bold text-sm min-w-[60px]">Door {idx + 1}</span>
                                    <select
                                        className="border border-gray-300 px-2 py-1 rounded-md text-sm flex-1"
                                        value={doorRoles[door.id] || ''}
                                        onChange={(e) => setDoorRoles({ ...doorRoles, [door.id]: e.target.value || undefined })}
                                    >
                                        <option value="">-- Assign role --</option>
                                        <option value="apartment">Apartment Door</option>
                                        <option value="stair">Stair Door</option>
                                        <option value="lobby">Lobby Door</option>
                                        <option value="always_open">Always Open (permanent hole)</option>
                                        <option value="leakage">Leakage Only (no hole)</option>
                                        <option value="other">Other</option>
                                    </select>
                                </div>

                                {/* Leakage settings per door (hidden for always_open) */}
                                {doorRoles[door.id] !== 'always_open' && (
                                <div className="ml-2 mt-1">
                                    {doorRoles[door.id] === 'leakage' ? (
                                        <>
                                            <p className="text-xs text-gray-500 mb-1">Leakage-only: wall stays solid, bottom HVAC leak vent generated.</p>
                                            <select
                                                className="border border-gray-300 px-2 py-1 rounded-md text-sm"
                                                value={doorLeakageConfig[door.id]?.doorType || 'single_smoke_sealed'}
                                                onChange={(e) => handleLeakageConfigChange(door.id, 'doorType', e.target.value)}
                                            >
                                                <option value="single_smoke_sealed">Single Smoke Sealed (0.01 m²)</option>
                                                <option value="double_smoke_sealed">Double Smoke Sealed (0.03 m²)</option>
                                                <option value="lift">Lift (0.06 m²)</option>
                                            </select>
                                            <label className="flex items-center gap-2 mt-1">
                                                <input
                                                    type="checkbox"
                                                    checked={doorLeakageConfig[door.id]?.bothSides || false}
                                                    onChange={(e) => handleLeakageConfigChange(door.id, 'bothSides', e.target.checked)}
                                                />
                                                <span className="text-sm">Both sides (two vents)</span>
                                            </label>
                                            {!doorLeakageConfig[door.id]?.bothSides && (
                                                <div className="flex items-center justify-between gap-2 mt-1 text-xs text-gray-700">
                                                    <span>
                                                        Vent side: <strong>{getDoorLeakageSideInfo(door, doorLeakageConfig[door.id])?.sideLabel}</strong>
                                                    </span>
                                                    <label className="flex items-center gap-1 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={Boolean(doorLeakageConfig[door.id]?.flipSide)}
                                                            onChange={(e) => handleLeakageConfigChange(door.id, 'flipSide', e.target.checked)}
                                                        />
                                                        <span>Flip side</span>
                                                    </label>
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        <>
                                            <label className="flex items-center gap-2 mb-1">
                                                <input
                                                    type="checkbox"
                                                    checked={doorLeakageConfig[door.id]?.enabled !== false}
                                                    onChange={(e) => handleLeakageConfigChange(door.id, 'enabled', e.target.checked)}
                                                />
                                                <span className="text-sm">Include leakage</span>
                                            </label>
                                            {doorLeakageConfig[door.id]?.enabled !== false && (
                                                <>
                                                    <select
                                                        className="border border-gray-300 px-2 py-1 rounded-md text-sm"
                                                        value={doorLeakageConfig[door.id]?.doorType || 'single_smoke_sealed'}
                                                        onChange={(e) => handleLeakageConfigChange(door.id, 'doorType', e.target.value)}
                                                    >
                                                        <option value="single_smoke_sealed">Single Smoke Sealed (0.01 m²)</option>
                                                        <option value="double_smoke_sealed">Double Smoke Sealed (0.03 m²)</option>
                                                        <option value="lift">Lift (0.06 m²)</option>
                                                    </select>
                                                    <label className="flex items-center gap-2 mt-1">
                                                        <input
                                                            type="checkbox"
                                                            checked={doorLeakageConfig[door.id]?.bothSides || false}
                                                            onChange={(e) => handleLeakageConfigChange(door.id, 'bothSides', e.target.checked)}
                                                        />
                                                        <span className="text-sm">Both sides (two vents)</span>
                                                    </label>
                                                    {!doorLeakageConfig[door.id]?.bothSides && (
                                                        <div className="flex items-center justify-between gap-2 mt-1 text-xs text-gray-700">
                                                            <span>
                                                                Vent side: <strong>{getDoorLeakageSideInfo(door, doorLeakageConfig[door.id])?.sideLabel}</strong>
                                                            </span>
                                                            <label className="flex items-center gap-1 cursor-pointer">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={Boolean(doorLeakageConfig[door.id]?.flipSide)}
                                                                    onChange={(e) => handleLeakageConfigChange(door.id, 'flipSide', e.target.checked)}
                                                                />
                                                                <span>Flip side</span>
                                                            </label>
                                                        </div>
                                                    )}
                                                </>
                                            )}
                                        </>
                                    )}
                                </div>
                                )}
                            </div>
                        ))}
                    </div>

                    <label className="flex items-center gap-2">
                        <input
                            type="checkbox"
                            checked={doorLeakagesEnabled}
                            onChange={(e) => setDoorLeakagesEnabled(e.target.checked)}
                        />
                        <span>Enable door leakages globally</span>
                    </label>
                </>
            ) : (
                <p className="text-sm text-gray-500 mt-4">No doors drawn yet.</p>
            )}
        </>
    )

    const renderDeviceInputs = () => (
        <>
            <h2 className="text-lg font-bold mb-4">Sensor Settings</h2>
            <label className="flex items-center gap-2 mb-4">
                <input
                    type="checkbox"
                    checked={includeSensors}
                    onChange={(e) => setIncludeSensors(e.target.checked)}
                />
                <span>Include sensors</span>
            </label>
            {includeSensors && (
                <>
                    <h3 className="font-bold mb-2">Corridor Sensor Heights (m above fire floor):</h3>
                    <p className="text-sm text-gray-500 mb-1">Temp, Pressure, Visibility, Velocity at each height</p>
                    <BlurInput
                        type="text"
                        className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                        value={corridorSensorHeights.join(', ')}
                        onChange={(v: string) => setCorridorSensorHeights(
                            v.split(',').map((s: string) => parseFloat(s.trim())).filter((n: number) => !isNaN(n))
                        )}
                        placeholder="e.g. 2.0"
                    />
                    <h3 className="font-bold mb-2">Stair Sensor Tree Heights (m above fire floor):</h3>
                    <p className="text-sm text-gray-500 mb-1">Temp, Visibility tree at each stair position</p>
                    <BlurInput type="text" className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                        value={stairSensorHeights.join(', ')}
                        onChange={(v: string) => setStairSensorHeights(v.split(',').map((s: string) => parseFloat(s.trim())).filter((n: number) => !isNaN(n)))}
                        placeholder="e.g. 0.5, 1.0, 1.5, 2.0"
                    />
                    {(scenarioType === "FSA" || scenarioType === "Both") && (
                        <>
                            <h3 className="font-bold mb-2">FSA Path Sensor Heights (m above fire floor):</h3>
                            <p className="text-sm text-gray-500 mb-1">All types at 2m, 4m, 15m from apartment door along walking route</p>
                            <BlurInput type="text" className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
                                value={fsaSensorHeights.join(', ')}
                                onChange={(v: string) => setFsaSensorHeights(v.split(',').map((s: string) => parseFloat(s.trim())).filter((n: number) => !isNaN(n)))}
                                placeholder="e.g. 1.5"
                            />
                        </>
                    )}
                </>
            )}
            <button
                className="w-full text-white bg-green-600 hover:bg-green-700 font-medium rounded-lg text-sm px-5 py-2 mb-4"
                onClick={() => {
                    // @ts-ignore
                    const obstructions = elements.filter(el => el.comments === 'obstruction')
                    if (obstructions.length === 0) return
                    // Find the obstruction that interfaces with both corridor doors
                    const corridor = findCorridorObstruction(obstructions, doorElements, doorRoles)
                    if (!corridor) return
                    setDebugRects([]) // clear old debug rects

                    // Use zone polygons for sensor placement when available.
                    // All zones with sensors enabled get centerline sensors.
                    // Fall back to single obstruction if no zones configured.
                    let points: Array<{x: number, y: number, zoneName?: string}> = []
                    const sensorsEnabledZones = Object.values(zoneConfig).filter(
                        (z: any) => z.sensors !== false && z.points && z.points.length >= 3
                    )
                    if (sensorsEnabledZones.length > 0) {
                        for (const zone of sensorsEnabledZones as any) {
                            const zoneSensors = computeCenterlinePoints(
                                zone.points, doorElements, doorRoles, pixelsPerMesh
                            )
                            // Tag each sensor with its zone name for backend labelling
                            const tagged = zoneSensors.map((s: any) => ({ ...s, zoneName: zone.name }))
                            points.push(...tagged)
                        }
                    } else {
                        // Use enclosed regions (vertices in winding order from face traversal)
                        // rather than raw obstruction points. Each region gets its own
                        // centerline decomposition, matching how the EXE processes
                        // corridor and lobby separately.
                        // @ts-ignore
                        const regions = findEnclosedRegions(elements)
                        if (regions.length > 0) {
                            for (const region of regions) {
                                const regionSensors = computeCenterlinePoints(
                                    region.points, doorElements, doorRoles, pixelsPerMesh
                                )
                                points.push(...regionSensors)
                            }
                        } else {
                            points = computeCenterlinePoints(
                                (corridor as any).points, doorElements, doorRoles, pixelsPerMesh
                            )
                        }
                    }

                    // Also compute stair sensor positions
                    const stairDoor = doorElements.find((d: any) => doorRoles[d.id] === 'stair')
                    // @ts-ignore
                    const stairObstructions = elements.filter(el => el.comments === 'stairObstruction')
                    let stairPoints: Array<{x: number, y: number, zoneName?: string}> = []
                    if (stairDoor && stairObstructions.length > 0 && landingElements.length > 0) {
                        stairObstructions.forEach((stairObs: any, stairIdx: number) => {
                            const floorLanding = landingElements.find((el: any) => landingRoles[el.id] === 'floor')
                            const landing = floorLanding || landingElements[stairIdx] || landingElements[0]
                            const pts = computeStairSensorPositions(
                                stairDoor,
                                stairObs.points,
                                landing,
                                pixelsPerMesh
                            )
                            const stairName = stairObstructions.length > 1 ? `Stair ${stairIdx + 1}` : 'Stair'
                            const tagged = pts.map((s: any) => ({ ...s, zoneName: stairName }))
                            stairPoints.push(...tagged)
                        })
                    }

                    // Compute FSA path sensors if scenario is FSA or Both
                    let fsaPoints: Array<{x: number, y: number, fsaDistance: number}> = []
                    const targetDistances = [2, 4, 15]
                    if ((scenarioType === "FSA" || scenarioType === "Both") && corridor) {
                        const aptDoor = doorElements.find((d: any) => doorRoles[d.id] === 'apartment')
                        const strDoor = doorElements.find((d: any) => doorRoles[d.id] === 'stair')
                        if (aptDoor && strDoor) {
                            const pxPerM = pixelsPerMesh * 10
                            const startM = {
                                x: (aptDoor.points[0].x + aptDoor.points[1].x) / 2 / pxPerM,
                                y: (aptDoor.points[0].y + aptDoor.points[1].y) / 2 / pxPerM,
                            }
                            const endM = {
                                x: (strDoor.points[0].x + strDoor.points[1].x) / 2 / pxPerM,
                                y: (strDoor.points[0].y + strDoor.points[1].y) / 2 / pxPerM,
                            }
                            // Try configured zones first, then full corridor polygon if route spans multiple zones
                            const fsaResult = runFsaAcrossZones(
                                startM,
                                endM,
                                sensorsEnabledZones,
                                (corridor as any).points,
                                pxPerM
                            )
                            if (fsaResult) {
                                const placedDistances: number[] = []
                                for (const [dist, loc] of Object.entries(fsaResult.sensorLocations) as any) {
                                    fsaPoints.push({
                                        x: Math.round(loc.x * pxPerM),
                                        y: Math.round(loc.y * pxPerM),
                                        fsaDistance: Number(dist),
                                    })
                                    placedDistances.push(Number(dist))
                                }
                                const missedDistances = targetDistances.filter(d => !placedDistances.includes(d))
                                setFsaStatus({
                                    walkingDistance: fsaResult.maxDistance,
                                    placed: placedDistances,
                                    missed: missedDistances,
                                })
                            } else {
                                setFsaStatus({ walkingDistance: 0, placed: [], missed: targetDistances })
                            }
                        } else {
                            setFsaStatus(null)
                        }
                    } else {
                        setFsaStatus(null)
                    }

                    const allPts = [...points, ...stairPoints]
                    const withZone = allPts.filter((p: any) => p.zoneName)
                    const withoutZone = allPts.filter((p: any) => !p.zoneName)
                    setSensorTreeElements(allPts, fsaPoints)
                }}
            >
                Compute Sensor Locations
            </button>
            {/* @ts-ignore */}
            {elements.filter(el => el.comments === 'sensorTree').length > 0 && (
                <p className="text-sm text-green-400 mb-4">
                    {/* @ts-ignore */}
                    {elements.filter(el => el.comments === 'sensorTree').length} sensors placed (corridor + stair)
                </p>
            )}
            {fsaStatus && (
                <div className="text-sm mb-4">
                    <p className="text-gray-400">
                        FSA walking distance: {fsaStatus.walkingDistance.toFixed(1)}m (apt door to stair door)
                    </p>
                    {fsaStatus.placed.length > 0 && (
                        <p className="text-yellow-400">
                            FSA sensors placed: {fsaStatus.placed.map(d => `${d}m`).join(', ')}
                        </p>
                    )}
                    {fsaStatus.missed.length > 0 && fsaStatus.missed.length < 3 && (
                        <p className="text-orange-400">
                            Not placed (corridor too short): {fsaStatus.missed.map(d => `${d}m`).join(', ')}
                        </p>
                    )}
                    {fsaStatus.missed.length === 3 && (
                        <p className="text-red-400">
                            No FSA sensors placed — corridor walking distance ({fsaStatus.walkingDistance.toFixed(1)}m) is shorter than 2m
                        </p>
                    )}
                </div>
            )}

            <h2 className="text-lg font-bold mb-4 mt-4">Sprinkler Settings</h2>
            <label className="flex items-center gap-2">
                <input
                    type="checkbox"
                    checked={isSprinklered}
                    onChange={(e) => setIsSprinklered(e.target.checked)}
                />
                <span>Include sprinklers</span>
            </label>
        </>
    )

    const renderStairInputs = () => {
        // Compute orientation from landing centers
        const floorLanding = landingElements.find((el: any) => landingRoles[el.id] === 'floor')
        const halfLanding = landingElements.find((el: any) => landingRoles[el.id] === 'half')

        let orientation: 'horizontal' | 'vertical' | null = null
        if (floorLanding && halfLanding) {
            const floorCx = (floorLanding.points[0].x + floorLanding.points[1].x) / 2
            const floorCy = (floorLanding.points[0].y + floorLanding.points[1].y) / 2
            const halfCx = (halfLanding.points[0].x + halfLanding.points[1].x) / 2
            const halfCy = (halfLanding.points[0].y + halfLanding.points[1].y) / 2
            const dx = Math.abs(floorCx - halfCx)
            const dy = Math.abs(floorCy - halfCy)
            orientation = dx > dy ? 'horizontal' : 'vertical'
        }

        const bothAssigned = floorLanding && halfLanding

        // SVG schematic
        const svgWidth = 280
        const svgHeight = 200
        const pad = 20

        // For vertical: floor at bottom, half at top, split left/right
        // For horizontal: floor on left, half on right, split top/bottom
        const renderSchematic = () => {
            if (!orientation) return null

            const landingW = orientation === 'vertical' ? svgWidth - pad * 2 : (svgWidth - pad * 3) / 2
            const landingH = orientation === 'vertical' ? (svgHeight - pad * 3) / 2 : svgHeight - pad * 2

            let floorX: number, floorY: number, halfX: number, halfY: number

            if (orientation === 'vertical') {
                floorX = pad
                floorY = svgHeight - pad - landingH
                halfX = pad
                halfY = pad
            } else {
                floorX = pad
                floorY = pad
                halfX = svgWidth - pad - landingW
                halfY = pad
            }

            // Split labels for floor landing halves
            const halves: { key: string; x: number; y: number; w: number; h: number }[] = []
            if (orientation === 'vertical') {
                // Split left/right
                halves.push({ key: 'left', x: floorX, y: floorY, w: landingW / 2, h: landingH })
                halves.push({ key: 'right', x: floorX + landingW / 2, y: floorY, w: landingW / 2, h: landingH })
            } else {
                // Split top/bottom
                halves.push({ key: 'top', x: floorX, y: floorY, w: landingW, h: landingH / 2 })
                halves.push({ key: 'bottom', x: floorX, y: floorY + landingH / 2, w: landingW, h: landingH / 2 })
            }

            // Arrow pointing from selected half toward half landing
            const renderArrow = (half: typeof halves[0]) => {
                const cx = half.x + half.w / 2
                const cy = half.y + half.h / 2
                let dx = 0, dy = 0
                const arrowLen = 15
                if (orientation === 'vertical') {
                    dy = -arrowLen // point up toward half landing
                } else {
                    dx = arrowLen // point right toward half landing
                }
                return (
                    <g key="arrow">
                        <line x1={cx} y1={cy + 8} x2={cx + dx} y2={cy + 8 + dy}
                            stroke="white" strokeWidth={2} markerEnd="url(#arrowhead)" />
                    </g>
                )
            }

            return (
                <svg width={svgWidth} height={svgHeight} className="border rounded bg-gray-100 mt-2">
                    <defs>
                        <marker id="arrowhead" markerWidth="8" markerHeight="6" refX="8" refY="3" orient="auto">
                            <polygon points="0 0, 8 3, 0 6" fill="white" />
                        </marker>
                    </defs>

                    {/* Half landing */}
                    <rect x={halfX} y={halfY} width={landingW} height={landingH}
                        fill="#6b7280" stroke="#374151" strokeWidth={2} rx={2} />
                    <text x={halfX + landingW / 2} y={halfY + landingH / 2} textAnchor="middle"
                        dominantBaseline="middle" fontSize={11} fill="white" fontWeight="bold">
                        Half Landing
                    </text>

                    {/* Floor landing halves */}
                    {halves.map(half => {
                        const isSelected = landingUpSide === half.key
                        return (
                            <g key={half.key}>
                                <rect x={half.x} y={half.y} width={half.w} height={half.h}
                                    fill={isSelected ? '#22c55e' : '#9ca3af'}
                                    stroke="#374151" strokeWidth={2} rx={2}
                                    style={{ cursor: 'pointer' }}
                                    onClick={() => setLandingUpSide(half.key)}
                                />
                                <text x={half.x + half.w / 2} y={half.y + half.h / 2 - 6}
                                    textAnchor="middle" dominantBaseline="middle"
                                    fontSize={11} fill="white" fontWeight="bold">
                                    {isSelected ? 'UP' : 'DOWN'}
                                </text>
                                <text x={half.x + half.w / 2} y={half.y + half.h / 2 + 8}
                                    textAnchor="middle" dominantBaseline="middle"
                                    fontSize={9} fill="white">
                                    ({half.key})
                                </text>
                                {isSelected && renderArrow(half)}
                            </g>
                        )
                    })}

                    {/* Dashed divider on floor landing */}
                    {orientation === 'vertical' ? (
                        <line x1={floorX + landingW / 2} y1={floorY}
                            x2={floorX + landingW / 2} y2={floorY + landingH}
                            stroke="#374151" strokeWidth={1} strokeDasharray="4,3" />
                    ) : (
                        <line x1={floorX} y1={floorY + landingH / 2}
                            x2={floorX + landingW} y2={floorY + landingH / 2}
                            stroke="#374151" strokeWidth={1} strokeDasharray="4,3" />
                    )}

                    {/* Floor landing label */}
                    <text x={floorX + landingW / 2} y={orientation === 'vertical' ? floorY - 5 : svgHeight - 5}
                        textAnchor="middle" fontSize={10} fill="#374151" fontWeight="bold">
                        Floor Landing
                    </text>
                </svg>
            )
        }

        return (
            <>
                <h2 className="text-lg font-bold mb-2">Stair Landing Assignment</h2>
                {landingElements.length < 2 ? (
                    <p className="text-sm text-amber-600 mb-3">
                        Draw at least 2 landing rectangles on the canvas using the &quot;Stair Landing&quot; tool.
                    </p>
                ) : (
                    <>
                        <p className="text-sm text-gray-500 mb-3">Hover to highlight on canvas. Assign each landing a role.</p>
                        <div className="mb-4">
                            {/* @ts-ignore */}
                            {landingElements.map((landing, idx) => (
                                <div
                                    key={landing.id}
                                    className="mb-3 border-l-4 pl-3 py-1 cursor-pointer transition-colors"
                                    style={{ borderColor: landingRoles[landing.id] ? '#3b82f6' : '#d1d5db' }}
                                    onMouseEnter={() => setHighlightedLandingId(landing.id)}
                                    onMouseLeave={() => setHighlightedLandingId(null)}
                                >
                                    <div className="flex items-center gap-2 mb-1">
                                        <span className="font-bold text-sm min-w-[80px]">Landing {idx + 1}</span>
                                        <select
                                            className="border border-gray-300 px-2 py-1 rounded-md text-sm flex-1"
                                            value={landingRoles[landing.id] || ''}
                                            onChange={(e) => {
                                                const newRoles = { ...landingRoles }
                                                if (e.target.value) {
                                                    newRoles[landing.id] = e.target.value
                                                } else {
                                                    delete newRoles[landing.id]
                                                }
                                                setLandingRoles(newRoles)
                                            }}
                                        >
                                            <option value="">-- Assign role --</option>
                                            <option value="floor">Floor Landing</option>
                                            <option value="half">Half Landing</option>
                                        </select>
                                    </div>
                                </div>
                            ))}
                        </div>

                        {bothAssigned && (
                            <>
                                <h2 className="text-lg font-bold mb-2">Stair Direction</h2>
                                <p className="text-sm text-gray-500 mb-2">
                                    Click the half of the floor landing where stairs go <strong>up</strong>.
                                    Orientation: <strong>{orientation}</strong>
                                </p>
                                {renderSchematic()}
                                {landingUpSide && (
                                    <p className="text-sm text-green-600 mt-2">
                                        Stairs go up from the <strong>{landingUpSide}</strong> half of the floor landing.
                                    </p>
                                )}
                            </>
                        )}

                        <h2 className="text-lg font-bold mb-2 mt-4">Step Style</h2>
                        <select
                            className="border border-gray-300 px-3 py-2 rounded-md w-full"
                            value={stairStyle}
                            onChange={(e) => setStairStyle(e.target.value)}
                        >
                            <option value="overlapping">Overlapping (full landing width)</option>
                            <option value="individual">Individual treads</option>
                        </select>
                    </>
                )}
            </>
        )
    }

    const renderDisplayInputs = () => (
        <>
            <h2 className="text-lg font-bold mb-2">Obstruction Transparency</h2>
            <p className="text-sm text-gray-500 mb-4">0 = opaque, 1 = fully transparent</p>

            <div className="flex items-center gap-2 mb-3">
                <label className="min-w-[150px] text-sm font-medium">Stair Walls:</label>
                <NumberInput
                    min={0}
                    max={1}
                    className="w-24 border border-gray-300 px-3 py-2 rounded-md"
                    value={obstructionTransparency?.stairWalls ?? 0.25}
                    onChange={(v: number) => handleTransparencyChange('stairWalls', String(v))}
                />
            </div>

            <div className="flex items-center gap-2 mb-3">
                <label className="min-w-[150px] text-sm font-medium">Stair Roof:</label>
                <NumberInput
                    min={0}
                    max={1}
                    className="w-24 border border-gray-300 px-3 py-2 rounded-md"
                    value={obstructionTransparency?.stairRoof ?? 0.25}
                    onChange={(v: number) => handleTransparencyChange('stairRoof', String(v))}
                />
            </div>

            <div className="flex items-center gap-2 mb-3">
                <label className="min-w-[150px] text-sm font-medium">Fire Floor Walls:</label>
                <NumberInput
                    min={0}
                    max={1}
                    className="w-24 border border-gray-300 px-3 py-2 rounded-md"
                    value={obstructionTransparency?.fireFloorWalls ?? 0.0}
                    onChange={(v: number) => handleTransparencyChange('fireFloorWalls', String(v))}
                />
            </div>
        </>
    )

    const renderExtractInputs = () => (
        <>
            {extractElements.length > 0 ? (
                <>
                    <h2 className="text-lg font-bold mb-2">Extract Configuration</h2>
                    <p className="text-sm text-gray-500 mb-3">Hover to highlight on canvas. Configure each extract shaft.</p>
                    <div className="mb-4">
                        {/* @ts-ignore */}
                        {extractElements.map((extract, idx) => {
                            const config = extractConfig[extract.id] || { type: "natural", flowRate: 3.0, tauV: -10, shaftWidth: 0.9, shaftDepth: 0.9, openingHeight: 1.3, openingBase: 0.9, activation: "always_open", activationTime: null }
                            return (
                                <div
                                    key={extract.id}
                                    className="mb-4 border-l-4 pl-3 py-1 cursor-pointer transition-colors"
                                    style={{ borderColor: '#06b6d4' }}
                                    onMouseEnter={() => setHighlightedExtractId(extract.id)}
                                    onMouseLeave={() => setHighlightedExtractId(null)}
                                >
                                    <span className="font-bold text-sm">Extract {idx + 1}</span>

                                    <div className="mt-2 flex flex-col gap-2">
                                        <label className="text-sm">Type:
                                            <select
                                                className="ml-2 border border-gray-300 px-2 py-1 rounded-md text-sm"
                                                value={config.type}
                                                onChange={(e) => handleExtractConfigChange(extract.id, 'type', e.target.value)}
                                            >
                                                <option value="natural">Natural</option>
                                                <option value="mechanical">Mechanical</option>
                                            </select>
                                        </label>

                                        {config.type === 'mechanical' && (
                                            <>
                                                <label className="text-sm">Flow Rate (m³/s):
                                                    <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                        value={config.flowRate ?? 3.0}
                                                        onChange={(v: number) => handleExtractConfigChange(extract.id, 'flowRate', v)}
                                                    />
                                                </label>
                                                <label className="text-sm">TAU_V (s):
                                                    <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                        value={config.tauV ?? -10}
                                                        onChange={(v: number) => handleExtractConfigChange(extract.id, 'tauV', v)}
                                                    />
                                                </label>
                                            </>
                                        )}

                                        <label className="text-sm">Shaft Width (m):
                                            <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                value={config.shaftWidth ?? 0.9}
                                                onChange={(v: number) => handleExtractConfigChange(extract.id, 'shaftWidth', v)}
                                            />
                                        </label>

                                        <label className="text-sm">Shaft Depth (m):
                                            <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                value={config.shaftDepth ?? 0.9}
                                                onChange={(v: number) => handleExtractConfigChange(extract.id, 'shaftDepth', v)}
                                            />
                                        </label>

                                        <label className="text-sm">Opening Height (m):
                                            <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                value={config.openingHeight ?? 1.3}
                                                onChange={(v: number) => handleExtractConfigChange(extract.id, 'openingHeight', v)}
                                            />
                                        </label>

                                        <label className="text-sm">Opening Base (m above floor):
                                            <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                value={config.openingBase ?? 0.9}
                                                onChange={(v: number) => handleExtractConfigChange(extract.id, 'openingBase', v)}
                                            />
                                        </label>

                                        <label className="flex items-center gap-2 text-sm cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={Boolean(config.flipDirection)}
                                                onChange={(e) => handleExtractConfigChange(extract.id, 'flipDirection', e.target.checked)}
                                            />
                                            <span>Flip shaft direction</span>
                                        </label>

                                        <label className="text-sm">Activation:
                                            <select
                                                className="ml-2 border border-gray-300 px-2 py-1 rounded-md text-sm"
                                                value={config.activation ?? 'always_open'}
                                                onChange={(e) => handleExtractConfigChange(extract.id, 'activation', e.target.value)}
                                            >
                                                <option value="always_open">Always Open</option>
                                                <option value="timed">Timed</option>
                                                <option value="sprinkler">Sprinkler</option>
                                            </select>
                                        </label>

                                        {config.activation === 'timed' && (
                                            <label className="text-sm">Activation Time (s):
                                                <NumberInput nullable className="ml-2 border px-2 py-1 rounded-md w-24"
                                                    value={config.activationTime ?? null}
                                                    placeholder="e.g. 60"
                                                    onChange={(v: number | null) => handleExtractConfigChange(extract.id, 'activationTime', v)}
                                                />
                                            </label>
                                        )}
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                </>
            ) : (
                <p className="text-sm text-gray-500">No extract openings drawn yet. Use the Extract tool to draw one.</p>
            )}
        </>
    )

    const renderInletInputs = () => (
        <>
            {inletElements.length > 0 ? (
                <>
                    <h2 className="text-lg font-bold mb-2 mt-6">Inlet Configuration</h2>
                    <p className="text-sm text-gray-500 mb-3">Hover to highlight on canvas. Configure each inlet opening.</p>
                    <div className="mb-4">
                        {/* @ts-ignore */}
                        {inletElements.map((inlet, idx) => {
                            const config = inletConfig[inlet.id] || { type: "natural", flowRate: 3.0, tauV: -10, openingHeight: 3.0, openingBase: 0.0 }
                            return (
                                <div
                                    key={inlet.id}
                                    className="mb-4 border-l-4 pl-3 py-1 cursor-pointer transition-colors"
                                    style={{ borderColor: '#a855f7' }}
                                    onMouseEnter={() => setHighlightedInletId(inlet.id)}
                                    onMouseLeave={() => setHighlightedInletId(null)}
                                >
                                    <span className="font-bold text-sm">Inlet {idx + 1}</span>

                                    <div className="mt-2 flex flex-col gap-2">
                                        <label className="text-sm">Type:
                                            <select
                                                className="ml-2 border border-gray-300 px-2 py-1 rounded-md text-sm"
                                                value={config.type ?? 'natural'}
                                                onChange={(e) => handleInletConfigChange(inlet.id, 'type', e.target.value)}
                                            >
                                                <option value="natural">Natural</option>
                                                <option value="mechanical">Mechanical</option>
                                            </select>
                                        </label>

                                        {config.type === 'mechanical' && (
                                            <>
                                                <label className="text-sm">Flow Rate (m³/s):
                                                    <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                        value={config.flowRate ?? 3.0}
                                                        onChange={(v: number) => handleInletConfigChange(inlet.id, 'flowRate', v)}
                                                    />
                                                </label>
                                                <label className="text-sm">TAU_V (s):
                                                    <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                        value={config.tauV ?? -10}
                                                        onChange={(v: number) => handleInletConfigChange(inlet.id, 'tauV', v)}
                                                    />
                                                </label>
                                            </>
                                        )}

                                        <label className="text-sm">Opening Height (m):
                                            <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                value={config.openingHeight ?? 0.8}
                                                onChange={(v: number) => handleInletConfigChange(inlet.id, 'openingHeight', v)}
                                            />
                                        </label>

                                        <label className="text-sm">Opening Base (m above floor):
                                            <NumberInput className="ml-2 border px-2 py-1 rounded-md w-24"
                                                value={config.openingBase ?? 0.0}
                                                onChange={(v: number) => handleInletConfigChange(inlet.id, 'openingBase', v)}
                                            />
                                        </label>
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                </>
            ) : (
                <p className="text-sm text-gray-500 mt-4">No inlets drawn yet. Use the Inlet tool to draw one.</p>
            )}
        </>
    )

    // @ts-ignore — region detection at parent scope (not inside inline component)
    const detectedRegions = useMemo(() => {
        try { return findEnclosedRegions(elements) }
        catch (e) { return [] }
    }, [elements])

    // Zone helpers at parent scope (not recreated on each render)
    const zoneColors: Record<string, string> = {
        corridor: 'rgba(59, 130, 246, 0.3)',
        lobby: 'rgba(168, 85, 247, 0.3)',
        fire_room: 'rgba(239, 68, 68, 0.3)',
        internal_corridor: 'rgba(251, 191, 36, 0.3)',
        other: 'rgba(34, 197, 94, 0.3)',
    }
    const zoneTypeDefaults: Record<string, { slices: boolean, sensors: boolean }> = {
        corridor: { slices: true, sensors: true },
        lobby: { slices: true, sensors: true },
        fire_room: { slices: true, sensors: false },
        internal_corridor: { slices: true, sensors: true },
        other: { slices: false, sensors: false },
    }
    const zoneTypeLabels: Record<string, string> = {
        corridor: 'Corridor',
        lobby: 'Lobby',
        fire_room: 'Fire Room',
        internal_corridor: 'Internal Corridor',
        other: 'Zone',
    }
    const handleZoneChange = useCallback((id: string, field: string, value: any) => {
        const existing = zoneConfig[id] || { type: 'corridor', name: 'Corridor 1' }
        const updated = { ...existing, [field]: value }
        if (field === 'type' && zoneTypeDefaults[value]) {
            updated.slices = zoneTypeDefaults[value].slices
            updated.sensors = zoneTypeDefaults[value].sensors
            // Auto-update name to match new type (count zones of this type)
            const sameTypeCount = Object.values(zoneConfig).filter((z: any) => z.type === value).length
            const label = zoneTypeLabels[value] || 'Zone'
            updated.name = `${label} ${sameTypeCount + 1}`
        }
        setZoneConfig({ ...zoneConfig, [id]: updated })
    }, [zoneConfig, setZoneConfig])

    const removeZone = useCallback((id: string) => {
        const newConfig = { ...zoneConfig }
        delete newConfig[id]
        setZoneConfig(newConfig)
        if (selectedZoneId === id) setSelectedZoneId(null)
    }, [zoneConfig, setZoneConfig, selectedZoneId])

    // Zone map geometry (computed once, not inside inline component)
    const zoneMapGeo = useMemo(() => {
        let allPts: any[] = []
        elements.forEach((el: any) => el.points?.forEach((p: any) => allPts.push(p)))
        if (allPts.length === 0) return null
        const minX = Math.min(...allPts.map((p: any) => p.x))
        const maxX = Math.max(...allPts.map((p: any) => p.x))
        const minY = Math.min(...allPts.map((p: any) => p.y))
        const maxY = Math.max(...allPts.map((p: any) => p.y))
        const pad = 20, mapW = 360
        const rangeX = maxX - minX || 1, rangeY = maxY - minY || 1
        const scale = Math.min((mapW - pad * 2) / rangeX, (mapW - pad * 2) / rangeY)
        const mapH = rangeY * scale + pad * 2
        const toMapX = (x: number) => pad + (x - minX) * scale
        const toMapY = (y: number) => pad + (y - minY) * scale
        return { minX, maxX, minY, maxY, pad, mapW, mapH, scale, toMapX, toMapY }
    }, [elements])

    // Inline zone content (NOT a component — no remount issues)
    const zoneContent = (() => {
        const regions = detectedRegions
        if (!zoneMapGeo) return <p className="text-sm text-amber-600">Draw obstructions on the canvas first.</p>
        const { minX, pad, mapW, mapH, scale, toMapX, toMapY } = zoneMapGeo

        const pointInPoly = (px: number, py: number, poly: any[]) => {
            let inside = false
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
                const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y
                if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside
            }
            return inside
        }

        const handleMapClick = (e: React.MouseEvent<SVGSVGElement>) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const ex = (e.clientX - rect.left - pad) / scale + minX
            const ey = (e.clientY - rect.top - pad) / scale + zoneMapGeo.minY
            for (const region of regions) {
                if (pointInPoly(ex, ey, region.points)) {
                    setSelectedZoneId(region.id)
                    if (!zoneConfig[region.id]) {
                        setZoneConfig({
                            ...zoneConfig,
                            [region.id]: { type: 'corridor', name: `Corridor ${Object.keys(zoneConfig).length + 1}`, points: region.points, slices: true, sensors: true }
                        })
                    }
                    return
                }
            }
        }

        return (
            <>
                <h2 className="text-lg font-bold mb-2">Zone Assignment</h2>
                <p className="text-sm text-gray-500 mb-3">
                    Click an enclosed area on the map to assign it as a sensor zone.
                    {regions.length > 0 ? ` ${regions.length} region${regions.length > 1 ? 's' : ''} detected.` : ' No enclosed regions detected.'}
                </p>

                <svg width={mapW} height={mapH} className="border rounded bg-gray-100 cursor-pointer mb-4 select-none" style={{ userSelect: 'none' }} onClick={handleMapClick}>
                    {/* Draw detected regions as clickable filled polygons */}
                    {regions.map((region: any) => {
                        const zone = zoneConfig[region.id]
                        const isSelected = selectedZoneId === region.id
                        const pts = region.points.map((p: any) => `${toMapX(p.x)},${toMapY(p.y)}`).join(' ')
                        const cx = region.points.reduce((s: number, p: any) => s + toMapX(p.x), 0) / region.points.length
                        const cy = region.points.reduce((s: number, p: any) => s + toMapY(p.y), 0) / region.points.length
                        return (
                            <g key={region.id}>
                                <polygon
                                    points={pts}
                                    fill={zone ? zoneColors[zone.type] || 'rgba(156,163,175,0.15)' : 'rgba(156,163,175,0.15)'}
                                    stroke={isSelected ? '#f59e0b' : zone ? '#3b82f6' : '#9ca3af'}
                                    strokeWidth={isSelected ? 3 : 1}
                                    style={{ cursor: 'pointer' }}
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        setSelectedZoneId(region.id)
                                        if (!zoneConfig[region.id]) {
                                            setZoneConfig({
                                                ...zoneConfig,
                                                [region.id]: { type: 'corridor', name: `Corridor ${Object.keys(zoneConfig).length + 1}`, points: region.points, slices: true, sensors: true }
                                            })
                                        }
                                    }}
                                />
                                {zone && (
                                    <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle"
                                        fontSize={10} fontWeight="bold" fill="#1e3a5f"
                                        style={{ pointerEvents: 'none', userSelect: 'none' }}>
                                        {zone.name}
                                    </text>
                                )}
                            </g>
                        )
                    })}
                    {/* Draw wall segments on top — pointer events disabled so clicks pass through to regions */}
                    {elements.filter((el: any) => el.comments === 'obstruction').map((obs: any, oi: number) => {
                        const pts = obs.points
                        return pts.slice(0, -1).map((_: any, i: number) => (
                            <line key={`wall-${oi}-${i}`}
                                x1={toMapX(pts[i].x)} y1={toMapY(pts[i].y)}
                                x2={toMapX(pts[i + 1].x)} y2={toMapY(pts[i + 1].y)}
                                stroke="#374151" strokeWidth={2}
                                style={{ pointerEvents: 'none' }}
                            />
                        ))
                    })}
                    {/* Draw doors, extracts, inlets for reference */}
                    {elements.filter((el: any) => ['door', 'extract', 'inlet'].includes(el.comments)).map((el: any) => (
                        <line key={el.id}
                            x1={toMapX(el.points[0].x)} y1={toMapY(el.points[0].y)}
                            x2={toMapX(el.points[1]?.x ?? el.points[0].x)} y2={toMapY(el.points[1]?.y ?? el.points[0].y)}
                            stroke={el.comments === 'door' ? 'red' : el.comments === 'extract' ? 'cyan' : 'purple'}
                            strokeWidth={2}
                            style={{ pointerEvents: 'none' }}
                        />
                    ))}
                </svg>

                {/* Zone config for assigned zones */}
                {Object.keys(zoneConfig).length > 0 && (
                    <div className="mb-4">
                        <h3 className="font-bold text-sm mb-2">Assigned Zones</h3>
                        {Object.entries(zoneConfig).map(([id, zone]: [string, any]) => (
                            <div key={id}
                                className={`mb-3 border-l-4 pl-3 py-1 cursor-pointer ${selectedZoneId === id ? 'border-yellow-400' : 'border-blue-400'}`}
                                onClick={() => setSelectedZoneId(id)}
                            >
                                <div className="flex items-center gap-2 mb-1">
                                    <select className="border border-gray-300 px-2 py-1 rounded-md text-sm"
                                        value={zone.type}
                                        onChange={(e) => handleZoneChange(id, 'type', e.target.value)}
                                    >
                                        <option value="corridor">Corridor</option>
                                        <option value="lobby">Lobby</option>
                                        <option value="fire_room">Fire Room</option>
                                        <option value="internal_corridor">Internal Corridor</option>
                                        <option value="other">Other</option>
                                    </select>
                                    <BlurInput type="text" className="border border-gray-300 px-2 py-1 rounded-md text-sm flex-1"
                                        value={zone.name}
                                        onChange={(v: string) => handleZoneChange(id, 'name', v)}
                                        placeholder="Zone name"
                                    />
                                    <button className="text-red-500 text-sm px-2" onClick={() => removeZone(id)}>Remove</button>
                                </div>
                                <div className="flex items-center gap-4 mt-1 ml-1">
                                    <label className="flex items-center gap-1 text-xs text-gray-600">
                                        <input type="checkbox" checked={zone.sensors ?? false}
                                            onChange={(e) => handleZoneChange(id, 'sensors', e.target.checked)} />
                                        Sensors
                                    </label>
                                    <label className="flex items-center gap-1 text-xs text-gray-600">
                                        <input type="checkbox" checked={zone.slices ?? false}
                                            onChange={(e) => handleZoneChange(id, 'slices', e.target.checked)} />
                                        Slices
                                    </label>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </>
        )
    })()

    function handleClick() {
        let object = {
            fireFloorZ: fireFloorZ,
            fireFloorNumber: fireFloorNumber,
            stairsObject: stairsObject,
            doorOpenings: doorOpenings
        }
        handleUserInput(object)
    }

    return (
        // Docked, non-modal panel (no full-screen dim) so the canvas stays
        // visible while configuring inputs — the door/element being edited can
        // sit beside the panel instead of behind a centered modal.
        <SidePanel title="FDS Inputs" side="right" onClose={onClose} contentRef={scrollRef}>
            <div className="mb-4 border-b flex flex-wrap">
                {renderTabButton('general', 'General')}
                {renderTabButton('fire', 'Fire')}
                {renderTabButton('scenario', 'Scenario')}
                {renderTabButton('doors', 'Doors')}
                {renderTabButton('devices', 'Devices')}
                {renderTabButton('stairs', 'Stairs')}
                {renderTabButton('extracts', 'Extracts')}
                {renderTabButton('zones', 'Zones')}
                {renderTabButton('display', 'Display')}
            </div>

            <div className="mt-4">
                {activeTab === 'general' && renderGeneralInputs()}
                {activeTab === 'fire' && renderFireInputs()}
                {activeTab === 'scenario' && renderScenarioInputs()}
                {activeTab === 'doors' && renderDoorInputs()}
                {activeTab === 'devices' && renderDeviceInputs()}
                {activeTab === 'stairs' && renderStairInputs()}
                {activeTab === 'extracts' && <>{renderExtractInputs()}{renderInletInputs()}</>}
                {activeTab === 'zones' && zoneContent}
                {activeTab === 'display' && renderDisplayInputs()}
            </div>

            <button className="px-4 py-2 bg-blue-500 text-white rounded-lg mt-4" onClick={handleClick}>
                Enter
            </button>
        </SidePanel>
    );
};

export default FDSInputsPopup;
