# Image annotator specification

Rebuild this editor from this document. Match the measurements, colors, icons, and interactions. The live demo is the source of truth for look and feel. Reference screenshots:

| File | What it shows |
| --- | --- |
| `reference/editor-idle.png` | First load: framed photo, floating toolbar, zoom controls, composer |
| `reference/region-selected.png` | A selected rectangle, number badge, resize handles, region note, chip, delete, and Clear |
| `reference/filters-open.png` | Filter bar with the brightness slider, channel segments, and preset chips |
| `reference/brush-menu.png` | Brush size menu opened from the brush tool |

This is a standalone React page. There is no account, library, or image-model call. The only photo is `public/demo.jpg`.

## What to build

A full-viewport photo editor:

1. The castle photo sits centered on a dark canvas.
2. A floating pill toolbar sits above the photo.
3. The user draws numbered regions: rectangle, circle, polygon, or brush.
4. Each region can carry a short note.
5. Optional filters preview brightness, contrast, and similar adjustments.
6. A bottom dock lists the regions and holds the overall edit prompt.
7. Submit shows the JSON request. It does not call a model.

Default tool is **Draw Rectangle**.

## Stack

- React 19, Vite, TypeScript
- Konva 10 for the photo stage and the annotation stage
- `react-zoom-pan-pinch` for zoom and pan
- `@tabler/icons-react` for every icon
- Montserrat 500 / 600 from Google Fonts

Do not substitute a text-button toolbar, native browser zoom, or a plain `<img>` with no frame.

## Files

| File | Role |
| --- | --- |
| `src/editor.tsx` | Screen layout, toolbar, prompts, chips, filters, composer, keyboard |
| `src/zoom-pan.tsx` | Zoom, pan, overlay wheel zoom, zoom controls |
| `src/annotator/stage.ts` | Konva annotation stage: draw, select, move, resize |
| `src/annotator/filters.ts` | Konva photo stage and color filters |
| `src/annotator/geometry.ts` | Fit, normalize, clamp, numbering, undo |
| `src/annotator/types.ts` | Geometry, history, colors, limits |
| `src/index.css` | All visual chrome |
| `public/demo.jpg` | The only photo |

## Theme

Use these values. Do not invent a lighter palette.

| Token | Value |
| --- | --- |
| Canvas background | `#111` |
| Card / dock / composer | `#161616` |
| Card border | `#444` |
| Layout border | `#222` |
| Divider | `#333` |
| Text | `#fff` |
| Light text / placeholder | `#aaa` |
| Muted icon | `#999` |
| Active tool fill | `#2e1e5161` |
| Overlay | `#222222cc` with `backdrop-filter: blur(14px)` |
| Opaque overlay | `#222` |
| Menu hover / modal | `#242424` |
| Danger / delete | `#C91A25` |
| Success / polygon close | `#1AC455` |
| Submit button | `#07c` |
| Font | Montserrat, Arial, Verdana |
| Body weight | 500 |
| Bold weight | 600 |
| Text xs / sm / md | `.75rem` / `.85rem` / `.95rem` |
| Radius md / lg / pill | 8px / 16px / 999px |
| Shadow sm | `0 3px 6px rgba(0,0,0,0.16), 0 3px 6px rgba(0,0,0,0.23)` |
| Shadow md | `0 10px 20px rgba(0,0,0,0.19), 0 6px 6px rgba(0,0,0,0.23)` |

Icon buttons scale to 1.1 on hover over 0.3s.

## Screen

The editor fills the viewport. There is no page header and no side panel.

```
┌─────────────────────────────────────────────┐
│              [ floating toolbar ]           │
│                                             │
│              ┌───────────────┐              │
│              │  demo photo   │              │
│              └───────────────┘              │
│                                   [ zoom ]  │
├─────────────────────────────────────────────┤
│  [filter bar, only when Filters is open]    │
├─────────────────────────────────────────────┤
│  region chips                               │
│  ┌───────────────────────────────────────┐  │
│  │ Describe your edits                   │  │
│  │ [+] [1K ▾] [Save New ▾]        (↑)    │  │
│  └───────────────────────────────────────┘  │
└─────────────────────────────────────────────┘
```

