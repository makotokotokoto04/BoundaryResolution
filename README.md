# 境界解像 (Boundary Resolution)

An interactive artwork exploring the relationship between boundaries, perception, and image resolution.

## Overview

境界解像 is an interactive artwork in which drawing a line across an image divides it into separate polygonal regions. Each region is rendered with a different pixel resolution according to its area.

As more boundaries are added, the image gradually reveals details through changes in resolution. The work explores how dividing an image can influence the way we perceive and recognize visual information.

## Interaction

- Draw a stroke across the image to create a boundary.
- The stroke is approximated as a straight line and extended to the image edges.
- The image is divided into polygonal regions, each rendered at a resolution determined by its area.

## Technologies

- HTML
- CSS
- JavaScript
- HTML Canvas API

## Implementation

The application uses Total Least Squares (TLS) to estimate a straight line from the input stroke. Convex polygon clipping is then used to divide existing regions.

Each region is rendered using area-dependent pixelation, subtle refraction, and blur effects. Canvas is used for the image processing and rendering.

## Project Structure

```text
boundary-image/
├── index.html
├── style.css
├── js/
│   └── main.js
├── assets/
│   └── source-image.jpg
├── README.md
└── .gitignore
```

## Running Locally

Open the project using a local development server, then access it through a web browser.

## Credits

Source image: [Add the image source and license information here.]

## License

No license has been specified yet.
