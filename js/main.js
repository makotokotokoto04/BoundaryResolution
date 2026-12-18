const canvas = document.getElementById("artwork");
const ctx = canvas.getContext("2d");
const status = document.getElementById("status");

// Disable browser context menus.
document.addEventListener("contextmenu", (event) => {
  event.preventDefault();
});

// Disable text selection.
document.addEventListener("selectstart", (event) => {
  event.preventDefault();
});

// Disable drag operations.
document.addEventListener("dragstart", (event) => {
  event.preventDefault();
});

// Disable browser zoom using Ctrl + mouse wheel.
window.addEventListener("wheel", (event) => {
  if (event.ctrlKey) {
    event.preventDefault();
  }
}, { passive: false });

// Disable browser zoom keyboard shortcuts.
window.addEventListener("keydown", (event) => {
  if (
    (event.ctrlKey || event.metaKey) &&
    ["+", "-", "=", "0"].includes(event.key)
  ) {
    event.preventDefault();
  }
});

// Hide the status display without changing the artwork behavior.
if (status !== null) {
  status.style.display = "none";
}

const sourceImage = new Image();
sourceImage.src = "assets/source-image.jpg";

// Input validation settings.
const MIN_STROKE_LENGTH_RATIO = 0.08;
const MAX_RMS_ERROR_RATIO = 0.015;
const MIN_POINT_DISTANCE_SQUARED = 0.25;

// Pixelation settings.
const PIXEL_COUNT_RATIO = 0.000005;

// Controls how quickly resolution increases as regions become smaller.
const PIXEL_SIZE_AREA_EXPONENT = 0.35;

// Refraction settings.
const REFRACTION_SCALE_MIN = 1.025;
const REFRACTION_SCALE_MAX = 1.055;
const REFRACTION_ROTATION_MAX = 0.012;
const REFRACTION_SHEAR_MAX = 0.008;

// Gaussian blur settings.
// Larger polygons receive stronger blur.
const MIN_REGION_BLUR_RADIUS = 0.02;
const MAX_REGION_BLUR_RADIUS = 0.10;

// Preserve a small amount of the original sharp pixel structure.
const SHARP_PIXEL_OVERLAY_ALPHA = 0.75;

// Shared gloss is disabled.
const SHARED_GLOSS_ALPHA = 0;
const SHARED_REFLECTION_ALPHA = 0;

// Surface reflection settings.
// Specular line reflections are disabled.
const SURFACE_REFLECTION_ALPHA = 0;

// Global surface lighting settings.
const SURFACE_LIGHT_ALPHA = 0.055;
const SURFACE_SHADOW_ALPHA = 0.045;

// Shared light direction.
// The light source is positioned above and to the left.
const SURFACE_LIGHT_X = -0.65;
const SURFACE_LIGHT_Y = -0.76;

// Bevel settings.
const BEVEL_LIGHT_X = -0.6;
const BEVEL_LIGHT_Y = -0.8;
const BEVEL_HIGHLIGHT_ALPHA = 0.07;
const BEVEL_SHADOW_ALPHA = 0.025;
const BEVEL_LINE_WIDTH = 0.65;
const BEVEL_OFFSET = 0.35;

// Adaptive bevel settings.
const BEVEL_MIN_LENGTH_FACTOR = 0.35;
const BEVEL_LENGTH_REFERENCE = 0.25;

// Hidden reset gesture settings.
const RESET_TAP_COUNT = 3;
const RESET_TAP_WINDOW_MS = 5000;
const RESET_MAX_TAP_DURATION_MS = 500;
const RESET_MAX_TAP_MOVEMENT = 12;

// Polygon splitting settings.
const GEOMETRY_EPSILON = 1e-7;

let imageBounds = null;
let basePixelData = null;
let regionPixelCanvases = [];

let activePointerId = null;
let activePoints = [];

let pointerStartInfo = null;
let resetTapTimes = [];

let regions = [];
let boundarySegments = [];


// Load the source image.
sourceImage.addEventListener("load", () => {
  const fullImagePolygon = [
    { x: 0, y: 0 },
    { x: sourceImage.naturalWidth, y: 0 },
    { x: sourceImage.naturalWidth, y: sourceImage.naturalHeight },
    { x: 0, y: sourceImage.naturalHeight }
  ];

  // Keep the original whole-image pixelation as a background layer.
  // The background is not refracted.
  basePixelData = createRegionPixelCanvas(fullImagePolygon);

  initializeRegions();
  updateRegionPixelCanvases();
  resizeCanvas();

  status.textContent = "Image loaded. Ready for input.";
});

sourceImage.addEventListener("error", () => {
  status.textContent = "Failed to load the source image.";
  console.error("Failed to load:", sourceImage.src);
});


// Initialize the image as one rectangular region.
function initializeRegions() {
  const width = sourceImage.naturalWidth;
  const height = sourceImage.naturalHeight;

  regions = [[
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height }
  ]];

  boundarySegments = [];
}


// Return true when a point lies on a polygon edge.
function isPointOnSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return getDistance(point, start) <= GEOMETRY_EPSILON;
  }

  const cross =
    dx * (point.y - start.y) -
    dy * (point.x - start.x);

  const tolerance =
    GEOMETRY_EPSILON * Math.max(1, Math.sqrt(lengthSquared));

  if (Math.abs(cross) > tolerance) {
    return false;
  }

  const dot =
    (point.x - start.x) * dx +
    (point.y - start.y) * dy;

  return (
    dot >= -GEOMETRY_EPSILON &&
    dot <= lengthSquared + GEOMETRY_EPSILON
  );
}