| Region | Spec |
| --- | --- |
| Root | Column flex, height 100%, background `#111`, overflow hidden |
| Canvas | Flex 1, min-height 0, position relative |
| Photo frame | 2px border `#444`, corner radius 8px, overflow hidden |
| Photo fit | Aspect-fit inside the canvas. 16px padding on left, right, and bottom. 72px padding on top so the toolbar does not cover the photo. |
| Bottom dock | Background `#161616`, top border `#222`, padding 12px 16px. Inner column is centered and at most 760px wide, gap 8px. |

The photo is drawn by a Konva stage inside the framed box. A second Konva stage sits on top of the zoom layer and draws the regions at screen resolution.

## Toolbar

The toolbar floats over the canvas, 12px from the top, horizontally centered. `z-index` 40.

Pill:

- Background `#222222cc`, `backdrop-filter: blur(14px)`
- 1px border `#444`
- Shadow md
- Padding 6px 12px
- Fully round ends
- Gap 4px between controls
- `display: flex; align-items: center`

Each tool sits in a **32×32** round slot. The clickable icon button inside the slot is **26×26**. The icon is 18px, stroke 1.7.

- Inactive icon: `#999`
- Active slot: background `#2e1e5161`, icon `#fff`
- Hover: icon `#fff`, scale 1.1
- Disabled: opacity 0.4

Left to right:

| # | Control | Tabler icon | Tooltip | Notes |
| --- | --- | --- | --- | --- |
| 1 | Select and move | `IconPointer` | Select & Move | Shortcut V |
| 2 | Pan | `IconHandStop` | Pan | Shortcut H, or hold Space |
| 3 | Rectangle | `IconSquare` | Draw Rectangle | Shortcut R. Default tool. |
| 4 | Circle | `IconCircle` | Draw Circle | Shortcut C |
| 5 | Polygon | `IconPolygon` | Draw Polygon — click points, click start or double-click to close | Shortcut P |
| 6 | Brush | `IconBrush` | Brush — click & hold for sizes | Shortcut B |
| 7 | Divider | | | 1px `#333`, stretch height, 4px horizontal margin |
| 8 | Filters | `IconPalette` | Colorize & Filters | Shown only when the photo pixels can be read. Active while the filter bar is open. |
| 9 | Divider | | | Same as above |
| 10 | Undo | `IconArrowBackUp` | Undo | Disabled when history is empty. Cmd/Ctrl+Z |
| 11 | Redo | `IconArrowForwardUp` | Redo | Disabled when there is nothing to redo. Cmd/Ctrl+Shift+Z |
| 12 | Divider | | | Only while a region is selected |
| 13 | Delete | `IconTrash` | Delete Selected | Icon `#C91A25`. Only while a region is selected. Delete or Backspace also deletes. |
| 14 | Clear | text | Clear | 12px, `#aaa`. Only when at least one region exists. |

Use the real Tabler icons named above. Do not replace them with emoji, text labels, or a different icon set.

### Brush sizes

A click selects the brush. Holding the brush button for **240ms**, or right-clicking it, opens a menu under the button.

Menu:

- Centered under the brush slot, 8px below
- Min width 160px, padding 6px, radius 8px
- Background `#222222ee`, 1px border `#444`, shadow md

| Label | Stroke width | Dot |
| --- | --- | --- |
| Large brush | 40px | 14px |
| Medium brush | 24px | 10px |
| Small brush | 12px | 6px |

The selected size has a solid white dot. The others are at 55% opacity. Choosing a size also selects the brush. Default size is 40px.

## Two stages

Keep the photo and the regions on separate stages.

