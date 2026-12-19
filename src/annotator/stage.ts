/** Konva stage for drawing numbered regions on an image. */

import Konva from 'konva'
import { DEFAULT_MIN_RECT_SIZE, type Annotation, type Bounds, type Geometry, type ShapeType, type Tool } from './types.ts'
import {
    clampPolygonToBounds,
    clampRectToBounds,
    denormalizeBrush,
    denormalizeCircle,
    denormalizePolygon,
    denormalizeRect,
    fitMediaInContainer,
    loadEditableImage,
    normalizeBrush,
    normalizeCircle,
    normalizePolygon,
    normalizeRect,
    type PixelRect
} from './geometry.ts'

const STAGE_PADDING = 16
const STAGE_TOP_PADDING = 72
const BADGE_RADIUS = 13
const POLYGON_CLOSE_THRESHOLD = 14
const VERTEX_HANDLE_RADIUS = 5.5
const MIDPOINT_HANDLE_RADIUS = 4.5
const DEFAULT_BRUSH_SIZE = 40

interface ShapeEntry {
    type: ShapeType
    node: Konva.Shape
    badge: Konva.Group
    label: Konva.Text
    color: string
    vertexHandles: Konva.Circle[]
    midpointHandles: Konva.Circle[]
}

export interface StageCallbacks {
    onBoundsChange?: (bounds: Bounds, stageSize: { width: number; height: number }) => void
    onCreateGeometry?: (geometry: Geometry) => void
    onUpdateGeometry?: (id: string, geometry: Geometry, commit: boolean) => void
    onSelect?: (id: string | null) => void
    /** When false, hides Konva's mediaLayer so an external zoomed <img> can render underneath. */
    renderMedia?: boolean
}

export interface StageController {
    setImage: (url: string) => void
    resize: (width: number, height: number) => void
    setAnnotations: (annotations: Annotation[]) => void
    setSelectedId: (id: string | null) => void
    setTool: (tool: Tool) => void
    setBrushSize: (size: number) => void
    setZoomScale: (scale: number) => void
    setExternalBounds: (bounds: Bounds | null) => void
    finishPolygon: () => void
    cancelDrawing: () => void
    getImageBounds: () => Bounds
    exportDataUrl: () => string | undefined
    destroy: () => void
}

function flattenPoints(points: Array<{ x: number; y: number }>): number[] {
    const flat: number[] = []
    for (const pt of points) {
        flat.push(pt.x, pt.y)
    }
    return flat
}

function unflattenPoints(flat: number[]): Array<{ x: number; y: number }> {
    const pts: Array<{ x: number; y: number }> = []
    for (let i = 0; i + 1 < flat.length; i += 2) {
        pts.push({ x: flat[i], y: flat[i + 1] })
    }
    return pts
}

function getCircleBadgePos(cx: number, cy: number, rx: number, ry: number): { x: number; y: number } {
    return {
        x: cx - rx * Math.SQRT1_2,
        y: cy - ry * Math.SQRT1_2
    }
}

