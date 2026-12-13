import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Annotation, Bounds, ColorizeValues, Geometry, HistoryState, Tool } from './annotator/types.ts'
import { DEFAULT_COLORIZE_VALUES } from './annotator/types.ts'
import {
    commitGestureHistory,
    createHistory,
    getAnnotationPixelBox,
    getNextAnnotationColor,
    pushHistory,
    redoHistory,
    renumberAnnotations,
    undoHistory,
} from './annotator/geometry.ts'
import { createAnnotationStage, type StageController } from './annotator/stage.ts'
import { createFilterStage, type FilterController } from './annotator/filters.ts'
import { ZoomPan, type ZoomTransform } from './zoom-pan.tsx'

const DEMO_IMAGE = '/demo.jpg'

const TOOLS: { id: Tool; label: string; title: string }[] = [
    { id: 'select', label: 'Select', title: 'Select and move (V)' },
    { id: 'pan', label: 'Pan', title: 'Pan (H, or hold Space)' },
    { id: 'rect', label: 'Rect', title: 'Rectangle (R)' },
    { id: 'circle', label: 'Circle', title: 'Circle (C)' },
    { id: 'polygon', label: 'Polygon', title: 'Polygon (P). Click points, then Enter or the first point.' },
    { id: 'brush', label: 'Brush', title: 'Brush (B)' },
]

const BRUSH_SIZES = [
    { size: 12, label: 'S' },
    { size: 24, label: 'M' },
    { size: 40, label: 'L' },
]