1. **Photo stage** lives inside the framed box and zooms with the photo. It draws the image and runs Konva filters.
2. **Annotation stage** covers the canvas and does **not** zoom. Region coordinates are recomputed from the zoomed photo bounds, so strokes, handles, and badges stay sharp.

While the pan tool is active, the annotation stage ignores pointer events so the drag reaches the zoom layer.

Cursor on the annotation stage:

- Pan: `grab`
- Select: `default`
- Any draw tool: `crosshair`

## Drawing

Regions are stored in coordinates from 0 to 1 relative to the photo, so they stay put when the window resizes or the view zooms.

| Shape | How to draw | Minimum |
| --- | --- | --- |
| Rectangle | Drag on the photo | 12×12 px |
| Circle | Drag a bounding box on the photo | 12×12 px |
| Polygon | Click points. Close by clicking the first point, double-clicking, or pressing Enter. Escape cancels the draft. | 3 points |
| Brush | Drag a freehand stroke | at least 2 points |

While a rectangle or circle is being dragged, the preview is a dashed white stroke (`dash: [6, 4]`). A polygon draft is also dashed, with a dot on each point. The first point turns green (`#1AC455`) once the polygon can be closed. Closing requires the click to land within 14px of the first point.

New regions are numbered from 1. Deleting a region renumbers the rest so the numbers stay contiguous. Each region gets the next unused color from this list, cycling after the last color:

`#FF1E8A`, `#1ED760`, `#00C2FF`, `#FFB800`, `#9B51E0`, `#FF5733`, `#00E5A0`, `#FF66C4`

A click on empty canvas clears the selection. Drawing is ignored when the pointer starts outside the photo.

### Shape appearance

- Rectangle, circle, and polygon: white stroke, width 2px (2.5px when selected). Fill is white at 2% opacity, or 8% when selected. Rectangle corners are 8px. Shadow is black at 45% opacity, blur 6.
- Brush: the region color at 45% opacity, or 65% when selected. Round caps and joins. Shadow black at 35% opacity, blur 4, or 8 when selected. Hit stroke is at least 16px.
- Number badge: 13px radius circle filled with the region color, 2px white stroke, shadow blur 6, offset Y 2. Bold 13px white number, Montserrat. On a rectangle the badge sits on the top-left corner. On a circle it sits on the upper-left of the ellipse (`cx - rx/√2`, `cy - ry/√2`). On a polygon or brush it sits on the first point.
- Selected rectangle or circle shows a Konva transformer: no rotation, no flip, white 9px square handles with 3px corner radius and a `#161616` stroke, 1.5px white border. The shape cannot be resized below 12px or dragged outside the photo.
- Selected polygon shows a draggable handle on each vertex (5.5px radius) and a smaller handle on each edge midpoint (4.5px radius, fill white at 72% opacity). Clicking a midpoint inserts a point. Dragging a midpoint also inserts a point and moves it.

Escape cancels an unfinished polygon and clears the selection.

## Zoom and pan

Zoom is from 100% to 600%. The photo scales. The region overlay does not scale with it.

`react-zoom-pan-pinch` settings:

- `minScale` 1, `maxScale` 6, `initialScale` 1
- `limitToBounds` false
- double-click zoom disabled
- wheel step 0.05, pinch step 2
- panning enabled only for the pan tool or while Space is held

The wrapper and content must be forced to `width: 100% !important; height: 100% !important`. If they shrink to the photo, the framed image is clipped and the canvas looks empty.

The annotation overlay covers the zoom layer and has `pointer-events: none` on the overlay shell. The stage inside it receives pointer events unless the pan tool is active.

Wheel zoom on the overlay aims at the cursor:

- sensitivity `0.008` when `ctrlKey` is set (trackpad pinch), otherwise `0.0018`
- clamp `deltaY` to ±120
- `nextScale = clamp(scale * exp(-deltaY * sensitivity), 1, 6)`
- keep the point under the cursor fixed