// Test whether a point is strictly inside a polygon.
// Points exactly on polygon edges are excluded.
function isPointInsidePolygon(point, polygon) {
  let inside = false;

  for (
    let i = 0, j = polygon.length - 1;
    i < polygon.length;
    j = i++
  ) {
    const current = polygon[i];
    const previous = polygon[j];

    if (isPointOnSegment(point, previous, current)) {
      return false;
    }

    const crossesHorizontalRay =
      (current.y > point.y) !== (previous.y > point.y);

    if (crossesHorizontalRay) {
      const intersectionX =
        previous.x +
        ((point.y - current.y) *
          (previous.x - current.x)) /
          (previous.y - current.y);

      if (point.x < intersectionX) {
        inside = !inside;
      }
    }
  }

  return inside;
}


// Calculate the area of a polygon using the shoelace formula.
function getPolygonArea(polygon) {
  let area = 0;

  for (let i = 0; i < polygon.length; i++) {
    const current = polygon[i];
    const next = polygon[(i + 1) % polygon.length];

    area +=
      current.x * next.y -
      next.x * current.y;
  }

  return Math.abs(area) / 2;
}


// Calculate the Gaussian blur radius according to polygon area.
// The square-root relationship prevents blur from increasing too quickly.
function getRegionBlurRadius(polygon) {
  const polygonArea = getPolygonArea(polygon);

  const imageArea =
    sourceImage.naturalWidth *
    sourceImage.naturalHeight;

  if (imageArea <= 0 || polygonArea <= 0) {
    return MIN_REGION_BLUR_RADIUS;
  }

  const areaRatio = Math.max(
    0,
    Math.min(1, polygonArea / imageArea)
  );

  const areaFactor = Math.sqrt(areaRatio);

  return (
    MIN_REGION_BLUR_RADIUS +
    (MAX_REGION_BLUR_RADIUS - MIN_REGION_BLUR_RADIUS) *
      areaFactor
  );
}


// Generate stable transformation parameters from a polygon.
function getPolygonRefraction(polygon) {
  let centerX = 0;
  let centerY = 0;

  for (const point of polygon) {
    centerX += point.x;
    centerY += point.y;
  }

  centerX /= polygon.length;
  centerY /= polygon.length;

  function hash(value) {
    const result = Math.sin(value) * 43758.5453123;
    return result - Math.floor(result);
  }

  const seed = centerX * 12.9898 + centerY * 78.233;

  const scaleVariation = hash(seed + 1.0);
  const rotationVariation = hash(seed + 2.0);
  const shearVariation = hash(seed + 3.0);

  const scale =
    REFRACTION_SCALE_MIN +
    scaleVariation *
      (REFRACTION_SCALE_MAX - REFRACTION_SCALE_MIN);

  const rotation =
    (rotationVariation * 2 - 1) *
    REFRACTION_ROTATION_MAX;

  const shear =
    (shearVariation * 2 - 1) *
    REFRACTION_SHEAR_MAX;

  return {
    scale,
    rotation,
    shear
  };
}


// Analyze the average color characteristics of a pixelated canvas.
function analyzeSurfaceColor(pixelCanvas) {
  const pixelContext = pixelCanvas.getContext("2d");

  if (pixelContext === null) {
    return {
      luminance: 0.5,
      saturation: 0,
      warmth: 0
    };
  }

  try {
    const imageData = pixelContext.getImageData(
      0,
      0,
      pixelCanvas.width,
      pixelCanvas.height
    );

    const data = imageData.data;

    let luminanceSum = 0;
    let saturationSum = 0;
    let warmthSum = 0;
    let pixelCount = 0;

    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] / 255;

      if (alpha <= 0) {
        continue;
      }

      const red = data[i] / 255;
      const green = data[i + 1] / 255;
      const blue = data[i + 2] / 255;

      const luminance =
        0.2126 * red +
        0.7152 * green +
        0.0722 * blue;

      const maximum = Math.max(red, green, blue);
      const minimum = Math.min(red, green, blue);

      const saturation =
        maximum === 0
          ? 0
          : (maximum - minimum) / maximum;

      const warmth = Math.max(0, red - blue);

      luminanceSum += luminance;
      saturationSum += saturation;
      warmthSum += warmth;
      pixelCount++;
    }

    if (pixelCount === 0) {
      return {
        luminance: 0.5,
        saturation: 0,
        warmth: 0
      };
    }

    return {
      luminance: luminanceSum / pixelCount,
      saturation: saturationSum / pixelCount,
      warmth: warmthSum / pixelCount
    };
  } catch (error) {
    console.warn("Unable to analyze surface color:", error);

    return {
      luminance: 0.5,
      saturation: 0,
      warmth: 0
    };
  }
}


