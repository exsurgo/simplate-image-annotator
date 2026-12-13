/** Geometry, numbering, undo, and image loading for region annotations. */

import { ANNOTATION_COLORS, DEFAULT_MIN_RECT_SIZE, MAX_HISTORY_ENTRIES } from './types.ts'
import type {
    Annotation,
    Bounds,
    BrushGeometry,
    CircleGeometry,
    Geometry,
    HistoryState,
    PolygonGeometry,
    RectGeometry
} from './types.ts'

export interface PixelRect {
    x: number
    y: number
    width: number
    height: number
}

function clamp(value: number, min: number, max: number): number {
    if (max <= min) return min
    return Math.min(Math.max(value, min), max)
}

/** Picks the next unused accent color, cycling after all palette colors are used. */
export function getNextAnnotationColor(existing: Annotation[]): string {
    const used = new Set(existing.map(item => item.color))
    const unused = ANNOTATION_COLORS.find(color => !used.has(color))
    if (unused) return unused
    return ANNOTATION_COLORS[existing.length % ANNOTATION_COLORS.length]
}

/** Computes aspect-fit bounds for media inside a stage container. */
export function fitMediaInContainer(
    containerWidth: number,
    containerHeight: number,
    mediaWidth: number,
    mediaHeight: number,
    padding = 0,
    topPadding = padding
): Bounds {
    const availW = Math.max(0, containerWidth - padding * 2)
    const availH = Math.max(0, containerHeight - topPadding - padding)

    if (availW === 0 || availH === 0 || mediaWidth <= 0 || mediaHeight <= 0) {
        return { x: padding, y: topPadding, width: 0, height: 0 }
    }

    const scale = Math.min(availW / mediaWidth, availH / mediaHeight)
    const width = mediaWidth * scale
    const height = mediaHeight * scale
    const x = padding + (availW - width) / 2
    const y = topPadding + (availH - height) / 2

    return { x, y, width, height }
}

/** Converts a pixel-space rectangle inside `bounds` to normalized 0..1 geometry. */
export function normalizeRect(rect: PixelRect, bounds: Bounds): RectGeometry {
    if (bounds.width <= 0 || bounds.height <= 0) {
        return { type: 'rect', x: 0, y: 0, width: 0, height: 0 }
    }

    const x = clamp((rect.x - bounds.x) / bounds.width, 0, 1)
    const y = clamp((rect.y - bounds.y) / bounds.height, 0, 1)
    const maxW = 1 - x
    const maxH = 1 - y
    const width = clamp(rect.width / bounds.width, 0, maxW)
    const height = clamp(rect.height / bounds.height, 0, maxH)

    return { type: 'rect', x, y, width, height }
}

/** Converts normalized 0..1 rectangle geometry back into pixel-space coordinates. */
export function denormalizeRect(geometry: RectGeometry, bounds: Bounds): PixelRect {
    return {
        x: bounds.x + geometry.x * bounds.width,
        y: bounds.y + geometry.y * bounds.height,
        width: geometry.width * bounds.width,
        height: geometry.height * bounds.height
    }
}

/** Converts a pixel-space bounding box into normalized 0..1 circle/ellipse geometry. */
export function normalizeCircle(rect: PixelRect, bounds: Bounds): CircleGeometry {
    if (bounds.width <= 0 || bounds.height <= 0) {
        return { type: 'circle', cx: 0, cy: 0, rx: 0, ry: 0 }
    }
    const rx = clamp(rect.width / 2 / bounds.width, 0, 0.5)
    const ry = clamp(rect.height / 2 / bounds.height, 0, 0.5)
    const cx = clamp((rect.x + rect.width / 2 - bounds.x) / bounds.width, rx, 1 - rx)
    const cy = clamp((rect.y + rect.height / 2 - bounds.y) / bounds.height, ry, 1 - ry)
    return { type: 'circle', cx, cy, rx, ry }
}

/** Converts normalized 0..1 circle/ellipse geometry into pixel-space center & radii. */
export function denormalizeCircle(
    geometry: CircleGeometry,
    bounds: Bounds
): { cx: number; cy: number; rx: number; ry: number } {
    return {
        cx: bounds.x + geometry.cx * bounds.width,
        cy: bounds.y + geometry.cy * bounds.height,
        rx: geometry.rx * bounds.width,
        ry: geometry.ry * bounds.height
    }
}

/** Converts pixel-space polygon points into normalized 0..1 coordinates. */
export function normalizePolygon(
    points: Array<{ x: number; y: number }>,
    bounds: Bounds
): PolygonGeometry {
    if (bounds.width <= 0 || bounds.height <= 0) {
        return { type: 'polygon', points: [] }
    }
    return {
        type: 'polygon',
        points: points.map(pt => ({
            x: clamp((pt.x - bounds.x) / bounds.width, 0, 1),
            y: clamp((pt.y - bounds.y) / bounds.height, 0, 1)
        }))
    }
}

