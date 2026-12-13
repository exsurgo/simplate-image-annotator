/** Region shapes, colors, and undo history for the annotator. */

export type ShapeType = 'rect' | 'circle' | 'polygon' | 'brush'
export type Tool = 'select' | 'pan' | ShapeType

export interface RectGeometry {
    type: 'rect'
    /** Normalized 0..1 coordinates relative to the media dimensions */
    x: number
    y: number
    width: number
    height: number
}

export interface CircleGeometry {
    type: 'circle'
    cx: number
    cy: number
    rx: number
    ry: number
}

export interface PolygonGeometry {
    type: 'polygon'
    points: Array<{ x: number; y: number }>
}

export interface BrushGeometry {
    type: 'brush'
    /** Normalized 0..1 polyline points relative to the media dimensions */
    points: Array<{ x: number; y: number }>
    /** Normalized stroke width relative to media width */
    strokeWidth: number
}

export type Geometry =
    RectGeometry | CircleGeometry | PolygonGeometry | BrushGeometry

export interface Annotation {
    id: string
    /** 1-based contiguous display number */
    number: number
    /** High-contrast accent color */
    color: string
    geometry: Geometry
    /** User's precision edit instruction for this region */
    prompt: string
    /** Optional media timestamp in seconds (reserved for future video support) */
    timestamp?: number
}

export interface Bounds {
    x: number
    y: number
    width: number
    height: number
}

export interface ColorizeValues {
    brightness: number
    contrast: number
    saturation: number
    hue: number
    temperature: number
    blur: number
    grayscale: boolean
    sepia: boolean
}

export const DEFAULT_COLORIZE_VALUES: ColorizeValues = {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    hue: 0,
    temperature: 0,
    blur: 0,
    grayscale: false,
    sepia: false
}

export interface HistoryState {
    past: Annotation[][]
    present: Annotation[]
    future: Annotation[][]
}

export const ANNOTATION_COLORS = [
    '#FF1E8A',
    '#1ED760',
    '#00C2FF',
    '#FFB800',
    '#9B51E0',
    '#FF5733',
    '#00E5A0',
    '#FF66C4'
] as const

export const DEFAULT_MIN_RECT_SIZE = 12
export const MAX_HISTORY_ENTRIES = 50