// Create a pixelated canvas for one polygon.
function createRegionPixelCanvas(polygon, applyRefraction = false) {
  const imageWidth = sourceImage.naturalWidth;
  const imageHeight = sourceImage.naturalHeight;

  const area = getPolygonArea(polygon);

  if (area <= 0) {
    return null;
  }

  const targetPixelCount =
    imageWidth * imageHeight * PIXEL_COUNT_RATIO;

  const basePixelSize = Math.sqrt(
    (imageWidth * imageHeight) / targetPixelCount
  );

  const areaRatio = Math.max(
    0,
    Math.min(1, area / (imageWidth * imageHeight))
  );

  const pixelSize = Math.max(
    1,
    basePixelSize *
      Math.pow(areaRatio, PIXEL_SIZE_AREA_EXPONENT)
  );

  // Calculate the polygon's bounding box.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const point of polygon) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }

  minX = Math.max(0, minX);
  maxX = Math.min(imageWidth, maxX);
  minY = Math.max(0, minY);
  maxY = Math.min(imageHeight, maxY);

  const boundsWidth = maxX - minX;
  const boundsHeight = maxY - minY;

  if (boundsWidth <= 0 || boundsHeight <= 0) {
    return null;
  }

  // Create a low-resolution canvas.
  const pixelCanvas = document.createElement("canvas");

  pixelCanvas.width = Math.max(
    1,
    Math.ceil(boundsWidth / pixelSize)
  );

  pixelCanvas.height = Math.max(
    1,
    Math.ceil(boundsHeight / pixelSize)
  );

  const pixelContext = pixelCanvas.getContext("2d");

  if (pixelContext === null) {
    return null;
  }

  pixelContext.imageSmoothingEnabled = true;

  if (applyRefraction) {
    const refraction = getPolygonRefraction(polygon);

    const centerX = pixelCanvas.width / 2;
    const centerY = pixelCanvas.height / 2;

    pixelContext.translate(centerX, centerY);
    pixelContext.rotate(refraction.rotation);

    pixelContext.transform(
      1,
      refraction.shear,
      -refraction.shear * 0.5,
      1,
      0,
      0
    );

    pixelContext.scale(
      refraction.scale,
      refraction.scale
    );

    pixelContext.drawImage(
      sourceImage,
      minX,
      minY,
      boundsWidth,
      boundsHeight,
      -centerX,
      -centerY,
      pixelCanvas.width,
      pixelCanvas.height
    );

    pixelContext.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    // The original whole-image underlay remains unchanged.
    pixelContext.drawImage(
      sourceImage,
      minX,
      minY,
      boundsWidth,
      boundsHeight,
      0,
      0,
      pixelCanvas.width,
      pixelCanvas.height
    );
  }

  // Analyze the actual pixelated image used by this region.
  const surfaceStats = analyzeSurfaceColor(pixelCanvas);

  return {
    canvas: pixelCanvas,
    x: minX,
    y: minY,
    width: boundsWidth,
    height: boundsHeight,
    surfaceStats
  };
}


// Generate pixelated and refracted canvases for all current regions.
function updateRegionPixelCanvases() {
  regionPixelCanvases = regions.map(polygon => {
    return createRegionPixelCanvas(polygon, true);
  });

  console.log(
    "Region pixelation and refraction updated:",
    {
      regionCount: regions.length,
      regions: regionPixelCanvases.map((region, index) => ({
        regionIndex: index,
        pixelWidth: region?.canvas.width ?? 0,
        pixelHeight: region?.canvas.height ?? 0,
        allocatedCanvasPixels: region
          ? region.canvas.width * region.canvas.height
          : 0,
        refraction: getPolygonRefraction(regions[index]),
        blurRadius: getRegionBlurRadius(regions[index]),
        surfaceStats: region?.surfaceStats ?? null
      }))
    }
  );
}


// Resize the canvas to match the display area.
function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;

  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  calculateImageBounds();
  render();
}


// Calculate the image position while preserving its aspect ratio.
function calculateImageBounds() {
  const canvasWidth = canvas.clientWidth;
  const canvasHeight = canvas.clientHeight;

  const imageWidth = sourceImage.naturalWidth;
  const imageHeight = sourceImage.naturalHeight;

  if (imageWidth === 0 || imageHeight === 0) {
    imageBounds = null;
    return;
  }

  const scale = Math.min(
    canvasWidth / imageWidth,
    canvasHeight / imageHeight
  );

  const displayWidth = imageWidth * scale;
  const displayHeight = imageHeight * scale;

  imageBounds = {
    x: (canvasWidth - displayWidth) / 2,
    y: (canvasHeight - displayHeight) / 2,
    width: displayWidth,
    height: displayHeight
  };
}


// Convert pointer coordinates into original image coordinates.
function getUnclampedImagePoint(event) {
  if (imageBounds === null) {
    return null;
  }

  const rect = canvas.getBoundingClientRect();

  const canvasX = event.clientX - rect.left;
  const canvasY = event.clientY - rect.top;

  return {
    x:
      ((canvasX - imageBounds.x) / imageBounds.width) *
      sourceImage.naturalWidth,

    y:
      ((canvasY - imageBounds.y) / imageBounds.height) *
      sourceImage.naturalHeight
  };
}


// Check whether a point is inside the source image.
function isInsideImage(point) {
  return (
    point.x >= 0 &&
    point.x <= sourceImage.naturalWidth &&
    point.y >= 0 &&
    point.y <= sourceImage.naturalHeight
  );
}


// Register a valid tap for the hidden reset gesture.
function registerResetTap() {
  const currentTime = Date.now();

  if (
    resetTapTimes.length > 0 &&
    currentTime - resetTapTimes[0] > RESET_TAP_WINDOW_MS
  ) {
    resetTapTimes = [];
  }

  resetTapTimes.push(currentTime);

  console.log("Hidden reset tap registered:", {
    tapCount: resetTapTimes.length,
    requiredTapCount: RESET_TAP_COUNT
  });

  if (resetTapTimes.length >= RESET_TAP_COUNT) {
    resetTapTimes = [];

    initializeRegions();
    updateRegionPixelCanvases();

    status.textContent = "Image reset. Ready for input.";

    console.log("Hidden reset gesture recognized.", {
      regionCount: regions.length,
      boundaryCount: boundarySegments.length
    });

    render();
  }
}


