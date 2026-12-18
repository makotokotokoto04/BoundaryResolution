# Boundary Image — Stage 1

## Requirements
- A desktop browser (Chrome, Edge, Firefox, or Safari)
- No build tools or external libraries are required

## Run
1. Extract this folder.
2. Keep the folder structure unchanged.
3. Open `index.html` in a browser.

If your browser blocks local image loading, run a local static server from this folder:
- VS Code: install/use the Live Server extension, then choose "Open with Live Server".
- Or use Python: `python -m http.server 8000`
  Then open `http://localhost:8000`.

## Stage 1 acceptance checks
- The test image appears.
- The whole image is visible; no part is cropped.
- The image proportions are not distorted.
- Resizing the browser keeps the image centered and correctly scaled.
- The browser console has no errors.

The image in `assets/source-image.png` is a temporary test image and can be replaced later.
