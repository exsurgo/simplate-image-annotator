/** Konva stage that draws the photo and optional color filters. */

import Konva from 'konva'
import type { Bounds, ColorizeValues } from './types.ts'
import { DEFAULT_COLORIZE_VALUES } from './types.ts'
import { loadEditableImage } from './geometry.ts'

export interface FilterController {
    setImage: (url: string) => void
    setBounds: (bounds: Bounds) => void
    setColorize: (values: ColorizeValues) => void
    destroy: () => void
}

export interface FilterStageOptions {
    /** False when the photo cannot be read by the canvas, so filters would not change it. */
    onCanFilter?: (canFilter: boolean) => void
}

/** Creates a Konva stage for the underlying image with real-time Konva.Filters (Colorize). */
export function createFilterStage(
    container: HTMLDivElement,
    options: FilterStageOptions = {}
): FilterController {
    const stage = new Konva.Stage({
        container,
        width: Math.max(1, container.clientWidth),
        height: Math.max(1, container.clientHeight)
    })

    const layer = new Konva.Layer()
    stage.add(layer)

    const imageNode = new Konva.Image({
        image: undefined,
        listening: false
    })
    layer.add(imageNode)

    let loadedImage: HTMLImageElement | null = null
    let canFilter = false
    let currentColorize: ColorizeValues = { ...DEFAULT_COLORIZE_VALUES }
    let currentBounds: Bounds = { x: 0, y: 0, width: 0, height: 0 }
    let imageSerial = 0
    let sourceCacheKey = ''
    let filterFrameId = 0

    function temperatureFilter(imageData: ImageData) {
        const shift = currentColorize.temperature * 0.6
        if (!shift) return
        const data = imageData.data
        for (let i = 0; i < data.length; i += 4) {
            data[i] = Math.min(255, Math.max(0, data[i] + shift))
            data[i + 2] = Math.min(255, Math.max(0, data[i + 2] - shift))
        }
    }

    function applyFilters() {
        if (!loadedImage || !canFilter || currentBounds.width <= 0 || currentBounds.height <= 0) {
            clearSourceCache()
            cancelFilterDraw()
            layer.batchDraw()
            return
        }

        const filters: Array<typeof Konva.Filters.Brighten> = []
        if (currentColorize.brightness !== 0) {
            filters.push(Konva.Filters.Brighten)
            imageNode.brightness(currentColorize.brightness / 100)
        }
        if (currentColorize.contrast !== 0) {
            filters.push(Konva.Filters.Contrast)
            imageNode.contrast(currentColorize.contrast)
        }
        if (currentColorize.saturation !== 0 || currentColorize.hue !== 0) {
            filters.push(Konva.Filters.HSL)
            imageNode.hue(currentColorize.hue)
            imageNode.luminance(0)
            imageNode.saturation(currentColorize.saturation / 50)
        }
        if (currentColorize.temperature !== 0) {
            filters.push(temperatureFilter)
        }
        if (currentColorize.blur > 0) {
            filters.push(Konva.Filters.Blur)
            imageNode.blurRadius(currentColorize.blur)
        }
        if (currentColorize.grayscale) {
            filters.push(Konva.Filters.Grayscale)
        }
        if (currentColorize.sepia) {
            filters.push(Konva.Filters.Sepia)
        }

        imageNode.filters(filters)
        if (filters.length === 0) {
            clearSourceCache()
            cancelFilterDraw()
            layer.batchDraw()
            return
        }

        // Keep the photo bitmap. Slider moves only rerun the filters, once per frame.
        ensureSourceCache()
        scheduleFilterDraw()
    }

    function ensureSourceCache() {
        const key = `${imageSerial}:${Math.round(currentBounds.width)}x${Math.round(currentBounds.height)}`
        if (imageNode.isCached() && sourceCacheKey === key) return
        sourceCacheKey = key
        imageNode.cache({ pixelRatio: Math.min(window.devicePixelRatio || 1, 2) })
    }

    function clearSourceCache() {
        sourceCacheKey = ''
        if (imageNode.isCached()) imageNode.clearCache()
    }

    function scheduleFilterDraw() {
        if (filterFrameId) return
        filterFrameId = requestAnimationFrame(() => {
            filterFrameId = 0
            layer.batchDraw()
        })
    }

    function cancelFilterDraw() {
        if (!filterFrameId) return
        cancelAnimationFrame(filterFrameId)
        filterFrameId = 0
    }

    function syncLayout() {
        const w = Math.max(1, Math.round(currentBounds.width))
        const h = Math.max(1, Math.round(currentBounds.height))
        stage.size({ width: w, height: h })

        if (!loadedImage || currentBounds.width <= 0 || currentBounds.height <= 0) {
            imageNode.visible(false)
            layer.batchDraw()
            return
        }

        imageNode.setAttrs({
            image: loadedImage,
            x: 0,
            y: 0,
            width: currentBounds.width,
            height: currentBounds.height,
            visible: true
        })
        applyFilters()
    }

    return {
        setImage(url: string) {
            if (!url) {
                loadedImage = null
                canFilter = false
                options.onCanFilter?.(false)
                syncLayout()
                return
            }

            loadEditableImage(url, ({ image, canFilter: filtersAllowed }) => {
                loadedImage = image
                canFilter = filtersAllowed
                options.onCanFilter?.(filtersAllowed)
                imageSerial += 1
                syncLayout()
            })
        },
        setBounds(bounds: Bounds) {
            if (
                Math.abs(bounds.width - currentBounds.width) < 0.5 &&
                Math.abs(bounds.height - currentBounds.height) < 0.5
            ) {
                return
            }
            currentBounds = bounds
            syncLayout()
        },
        setColorize(values: ColorizeValues) {
            currentColorize = values
            applyFilters()
        },
        destroy() {
            cancelFilterDraw()
            stage.destroy()
        }
    }
}