// Find the first intersection between a movement segment and the image boundary.
function getExitIntersection(start, end) {
  const maxX = sourceImage.naturalWidth;
  const maxY = sourceImage.naturalHeight;

  const dx = end.x - start.x;
  const dy = end.y - start.y;

  let t = 1;

  if (end.x < 0 && dx < 0) {
    t = Math.min(t, (0 - start.x) / dx);
  } else if (end.x > maxX && dx > 0) {
    t = Math.min(t, (maxX - start.x) / dx);
  }

  if (end.y < 0 && dy < 0) {
    t = Math.min(t, (0 - start.y) / dy);
  } else if (end.y > maxY && dy > 0) {
    t = Math.min(t, (maxY - start.y) / dy);
  }

  return {
    x: start.x + dx * t,
    y: start.y + dy * t
  };
}


// Calculate the distance between two points.
function getDistance(pointA, pointB) {
  const dx = pointB.x - pointA.x;
  const dy = pointB.y - pointA.y;

  return Math.sqrt(dx * dx + dy * dy);
}


// Calculate the shortest distance from a point to a line segment.
function getDistanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return getDistance(point, start);
  }

  const projection = Math.max(
    0,
    Math.min(
      1,
      ((point.x - start.x) * dx +
        (point.y - start.y) * dy) /
        lengthSquared
    )
  );

  const closestPoint = {
    x: start.x + projection * dx,
    y: start.y + projection * dy
  };

  return getDistance(point, closestPoint);
}


