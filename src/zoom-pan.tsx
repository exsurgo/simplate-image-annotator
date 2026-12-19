import { useRef, useState, type ReactNode } from 'react'
import { TransformComponent, TransformWrapper, useTransformEffect } from 'react-zoom-pan-pinch'
import { IconMinus, IconPlus } from '@tabler/icons-react'

export interface ZoomTransform {
    scale: number
    positionX: number
    positionY: number
}

const MIN_SCALE = 1
const MAX_SCALE = 6

/** Zoom and pan the photo. The overlay stays at screen resolution so region strokes stay sharp. */
export function ZoomPan({
    panEnabled,
    onTransform,
    overlay,
    children,
}: {
    panEnabled: boolean
    onTransform: (transform: ZoomTransform) => void
    overlay: ReactNode
    children: ReactNode
}) {
    const [scale, setScale] = useState(1)
    const transformRef = useRef<ZoomTransform>({ scale: 1, positionX: 0, positionY: 0 })

    return (
        <div className="zoom-root">
            <TransformWrapper
                initialScale={1}
                minScale={MIN_SCALE}
                maxScale={MAX_SCALE}
                limitToBounds={false}
                doubleClick={{ disabled: true }}
                wheel={{ step: 0.05 }}
                pinch={{ step: 2 }}
                panning={{ disabled: !panEnabled }}
                onTransform={(_ref, state) => {
                    const next = { scale: state.scale, positionX: state.positionX, positionY: state.positionY }
                    transformRef.current = next
                    onTransform(next)
                }}
            >
                {({ zoomIn, zoomOut, resetTransform, setTransform }) => (
                    <>
                        <TransformComponent wrapperClass="zoom-wrapper" contentClass="zoom-content">
                            {children}
                        </TransformComponent>

                        <div
                            className="zoom-overlay"
                            onWheel={event => {
                                const state = transformRef.current
                                const rect = event.currentTarget.getBoundingClientRect()
                                const cursorX = event.clientX - rect.left
                                const cursorY = event.clientY - rect.top
                                // Trackpad pinch sets ctrlKey. A mouse wheel sends larger deltaY steps.
                                const sensitivity = event.ctrlKey ? 0.008 : 0.0018
                                const clampedDelta = Math.min(Math.max(event.deltaY, -120), 120)
                                const factor = Math.exp(-clampedDelta * sensitivity)
                                const nextScale = Math.min(Math.max(state.scale * factor, MIN_SCALE), MAX_SCALE)
                                const ratio = nextScale / state.scale
                                const nextX = cursorX - (cursorX - state.positionX) * ratio
                                const nextY = cursorY - (cursorY - state.positionY) * ratio
                                void setTransform(nextX, nextY, nextScale, 0)
                            }}
                        >
                            {overlay}
                        </div>

                        <ZoomControls
                            scale={scale}
                            onScale={setScale}
                            onZoomIn={() => void zoomIn(0.35)}
                            onZoomOut={() => void zoomOut(0.35)}
                            onReset={() => void resetTransform()}
                        />
                    </>
                )}
            </TransformWrapper>
        </div>
    )
}

function ZoomControls({
    scale,
    onScale,
    onZoomIn,
    onZoomOut,
    onReset,
}: {
    scale: number
    onScale: (scale: number) => void
    onZoomIn: () => void
    onZoomOut: () => void
    onReset: () => void
}) {
    useTransformEffect(({ state }) => {
        onScale(state.scale)
    })

    return (
        <div className="zoom-controls" onMouseDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()}>
            <button type="button" className="icon-btn" title="Zoom out" disabled={scale <= MIN_SCALE + 0.01} onClick={onZoomOut}>
                <IconMinus size={16} stroke={1.8} />
            </button>
            <button type="button" className="zoom-label" title="Reset zoom" onClick={onReset}>
                {Math.round(scale * 100)}%
            </button>
            <button type="button" className="icon-btn" title="Zoom in" disabled={scale >= MAX_SCALE - 0.01} onClick={onZoomIn}>
                <IconPlus size={16} stroke={1.8} />
            </button>
        </div>
    )
}