/** Converts normalized 0..1 polygon geometry into pixel-space points. */
export function denormalizePolygon(
    geometry: PolygonGeometry,
    bounds: Bounds
): Array<{ x: number; y: number }> {
    return geometry.points.map(pt => ({
        x: bounds.x + pt.x * bounds.width,
        y: bounds.y + pt.y * bounds.height
    }))
}

/** Clamps a pixel-space polygon's points so the whole shape stays inside `bounds`. */
export function clampPolygonToBounds(
    points: Array<{ x: number; y: number }>,
    bounds: Bounds
): Array<{ x: number; y: number }> {
    if (!points.length || bounds.width <= 0 || bounds.height <= 0) return points
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const pt of points) {
        if (pt.x < minX) minX = pt.x
        if (pt.y < minY) minY = pt.y
        if (pt.x > maxX) maxX = pt.x
        if (pt.y > maxY) maxY = pt.y
    }
    let dx = 0
    let dy = 0
    if (minX < bounds.x) dx = bounds.x - minX
    else if (maxX > bounds.x + bounds.width) dx = bounds.x + bounds.width - maxX

    if (minY < bounds.y) dy = bounds.y - minY
    else if (maxY > bounds.y + bounds.height) dy = bounds.y + bounds.height - maxY

    return points.map(pt => ({
        x: clamp(pt.x + dx, bounds.x, bounds.x + bounds.width),
        y: clamp(pt.y + dy, bounds.y, bounds.y + bounds.height)
    }))
}

/** Converts pixel-space brush points and stroke width into normalized 0..1 geometry. */
export function normalizeBrush(
    points: Array<{ x: number; y: number }>,
    strokeWidthPx: number,
    bounds: Bounds
): BrushGeometry {
    if (bounds.width <= 0 || bounds.height <= 0) {
        return { type: 'brush', points: [], strokeWidth: 0.04 }
    }
    return {
        type: 'brush',
        points: points.map(pt => ({
            x: clamp((pt.x - bounds.x) / bounds.width, 0, 1),
            y: clamp((pt.y - bounds.y) / bounds.height, 0, 1)
        })),
        strokeWidth: Math.max(0.004, strokeWidthPx / bounds.width)
    }
}

/** Converts normalized 0..1 brush geometry back into pixel-space points and stroke width. */
export function denormalizeBrush(
    geometry: BrushGeometry,
    bounds: Bounds
): { points: Array<{ x: number; y: number }>; strokeWidth: number } {
    return {
        points: geometry.points.map(pt => ({
            x: bounds.x + pt.x * bounds.width,
            y: bounds.y + pt.y * bounds.height
        })),
        strokeWidth: Math.max(4, geometry.strokeWidth * bounds.width)
    }
}

/** Clamps a pixel-space rectangle to stay within `bounds` and satisfy `minSize`. */
export function clampRectToBounds(
    rect: PixelRect,
    bounds: Bounds,
    minSize = DEFAULT_MIN_RECT_SIZE
): PixelRect {
    if (bounds.width <= 0 || bounds.height <= 0) {
        return { x: bounds.x, y: bounds.y, width: 0, height: 0 }
    }

    const effectiveMinW = Math.min(minSize, bounds.width)
    const effectiveMinH = Math.min(minSize, bounds.height)

    const width = clamp(rect.width, effectiveMinW, bounds.width)
    const height = clamp(rect.height, effectiveMinH, bounds.height)
    const x = clamp(rect.x, bounds.x, bounds.x + bounds.width - width)
    const y = clamp(rect.y, bounds.y, bounds.y + bounds.height - height)

    return { x, y, width, height }
}

/** Returns the pixel bounding box for any supported annotation geometry. */
export function getAnnotationPixelBox(annotation: Annotation, bounds: Bounds): PixelRect {
    const { geometry } = annotation
    if (geometry.type === 'rect') {
        return denormalizeRect(geometry, bounds)
    }
    if (geometry.type === 'circle') {
        return {
            x: bounds.x + (geometry.cx - geometry.rx) * bounds.width,
            y: bounds.y + (geometry.cy - geometry.ry) * bounds.height,
            width: geometry.rx * 2 * bounds.width,
            height: geometry.ry * 2 * bounds.height
        }
    }
    if (!geometry.points.length) {
        return { x: bounds.x, y: bounds.y, width: 0, height: 0 }
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const pt of geometry.points) {
        if (pt.x < minX) minX = pt.x
        if (pt.y < minY) minY = pt.y
        if (pt.x > maxX) maxX = pt.x
        if (pt.y > maxY) maxY = pt.y
    }
    const pad = geometry.type === 'brush' ? (geometry.strokeWidth * bounds.width) / 2 : 0
    return {
        x: bounds.x + minX * bounds.width - pad,
        y: bounds.y + minY * bounds.height - pad,
        width: (maxX - minX) * bounds.width + pad * 2,
        height: (maxY - minY) * bounds.height + pad * 2
    }
}