// Estimate a straight line using Total Least Squares.
function estimateLineTLS(points) {
  if (points.length < 2) {
    return null;
  }

  let meanX = 0;
  let meanY = 0;

  for (const point of points) {
    meanX += point.x;
    meanY += point.y;
  }

  meanX /= points.length;
  meanY /= points.length;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;

  for (const point of points) {
    const dx = point.x - meanX;
    const dy = point.y - meanY;

    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  const angle = 0.5 * Math.atan2(
    2 * sxy,
    sxx - syy
  );

  const direction = {
    x: Math.cos(angle),
    y: Math.sin(angle)
  };

  const normal = {
    x: -direction.y,
    y: direction.x
  };

  let squaredErrorSum = 0;

  for (const point of points) {
    const dx = point.x - meanX;
    const dy = point.y - meanY;

    const perpendicularDistance =
      dx * normal.x + dy * normal.y;

    squaredErrorSum +=
      perpendicularDistance * perpendicularDistance;
  }

  const rmsError = Math.sqrt(
    squaredErrorSum / points.length
  );

  return {
    point: { x: meanX, y: meanY },
    direction,
    rmsError
  };
}


// Find intersections between an infinite line and the image rectangle.
function getLineRectangleIntersections(line) {
  const width = sourceImage.naturalWidth;
  const height = sourceImage.naturalHeight;

  const px = line.point.x;
  const py = line.point.y;

  const dx = line.direction.x;
  const dy = line.direction.y;

  const epsilon = 1e-9;
  const tolerance = 1e-7;

  const intersections = [];

  function addIntersection(x, y) {
    if (
      x < -tolerance ||
      x > width + tolerance ||
      y < -tolerance ||
      y > height + tolerance
    ) {
      return;
    }

    const point = {
      x: Math.max(0, Math.min(width, x)),
      y: Math.max(0, Math.min(height, y))
    };

    const duplicate = intersections.some(
      existing => getDistance(existing, point) < 1e-6
    );

    if (!duplicate) {
      intersections.push(point);
    }
  }

  if (Math.abs(dx) > epsilon) {
    let t = (0 - px) / dx;
    addIntersection(0, py + t * dy);

    t = (width - px) / dx;
    addIntersection(width, py + t * dy);
  }

  if (Math.abs(dy) > epsilon) {
    let t = (0 - py) / dy;
    addIntersection(px + t * dx, 0);

    t = (height - py) / dy;
    addIntersection(px + t * dx, height);
  }

  if (intersections.length < 2) {
    return null;
  }

  let first = intersections[0];
  let second = intersections[1];
  let maxDistance = getDistance(first, second);

  for (let i = 0; i < intersections.length; i++) {
    for (let j = i + 1; j < intersections.length; j++) {
      const distance = getDistance(
        intersections[i],
        intersections[j]
      );

      if (distance > maxDistance) {
        maxDistance = distance;
        first = intersections[i];
        second = intersections[j];
      }
    }
  }

  return [first, second];
}


// Validate the input and estimate the final boundary line.
function processInput(points) {
  if (points.length < 2) {
    return {
      accepted: false,
      reason: "Not enough input points."
    };
  }

  const width = sourceImage.naturalWidth;
  const height = sourceImage.naturalHeight;

  const diagonal = Math.sqrt(
    width * width + height * height
  );

  const strokeLength = getDistance(
    points[0],
    points[points.length - 1]
  );

  const minimumLength =
    diagonal * MIN_STROKE_LENGTH_RATIO;

  if (strokeLength < minimumLength) {
    return {
      accepted: false,
      reason: "Input is too short.",
      strokeLength,
      minimumLength
    };
  }

  const line = estimateLineTLS(points);

  if (line === null) {
    return {
      accepted: false,
      reason: "Unable to estimate a line."
    };
  }

  const maximumRmsError =
    diagonal * MAX_RMS_ERROR_RATIO;

  if (line.rmsError > maximumRmsError) {
    return {
      accepted: false,
      reason: "Input is too curved.",
      rmsError: line.rmsError,
      maximumRmsError
    };
  }

  const intersections =
    getLineRectangleIntersections(line);

  if (intersections === null) {
    return {
      accepted: false,
      reason: "The estimated line does not cross the image."
    };
  }

  return {
    accepted: true,
    line: intersections,
    strokeLength,
    rmsError: line.rmsError
  };
}


// Calculate the signed perpendicular distance from a point to a line.
function getSignedDistance(point, line) {
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;

  const lineLength = Math.sqrt(dx * dx + dy * dy);

  if (lineLength === 0) {
    return 0;
  }

  return (
    dx * (point.y - line.start.y) -
    dy * (point.x - line.start.x)
  ) / lineLength;
}


// Remove consecutive duplicate vertices from a polygon.
function removeDuplicateVertices(polygon) {
  const result = [];

  for (const point of polygon) {
    if (
      result.length === 0 ||
      getDistance(result[result.length - 1], point) >
        GEOMETRY_EPSILON
    ) {
      result.push(point);
    }
  }

  if (
    result.length > 1 &&
    getDistance(result[0], result[result.length - 1]) <=
      GEOMETRY_EPSILON
  ) {
    result.pop();
  }

  return result;
}


// Clip a convex polygon against one side of a line.
function clipPolygon(polygon, line, keepPositive) {
  const output = [];

  if (polygon.length < 3) {
    return output;
  }

  function isInside(distance) {
    return keepPositive
      ? distance >= -GEOMETRY_EPSILON
      : distance <= GEOMETRY_EPSILON;
  }

  for (let i = 0; i < polygon.length; i++) {
    const current = polygon[i];
    const previous =
      polygon[(i + polygon.length - 1) % polygon.length];

    const currentDistance =
      getSignedDistance(current, line);

    const previousDistance =
      getSignedDistance(previous, line);

    const currentInside = isInside(currentDistance);
    const previousInside = isInside(previousDistance);

    if (currentInside !== previousInside) {
      const denominator =
        previousDistance - currentDistance;

      if (Math.abs(denominator) > GEOMETRY_EPSILON) {
        const t = previousDistance / denominator;

        output.push({
          x: previous.x + t * (current.x - previous.x),
          y: previous.y + t * (current.y - previous.y)
        });
      }
    }

    if (currentInside) {
      output.push(current);
    }
  }

  return removeDuplicateVertices(output);
}


// Find the segment where a line crosses a convex polygon.
function getPolygonLineSegment(polygon, line) {
  const intersections = [];

  function addUniquePoint(point) {
    const duplicate = intersections.some(
      existing =>
        getDistance(existing, point) <= GEOMETRY_EPSILON
    );

    if (!duplicate) {
      intersections.push(point);
    }
  }

  for (let i = 0; i < polygon.length; i++) {
    const current = polygon[i];
    const next = polygon[(i + 1) % polygon.length];

    const currentDistance =
      getSignedDistance(current, line);

    const nextDistance =
      getSignedDistance(next, line);

    if (Math.abs(currentDistance) <= GEOMETRY_EPSILON) {
      addUniquePoint(current);
    }

    if (
      (currentDistance < -GEOMETRY_EPSILON &&
        nextDistance > GEOMETRY_EPSILON) ||
      (currentDistance > GEOMETRY_EPSILON &&
        nextDistance < -GEOMETRY_EPSILON)
    ) {
      const t =
        currentDistance /
        (currentDistance - nextDistance);

      addUniquePoint({
        x: current.x + t * (next.x - current.x),
        y: current.y + t * (next.y - current.y)
      });
    }
  }

  if (intersections.length < 2) {
    return null;
  }

  let first = intersections[0];
  let second = intersections[1];
  let maxDistance = getDistance(first, second);

  for (let i = 0; i < intersections.length; i++) {
    for (let j = i + 1; j < intersections.length; j++) {
      const distance = getDistance(
        intersections[i],
        intersections[j]
      );

      if (distance > maxDistance) {
        maxDistance = distance;
        first = intersections[i];
        second = intersections[j];
      }
    }
  }

  return [first, second];
}


// Split all existing regions using a new boundary line.
function splitRegions(boundary) {
  const line = {
    start: boundary[0],
    end: boundary[1]
  };

  const newRegions = [];
  const newSegments = [];

  let splitCount = 0;

  for (const polygon of regions) {
    const positivePolygon =
      clipPolygon(polygon, line, true);

    const negativePolygon =
      clipPolygon(polygon, line, false);

    const positiveArea =
      getPolygonArea(positivePolygon);

    const negativeArea =
      getPolygonArea(negativePolygon);

    if (
      positivePolygon.length >= 3 &&
      negativePolygon.length >= 3 &&
      positiveArea > GEOMETRY_EPSILON &&
      negativeArea > GEOMETRY_EPSILON
    ) {
      newRegions.push(positivePolygon);
      newRegions.push(negativePolygon);

      const segment =
        getPolygonLineSegment(polygon, line);

      if (segment !== null) {
        newSegments.push(segment);
      }

      splitCount++;
    } else {
      newRegions.push(polygon);
    }
  }

  if (splitCount > 0) {
    regions = newRegions;
    boundarySegments.push(...newSegments);
  }

  return splitCount;
}


// Convert an image coordinate into a canvas coordinate.
function toCanvasPoint(point) {
  return {
    x:
      imageBounds.x +
      (point.x / sourceImage.naturalWidth) *
        imageBounds.width,

    y:
      imageBounds.y +
      (point.y / sourceImage.naturalHeight) *
        imageBounds.height
  };
}


// Draw an internal boundary segment.
function drawBoundarySegment(segment) {
  const start = toCanvasPoint(segment[0]);
  const end = toCanvasPoint(segment[1]);

  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x, end.y);

  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.stroke();
}


