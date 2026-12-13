# Image Annotator

A small React demo for marking up a photo before an image edit.

Draw a rectangle, circle, polygon, or brush stroke. Each mark gets a number and a short note about what should change there. Scroll to zoom. Hold Space (or choose Pan) to move around the photo. Undo and redo cover the marks and their notes.

**Preview request** builds the JSON you would send to an image model: the overall note, plus each numbered region and its shape. This page does not call a model.

Filters (brightness, contrast, saturation, hue, temperature, blur, grayscale, sepia) are a local preview on the photo.

The only picture in the demo is a castle photo from [Pixabay](https://pixabay.com/service/license-summary/) (`tama66-castle`).

## Run

```bash
npm install
npm run dev
```

## Shortcuts

| Key | Action |
| --- | --- |
| V | Select and move |
| H | Pan |
| Space (hold) | Pan |
| R | Rectangle |
| C | Circle |
| P | Polygon |
| B | Brush |
| Enter | Close the polygon |
| Esc | Cancel the polygon or deselect |
| Delete / Backspace | Delete the selected region |
| Cmd/Ctrl+Z | Undo |
| Cmd/Ctrl+Shift+Z | Redo |

Polygon: click each corner, then click the first point, double-click, or press Enter. On a selected polygon, drag a corner to move it, or click an edge midpoint to add a point.

Regions are stored in 0..1 coordinates relative to the photo, so they stay put when the window resizes or you zoom.
