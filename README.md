# Image Annotator

A React demo of a photo editor for numbered region edits.

Draw a rectangle, circle, polygon, or brush stroke on the demo photo. Each mark gets a number and a short note. The floating toolbar, region notes, filter bar, and prompt dock follow [SPEC.md](SPEC.md).

**Submit** shows the JSON an image model would receive: the overall note, plus each numbered region and its shape. This page does not call a model.

Filters are a local preview. They are not part of that request.

The only picture is a castle photo from [Pixabay](https://pixabay.com/service/license-summary/) (`tama66-castle`).

## Run

```bash
npm install
npm run dev
```

## Rebuild

If you are rebuilding this editor, start with [SPEC.md](SPEC.md) and the screenshots in `reference/`. The spec lists the toolbar order, icon names, sizes, colors, tooltips, brush menu, drawing rules, zoom limits, note placement, chips, filters, composer chrome, and the request format.

A rebuild that uses a text toolbar, native zoom, or a different icon set does not match this demo.
