import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
    IconArrowBackUp,
    IconArrowForwardUp,
    IconArrowUp,
    IconBrush,
    IconChevronDown,
    IconCircle,
    IconHandStop,
    IconPalette,
    IconPlus,
    IconPointer,
    IconPolygon,
    IconResize,
    IconSquare,
    IconTrash,
    IconVersions,
    IconX,
} from '@tabler/icons-react'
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
const HOLD_DELAY_MS = 240

const BRUSH_SIZES = [
    { size: 40, dot: 14, label: 'Large brush' },
    { size: 24, dot: 10, label: 'Medium brush' },
    { size: 12, dot: 6, label: 'Small brush' },
] as const

type ColorizeChannel = 'brightness' | 'contrast' | 'saturation' | 'hue' | 'temperature' | 'blur'

const CHANNELS: { key: ColorizeChannel; label: string; min: number; max: number; format: (value: number) => string }[] = [
    { key: 'brightness', label: 'Brightness', min: -100, max: 100, format: signed },
    { key: 'contrast', label: 'Contrast', min: -100, max: 100, format: signed },
    { key: 'saturation', label: 'Saturation', min: -100, max: 100, format: signed },
    { key: 'hue', label: 'Hue', min: -180, max: 180, format: value => `${value > 0 ? '+' : ''}${value}°` },
    { key: 'temperature', label: 'Temperature', min: -100, max: 100, format: signed },
    { key: 'blur', label: 'Blur', min: 0, max: 40, format: value => `${value}px` },
]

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
    const [attachOpen, setAttachOpen] = useState(false)
    const [resolution, setResolution] = useState<'1K' | '2K'>('1K')
    const [saveMode, setSaveMode] = useState<'Save New' | 'Replace Existing'>('Save New')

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

    function previewRequest() {
        if (!overallPrompt.trim()) return
        const payload = {
            image: 'demo.jpg',
            prompt: overallPrompt,
            resolution,
            save: saveMode === 'Save New' ? 'new' : 'replace',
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

                <Toolbar
                    tool={effectiveTool}
                    brushSize={brushSize}
                    colorizeOpen={colorizeOpen}
                    filtersAvailable={filtersAvailable}
                    canUndo={history.past.length > 0}
                    canRedo={history.future.length > 0}
                    hasSelection={!!selectedId}
                    hasAnnotations={annotations.length > 0}
                    onToolChange={setTool}
                    onBrushSizeChange={setBrushSize}
                    onToggleColorize={() => setColorizeOpen(open => !open)}
                    onUndo={undo}
                    onRedo={redo}
                    onDeleteSelected={() => selectedId && removeRegion(selectedId)}
                    onClearAll={() => {
                        commit([])
                        setSelectedId(null)
                    }}
                />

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
                <div className="dock-inner">
                    {annotations.length > 0 && (
                        <div className="chips">
                            {annotations.map(item => (
                                <button
                                    key={item.id}
                                    type="button"
                                    className={item.id === selectedId ? 'chip selected' : 'chip'}
                                    style={item.id === selectedId ? { borderColor: item.color } : undefined}
                                    onClick={() => setSelectedId(item.id)}
                                >
                                    <span className="num" style={{ background: item.color }}>
                                        {item.number}
                                    </span>
                                    <span className={item.prompt ? 'chip-label' : 'chip-label muted'}>
                                        {item.prompt || `Region ${item.number}`}
                                    </span>
                                    <span
                                        className="chip-x"
                                        title="Remove annotation"
                                        onClick={event => {
                                            event.stopPropagation()
                                            removeRegion(item.id)
                                        }}
                                    >
                                        <IconX size={14} stroke={1.8} />
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                    <form
                        className="composer"
                        onSubmit={event => {
                            event.preventDefault()
                            previewRequest()
                        }}
                        onMouseDown={event => {
                            const target = event.target as HTMLElement
                            if (target.closest('button, a, input, textarea, select, label')) return
                            event.currentTarget.querySelector('textarea')?.focus()
                        }}
                    >
                        <textarea
                            value={overallPrompt}
                            placeholder="Describe your edits"
                            rows={2}
                            onChange={event => setOverallPrompt(event.target.value)}
                            onKeyDown={event => {
                                if (event.key === 'Enter' && !event.shiftKey) {
                                    event.preventDefault()
                                    previewRequest()
                                }
                            }}
                        />
                        <div className="composer-toolbar">
                            <div className="composer-start">
                                <div className="composer-attach">
                                    <button
                                        type="button"
                                        className="attach-btn"
                                        title="Attach"
                                        aria-label="Attach"
                                        onClick={() => setAttachOpen(open => !open)}
                                    >
                                        <IconPlus size={18} stroke={1.8} />
                                    </button>
                                    {attachOpen && (
                                        <div className="attach-pop">
                                            This demo uses one castle photo. Extra reference images are not attached.
                                        </div>
                                    )}
                                </div>
                                <OptionMenu
                                    icon={<IconResize size={16} stroke={1.8} />}
                                    label={resolution}
                                    options={['1K', '2K']}
                                    onSelect={value => setResolution(value as '1K' | '2K')}
                                />
                                <OptionMenu
                                    icon={<IconVersions size={16} stroke={1.8} />}
                                    label={saveMode}
                                    options={['Save New', 'Replace Existing']}
                                    onSelect={value => setSaveMode(value as 'Save New' | 'Replace Existing')}
                                />
                            </div>
                            <button
                                type="submit"
                                className="send"
                                title="Submit"
                                aria-label="Submit"
                                disabled={!overallPrompt.trim()}
                            >
                                <IconArrowUp size={20} stroke={1.8} />
                            </button>
                        </div>
                    </form>
                    {requestText && (
                        <div className="request">
                            <div className="request-bar">
                                <span>Edit request</span>
                                <button type="button" className="text-btn" onClick={() => void copyRequest()}>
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
                </div>
            </footer>
        </div>
    )
}

function Toolbar({
    tool,
    brushSize,
    colorizeOpen,
    filtersAvailable,
    canUndo,
    canRedo,
    hasSelection,
    hasAnnotations,
    onToolChange,
    onBrushSizeChange,
    onToggleColorize,
    onUndo,
    onRedo,
    onDeleteSelected,
    onClearAll,
}: {
    tool: Tool
    brushSize: number
    colorizeOpen: boolean
    filtersAvailable: boolean
    canUndo: boolean
    canRedo: boolean
    hasSelection: boolean
    hasAnnotations: boolean
    onToolChange: (tool: Tool) => void
    onBrushSizeChange: (size: number) => void
    onToggleColorize: () => void
    onUndo: () => void
    onRedo: () => void
    onDeleteSelected: () => void
    onClearAll: () => void
}) {
    return (
        <div className="toolbar">
            <div className="toolbar-pill">
                <ToolButton active={tool === 'select'} title="Select & Move" onClick={() => onToolChange('select')}>
                    <IconPointer size={18} stroke={1.7} />
                </ToolButton>
                <ToolButton active={tool === 'pan'} title="Pan" onClick={() => onToolChange('pan')}>
                    <IconHandStop size={18} stroke={1.7} />
                </ToolButton>
                <ToolButton active={tool === 'rect'} title="Draw Rectangle" onClick={() => onToolChange('rect')}>
                    <IconSquare size={18} stroke={1.7} />
                </ToolButton>
                <ToolButton active={tool === 'circle'} title="Draw Circle" onClick={() => onToolChange('circle')}>
                    <IconCircle size={18} stroke={1.7} />
                </ToolButton>
                <ToolButton
                    active={tool === 'polygon'}
                    title="Draw Polygon — click points, click start or double-click to close"
                    onClick={() => onToolChange('polygon')}
                >
                    <IconPolygon size={18} stroke={1.7} />
                </ToolButton>
                <BrushButton
                    active={tool === 'brush'}
                    brushSize={brushSize}
                    onSelectTool={() => onToolChange('brush')}
                    onSelectSize={onBrushSizeChange}
                />

                {filtersAvailable && (
                    <>
                        <span className="toolbar-divider" />
                        <ToolButton active={colorizeOpen} title="Colorize & Filters" onClick={onToggleColorize}>
                            <IconPalette size={18} stroke={1.7} />
                        </ToolButton>
                    </>
                )}

                <span className="toolbar-divider" />

                <ToolButton title="Undo" disabled={!canUndo} onClick={onUndo}>
                    <IconArrowBackUp size={18} stroke={1.7} />
                </ToolButton>
                <ToolButton title="Redo" disabled={!canRedo} onClick={onRedo}>
                    <IconArrowForwardUp size={18} stroke={1.7} />
                </ToolButton>

                {hasSelection && (
                    <>
                        <span className="toolbar-divider" />
                        <ToolButton title="Delete Selected" danger onClick={onDeleteSelected}>
                            <IconTrash size={18} stroke={1.7} />
                        </ToolButton>
                    </>
                )}

                {hasAnnotations && (
                    <button type="button" className="clear-btn" onClick={onClearAll}>
                        Clear
                    </button>
                )}
            </div>
        </div>
    )
}

function ToolButton({
    active,
    title,
    disabled,
    danger,
    onClick,
    children,
}: {
    active?: boolean
    title: string
    disabled?: boolean
    danger?: boolean
    onClick: () => void
    children: ReactNode
}) {
    return (
        <span className={`tool-slot${active ? ' active' : ''}`}>
            <button
                type="button"
                className={`tool-btn${active ? ' active' : ''}${danger ? ' danger' : ''}`}
                title={title}
                aria-label={title}
                disabled={disabled}
                onClick={onClick}
            >
                {children}
            </button>
        </span>
    )
}

function BrushButton({
    active,
    brushSize,
    onSelectTool,
    onSelectSize,
}: {
    active: boolean
    brushSize: number
    onSelectTool: () => void
    onSelectSize: (size: number) => void
}) {
    const [open, setOpen] = useState(false)
    const heldRef = useRef(false)
    const timerRef = useRef<number | undefined>(undefined)

    function clearHold() {
        if (timerRef.current) window.clearTimeout(timerRef.current)
        timerRef.current = undefined
    }

    function startHold() {
        heldRef.current = false
        clearHold()
        timerRef.current = window.setTimeout(() => {
            heldRef.current = true
            onSelectTool()
            setOpen(true)
        }, HOLD_DELAY_MS)
    }

    return (
        <div className="brush-wrap">
            <span className={`tool-slot${active ? ' active' : ''}`}>
                <button
                    type="button"
                    className={`tool-btn${active ? ' active' : ''}`}
                    title="Brush — click & hold for sizes"
                    aria-label="Brush — click & hold for sizes"
                    onMouseDown={startHold}
                    onMouseUp={clearHold}
                    onMouseLeave={clearHold}
                    onTouchStart={startHold}
                    onTouchEnd={clearHold}
                    onContextMenu={event => {
                        event.preventDefault()
                        onSelectTool()
                        setOpen(value => !value)
                    }}
                    onClick={event => {
                        event.stopPropagation()
                        if (heldRef.current) {
                            heldRef.current = false
                            return
                        }
                        setOpen(false)
                        onSelectTool()
                    }}
                >
                    <IconBrush size={18} stroke={1.7} />
                </button>
            </span>
            {open && (
                <div className="brush-menu">
                    {BRUSH_SIZES.map(option => (
                        <button
                            key={option.size}
                            type="button"
                            className="brush-option"
                            onClick={() => {
                                onSelectSize(option.size)
                                onSelectTool()
                                setOpen(false)
                            }}
                        >
                            <span
                                className="brush-dot"
                                style={{ width: option.dot, height: option.dot, opacity: brushSize === option.size ? 1 : 0.55 }}
                            />
                            {option.label}
                        </button>
                    ))}
                </div>
            )}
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
    const place = placeBelow(box, stageSize, width, 40)

    return (
        <div
            className="region-prompt"
            style={{ left: place.left, top: place.top, width, borderColor: annotation.color }}
            onPointerDown={event => event.stopPropagation()}
        >
            <span className="num" style={{ background: annotation.color }}>
                {annotation.number}
            </span>
            <input
                ref={inputRef}
                value={annotation.prompt}
                placeholder="Describe edit for this area..."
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
            <button
                type="button"
                className="icon-btn"
                title="Remove"
                onMouseDown={event => event.preventDefault()}
                onClick={() => onDelete(annotation.id)}
            >
                <IconX size={14} stroke={1.8} />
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
    const place = placeBelow(box, stageSize, 240, 28)
    return (
        <button
            type="button"
            className="prompt-pill"
            style={{ left: place.left, top: place.top }}
            onClick={() => onSelect(annotation.id)}
        >
            {annotation.prompt}
        </button>
    )
}

function FilterBar({ values, onChange }: { values: ColorizeValues; onChange: (next: ColorizeValues) => void }) {
    const [channelKey, setChannelKey] = useState<ColorizeChannel>('brightness')
    const channel = CHANNELS.find(item => item.key === channelKey) ?? CHANNELS[0]
    const currentValue = values[channel.key]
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
            <div className="filter-slider">
                <input
                    type="range"
                    min={channel.min}
                    max={channel.max}
                    step={1}
                    value={currentValue}
                    aria-label={channel.label}
                    onChange={event => onChange({ ...values, [channel.key]: Number(event.target.value) })}
                />
                <span className="filter-readout">{channel.format(currentValue)}</span>
                {changed && (
                    <button type="button" className="text-btn" onClick={() => onChange({ ...DEFAULT_COLORIZE_VALUES })}>
                        Reset
                    </button>
                )}
            </div>
            <div className="filter-channels">
                <div className="seg-group">
                    {CHANNELS.map(item => (
                        <button
                            key={item.key}
                            type="button"
                            className={item.key === channel.key ? 'seg active' : 'seg'}
                            onClick={() => setChannelKey(item.key)}
                        >
                            {item.label}
                        </button>
                    ))}
                </div>
                <button
                    type="button"
                    className={vibrant ? 'filter-chip active' : 'filter-chip'}
                    onClick={() => onChange({ ...DEFAULT_COLORIZE_VALUES, contrast: 15, saturation: 40 })}
                >
                    Vibrant
                </button>
                <button
                    type="button"
                    className={values.grayscale ? 'filter-chip active' : 'filter-chip'}
                    onClick={() => onChange({ ...values, grayscale: !values.grayscale, sepia: false })}
                >
                    Grayscale
                </button>
                <button
                    type="button"
                    className={values.sepia ? 'filter-chip active' : 'filter-chip'}
                    onClick={() => onChange({ ...values, sepia: !values.sepia, grayscale: false })}
                >
                    Sepia
                </button>
            </div>
        </div>
    )
}

function placeBelow(
    box: { x: number; y: number; width: number; height: number },
    stageSize: { width: number; height: number },
    width: number,
    height: number,
) {
    let top = box.y + box.height + 10
    if (top + height > stageSize.height - 8) top = Math.max(8, box.y - height - 10)
    let left = box.x
    if (left + width > stageSize.width - 8) left = Math.max(8, stageSize.width - width - 8)
    if (left < 8) left = 8
    return { left, top }
}

function OptionMenu({
    icon,
    label,
    options,
    onSelect,
}: {
    icon: ReactNode
    label: string
    options: string[]
    onSelect: (value: string) => void
}) {
    const [open, setOpen] = useState(false)
    return (
        <div className="composer-attach">
            <button type="button" className="option-pill" onClick={() => setOpen(value => !value)}>
                {icon}
                {label}
                <IconChevronDown size={14} stroke={1.8} className="chevron" />
            </button>
            {open && (
                <div className="option-menu">
                    {options.map(option => (
                        <button
                            key={option}
                            type="button"
                            className="brush-option"
                            onClick={() => {
                                onSelect(option)
                                setOpen(false)
                            }}
                        >
                            {option}
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}

function signed(value: number) {
    return value > 0 ? `+${value}` : String(value)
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