const CHANNELS = [
    { key: 'brightness', label: 'Brightness', min: -100, max: 100 },
    { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
    { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
    { key: 'hue', label: 'Hue', min: -180, max: 180 },
    { key: 'temperature', label: 'Temperature', min: -100, max: 100 },
    { key: 'blur', label: 'Blur', min: 0, max: 40 },
] as const

/** Full-screen editor: draw numbered regions, note what should change, preview the request. */
export function Editor() {
    const stageHostRef = useRef<HTMLDivElement>(null)
    const mediaHostRef = useRef<HTMLDivElement>(null)
    const stageRef = useRef<StageController | null>(null)
    const mediaRef = useRef<FilterController | null>(null)
    const gestureBeforeRef = useRef<Annotation[] | undefined>(undefined)
    const promptDirtyRef = useRef(false)
    const selectedIdRef = useRef<string | null>(null)

    const [history, setHistoryState] = useState<HistoryState>(() => createHistory())
    const historyRef = useRef(history)
    const [tool, setTool] = useState<Tool>('rect')
    const [spaceDown, setSpaceDown] = useState(false)
    const [brushSize, setBrushSize] = useState(40)
    const [selectedId, setSelectedIdState] = useState<string | null>(null)
    const [imageBounds, setImageBounds] = useState<Bounds>({ x: 0, y: 0, width: 0, height: 0 })
    const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
    const [zoom, setZoom] = useState<ZoomTransform>({ scale: 1, positionX: 0, positionY: 0 })
    const [colorizeOpen, setColorizeOpen] = useState(false)
    const [filtersAvailable, setFiltersAvailable] = useState(true)
    const [colorize, setColorize] = useState<ColorizeValues>({ ...DEFAULT_COLORIZE_VALUES })
    const [overallPrompt, setOverallPrompt] = useState('')
    const [requestText, setRequestText] = useState<string | undefined>(undefined)
    const [copied, setCopied] = useState(false)

    const annotations = history.present
    const effectiveTool: Tool = spaceDown ? 'pan' : tool
    const selected = annotations.find(item => item.id === selectedId) ?? null
    const transformedX = zoom.positionX + imageBounds.x * zoom.scale
    const transformedY = zoom.positionY + imageBounds.y * zoom.scale
    const transformedWidth = imageBounds.width * zoom.scale
    const transformedHeight = imageBounds.height * zoom.scale
    const transformed: Bounds = {
        x: transformedX,
        y: transformedY,
        width: transformedWidth,
        height: transformedHeight,
    }

    function setHistory(next: HistoryState) {
        historyRef.current = next
        setHistoryState(next)
    }

    function setSelectedId(id: string | null) {
        selectedIdRef.current = id
        setSelectedIdState(id)
    }

    function dropGesture() {
        gestureBeforeRef.current = undefined
        promptDirtyRef.current = false
    }

    function noteGestureStart() {
        if (gestureBeforeRef.current) return
        gestureBeforeRef.current = historyRef.current.present
    }

    function commit(next: Annotation[]) {
        dropGesture()
        setHistory(pushHistory(historyRef.current, next))
    }

    function finishGesture(next: Annotation[]) {
        const before = gestureBeforeRef.current ?? historyRef.current.present
        dropGesture()
        setHistory(commitGestureHistory(historyRef.current, before, next))
    }

    function createRegion(geometry: Geometry) {
        const current = historyRef.current.present
        const created: Annotation = {
            id: crypto.randomUUID(),
            number: current.length + 1,
            color: getNextAnnotationColor(current),
            geometry,
            prompt: '',
        }
        commit([...current, created])
        setSelectedId(created.id)
    }

    function updateGeometry(id: string, geometry: Geometry, shouldCommit: boolean) {
        // The canvas already draws the live shape. Save one undo step when the gesture ends.
        if (!shouldCommit) {
            noteGestureStart()
            return
        }
        const base = gestureBeforeRef.current ?? historyRef.current.present
        finishGesture(base.map(item => (item.id === id ? { ...item, geometry } : item)))
    }

    function changePrompt(id: string, prompt: string) {
        noteGestureStart()
        promptDirtyRef.current = true
        const next = historyRef.current.present.map(item => (item.id === id ? { ...item, prompt } : item))
        setHistory({ ...historyRef.current, present: next })
    }

    function commitPrompt() {
        if (!promptDirtyRef.current) return
        finishGesture(historyRef.current.present)
    }

    function removeRegion(id: string) {
        const remaining = renumberAnnotations(historyRef.current.present.filter(item => item.id !== id))
        commit(remaining)
        if (selectedIdRef.current === id) setSelectedId(null)
    }

    function undo() {
        dropGesture()
        const next = undoHistory(historyRef.current)
        setHistory(next)
        if (selectedIdRef.current && !next.present.some(item => item.id === selectedIdRef.current)) {
            setSelectedId(null)
        }
    }

    function redo() {
        dropGesture()
        setHistory(redoHistory(historyRef.current))
    }

    function onKeyDown(event: KeyboardEvent) {
        const target = event.target as HTMLElement | null
        const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable
        if (typing) return

        const mod = event.metaKey || event.ctrlKey
        if (mod && event.key.toLowerCase() === 'z') {
            event.preventDefault()
            if (event.shiftKey) redo()
            else undo()
            return
        }
        if (event.code === 'Space') {
            event.preventDefault()
            setSpaceDown(true)
            return
        }
        if (event.key === 'Delete' || event.key === 'Backspace') {
            if (selectedIdRef.current) {
                event.preventDefault()
                removeRegion(selectedIdRef.current)
            }
            return
        }
        if (event.key === 'Enter') {
            stageRef.current?.finishPolygon()
            return
        }
        if (event.key === 'Escape') {
            stageRef.current?.cancelDrawing()
            setSelectedId(null)
            return
        }

        const next = toolFromKey(event.key)
        if (next) setTool(next)
    }

    function onKeyUp(event: KeyboardEvent) {
        if (event.code === 'Space') setSpaceDown(false)
    }

    const actionsRef = useRef({ createRegion, updateGeometry, setSelectedId, onKeyDown, onKeyUp })
    useEffect(() => {
        actionsRef.current = { createRegion, updateGeometry, setSelectedId, onKeyDown, onKeyUp }
    })

    useEffect(() => {
        const host = stageHostRef.current
        if (!host) return
        const controller = createAnnotationStage(host, {
            renderMedia: false,
            onBoundsChange(bounds, size) {
                setImageBounds(bounds)
                setStageSize(size)
            },
            onCreateGeometry(geometry) {
                actionsRef.current.createRegion(geometry)
            },
            onUpdateGeometry(id, geometry, shouldCommit) {
                actionsRef.current.updateGeometry(id, geometry, shouldCommit)
            },
            onSelect(id) {
                actionsRef.current.setSelectedId(id)
            },
        })
        stageRef.current = controller
        const observer = new ResizeObserver(entries => {
            const entry = entries[0]
            if (!entry) return
            controller.resize(entry.contentRect.width, entry.contentRect.height)
        })
        observer.observe(host)
        return () => {
            observer.disconnect()
            controller.destroy()
            stageRef.current = null
        }
    }, [])

    useEffect(() => {
        const host = mediaHostRef.current
        if (!host) return
        const media = createFilterStage(host, {
            onCanFilter(allowed) {
                setFiltersAvailable(allowed)
                if (!allowed) setColorizeOpen(false)
            },
        })
        mediaRef.current = media
        media.setImage(DEMO_IMAGE)
        return () => {
            media.destroy()
            mediaRef.current = null
        }
    }, [])

    useEffect(() => {
        stageRef.current?.setImage(DEMO_IMAGE)
    }, [])

    useEffect(() => {
        stageRef.current?.setAnnotations(annotations)
    }, [annotations])

    useEffect(() => {
        stageRef.current?.setSelectedId(selectedId)
    }, [selectedId])

    useEffect(() => {
        stageRef.current?.setTool(effectiveTool)
    }, [effectiveTool])

    useEffect(() => {
        stageRef.current?.setBrushSize(brushSize)
    }, [brushSize])

    useEffect(() => {
        const next = {
            x: transformedX,
            y: transformedY,
            width: transformedWidth,
            height: transformedHeight,
        }
        stageRef.current?.setExternalBounds(next.width > 0 ? next : null)
    }, [transformedX, transformedY, transformedWidth, transformedHeight])

    useEffect(() => {
        mediaRef.current?.setBounds(imageBounds)
    }, [imageBounds])

    useEffect(() => {
        mediaRef.current?.setColorize(colorize)
    }, [colorize])

    useEffect(() => {
        function down(event: KeyboardEvent) {
            actionsRef.current.onKeyDown(event)
        }
        function up(event: KeyboardEvent) {
            actionsRef.current.onKeyUp(event)
        }
        function blur() {
            setSpaceDown(false)
        }
        window.addEventListener('keydown', down)
        window.addEventListener('keyup', up)
        window.addEventListener('blur', blur)
        return () => {
            window.removeEventListener('keydown', down)
            window.removeEventListener('keyup', up)
            window.removeEventListener('blur', blur)
        }
    }, [])

    function previewRequest(event: { preventDefault: () => void }) {
        event.preventDefault()
        const payload = {
            image: 'demo.jpg',
            prompt: overallPrompt,
            regions: annotations.map(item => ({
                number: item.number,
                prompt: item.prompt,
                geometry: item.geometry,
            })),
        }
        setRequestText(JSON.stringify(payload, null, 2))
        setCopied(false)
    }

    async function copyRequest() {
        if (!requestText) return
        await navigator.clipboard.writeText(requestText)
        setCopied(true)
    }

    const mediaStyle: CSSProperties = {
        left: imageBounds.x,
        top: imageBounds.y,
        width: imageBounds.width,
        height: imageBounds.height,
        opacity: imageBounds.width > 0 ? 1 : 0,
    }

    return (
        <div className="app">
            <header className="topbar">
                <div>
                    <strong>Image Annotator</strong>
                    <span className="hint">Draw a region, then describe what should change there.</span>
                </div>
                <span className="hint">Scroll to zoom · Space pans · Enter closes a polygon</span>
            </header>

            <div className="canvas">
                <ZoomPan
                    panEnabled={effectiveTool === 'pan'}
                    onTransform={setZoom}
                    overlay={
                        <div
                            ref={stageHostRef}
                            className={effectiveTool === 'pan' ? 'stage-host pan' : 'stage-host'}
                        />
                    }
                >
                    <div className="media-frame">
                        <div ref={mediaHostRef} className="media" style={mediaStyle} />
                    </div>
                </ZoomPan>

                <div className="toolbar">
                    {TOOLS.map(item => (
                        <button
                            key={item.id}
                            type="button"
                            className={effectiveTool === item.id ? 'active' : undefined}
                            title={item.title}
                            onClick={() => setTool(item.id)}
                        >
                            {item.label}
                        </button>
                    ))}
                    {effectiveTool === 'brush' &&
                        BRUSH_SIZES.map(item => (
                            <button
                                key={item.size}
                                type="button"
                                className={brushSize === item.size ? 'active' : undefined}
                                title={`${item.size}px brush`}
                                onClick={() => setBrushSize(item.size)}
                            >
                                {item.label}
                            </button>
                        ))}
                    <span className="sep" />
                    {filtersAvailable && (
                        <button
                            type="button"
                            className={colorizeOpen ? 'active' : undefined}
                            onClick={() => setColorizeOpen(open => !open)}
                        >
                            Filters
                        </button>
                    )}
                    <button type="button" disabled={history.past.length === 0} onClick={undo} title="Undo (Cmd/Ctrl+Z)">
                        Undo
                    </button>
                    <button
                        type="button"
                        disabled={history.future.length === 0}
                        onClick={redo}
                        title="Redo (Cmd/Ctrl+Shift+Z)"
                    >
                        Redo
                    </button>
                    <button type="button" disabled={!selectedId} onClick={() => selectedId && removeRegion(selectedId)}>
                        Delete
                    </button>
                    <button
                        type="button"
                        disabled={annotations.length === 0}
                        onClick={() => {
                            commit([])
                            setSelectedId(null)
                        }}
                    >
                        Clear
                    </button>
                </div>

                {transformed.width > 0 &&
                    annotations
                        .filter(item => item.id !== selectedId && item.prompt.trim().length > 0)
                        .map(item => (
                            <PromptPill
                                key={item.id}
                                annotation={item}
                                bounds={transformed}
                                stageSize={stageSize}
                                onSelect={setSelectedId}
                            />
                        ))}

                {selected && transformed.width > 0 && (
                    <RegionPrompt
                        annotation={selected}
                        bounds={transformed}
                        stageSize={stageSize}
                        onChange={changePrompt}
                        onCommit={commitPrompt}
                        onDismiss={() => setSelectedId(null)}
                        onDelete={removeRegion}
                    />
                )}
            </div>

            {colorizeOpen && filtersAvailable && <FilterBar values={colorize} onChange={setColorize} />}

            <footer className="dock">
                {annotations.length > 0 && (
                    <div className="chips">
                        {annotations.map(item => (
                            <button
                                key={item.id}
                                type="button"
                                className={item.id === selectedId ? 'chip selected' : 'chip'}
                                style={{ borderColor: item.color }}
                                onClick={() => setSelectedId(item.id)}
                            >
                                <span className="num" style={{ background: item.color }}>
                                    {item.number}
                                </span>
                                <span className={item.prompt ? undefined : 'muted'}>
                                    {item.prompt || `Region ${item.number}`}
                                </span>
                                <span
                                    className="x"
                                    onClick={event => {
                                        event.stopPropagation()
                                        removeRegion(item.id)
                                    }}
                                >
                                    ×
                                </span>
                            </button>
                        ))}
                    </div>
                )}
                <form className="prompt-row" onSubmit={previewRequest}>
                    <input
                        value={overallPrompt}
                        placeholder="Describe the whole edit"
                        onChange={event => setOverallPrompt(event.target.value)}
                    />
                    <button type="submit">Preview request</button>
                </form>
                {requestText && (
                    <div className="request">
                        <div className="request-bar">
                            <span>This demo does not call a model. This is the request the regions would send.</span>
                            <button type="button" onClick={() => void copyRequest()}>
                                {copied ? 'Copied' : 'Copy'}
                            </button>
                        </div>
                        <pre>{requestText}</pre>
                    </div>
                )}
                <p className="credit">
                    Demo photo from{' '}
                    <a href="https://pixabay.com/service/license-summary/" target="_blank" rel="noreferrer">
                        Pixabay
                    </a>{' '}
                    (tama66-castle).
                </p>
            </footer>
        </div>
    )
}

function RegionPrompt({
    annotation,
    bounds,
    stageSize,
    onChange,
    onCommit,
    onDismiss,
    onDelete,
}: {
    annotation: Annotation
    bounds: Bounds
    stageSize: { width: number; height: number }
    onChange: (id: string, prompt: string) => void
    onCommit: () => void
    onDismiss: () => void
    onDelete: (id: string) => void
}) {
    const inputRef = useRef<HTMLInputElement>(null)
    useEffect(() => {
        inputRef.current?.focus()
    }, [annotation.id])

    const box = getAnnotationPixelBox(annotation, bounds)
    const width = Math.min(280, Math.max(180, stageSize.width - 16))
    let top = box.y + box.height + 8
    if (top + 36 > stageSize.height - 8) top = Math.max(8, box.y - 40)
    let left = box.x
    if (left + width > stageSize.width - 8) left = Math.max(8, stageSize.width - 8 - width)

    return (
        <div
            className="region-prompt"
            style={{ left, top, width, borderColor: annotation.color }}
            onPointerDown={event => event.stopPropagation()}
        >
            <span className="num" style={{ background: annotation.color }}>
                {annotation.number}
            </span>
            <input
                ref={inputRef}
                value={annotation.prompt}
                placeholder="Describe this area"
                onChange={event => onChange(annotation.id, event.target.value)}
                onBlur={onCommit}
                onKeyDown={event => {
                    if (event.key === 'Enter') {
                        event.preventDefault()
                        onCommit()
                        event.currentTarget.blur()
                    } else if (event.key === 'Escape') {
                        event.preventDefault()
                        onDismiss()
                    }
                }}
            />
            <button type="button" title="Remove" onMouseDown={event => event.preventDefault()} onClick={() => onDelete(annotation.id)}>
                ×
            </button>
        </div>
    )
}

function PromptPill({
    annotation,
    bounds,
    stageSize,
    onSelect,
}: {
    annotation: Annotation
    bounds: Bounds
    stageSize: { width: number; height: number }
    onSelect: (id: string) => void
}) {
    const box = getAnnotationPixelBox(annotation, bounds)
    let top = box.y + box.height + 8
    if (top + 28 > stageSize.height - 8) top = Math.max(8, box.y - 28)
    let left = box.x
    if (left + 180 > stageSize.width - 8) left = Math.max(8, stageSize.width - 188)
    return (
        <button
            type="button"
            className="prompt-pill"
            style={{ left, top }}
            onClick={() => onSelect(annotation.id)}
        >
            {annotation.prompt}
        </button>
    )
}

function FilterBar({ values, onChange }: { values: ColorizeValues; onChange: (next: ColorizeValues) => void }) {
    const changed =
        values.brightness !== 0 ||
        values.contrast !== 0 ||
        values.saturation !== 0 ||
        values.hue !== 0 ||
        values.temperature !== 0 ||
        values.blur !== 0 ||
        values.grayscale ||
        values.sepia
    const vibrant = values.saturation === 40 && values.contrast === 15 && !values.grayscale && !values.sepia

    return (
        <div className="filters">
            {CHANNELS.map(channel => (
                <label key={channel.key}>
                    <span>
                        {channel.label} {values[channel.key]}
                    </span>
                    <input
                        type="range"
                        min={channel.min}
                        max={channel.max}
                        step={1}
                        value={values[channel.key]}
                        onChange={event => onChange({ ...values, [channel.key]: Number(event.target.value) })}
                    />
                </label>
            ))}
            <div className="filter-actions">
                <button
                    type="button"
                    className={vibrant ? 'active' : undefined}
                    onClick={() => onChange({ ...DEFAULT_COLORIZE_VALUES, contrast: 15, saturation: 40 })}
                >
                    Vibrant
                </button>
                <button
                    type="button"
                    className={values.grayscale ? 'active' : undefined}
                    onClick={() => onChange({ ...values, grayscale: !values.grayscale, sepia: false })}
                >
                    Grayscale
                </button>
                <button
                    type="button"
                    className={values.sepia ? 'active' : undefined}
                    onClick={() => onChange({ ...values, sepia: !values.sepia, grayscale: false })}
                >
                    Sepia
                </button>
                {changed && (
                    <button type="button" onClick={() => onChange({ ...DEFAULT_COLORIZE_VALUES })}>
                        Reset
                    </button>
                )}
            </div>
        </div>
    )
}

function toolFromKey(key: string): Tool | undefined {
    switch (key.toLowerCase()) {
        case 'v':
            return 'select'
        case 'h':
            return 'pan'
        case 'r':
            return 'rect'
        case 'c':
            return 'circle'
        case 'p':
            return 'polygon'
        case 'b':
            return 'brush'
        default:
            return undefined
    }
}