/** Reassigns contiguous 1-based numbers while preserving each annotation's color. */
export function renumberAnnotations(annotations: Annotation[]): Annotation[] {
    return annotations.map((item, index) => (item.number === index + 1 ? item : { ...item, number: index + 1 }))
}

export function createHistory(initial: Annotation[] = []): HistoryState {
    return {
        past: [],
        present: initial,
        future: []
    }
}

export function pushHistory(
    state: HistoryState,
    next: Annotation[],
    maxEntries = MAX_HISTORY_ENTRIES
): HistoryState {
    const past = [...state.past, state.present]
    if (past.length > maxEntries) {
        past.splice(0, past.length - maxEntries)
    }
    return {
        past,
        present: next,
        future: []
    }
}

/**
 * Record one undo step for a finished move or prompt edit.
 * `before` is the list from when the gesture started, even if `state.present` already shows the in-progress result.
 */
export function commitGestureHistory(
    state: HistoryState,
    before: Annotation[],
    next: Annotation[]
): HistoryState {
    if (annotationsMatch(before, next)) return { ...state, present: next }
    return pushHistory({ ...state, present: before }, next)
}

export function undoHistory(state: HistoryState): HistoryState {
    if (!state.past.length) return state
    const previous = state.past[state.past.length - 1]
    return {
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future]
    }
}

export function redoHistory(state: HistoryState): HistoryState {
    if (!state.future.length) return state
    const next = state.future[0]
    return {
        past: [...state.past, state.present],
        present: next,
        future: state.future.slice(1)
    }
}

export interface EditableImageLoad {
    image: HTMLImageElement
    /** False when the host sent no CORS headers, so the canvas cannot read pixels for filters. */
    canFilter: boolean
}

/** Load a photo for the canvas, retrying without CORS when the host sends no CORS headers. */
export function loadEditableImage(url: string, onLoad: (result: EditableImageLoad) => void): void {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => onLoad({ image: img, canFilter: true })
    img.onerror = () => {
        if (!img.crossOrigin) return
        const fallback = new Image()
        // A same-origin photo is readable without CORS headers. A cross-origin fallback is not.
        fallback.onload = () => onLoad({ image: fallback, canFilter: canvasCanReadUncorsedImage(url) })
        fallback.src = url
    }
    img.src = url
}


function isRelativeUrl(url: string): boolean {
    const value = url.trim()
    if (!value) return false
    // Scheme URLs (https:, data:, blob:) are not relative.
    if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(value)) return false
    if (value.startsWith('//')) return false
    return true
}

function canvasCanReadUncorsedImage(url: string): boolean {
    if (url.startsWith('blob:') || url.startsWith('data:')) return true
    if (isRelativeUrl(url)) return true
    const page = typeof location === 'undefined' ? undefined : location
    if (!page?.origin || page.origin === 'null') return false
    try {
        return new URL(url, page.href).origin === page.origin
    } catch {
        return false
    }
}

function annotationsMatch(a: Annotation[], b: Annotation[]): boolean {
    if (a.length !== b.length) return false
    return a.every((item, index) => annotationMatch(item, b[index]))
}

function annotationMatch(a: Annotation, b: Annotation): boolean {
    return (
        a.id === b.id &&
        a.number === b.number &&
        a.color === b.color &&
        a.prompt === b.prompt &&
        a.timestamp === b.timestamp &&
        geometriesMatch(a.geometry, b.geometry)
    )
}

function geometriesMatch(a: Geometry, b: Geometry): boolean {
    if (a.type !== b.type) return false
    if (a.type === 'rect' && b.type === 'rect') {
        return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
    }
    if (a.type === 'circle' && b.type === 'circle') {
        return a.cx === b.cx && a.cy === b.cy && a.rx === b.rx && a.ry === b.ry
    }
    if (a.type === 'brush' && b.type === 'brush' && a.strokeWidth !== b.strokeWidth) return false
    if (a.type === 'polygon' || a.type === 'brush') {
        const points = b.type === 'polygon' || b.type === 'brush' ? b.points : []
        return pointsMatch(a.points, points)
    }
    return false
}

function pointsMatch(a: Array<{ x: number; y: number }>, b: Array<{ x: number; y: number }>): boolean {
    if (a.length !== b.length) return false
    return a.every((point, index) => point.x === b[index].x && point.y === b[index].y)
}