// Draw a subtle bevel along all internal boundaries.
// Shorter segments receive weaker bevels.
function drawBevels() {
  if (boundarySegments.length === 0 || imageBounds === null) {
    return;
  }

  const lightLength = Math.sqrt(
    BEVEL_LIGHT_X * BEVEL_LIGHT_X +
    BEVEL_LIGHT_Y * BEVEL_LIGHT_Y
  );

  const lightX = BEVEL_LIGHT_X / lightLength;
  const lightY = BEVEL_LIGHT_Y / lightLength;

  const imageDiagonal = Math.sqrt(
    sourceImage.naturalWidth * sourceImage.naturalWidth +
    sourceImage.naturalHeight * sourceImage.naturalHeight
  );

  ctx.save();

  ctx.lineCap = "butt";
  ctx.lineJoin = "round";

  for (const segment of boundarySegments) {
    const start = toCanvasPoint(segment[0]);
    const end = toCanvasPoint(segment[1]);

    const dx = end.x - start.x;
    const dy = end.y - start.y;

    const length = Math.sqrt(dx * dx + dy * dy);

    if (length <= 0) {
      continue;
    }

    const imageSegmentLength = getDistance(
      segment[0],
      segment[1]
    );

    const normalizedLength =
      imageSegmentLength / imageDiagonal;

    const lengthFactor = Math.max(
      BEVEL_MIN_LENGTH_FACTOR,
      Math.min(
        1,
        normalizedLength / BEVEL_LENGTH_REFERENCE
      )
    );

    let normalX = -dy / length;
    let normalY = dx / length;

    const lightDot =
      normalX * lightX + normalY * lightY;

    if (lightDot < 0) {
      normalX = -normalX;
      normalY = -normalY;
    }

    const highlightOffsetX =
      normalX * BEVEL_OFFSET * lengthFactor;

    const highlightOffsetY =
      normalY * BEVEL_OFFSET * lengthFactor;

    const lineWidth =
      BEVEL_LINE_WIDTH *
      (0.45 + lengthFactor * 0.55);

    ctx.lineWidth = lineWidth;

    ctx.globalCompositeOperation = "screen";
    ctx.strokeStyle =
      `rgba(255, 255, 255, ${
        BEVEL_HIGHLIGHT_ALPHA * lengthFactor
      })`;

    ctx.beginPath();
    ctx.moveTo(
      start.x + highlightOffsetX,
      start.y + highlightOffsetY
    );

    ctx.lineTo(
      end.x + highlightOffsetX,
      end.y + highlightOffsetY
    );

    ctx.stroke();

    ctx.globalCompositeOperation = "multiply";
    ctx.strokeStyle =
      `rgba(30, 30, 30, ${
        BEVEL_SHADOW_ALPHA * lengthFactor
      })`;

    ctx.beginPath();
    ctx.moveTo(
      start.x - highlightOffsetX,
      start.y - highlightOffsetY
    );

    ctx.lineTo(
      end.x - highlightOffsetX,
      end.y - highlightOffsetY
    );

    ctx.stroke();
  }

  ctx.restore();
}


// Apply one continuous lighting gradient across the entire image.
// The gradient does not restart at individual polygon boundaries.
function drawGlobalSurfaceLighting() {
  if (imageBounds === null) {
    return;
  }

  const lightLength = Math.sqrt(
    SURFACE_LIGHT_X * SURFACE_LIGHT_X +
    SURFACE_LIGHT_Y * SURFACE_LIGHT_Y
  );

  if (lightLength <= 0) {
    return;
  }

  const directionX = SURFACE_LIGHT_X / lightLength;
  const directionY = SURFACE_LIGHT_Y / lightLength;

  // Convert the light direction into canvas coordinates.
  const directionCanvasX =
    directionX *
    imageBounds.width / sourceImage.naturalWidth;

  const directionCanvasY =
    directionY *
    imageBounds.height / sourceImage.naturalHeight;

  const directionCanvasLength = Math.sqrt(
    directionCanvasX * directionCanvasX +
    directionCanvasY * directionCanvasY
  );

  if (directionCanvasLength <= 0) {
    return;
  }

  const unitX =
    directionCanvasX / directionCanvasLength;

  const unitY =
    directionCanvasY / directionCanvasLength;

  // Find the projection range of the four image corners
  // along the shared light direction.
  const corners = [
    {
      x: imageBounds.x,
      y: imageBounds.y
    },
    {
      x: imageBounds.x + imageBounds.width,
      y: imageBounds.y
    },
    {
      x: imageBounds.x + imageBounds.width,
      y: imageBounds.y + imageBounds.height
    },
    {
      x: imageBounds.x,
      y: imageBounds.y + imageBounds.height
    }
  ];

  let minProjection = Infinity;
  let maxProjection = -Infinity;

  for (const corner of corners) {
    const projection =
      corner.x * unitX +
      corner.y * unitY;

    minProjection = Math.min(
      minProjection,
      projection
    );

    maxProjection = Math.max(
      maxProjection,
      projection
    );
  }

  const projectionRange =
    maxProjection - minProjection;

  if (projectionRange <= 0) {
    return;
  }

  // The gradient runs from the shadow side toward the light.
  const gradientStartX =
    unitX * minProjection;

  const gradientStartY =
    unitY * minProjection;

  const gradientEndX =
    unitX * maxProjection;

  const gradientEndY =
    unitY * maxProjection;

  // Shadow side.
  const shadowGradient = ctx.createLinearGradient(
    gradientStartX,
    gradientStartY,
    gradientEndX,
    gradientEndY
  );

  shadowGradient.addColorStop(
    0,
    `rgba(0, 0, 0, ${SURFACE_SHADOW_ALPHA})`
  );

  shadowGradient.addColorStop(
    0.35,
    `rgba(0, 0, 0, ${SURFACE_SHADOW_ALPHA * 0.55})`
  );

  shadowGradient.addColorStop(
    0.68,
    "rgba(0, 0, 0, 0)"
  );

  shadowGradient.addColorStop(
    1,
    "rgba(0, 0, 0, 0)"
  );

  ctx.save();

  ctx.globalCompositeOperation = "luminosity";
  ctx.fillStyle = shadowGradient;

  ctx.fillRect(
    imageBounds.x,
    imageBounds.y,
    imageBounds.width,
    imageBounds.height
  );

  ctx.restore();

  // Highlight side.
  const lightGradient = ctx.createLinearGradient(
    gradientStartX,
    gradientStartY,
    gradientEndX,
    gradientEndY
  );

  lightGradient.addColorStop(
    0,
    "rgba(255, 255, 255, 0)"
  );

  lightGradient.addColorStop(
    0.35,
    "rgba(255, 255, 255, 0)"
  );

  lightGradient.addColorStop(
    0.7,
    `rgba(255, 255, 255, ${SURFACE_LIGHT_ALPHA * 0.45})`
  );

  lightGradient.addColorStop(
    1,
    `rgba(255, 255, 255, ${SURFACE_LIGHT_ALPHA})`
  );

  ctx.save();

  ctx.globalCompositeOperation = "luminosity";
  ctx.fillStyle = lightGradient;

  ctx.fillRect(
    imageBounds.x,
    imageBounds.y,
    imageBounds.width,
    imageBounds.height
  );

  ctx.restore();
}