Zoom controls sit 8px from the bottom-right of the canvas, in the same overlay pill as the toolbar. Padding 4px 8px. Buttons are 20×20. Order: minus (`IconMinus`, 16px), percent, plus (`IconPlus`, 16px). The percent label is at least 42px wide, 12px, weight 600. Clicking it resets to 100%. Minus is disabled at 100%. Plus is disabled at 600%. Tooltips: Zoom out, Reset zoom, Zoom in.

Report `{ scale, positionX, positionY }` whenever the transform changes. The annotation stage uses that transform to place regions.

## Region notes

When a region is selected, a note field appears 10px below the shape. If that would fall off the canvas, the field flips above the shape. It stays at least 8px inside the canvas edges.

- Width is 280px, or narrower if the canvas is small, but not below 180px.
- Background `#222`, 1.5px border in the region color, radius 8px, shadow md.
- Padding 4px 8px, gap 8px.
- Left side is the region number in a 22px circle filled with the region color.
- Input height 28px, font 0.85rem, placeholder `#aaa`: `Describe edit for this area...`
- Right side is a muted × (`IconX`, 14px), tooltip Remove.
- The field focuses when the selection changes.
- Enter saves the note and leaves the field. Escape closes the field. The × button deletes the region.
- Typing updates the note immediately. The undo step is recorded when the field loses focus or Enter is pressed, and only if the text changed.

A region that is not selected, and that already has a note, shows that note as a small pill 10px below the shape. The pill is at most 240px wide, truncates with an ellipsis, and selects the region when clicked. Pill style: overlay background, 1px border `#444`, radius 8px, shadow sm, padding 4px 12px, font 0.75rem. Hover background `#242424`.

## Region chips

When any region exists, the dock shows one chip per region, above the prompt. Chips wrap, gap 8px.

- Max width 260px, pill radius, padding 3px 6px 3px 4px
- Unselected: background `#161616`, 1px border `#444`
- Selected: background `#2e1e5161`, 1px border in the region color
- Number badge 20px, filled with the region color
- Label is the note, or `Region N` in italic `#aaa` when the note is empty. The label truncates at 180px, font 0.75rem.
- The × on the chip deletes that region. Tooltip: Remove annotation.

## Filters

The palette button opens a bar between the canvas and the dock. The bar uses background `#161616`, top border `#222`, padding 36px 16px 12px, column, centered, gap 8px.

One slider edits the active channel. The slider row is at most 420px wide. The value is shown to the right of the slider in a 44px tabular readout, 0.85rem, weight 600.

| Channel | Range | Display |
| --- | --- | --- |
| Brightness | -100 to 100 | `+12` or `-4` |
| Contrast | -100 to 100 | same |
| Saturation | -100 to 100 | same |
| Hue | -180 to 180 | `+30°` |
| Temperature | -100 to 100 | same |
| Blur | 0 to 40 | `8px` |

Below the slider: a segmented control of the six channels, then Vibrant, Grayscale, and Sepia chips.

- Segmented control: background `#111`, 1px border `#333`, pill, padding 2px. Active segment uses `#2e1e5161` and white text.
- Preset chips: outline, background `#161616`, border `#444`. Selected chip uses `#2e1e5161` and border `#07c`.

Vibrant sets contrast to 15 and saturation to 40 and clears the other adjustments. Grayscale and Sepia turn each other off. Reset appears when any adjustment is active and returns every value to 0, with grayscale and sepia off.

Filter math on the photo stage:

- Brightness: Konva Brighten with `brightness / 100`
- Contrast: Konva Contrast with the raw −100..100 value
- Saturation or hue: Konva HSL, `saturation / 50`, luminance 0
- Temperature: add `temperature * 0.6` to red and subtract the same from blue
- Blur: Konva Blur with `blurRadius` in pixels
- Grayscale / Sepia: the matching Konva filters

