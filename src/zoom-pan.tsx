import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'

export interface ZoomTransform {
    scale: number
    positionX: number
    positionY: number
}

const MIN_SCALE = 1
const MAX_SCALE = 6

/** Scales and drags its children. The overlay stays at screen resolution. */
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
    const rootRef = useRef<HTMLDivElement>(null)
    const transformRef = useRef<ZoomTransform>({ scale: 1, positionX: 0, positionY: 0 })
    const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
    const onTransformRef = useRef(onTransform)
    useEffect(() => {
        onTransformRef.current = onTransform
    })

    function apply(next: ZoomTransform) {
        transformRef.current = next
        const content = rootRef.current?.querySelector<HTMLElement>('[data-zoom-content]')
        if (content) {
            content.style.transform = `translate(${next.positionX}px, ${next.positionY}px) scale(${next.scale})`
        }
        const label = rootRef.current?.querySelector<HTMLElement>('[data-zoom-label]')
        if (label) label.textContent = `${Math.round(next.scale * 100)}%`
        onTransformRef.current(next)
    }

    useEffect(() => {
        const el = rootRef.current
        if (!el) return
        function onWheel(event: WheelEvent) {
            if (!el) return
            event.preventDefault()
            const rect = el.getBoundingClientRect()
            const mx = event.clientX - rect.left
            const my = event.clientY - rect.top
            const current = transformRef.current
            const nextScale = clamp(current.scale * (event.deltaY < 0 ? 1.08 : 1 / 1.08), MIN_SCALE, MAX_SCALE)
            const ratio = nextScale / current.scale
            apply({
                scale: nextScale,
                positionX: mx - (mx - current.positionX) * ratio,
                positionY: my - (my - current.positionY) * ratio,
            })
        }
        el.addEventListener('wheel', onWheel, { passive: false })
        return () => el.removeEventListener('wheel', onWheel)
    }, [])

    function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
        if (!panEnabled || event.button !== 0) return
        const current = transformRef.current
        dragRef.current = { x: event.clientX, y: event.clientY, px: current.positionX, py: current.positionY }
        event.currentTarget.setPointerCapture(event.pointerId)
    }

    function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
        const drag = dragRef.current
        if (!drag) return
        apply({
            ...transformRef.current,
            positionX: drag.px + event.clientX - drag.x,
            positionY: drag.py + event.clientY - drag.y,
        })
    }

    function endDrag() {
        dragRef.current = null
    }

    function zoomBy(factor: number) {
        const el = rootRef.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        const mx = rect.width / 2
        const my = rect.height / 2
        const current = transformRef.current
        const nextScale = clamp(current.scale * factor, MIN_SCALE, MAX_SCALE)
        const ratio = nextScale / current.scale
        apply({
            scale: nextScale,
            positionX: mx - (mx - current.positionX) * ratio,
            positionY: my - (my - current.positionY) * ratio,
        })
    }

    return (
        <div
            ref={rootRef}
            className={panEnabled ? 'zoom-root panning' : 'zoom-root'}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
        >
            <div className="zoom-content" data-zoom-content>
                {children}
            </div>
            <div className="zoom-overlay">{overlay}</div>
            <div className="zoom-controls" onPointerDown={event => event.stopPropagation()}>
                <button type="button" onClick={() => zoomBy(1 / 1.2)} title="Zoom out">
                    −
                </button>
                <button
                    type="button"
                    data-zoom-label
                    onClick={() => apply({ scale: 1, positionX: 0, positionY: 0 })}
                    title="Reset zoom"
                >
                    100%
                </button>
                <button type="button" onClick={() => zoomBy(1.2)} title="Zoom in">
                    +
                </button>
            </div>
        </div>
    )
}

function clamp(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value))
}