// Specular reflection is intentionally disabled.
function drawRegionSurfaceReflection(polygon, pixelData) {
  // No reflection stripe is drawn.
}


// Draw the current freehand input.
function drawFreehandInput(points) {
  if (points.length < 2) {
    return;
  }

  ctx.beginPath();

  const start = toCanvasPoint(points[0]);
  ctx.moveTo(start.x, start.y);

  for (let i = 1; i < points.length; i++) {
    const point = toCanvasPoint(points[i]);
    ctx.lineTo(point.x, point.y);
  }

  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
}


// Draw one region using its pixelated and refracted image.
// A soft blurred layer is drawn first, followed by a faint sharp layer.
function drawRegion(polygon, pixelData) {
  if (polygon.length < 3 || pixelData === null) {
    return;
  }

  ctx.save();

  // Create a clipping path for the polygon.
  const firstPoint = toCanvasPoint(polygon[0]);

  ctx.beginPath();
  ctx.moveTo(firstPoint.x, firstPoint.y);

  for (let i = 1; i < polygon.length; i++) {
    const point = toCanvasPoint(polygon[i]);
    ctx.lineTo(point.x, point.y);
  }

  ctx.closePath();
  ctx.clip();

  const displayX =
    imageBounds.x +
    (pixelData.x / sourceImage.naturalWidth) *
      imageBounds.width;

  const displayY =
    imageBounds.y +
    (pixelData.y / sourceImage.naturalHeight) *
      imageBounds.height;

  const displayWidth =
    (pixelData.width / sourceImage.naturalWidth) *
    imageBounds.width;

  const displayHeight =
    (pixelData.height / sourceImage.naturalHeight) *
    imageBounds.height;

  // Calculate the blur radius from the polygon's area.
  const blurRadius = getRegionBlurRadius(polygon);

  // 1. Draw the blurred layer.
  // Image smoothing is enabled to soften the enlarged pixel structure.
  ctx.imageSmoothingEnabled = true;
  ctx.globalAlpha = 1;
  ctx.filter = `blur(${blurRadius}px)`;

  ctx.drawImage(
    pixelData.canvas,
    displayX,
    displayY,
    displayWidth,
    displayHeight
  );

  // 2. Draw the original pixelated layer faintly over the blurred layer.
  // This preserves a small amount of the original pixel structure.
  ctx.filter = "none";
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = SHARP_PIXEL_OVERLAY_ALPHA;

  ctx.drawImage(
    pixelData.canvas,
    displayX,
    displayY,
    displayWidth,
    displayHeight
  );

  ctx.globalAlpha = 1;

  // Specular reflection is disabled.
  drawRegionSurfaceReflection(polygon, pixelData);

  ctx.restore();
}


// Draw the whole-image pixelation as an underlay.
function drawBasePixelatedImage() {
  if (basePixelData === null) {
    return;
  }

  const displayX =
    imageBounds.x +
    (basePixelData.x / sourceImage.naturalWidth) *
      imageBounds.width;

  const displayY =
    imageBounds.y +
    (basePixelData.y / sourceImage.naturalHeight) *
      imageBounds.height;

  const displayWidth =
    (basePixelData.width / sourceImage.naturalWidth) *
    imageBounds.width;

  const displayHeight =
    (basePixelData.height / sourceImage.naturalHeight) *
    imageBounds.height;

  ctx.imageSmoothingEnabled = false;
  ctx.filter = "none";
  ctx.globalAlpha = 1;

  ctx.drawImage(
    basePixelData.canvas,
    displayX,
    displayY,
    displayWidth,
    displayHeight
  );
}