/** Creates and manages the Konva Stage, media layer, and interactive annotation layer. */
export function createAnnotationStage(
    container: HTMLDivElement,
    callbacks: StageCallbacks
): StageController {
    const stage = new Konva.Stage({
        container,
        width: Math.max(1, container.clientWidth),
        height: Math.max(1, container.clientHeight)
    })

    // Dedicated media layer (kept separate so video or Konva filters can be layered cleanly)
    const mediaLayer = new Konva.Layer()
    const annotationLayer = new Konva.Layer()
    stage.add(mediaLayer)
    stage.add(annotationLayer)

    const mediaImageNode = new Konva.Image({
        image: undefined,
        listening: false
    })
    mediaLayer.add(mediaImageNode)

    const strokeColor = '#fff'
    const handleStrokeColor = '#161616'
    const closeTargetColor = '#1AC455'
    const midpointFillColor = 'rgba(255, 255, 255, 0.72)'
    const shapeFillColor = 'rgba(255, 255, 255, 0.02)'
    const shapeFillSelectedColor = 'rgba(255, 255, 255, 0.08)'
    const shadowColor = 'rgba(0, 0, 0, 0.45)'
    const brushShadowColor = 'rgba(0, 0, 0, 0.35)'

    const transformer = new Konva.Transformer({
        rotateEnabled: false,
        flipEnabled: false,
        keepRatio: false,
        ignoreStroke: true,
        borderStroke: strokeColor,
        borderStrokeWidth: 1.5,
        anchorFill: strokeColor,
        anchorStroke: handleStrokeColor,
        anchorSize: 9,
        anchorCornerRadius: 3,
        boundBoxFunc: (oldBox, newBox) => {
            if (newBox.width < DEFAULT_MIN_RECT_SIZE || newBox.height < DEFAULT_MIN_RECT_SIZE) {
                return oldBox
            }
            const clamped = clampRectToBounds(
                { x: newBox.x, y: newBox.y, width: newBox.width, height: newBox.height },
                imageBounds,
                DEFAULT_MIN_RECT_SIZE
            )
            return { ...newBox, ...clamped }
        }
    })
    annotationLayer.add(transformer)

    let loadedImage: HTMLImageElement | null = null
    let baseImageBounds: Bounds = { x: 0, y: 0, width: 0, height: 0 }
    let externalBounds: Bounds | null = null
    let imageBounds: Bounds = { x: 0, y: 0, width: 0, height: 0 }
    let annotations: Annotation[] = []
    let selectedId: string | null = null
    let activeTool: Tool = 'rect'
    let brushSize = DEFAULT_BRUSH_SIZE
    let activeInteractionId: string | null = null

    const shapeNodes = new Map<string, ShapeEntry>()

    // Rect / circle drag-draw state
    let isDrawing = false
    let drawStart: { x: number; y: number } | null = null
    let previewRect: Konva.Rect | null = null
    let previewEllipse: Konva.Ellipse | null = null

    // Brush freehand draw state
    let brushPoints: Array<{ x: number; y: number }> = []
    let previewBrushLine: Konva.Line | null = null

    // Polygon click-draw state
    let polygonPoints: Array<{ x: number; y: number }> = []
    let polygonPreviewGroup: Konva.Group | null = null
    let polygonPreviewLine: Konva.Line | null = null
    let lastPolygonCloseTime = 0

    function updateMediaLayout() {
        const w = stage.width()
        const h = stage.height()

        if (!loadedImage || !loadedImage.naturalWidth || !loadedImage.naturalHeight) {
            baseImageBounds = { x: STAGE_PADDING, y: STAGE_TOP_PADDING, width: 0, height: 0 }
            imageBounds = externalBounds ?? baseImageBounds
            mediaImageNode.visible(false)
        } else {
            baseImageBounds = fitMediaInContainer(
                w,
                h,
                loadedImage.naturalWidth,
                loadedImage.naturalHeight,
                STAGE_PADDING,
                STAGE_TOP_PADDING
            )
            imageBounds = externalBounds ?? baseImageBounds
            mediaImageNode.setAttrs({
                image: loadedImage,
                x: baseImageBounds.x,
                y: baseImageBounds.y,
                width: baseImageBounds.width,
                height: baseImageBounds.height,
                visible: callbacks.renderMedia !== false
            })
        }

        mediaLayer.batchDraw()
        callbacks.onBoundsChange?.(baseImageBounds, { width: w, height: h })
    }

    function createBadgeGroup(
        annotation: Annotation,
        x: number,
        y: number
    ): { group: Konva.Group; label: Konva.Text } {
        const group = new Konva.Group({
            x,
            y,
            listening: true
        })

        const circle = new Konva.Circle({
            x: 0,
            y: 0,
            radius: BADGE_RADIUS,
            fill: annotation.color,
            stroke: strokeColor,
            strokeWidth: 2,
            shadowColor,
            shadowBlur: 6,
            shadowOffsetY: 2
        })

        const label = new Konva.Text({
            x: -BADGE_RADIUS,
            y: -BADGE_RADIUS,
            width: BADGE_RADIUS * 2,
            height: BADGE_RADIUS * 2,
            text: String(annotation.number),
            fontSize: 13,
            fontStyle: 'bold',
            fontFamily: 'Montserrat, Arial, Verdana',
            fill: strokeColor,
            align: 'center',
            verticalAlign: 'middle',
            listening: false
        })

        group.add(circle)
        group.add(label)

        group.on('mousedown touchstart', e => {
            e.cancelBubble = true
            callbacks.onSelect?.(annotation.id)
        })

        return { group, label }
    }

    function commitRectNode(id: string, rectNode: Konva.Rect, commit: boolean) {
        const raw: PixelRect = {
            x: rectNode.x(),
            y: rectNode.y(),
            width: rectNode.width() * rectNode.scaleX(),
            height: rectNode.height() * rectNode.scaleY()
        }
        const clamped = clampRectToBounds(raw, imageBounds, DEFAULT_MIN_RECT_SIZE)
        rectNode.setAttrs({
            x: clamped.x,
            y: clamped.y,
            width: clamped.width,
            height: clamped.height,
            scaleX: 1,
            scaleY: 1
        })

        const entry = shapeNodes.get(id)
        if (entry) {
            entry.badge.position({ x: clamped.x, y: clamped.y })
        }

        callbacks.onUpdateGeometry?.(id, normalizeRect(clamped, imageBounds), commit)
    }

    function commitEllipseNode(id: string, ellipseNode: Konva.Ellipse, commit: boolean) {
        const rx = ellipseNode.radiusX() * ellipseNode.scaleX()
        const ry = ellipseNode.radiusY() * ellipseNode.scaleY()
        const raw: PixelRect = {
            x: ellipseNode.x() - rx,
            y: ellipseNode.y() - ry,
            width: rx * 2,
            height: ry * 2
        }
        const clamped = clampRectToBounds(raw, imageBounds, DEFAULT_MIN_RECT_SIZE)
        const nextRx = clamped.width / 2
        const nextRy = clamped.height / 2
        const nextCx = clamped.x + nextRx
        const nextCy = clamped.y + nextRy

        ellipseNode.setAttrs({
            x: nextCx,
            y: nextCy,
            radiusX: nextRx,
            radiusY: nextRy,
            scaleX: 1,
            scaleY: 1
        })

        const entry = shapeNodes.get(id)
        if (entry) {
            entry.badge.position(getCircleBadgePos(nextCx, nextCy, nextRx, nextRy))
        }

        callbacks.onUpdateGeometry?.(id, normalizeCircle(clamped, imageBounds), commit)
    }

    function getEdgeMidpoints(points: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
        const mids: Array<{ x: number; y: number }> = []
        for (let i = 0; i < points.length; i++) {
            const a = points[i]
            const b = points[(i + 1) % points.length]
            mids.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
        }
        return mids
    }

    function syncPolygonHandles(entry: ShapeEntry, points: Array<{ x: number; y: number }>) {
        entry.vertexHandles.forEach((handle, idx) => {
            const pt = points[idx]
            if (pt) handle.position(pt)
        })
        const mids = getEdgeMidpoints(points)
        entry.midpointHandles.forEach((handle, idx) => {
            const pt = mids[idx]
            if (pt) handle.position(pt)
        })
    }

    function rebuildPolygonHandles(annotationId: string, entry: ShapeEntry, points: Array<{ x: number; y: number }>) {
        for (const h of entry.vertexHandles) h.destroy()
        for (const h of entry.midpointHandles) h.destroy()
        const lineNode = entry.node as Konva.Line
        entry.vertexHandles = createPolygonVertexHandles(
            annotationId,
            entry,
            lineNode,
            entry.badge,
            entry.color,
            points
        )
        entry.midpointHandles = createPolygonMidpointHandles(annotationId, entry, lineNode, entry.color, points)
        updateSelectionVisuals()
    }

    function createPolygonVertexHandles(
        annotationId: string,
        entry: ShapeEntry | null,
        lineNode: Konva.Line,
        badgeGroup: Konva.Group,
        color: string,
        points: Array<{ x: number; y: number }>
    ): Konva.Circle[] {
        return points.map((pt, index) => {
            const handle = new Konva.Circle({
                x: pt.x,
                y: pt.y,
                radius: VERTEX_HANDLE_RADIUS,
                fill: strokeColor,
                stroke: color,
                strokeWidth: 2,
                draggable: true,
                visible: annotationId === selectedId,
                hitStrokeWidth: 8
            })

            handle.on('mousedown touchstart', e => {
                e.cancelBubble = true
                callbacks.onSelect?.(annotationId)
            })

            handle.on('mouseenter', () => {
                stage.container().style.cursor = 'grab'
            })

            handle.on('mouseleave', () => {
                stage.container().style.cursor = activeTool === 'select' ? 'default' : 'crosshair'
            })

            handle.on('dragstart', () => {
                activeInteractionId = annotationId
            })

            handle.on('dragmove', () => {
                const clamped = clampPointToImage(handle.x(), handle.y())
                handle.position(clamped)
                const pts = unflattenPoints(lineNode.points())
                pts[index] = clamped
                lineNode.points(flattenPoints(pts))
                if (index === 0) {
                    badgeGroup.position(clamped)
                }
                const targetEntry = entry ?? shapeNodes.get(annotationId)
                if (targetEntry) {
                    const mids = getEdgeMidpoints(pts)
                    targetEntry.midpointHandles.forEach((mHandle, mIdx) => {
                        if (mids[mIdx]) mHandle.position(mids[mIdx])
                    })
                }
                callbacks.onUpdateGeometry?.(annotationId, normalizePolygon(pts, imageBounds), false)
            })

            handle.on('dragend', () => {
                activeInteractionId = null
                const pts = unflattenPoints(lineNode.points())
                callbacks.onUpdateGeometry?.(annotationId, normalizePolygon(pts, imageBounds), true)
            })

            annotationLayer.add(handle)
            return handle
        })
    }

    function createPolygonMidpointHandles(
        annotationId: string,
        entry: ShapeEntry | null,
        lineNode: Konva.Line,
        color: string,
        points: Array<{ x: number; y: number }>
    ): Konva.Circle[] {
        const mids = getEdgeMidpoints(points)
        return mids.map((mid, edgeIndex) => {
            let didDrag = false
            const insertedIndex = edgeIndex + 1

            const handle = new Konva.Circle({
                x: mid.x,
                y: mid.y,
                radius: MIDPOINT_HANDLE_RADIUS,
                fill: midpointFillColor,
                stroke: color,
                strokeWidth: 1.5,
                opacity: 0.85,
                draggable: true,
                visible: annotationId === selectedId,
                hitStrokeWidth: 8
            })

            handle.on('mousedown touchstart', e => {
                e.cancelBubble = true
                didDrag = false
                callbacks.onSelect?.(annotationId)
            })

            handle.on('mouseenter', () => {
                stage.container().style.cursor = 'pointer'
                handle.opacity(1)
                annotationLayer.batchDraw()
            })

            handle.on('mouseleave', () => {
                stage.container().style.cursor = activeTool === 'select' ? 'default' : 'crosshair'
                handle.opacity(0.85)
                annotationLayer.batchDraw()
            })

            handle.on('click tap', () => {
                if (didDrag) return
                const pts = unflattenPoints(lineNode.points())
                const nextPts = [...pts]
                nextPts.splice(insertedIndex, 0, { x: handle.x(), y: handle.y() })
                lineNode.points(flattenPoints(nextPts))
                const targetEntry = entry ?? shapeNodes.get(annotationId)
                if (targetEntry) {
                    rebuildPolygonHandles(annotationId, targetEntry, nextPts)
                }
                callbacks.onUpdateGeometry?.(annotationId, normalizePolygon(nextPts, imageBounds), true)
            })

            handle.on('dragstart', () => {
                didDrag = true
                activeInteractionId = annotationId
                const pts = unflattenPoints(lineNode.points())
                const nextPts = [...pts]
                nextPts.splice(insertedIndex, 0, clampPointToImage(handle.x(), handle.y()))
                lineNode.points(flattenPoints(nextPts))
            })

            handle.on('dragmove', () => {
                const clamped = clampPointToImage(handle.x(), handle.y())
                handle.position(clamped)
                const pts = unflattenPoints(lineNode.points())
                if (pts[insertedIndex]) {
                    pts[insertedIndex] = clamped
                    lineNode.points(flattenPoints(pts))
                    callbacks.onUpdateGeometry?.(annotationId, normalizePolygon(pts, imageBounds), false)
                }
            })

            handle.on('dragend', () => {
                activeInteractionId = null
                const pts = unflattenPoints(lineNode.points())
                const targetEntry = entry ?? shapeNodes.get(annotationId)
                if (targetEntry) {
                    rebuildPolygonHandles(annotationId, targetEntry, pts)
                }
                callbacks.onUpdateGeometry?.(annotationId, normalizePolygon(pts, imageBounds), true)
            })

            annotationLayer.add(handle)
            return handle
        })
    }

    function attachCommonEvents(node: Konva.Shape, annotationId: string) {
        node.on('mousedown touchstart', e => {
            e.cancelBubble = true
            callbacks.onSelect?.(annotationId)
        })

        node.on('mouseenter', () => {
            stage.container().style.cursor = activeTool === 'pan' ? 'grab' : 'move'
        })

        node.on('mouseleave', () => {
            stage.container().style.cursor =
                activeTool === 'pan' ? 'grab' : activeTool === 'select' ? 'default' : 'crosshair'
        })
    }

    function createRectEntry(annotation: Annotation): ShapeEntry | null {
        if (annotation.geometry.type !== 'rect') return null
        const pixel = denormalizeRect(annotation.geometry, imageBounds)

        const rectNode = new Konva.Rect({
            id: annotation.id,
            x: pixel.x,
            y: pixel.y,
            width: pixel.width,
            height: pixel.height,
            cornerRadius: 8,
            stroke: strokeColor,
            strokeWidth: 2,
            fill: shapeFillColor,
            draggable: true,
            hitStrokeWidth: 12,
            shadowColor,
            shadowBlur: 6
        })

        const { group: badgeGroup, label } = createBadgeGroup(annotation, pixel.x, pixel.y)
        attachCommonEvents(rectNode, annotation.id)

        rectNode.on('dragstart', () => {
            activeInteractionId = annotation.id
        })

        rectNode.on('dragmove', () => {
            const clamped = clampRectToBounds(
                { x: rectNode.x(), y: rectNode.y(), width: rectNode.width(), height: rectNode.height() },
                imageBounds,
                DEFAULT_MIN_RECT_SIZE
            )
            rectNode.position({ x: clamped.x, y: clamped.y })
            badgeGroup.position({ x: clamped.x, y: clamped.y })
            callbacks.onUpdateGeometry?.(annotation.id, normalizeRect(clamped, imageBounds), false)
        })

        rectNode.on('dragend', () => {
            activeInteractionId = null
            commitRectNode(annotation.id, rectNode, true)
        })

        rectNode.on('transformstart', () => {
            activeInteractionId = annotation.id
        })

        rectNode.on('transform', () => {
            const rawW = rectNode.width() * rectNode.scaleX()
            const rawH = rectNode.height() * rectNode.scaleY()
            const clamped = clampRectToBounds(
                { x: rectNode.x(), y: rectNode.y(), width: rawW, height: rawH },
                imageBounds,
                DEFAULT_MIN_RECT_SIZE
            )
            badgeGroup.position({ x: clamped.x, y: clamped.y })
            callbacks.onUpdateGeometry?.(annotation.id, normalizeRect(clamped, imageBounds), false)
        })

        rectNode.on('transformend', () => {
            activeInteractionId = null
            commitRectNode(annotation.id, rectNode, true)
        })

        annotationLayer.add(rectNode)
        annotationLayer.add(badgeGroup)
        return {
            type: 'rect',
            node: rectNode,
            badge: badgeGroup,
            label,
            color: annotation.color,
            vertexHandles: [],
            midpointHandles: []
        }
    }

    function createCircleEntry(annotation: Annotation): ShapeEntry | null {
        if (annotation.geometry.type !== 'circle') return null
        const { cx, cy, rx, ry } = denormalizeCircle(annotation.geometry, imageBounds)
        const badgePos = getCircleBadgePos(cx, cy, rx, ry)

        const ellipseNode = new Konva.Ellipse({
            id: annotation.id,
            x: cx,
            y: cy,
            radiusX: rx,
            radiusY: ry,
            stroke: strokeColor,
            strokeWidth: 2,
            fill: shapeFillColor,
            draggable: true,
            hitStrokeWidth: 12,
            shadowColor,
            shadowBlur: 6
        })

        const { group: badgeGroup, label } = createBadgeGroup(annotation, badgePos.x, badgePos.y)
        attachCommonEvents(ellipseNode, annotation.id)

        ellipseNode.on('dragstart', () => {
            activeInteractionId = annotation.id
        })

        ellipseNode.on('dragmove', () => {
            const curRx = ellipseNode.radiusX()
            const curRy = ellipseNode.radiusY()
            const clamped = clampRectToBounds(
                {
                    x: ellipseNode.x() - curRx,
                    y: ellipseNode.y() - curRy,
                    width: curRx * 2,
                    height: curRy * 2
                },
                imageBounds,
                DEFAULT_MIN_RECT_SIZE
            )
            const nextCx = clamped.x + curRx
            const nextCy = clamped.y + curRy
            ellipseNode.position({ x: nextCx, y: nextCy })
            badgeGroup.position(getCircleBadgePos(nextCx, nextCy, curRx, curRy))
            callbacks.onUpdateGeometry?.(annotation.id, normalizeCircle(clamped, imageBounds), false)
        })

        ellipseNode.on('dragend', () => {
            activeInteractionId = null
            commitEllipseNode(annotation.id, ellipseNode, true)
        })

        ellipseNode.on('transformstart', () => {
            activeInteractionId = annotation.id
        })

        ellipseNode.on('transform', () => {
            const rawRx = ellipseNode.radiusX() * ellipseNode.scaleX()
            const rawRy = ellipseNode.radiusY() * ellipseNode.scaleY()
            const clamped = clampRectToBounds(
                {
                    x: ellipseNode.x() - rawRx,
                    y: ellipseNode.y() - rawRy,
                    width: rawRx * 2,
                    height: rawRy * 2
                },
                imageBounds,
                DEFAULT_MIN_RECT_SIZE
            )
            const nextCx = clamped.x + clamped.width / 2
            const nextCy = clamped.y + clamped.height / 2
            badgeGroup.position(getCircleBadgePos(nextCx, nextCy, clamped.width / 2, clamped.height / 2))
            callbacks.onUpdateGeometry?.(annotation.id, normalizeCircle(clamped, imageBounds), false)
        })

        ellipseNode.on('transformend', () => {
            activeInteractionId = null
            commitEllipseNode(annotation.id, ellipseNode, true)
        })

        annotationLayer.add(ellipseNode)
        annotationLayer.add(badgeGroup)
        return {
            type: 'circle',
            node: ellipseNode,
            badge: badgeGroup,
            label,
            color: annotation.color,
            vertexHandles: [],
            midpointHandles: []
        }
    }

    function createPolygonEntry(annotation: Annotation): ShapeEntry | null {
        if (annotation.geometry.type !== 'polygon' || annotation.geometry.points.length < 3) return null
        const pts = denormalizePolygon(annotation.geometry, imageBounds)
        const first = pts[0]

        const lineNode = new Konva.Line({
            id: annotation.id,
            points: flattenPoints(pts),
            closed: true,
            stroke: strokeColor,
            strokeWidth: 2,
            lineJoin: 'round',
            fill: shapeFillColor,
            draggable: true,
            hitStrokeWidth: 12,
            shadowColor,
            shadowBlur: 6
        })

        const { group: badgeGroup, label } = createBadgeGroup(annotation, first.x, first.y)
        attachCommonEvents(lineNode, annotation.id)

        annotationLayer.add(lineNode)
        annotationLayer.add(badgeGroup)

        const entry: ShapeEntry = {
            type: 'polygon',
            node: lineNode,
            badge: badgeGroup,
            label,
            color: annotation.color,
            vertexHandles: [],
            midpointHandles: []
        }

        entry.vertexHandles = createPolygonVertexHandles(
            annotation.id,
            entry,
            lineNode,
            badgeGroup,
            annotation.color,
            pts
        )
        entry.midpointHandles = createPolygonMidpointHandles(annotation.id, entry, lineNode, annotation.color, pts)

        let dragBasePts = pts

        lineNode.on('dragstart', () => {
            activeInteractionId = annotation.id
            dragBasePts = unflattenPoints(lineNode.points())
        })

        lineNode.on('dragmove', () => {
            const dx = lineNode.x()
            const dy = lineNode.y()
            const shifted = clampPolygonToBounds(
                dragBasePts.map(pt => ({ x: pt.x + dx, y: pt.y + dy })),
                imageBounds
            )
            const actualDx = shifted[0].x - dragBasePts[0].x
            const actualDy = shifted[0].y - dragBasePts[0].y
            lineNode.position({ x: actualDx, y: actualDy })
            badgeGroup.position(shifted[0])
            syncPolygonHandles(entry, shifted)
            callbacks.onUpdateGeometry?.(annotation.id, normalizePolygon(shifted, imageBounds), false)
        })

        lineNode.on('dragend', () => {
            activeInteractionId = null
            const dx = lineNode.x()
            const dy = lineNode.y()
            const shifted = clampPolygonToBounds(
                dragBasePts.map(pt => ({ x: pt.x + dx, y: pt.y + dy })),
                imageBounds
            )
            lineNode.position({ x: 0, y: 0 })
            lineNode.points(flattenPoints(shifted))
            badgeGroup.position(shifted[0])
            syncPolygonHandles(entry, shifted)
            callbacks.onUpdateGeometry?.(annotation.id, normalizePolygon(shifted, imageBounds), true)
        })

        return entry
    }

    function createBrushEntry(annotation: Annotation): ShapeEntry | null {
        if (annotation.geometry.type !== 'brush' || !annotation.geometry.points.length) return null
        const { points: pts, strokeWidth } = denormalizeBrush(annotation.geometry, imageBounds)
        const first = pts[0]

        const lineNode = new Konva.Line({
            id: annotation.id,
            points: flattenPoints(pts),
            stroke: annotation.color,
            strokeWidth,
            opacity: 0.45,
            lineCap: 'round',
            lineJoin: 'round',
            draggable: true,
            hitStrokeWidth: Math.max(16, strokeWidth),
            shadowColor: brushShadowColor,
            shadowBlur: 4
        })

        const { group: badgeGroup, label } = createBadgeGroup(annotation, first.x, first.y)
        attachCommonEvents(lineNode, annotation.id)

        annotationLayer.add(lineNode)
        annotationLayer.add(badgeGroup)

        let dragBasePts = pts

        lineNode.on('dragstart', () => {
            activeInteractionId = annotation.id
            dragBasePts = unflattenPoints(lineNode.points())
        })

        lineNode.on('dragmove', () => {
            const dx = lineNode.x()
            const dy = lineNode.y()
            const shifted = clampPolygonToBounds(
                dragBasePts.map(pt => ({ x: pt.x + dx, y: pt.y + dy })),
                imageBounds
            )
            const actualDx = shifted[0].x - dragBasePts[0].x
            const actualDy = shifted[0].y - dragBasePts[0].y
            lineNode.position({ x: actualDx, y: actualDy })
            badgeGroup.position(shifted[0])
            callbacks.onUpdateGeometry?.(
                annotation.id,
                normalizeBrush(shifted, lineNode.strokeWidth(), imageBounds),
                false
            )
        })

        lineNode.on('dragend', () => {
            activeInteractionId = null
            const dx = lineNode.x()
            const dy = lineNode.y()
            const shifted = clampPolygonToBounds(
                dragBasePts.map(pt => ({ x: pt.x + dx, y: pt.y + dy })),
                imageBounds
            )
            lineNode.position({ x: 0, y: 0 })
            lineNode.points(flattenPoints(shifted))
            badgeGroup.position(shifted[0])
            callbacks.onUpdateGeometry?.(
                annotation.id,
                normalizeBrush(shifted, lineNode.strokeWidth(), imageBounds),
                true
            )
        })

        return {
            type: 'brush',
            node: lineNode,
            badge: badgeGroup,
            label,
            color: annotation.color,
            vertexHandles: [],
            midpointHandles: []
        }
    }

    function destroyEntry(entry: ShapeEntry) {
        entry.node.destroy()
        entry.badge.destroy()
        for (const handle of entry.vertexHandles) {
            handle.destroy()
        }
        for (const handle of entry.midpointHandles) {
            handle.destroy()
        }
    }

    function updateSelectionVisuals() {
        let transformerNode: Konva.Shape | null = null
        for (const [id, entry] of shapeNodes.entries()) {
            const isSelected = id === selectedId
            if (entry.type === 'brush') {
                entry.node.setAttrs({
                    opacity: isSelected ? 0.65 : 0.45,
                    shadowColor: isSelected ? strokeColor : brushShadowColor,
                    shadowBlur: isSelected ? 8 : 4
                })
            } else {
                entry.node.setAttrs({
                    strokeWidth: isSelected ? 2.5 : 2,
                    fill: isSelected ? shapeFillSelectedColor : shapeFillColor
                })
            }
            for (const handle of entry.vertexHandles) {
                handle.visible(isSelected)
                if (isSelected) handle.moveToTop()
            }
            for (const handle of entry.midpointHandles) {
                handle.visible(isSelected)
                if (isSelected) handle.moveToTop()
            }
            if (isSelected && (entry.type === 'rect' || entry.type === 'circle')) {
                transformerNode = entry.node
            }
        }
        transformer.nodes(transformerNode ? [transformerNode] : [])
        transformer.moveToTop()
        for (const entry of shapeNodes.values()) {
            entry.badge.moveToTop()
            for (const handle of entry.midpointHandles) {
                if (handle.visible()) handle.moveToTop()
            }
            for (const handle of entry.vertexHandles) {
                if (handle.visible()) handle.moveToTop()
            }
        }
        annotationLayer.batchDraw()
    }

    function renderAnnotations() {
        if (imageBounds.width <= 0 || imageBounds.height <= 0) {
            for (const entry of shapeNodes.values()) {
                destroyEntry(entry)
            }
            shapeNodes.clear()
            transformer.nodes([])
            annotationLayer.batchDraw()
            return
        }

        const activeIds = new Set(annotations.map(a => a.id))
        for (const [id, entry] of shapeNodes.entries()) {
            if (!activeIds.has(id)) {
                destroyEntry(entry)
                shapeNodes.delete(id)
            }
        }

        for (const annotation of annotations) {
            const existing = shapeNodes.get(annotation.id)

            if (existing) {
                existing.label.text(String(annotation.number))
                if (activeInteractionId !== annotation.id) {
                    if (annotation.geometry.type === 'rect' && existing.type === 'rect') {
                        const pixel = denormalizeRect(annotation.geometry, imageBounds)
                        existing.node.setAttrs({
                            x: pixel.x,
                            y: pixel.y,
                            width: pixel.width,
                            height: pixel.height,
                            scaleX: 1,
                            scaleY: 1
                        })
                        existing.badge.position({ x: pixel.x, y: pixel.y })
                    } else if (annotation.geometry.type === 'circle' && existing.type === 'circle') {
                        const { cx, cy, rx, ry } = denormalizeCircle(annotation.geometry, imageBounds)
                        existing.node.setAttrs({
                            x: cx,
                            y: cy,
                            radiusX: rx,
                            radiusY: ry,
                            scaleX: 1,
                            scaleY: 1
                        })
                        existing.badge.position(getCircleBadgePos(cx, cy, rx, ry))
                    } else if (annotation.geometry.type === 'polygon' && existing.type === 'polygon') {
                        const pts = denormalizePolygon(annotation.geometry, imageBounds)
                        ;(existing.node as Konva.Line).points(flattenPoints(pts))
                        if (pts[0]) existing.badge.position(pts[0])
                        if (pts.length !== existing.vertexHandles.length) {
                            rebuildPolygonHandles(annotation.id, existing, pts)
                        } else {
                            syncPolygonHandles(existing, pts)
                        }
                    } else if (annotation.geometry.type === 'brush' && existing.type === 'brush') {
                        const { points: pts, strokeWidth } = denormalizeBrush(annotation.geometry, imageBounds)
                        ;(existing.node as Konva.Line).setAttrs({
                            points: flattenPoints(pts),
                            strokeWidth
                        })
                        if (pts[0]) existing.badge.position(pts[0])
                    }
                }
                continue
            }

            const entry =
                annotation.geometry.type === 'rect'
                    ? createRectEntry(annotation)
                    : annotation.geometry.type === 'circle'
                      ? createCircleEntry(annotation)
                      : annotation.geometry.type === 'polygon'
                        ? createPolygonEntry(annotation)
                        : createBrushEntry(annotation)

            if (entry) {
                shapeNodes.set(annotation.id, entry)
            }
        }

        updateSelectionVisuals()
    }

    function isPointInsideImage(x: number, y: number): boolean {
        return (
            x >= imageBounds.x &&
            x <= imageBounds.x + imageBounds.width &&
            y >= imageBounds.y &&
            y <= imageBounds.y + imageBounds.height
        )
    }

    function clampPointToImage(x: number, y: number): { x: number; y: number } {
        return {
            x: Math.min(Math.max(x, imageBounds.x), imageBounds.x + imageBounds.width),
            y: Math.min(Math.max(y, imageBounds.y), imageBounds.y + imageBounds.height)
        }
    }

    function clearPolygonDraft() {
        polygonPoints = []
        if (polygonPreviewGroup) {
            polygonPreviewGroup.destroy()
            polygonPreviewGroup = null
            polygonPreviewLine = null
            annotationLayer.batchDraw()
        }
    }

    function updatePolygonDraft(cursorPos?: { x: number; y: number }) {
        if (!polygonPreviewGroup) {
            polygonPreviewGroup = new Konva.Group({ listening: false })
            polygonPreviewLine = new Konva.Line({
                points: [],
                stroke: strokeColor,
                strokeWidth: 2,
                dash: [6, 4],
                lineJoin: 'round',
                listening: false
            })
            polygonPreviewGroup.add(polygonPreviewLine)
            annotationLayer.add(polygonPreviewGroup)
        }

        // Remove old vertex dots while keeping the preview line
        const children = polygonPreviewGroup.getChildren()
        for (let i = children.length - 1; i >= 0; i--) {
            if (children[i] !== polygonPreviewLine) {
                children[i].destroy()
            }
        }

        const displayPoints = cursorPos ? [...polygonPoints, cursorPos] : polygonPoints
        polygonPreviewLine?.points(flattenPoints(displayPoints))

        polygonPoints.forEach((pt, idx) => {
            const isFirst = idx === 0 && polygonPoints.length >= 3
            polygonPreviewGroup?.add(
                new Konva.Circle({
                    x: pt.x,
                    y: pt.y,
                    radius: isFirst ? 7 : 4,
                    fill: isFirst ? closeTargetColor : strokeColor,
                    stroke: handleStrokeColor,
                    strokeWidth: 1.5,
                    listening: false
                })
            )
        })

        annotationLayer.batchDraw()
    }

    function commitPolygonDraft() {
        if (polygonPoints.length >= 3) {
            const norm = normalizePolygon(polygonPoints, imageBounds)
            clearPolygonDraft()
            lastPolygonCloseTime = Date.now()
            callbacks.onCreateGeometry?.(norm)
        } else {
            clearPolygonDraft()
        }
    }

    stage.on('mousedown touchstart', e => {
        if (activeTool === 'pan') return
        if (e.target !== stage && e.target !== mediaImageNode) return

        const pos = stage.getPointerPosition()
        if (!pos) return

        if (activeTool === 'polygon') {
            if (Date.now() - lastPolygonCloseTime < 350) return
            if (!isPointInsideImage(pos.x, pos.y)) return
            callbacks.onSelect?.(null)
            const clamped = clampPointToImage(pos.x, pos.y)

            // Close polygon if clicking near the starting vertex
            if (polygonPoints.length >= 3) {
                const first = polygonPoints[0]
                const dist = Math.hypot(clamped.x - first.x, clamped.y - first.y)
                if (dist <= POLYGON_CLOSE_THRESHOLD) {
                    commitPolygonDraft()
                    return
                }
            }

            polygonPoints.push(clamped)
            updatePolygonDraft(clamped)
            return
        }

        if (activeTool === 'brush') {
            if (!isPointInsideImage(pos.x, pos.y)) {
                callbacks.onSelect?.(null)
                return
            }
            callbacks.onSelect?.(null)
            isDrawing = true
            const clamped = clampPointToImage(pos.x, pos.y)
            brushPoints = [clamped]
            previewBrushLine = new Konva.Line({
                points: flattenPoints([clamped, clamped]),
                stroke: strokeColor,
                strokeWidth: brushSize,
                opacity: 0.45,
                lineCap: 'round',
                lineJoin: 'round',
                listening: false
            })
            annotationLayer.add(previewBrushLine)
            annotationLayer.batchDraw()
            return
        }

        if ((activeTool !== 'rect' && activeTool !== 'circle') || !isPointInsideImage(pos.x, pos.y)) {
            callbacks.onSelect?.(null)
            return
        }

        callbacks.onSelect?.(null)
        isDrawing = true
        drawStart = clampPointToImage(pos.x, pos.y)

        if (activeTool === 'rect') {
            previewRect = new Konva.Rect({
                x: drawStart.x,
                y: drawStart.y,
                width: 0,
                height: 0,
                cornerRadius: 8,
                stroke: strokeColor,
                strokeWidth: 2,
                dash: [6, 4],
                fill: shapeFillSelectedColor,
                listening: false
            })
            annotationLayer.add(previewRect)
        } else {
            previewEllipse = new Konva.Ellipse({
                x: drawStart.x,
                y: drawStart.y,
                radiusX: 0,
                radiusY: 0,
                stroke: strokeColor,
                strokeWidth: 2,
                dash: [6, 4],
                fill: shapeFillSelectedColor,
                listening: false
            })
            annotationLayer.add(previewEllipse)
        }
        annotationLayer.batchDraw()
    })

    stage.on('dblclick dbltap', () => {
        if (activeTool === 'polygon' && Date.now() - lastPolygonCloseTime >= 350 && polygonPoints.length >= 3) {
            commitPolygonDraft()
        }
    })

    stage.on('mousemove touchmove', () => {
        const pos = stage.getPointerPosition()
        if (!pos) return

        if (activeTool === 'polygon' && polygonPoints.length > 0) {
            updatePolygonDraft(clampPointToImage(pos.x, pos.y))
            return
        }

        if (isDrawing && previewBrushLine) {
            const clamped = clampPointToImage(pos.x, pos.y)
            const last = brushPoints[brushPoints.length - 1]
            if (!last || Math.hypot(clamped.x - last.x, clamped.y - last.y) >= 2) {
                brushPoints.push(clamped)
                previewBrushLine.points(flattenPoints(brushPoints))
                annotationLayer.batchDraw()
            }
            return
        }

        if (!isDrawing || !drawStart) return
        const clamped = clampPointToImage(pos.x, pos.y)
        const x = Math.min(drawStart.x, clamped.x)
        const y = Math.min(drawStart.y, clamped.y)
        const width = Math.abs(clamped.x - drawStart.x)
        const height = Math.abs(clamped.y - drawStart.y)

        if (previewRect) {
            previewRect.setAttrs({ x, y, width, height })
        } else if (previewEllipse) {
            previewEllipse.setAttrs({
                x: x + width / 2,
                y: y + height / 2,
                radiusX: width / 2,
                radiusY: height / 2
            })
        }
        annotationLayer.batchDraw()
    })

    function finishDrawing() {
        if (!isDrawing) return
        isDrawing = false
        drawStart = null

        if (previewRect) {
            const rect: PixelRect = {
                x: previewRect.x(),
                y: previewRect.y(),
                width: previewRect.width(),
                height: previewRect.height()
            }
            previewRect.destroy()
            previewRect = null
            annotationLayer.batchDraw()

            if (rect.width >= DEFAULT_MIN_RECT_SIZE && rect.height >= DEFAULT_MIN_RECT_SIZE) {
                callbacks.onCreateGeometry?.(normalizeRect(rect, imageBounds))
            }
            return
        }

        if (previewBrushLine) {
            const pts = brushPoints.length === 1 ? [brushPoints[0], brushPoints[0]] : [...brushPoints]
            previewBrushLine.destroy()
            previewBrushLine = null
            brushPoints = []
            annotationLayer.batchDraw()

            if (pts.length >= 2) {
                callbacks.onCreateGeometry?.(normalizeBrush(pts, brushSize, imageBounds))
            }
            return
        }

        if (previewEllipse) {
            const rx = previewEllipse.radiusX()
            const ry = previewEllipse.radiusY()
            const rect: PixelRect = {
                x: previewEllipse.x() - rx,
                y: previewEllipse.y() - ry,
                width: rx * 2,
                height: ry * 2
            }
            previewEllipse.destroy()
            previewEllipse = null
            annotationLayer.batchDraw()

            if (rect.width >= DEFAULT_MIN_RECT_SIZE && rect.height >= DEFAULT_MIN_RECT_SIZE) {
                callbacks.onCreateGeometry?.(normalizeCircle(rect, imageBounds))
            }
        }
    }

    stage.on('mouseup touchend', finishDrawing)
    stage.on('mouseleave', () => {
        if (isDrawing) finishDrawing()
    })

    function updateCursor() {
        stage.container().style.cursor =
            activeTool === 'pan' ? 'grab' : activeTool === 'select' ? 'default' : 'crosshair'
    }

    updateCursor()

    return {
        setImage(url: string) {
            if (!url) {
                loadedImage = null
                updateMediaLayout()
                renderAnnotations()
                return
            }

            loadEditableImage(url, ({ image }) => {
                loadedImage = image
                updateMediaLayout()
                renderAnnotations()
            })
        },
        resize(width: number, height: number) {
            const nextW = Math.max(1, Math.floor(width))
            const nextH = Math.max(1, Math.floor(height))
            if (stage.width() === nextW && stage.height() === nextH) return
            stage.size({ width: nextW, height: nextH })
            updateMediaLayout()
            renderAnnotations()
        },
        setAnnotations(next: Annotation[]) {
            annotations = next
            renderAnnotations()
        },
        setSelectedId(id: string | null) {
            selectedId = id
            updateSelectionVisuals()
        },
        setTool(tool: Tool) {
            if (activeTool === 'polygon' && tool !== 'polygon') {
                clearPolygonDraft()
            }
            activeTool = tool
            updateCursor()
        },
        setBrushSize(size: number) {
            brushSize = Math.max(4, size)
        },
        setZoomScale() {
            // Regions stay sharp. Zoom moves the image bounds instead of scaling this stage.
        },
        setExternalBounds(bounds: Bounds | null) {
            externalBounds = bounds
            imageBounds = bounds ?? baseImageBounds
            renderAnnotations()
        },
        finishPolygon() {
            commitPolygonDraft()
        },
        cancelDrawing() {
            clearPolygonDraft()
        },
        getImageBounds() {
            return imageBounds
        },
        exportDataUrl() {
            if (imageBounds.width <= 0 || imageBounds.height <= 0) return undefined
            return stage.toDataURL({
                x: imageBounds.x,
                y: imageBounds.y,
                width: imageBounds.width,
                height: imageBounds.height,
                pixelRatio: 2
            })
        },
        destroy() {
            stage.destroy()
        }
    }
}