Cache the photo bitmap while filters are active. Slider moves rerun filters once per animation frame. Filters are a local preview. They are not part of the edit request.

If the photo cannot be read by the canvas, hide the palette button and the filter bar.

## Prompt composer

Under the chips is a composer that matches this chrome:

- Full dock width, background `#161616`, 1px border `#444`, radius 16px, shadow sm
- Padding 16px 20px, column, gap 4px
- Clicking the shell focuses the textarea
- Placeholder: `Describe your edits`, color `#aaa`, font 0.95rem, line-height 1.5
- Enter submits. Shift+Enter inserts a line.
- Submit stays disabled while the overall prompt is empty.

Bottom toolbar of the composer, left to right:

| Control | Look |
| --- | --- |
| Attach | 32px transparent button, `IconPlus` 18px. This demo does not attach extra photos. |
| Resolution | Outline pill, `IconResize` 16px, label `1K` or `2K`, chevron. Default `1K`. |
| Save | Outline pill, `IconVersions` 16px, label `Save New` or `Replace Existing`, chevron. Default `Save New`. |
| Submit | 38px filled circle, background `#07c`, white `IconArrowUp` 20px. Disabled opacity 0.45. |

Option pills: padding 6px 10px, radius pill, 1px border `#444`, font 0.85rem, gap 6px, chevron `#aaa`.

This demo does not call an image model. Submit shows the request JSON under the composer.

```json
{
  "image": "demo.jpg",
  "prompt": "overall edit note",
  "resolution": "1K",
  "save": "new",
  "regions": [
    {
      "number": 1,
      "prompt": "note for this region",
      "geometry": { "type": "rect", "x": 0.1, "y": 0.2, "width": 0.3, "height": 0.25 }
    }
  ]
}
```

Geometry is one of:

- rectangle: `type`, `x`, `y`, `width`, `height`
- circle: `type`, `cx`, `cy`, `rx`, `ry`
- polygon: `type`, `points` as `{x, y}` pairs
- brush: `type`, `points`, and `strokeWidth` relative to the photo width

## Undo

History keeps the last 50 steps.

Creating, deleting, clearing, finishing a move or resize, and committing a note change each add one undo step. A drag updates the shape on the canvas immediately, and the undo step is saved when the drag ends. Live drag updates must not push history on every pointer move.

Undo drops an open gesture. If the selected region is gone after undo, clear the selection.

## Keyboard

Shortcuts are ignored while the focus is in a text field.

| Key | Action |
| --- | --- |
| V | Select |
| H | Pan |
| Space, held | Pan until released |
| R | Rectangle |
| C | Circle |
| P | Polygon |
| B | Brush |
| Enter | Close the polygon |
| Escape | Cancel the polygon draft, or clear the selection |
| Delete or Backspace | Delete the selected region |
| Cmd/Ctrl+Z | Undo |
| Cmd/Ctrl+Shift+Z | Redo |

## Acceptance checklist

A rebuild is not done until all of these are true:

1. The castle photo is visible, framed, and centered under the toolbar.
2. The toolbar is a floating dark pill with the Tabler icons and tooltips in the order above.
3. Rectangle is selected on first load.
4. Drawing a rectangle creates a numbered badge and opens the region note field.
5. The note field border matches the region color.
6. A second region gets the next unused color.
7. Chips appear in the dock. Unselected chips have a gray border. The selected chip uses the region color border.
8. Filters opens a bar with one slider, channel segments, and Vibrant / Grayscale / Sepia.
9. Zoom controls sit at the bottom-right of the canvas and read 100% at rest.
10. The composer has the attach button, 1K, Save New, and a blue up-arrow submit.
11. Submit shows JSON with normalized geometry.
12. Undo removes the last created region.

## Demo photo

`public/demo.jpg` is a 1280×799 castle photo from Pixabay (`tama66-castle`). Keep that file. Do not swap in a placeholder or a generated image.