// Redraw the canvas using the underlay, regions, lighting, and bevels.
function render() {
  if (imageBounds === null) {
    return;
  }

  ctx.clearRect(
    0,
    0,
    canvas.clientWidth,
    canvas.clientHeight
  );

  // 1. Draw the initial whole-image pixelation.
  drawBasePixelatedImage();

  // 2. Draw each region with pixelation, refraction, and area-based blur.
  for (let i = 0; i < regions.length; i++) {
    drawRegion(regions[i], regionPixelCanvases[i]);
  }

  // 3. Apply one continuous lighting gradient to the whole image.
  drawGlobalSurfaceLighting();

  // 4. Add subtle bevels along internal boundaries.
  drawBevels();

  // 5. Draw the current freehand input on top.
  drawFreehandInput(activePoints);
}


// Finish pointer input and process the points.
function finishPointerInput(pointerType) {
  if (activePointerId === null) {
    return;
  }

  const points = activePoints;

  activePointerId = null;
  activePoints = [];
  pointerStartInfo = null;

  console.log("Pointer input completed:", {
    pointerType,
    pointCount: points.length,
    start: points[0],
    end: points[points.length - 1]
  });

  const result = processInput(points);

  if (!result.accepted) {
    status.textContent = result.reason;
    console.log("Input rejected:", result.reason);
    render();
    return;
  }

  const splitCount = splitRegions(result.line);

  if (splitCount > 0) {
    updateRegionPixelCanvases();

    status.textContent =
      `Regions: ${regions.length}`;

    console.log("Region splitting completed:", {
      splitCount,
      regionCount: regions.length,
      boundaryCount: boundarySegments.length,
      regions
    });
  } else {
    status.textContent =
      "The line did not split any existing region.";

    console.log("No region was split.");
  }

  render();
}


// Start input.
canvas.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary) {
    return;
  }

  if (event.pointerType === "mouse" && event.button !== 0) {
    return;
  }

  const point = getUnclampedImagePoint(event);

  if (point === null || !isInsideImage(point)) {
    return;
  }

  event.preventDefault();

  activePointerId = event.pointerId;
  activePoints = [point];

  pointerStartInfo = {
    startX: event.clientX,
    startY: event.clientY,
    startTime: Date.now(),
    isTap: true
  };

  canvas.setPointerCapture(event.pointerId);

  render();
});


// Continue input.
canvas.addEventListener("pointermove", (event) => {
  if (event.pointerId !== activePointerId) {
    return;
  }

  event.preventDefault();

  if (pointerStartInfo !== null && pointerStartInfo.isTap) {
    const dx = event.clientX - pointerStartInfo.startX;
    const dy = event.clientY - pointerStartInfo.startY;

    const movement = Math.sqrt(dx * dx + dy * dy);

    if (movement <= RESET_MAX_TAP_MOVEMENT) {
      return;
    }

    pointerStartInfo.isTap = false;
    resetTapTimes = [];
  }

  const point = getUnclampedImagePoint(event);

  if (point === null) {
    return;
  }

  const previousPoint =
    activePoints[activePoints.length - 1];

  if (!isInsideImage(point)) {
    const intersection = getExitIntersection(
      previousPoint,
      point
    );

    activePoints.push(intersection);

    resetTapTimes = [];

    finishPointerInput(event.pointerType);

    return;
  }

  const dx = point.x - previousPoint.x;
  const dy = point.y - previousPoint.y;

  if (
    dx * dx + dy * dy <
    MIN_POINT_DISTANCE_SQUARED
  ) {
    return;
  }

  activePoints.push(point);

  render();
});


// Finish input when the pointer is released.
canvas.addEventListener("pointerup", (event) => {
  if (event.pointerId !== activePointerId) {
    return;
  }

  event.preventDefault();

  const candidate = pointerStartInfo;

  if (candidate !== null) {
    const dx = event.clientX - candidate.startX;
    const dy = event.clientY - candidate.startY;

    const movement = Math.sqrt(dx * dx + dy * dy);
    const duration = Date.now() - candidate.startTime;

    const validTap =
      candidate.isTap &&
      movement <= RESET_MAX_TAP_MOVEMENT &&
      duration <= RESET_MAX_TAP_DURATION_MS;

    if (validTap) {
      activePointerId = null;
      activePoints = [];
      pointerStartInfo = null;

      registerResetTap();

      return;
    }
  }

  resetTapTimes = [];

  const point = getUnclampedImagePoint(event);

  if (point !== null) {
    const previousPoint =
      activePoints[activePoints.length - 1];

    if (isInsideImage(point)) {
      const dx = point.x - previousPoint.x;
      const dy = point.y - previousPoint.y;

      if (
        dx * dx + dy * dy >=
        MIN_POINT_DISTANCE_SQUARED
      ) {
        activePoints.push(point);
      }
    } else {
      activePoints.push(
        getExitIntersection(previousPoint, point)
      );
    }
  }

  finishPointerInput(event.pointerType);
});


// Cancel input if the browser interrupts the operation.
canvas.addEventListener("pointercancel", (event) => {
  if (event.pointerId !== activePointerId) {
    return;
  }

  activePointerId = null;
  activePoints = [];
  pointerStartInfo = null;
  resetTapTimes = [];

  render();
});


// Handle unexpected pointer capture loss.
canvas.addEventListener("lostpointercapture", (event) => {
  if (event.pointerId !== activePointerId) {
    return;
  }

  activePointerId = null;
  activePoints = [];
  pointerStartInfo = null;
  resetTapTimes = [];

  render();
});


// Observe canvas size changes.
const resizeObserver = new ResizeObserver(() => {
  if (sourceImage.complete && sourceImage.naturalWidth > 0) {
    resizeCanvas();
  }
});

resizeObserver.observe(canvas);

window.addEventListener("resize", () => {
  if (sourceImage.complete && sourceImage.naturalWidth > 0) {
    resizeCanvas();
  }
});