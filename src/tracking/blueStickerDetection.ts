export type DetectedColor = 'Blau';

type MarkerBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

export type DetectionResult = {
  color: DetectedColor | null;
  count: number;
  score: number;
  sharpness: number | null;
  sharpnessScore: number;
  centerX: number | null;
  centerY: number | null;
  offsetX: number | null;
  offsetY: number | null;
  centerScore: number;
  hue: number | null;
  saturation: number | null;
  value: number | null;
};

type HsvColor = {
  hue: number;
  saturation: number;
  value: number;
};

export const ANALYSIS_WIDTH = 160;
export const ANALYSIS_HEIGHT = 120;
export const WEAK_MARKER_PIXELS = 12;
export const MIN_MARKER_PIXELS = 34;
export const MAX_MARKER_PIXELS = 1800;
export const FULL_MARKER_PIXELS = 96;
export const CAPTURE_SIGNAL_SCORE = 88;
export const SHARPNESS_TARGET = 48;
export const CAPTURE_SHARPNESS_SCORE = 55;
export const CAPTURE_CENTER_SCORE = 42;
export const CENTER_AXIS_DEADZONE = 0.28;
const CENTER_SCORE_MAX_OFFSET = 1.15;
const EDGE_MARGIN_TARGET_RATIO = 0.08;

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function getCenterDirection(offsetX: number | null, offsetY: number | null) {
  if (offsetX === null || offsetY === null) {
    return '-';
  }

  const horizontal =
    Math.abs(offsetX) < CENTER_AXIS_DEADZONE
      ? ''
      : offsetX < 0
        ? 'links'
        : 'rechts';
  const vertical =
    Math.abs(offsetY) < CENTER_AXIS_DEADZONE
      ? ''
      : offsetY < 0
        ? 'oben'
        : 'unten';
  const direction = [vertical, horizontal].filter(Boolean).join(' ');

  return direction ? `Kamera nach ${direction}` : 'mittig';
}

function colorGradientAt(data: Uint8ClampedArray, left: number, right: number) {
  const red = data[right] - data[left];
  const green = data[right + 1] - data[left + 1];
  const blue = data[right + 2] - data[left + 2];

  return red * red + green * green + blue * blue;
}

function measureSharpness(imageData: ImageData, bounds: MarkerBounds) {
  const { data, width, height } = imageData;
  const left = Math.max(1, bounds.minX - 5);
  const right = Math.min(width - 2, bounds.maxX + 5);
  const top = Math.max(1, bounds.minY - 5);
  const bottom = Math.min(height - 2, bounds.maxY + 5);
  const gradients: number[] = [];

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const center = (y * width + x) * 4;
      const horizontal = colorGradientAt(data, center - 4, center + 4);
      const vertical = colorGradientAt(data, center - width * 4, center + width * 4);
      gradients.push(Math.sqrt((horizontal + vertical) / 3));
    }
  }

  if (!gradients.length) {
    return 0;
  }

  gradients.sort((a, b) => b - a);
  const strongestCount = Math.max(1, Math.ceil(gradients.length * 0.15));
  let strongestSum = 0;

  for (let index = 0; index < strongestCount; index += 1) {
    strongestSum += gradients[index];
  }

  return strongestSum / strongestCount;
}

function rgbToHsv(red: number, green: number, blue: number): HsvColor {
  const normalizedRed = red / 255;
  const normalizedGreen = green / 255;
  const normalizedBlue = blue / 255;
  const max = Math.max(normalizedRed, normalizedGreen, normalizedBlue);
  const min = Math.min(normalizedRed, normalizedGreen, normalizedBlue);
  const delta = max - min;

  let hue = 0;
  if (delta > 0) {
    if (max === normalizedRed) {
      hue = 60 * (((normalizedGreen - normalizedBlue) / delta) % 6);
    } else if (max === normalizedGreen) {
      hue = 60 * ((normalizedBlue - normalizedRed) / delta + 2);
    } else {
      hue = 60 * ((normalizedRed - normalizedGreen) / delta + 4);
    }
  }

  if (hue < 0) {
    hue += 360;
  }

  return {
    hue,
    saturation: max === 0 ? 0 : (delta / max) * 100,
    value: max * 100,
  };
}

function isBlueMarkerPixel(red: number, green: number, blue: number) {
  const hsv = rgbToHsv(red, green, blue);
  const strongestChannel = Math.max(red, green, blue);
  const weakestChannel = Math.min(red, green, blue);
  const chroma = strongestChannel - weakestChannel;
  const blueDominatesEnough = blue - red >= 26 && blue - green >= 16;
  const hueLooksBlue = hsv.hue >= 190 && hsv.hue <= 265;

  return (
    hueLooksBlue &&
    hsv.saturation >= 50 &&
    hsv.value >= 26 &&
    blue >= 70 &&
    chroma >= 46 &&
    blueDominatesEnough
  );
}

export function analyseBlueSticker(imageData: ImageData): DetectionResult {
  const { data, width, height } = imageData;
  const totalPixels = width * height;
  const blueMap = new Uint8Array(totalPixels);
  const visited = new Uint8Array(totalPixels);
  const hueMap = new Float32Array(totalPixels);
  const saturationMap = new Float32Array(totalPixels);
  const valueMap = new Float32Array(totalPixels);

  for (let pixel = 0; pixel < totalPixels; pixel += 1) {
    const index = pixel * 4;
    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const hsv = rgbToHsv(red, green, blue);

    if (isBlueMarkerPixel(red, green, blue)) {
      blueMap[pixel] = 1;
      hueMap[pixel] = hsv.hue;
      saturationMap[pixel] = hsv.saturation;
      valueMap[pixel] = hsv.value;
    }
  }

  const stack = new Int32Array(totalPixels);
  const maxMarkerPixels = totalPixels * 0.16;
  let bestArea = 0;
  let bestBounds: MarkerBounds | null = null;
  let bestHue: number | null = null;
  let bestSaturation: number | null = null;
  let bestValue: number | null = null;

  for (let start = 0; start < totalPixels; start += 1) {
    if (!blueMap[start] || visited[start]) {
      continue;
    }

    let stackSize = 0;
    let area = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    let hueSinSum = 0;
    let hueCosSum = 0;
    let saturationSum = 0;
    let valueSum = 0;

    visited[start] = 1;
    stack[stackSize] = start;
    stackSize += 1;

    while (stackSize > 0) {
      stackSize -= 1;
      const current = stack[stackSize];
      const x = current % width;
      const y = Math.floor(current / width);
      const hueRadians = (hueMap[current] * Math.PI) / 180;

      area += 1;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      hueSinSum += Math.sin(hueRadians);
      hueCosSum += Math.cos(hueRadians);
      saturationSum += saturationMap[current];
      valueSum += valueMap[current];

      const neighbors = [
        x > 0 ? current - 1 : -1,
        x < width - 1 ? current + 1 : -1,
        y > 0 ? current - width : -1,
        y < height - 1 ? current + width : -1,
      ];

      for (const neighbor of neighbors) {
        if (
          neighbor >= 0 &&
          !visited[neighbor] &&
          blueMap[neighbor]
        ) {
          visited[neighbor] = 1;
          stack[stackSize] = neighbor;
          stackSize += 1;
        }
      }
    }

    const markerWidth = maxX - minX + 1;
    const markerHeight = maxY - minY + 1;
    const bboxArea = markerWidth * markerHeight;
    const fillRatio = area / Math.max(1, bboxArea);
    const isTooLarge =
      area > maxMarkerPixels ||
      markerWidth > width * 0.76 ||
      markerHeight > height * 0.76;

    if (
      area < WEAK_MARKER_PIXELS ||
      isTooLarge ||
      fillRatio < 0.12 ||
      area <= bestArea
    ) {
      continue;
    }

    bestArea = area;
    bestBounds = { minX, maxX, minY, maxY };
    bestHue = ((Math.atan2(hueSinSum, hueCosSum) * 180) / Math.PI + 360) % 360;
    bestSaturation = saturationSum / area;
    bestValue = valueSum / area;
  }

  if (!bestArea || !bestBounds) {
    return {
      color: null,
      count: 0,
      score: 0,
      sharpness: null,
      sharpnessScore: 0,
      centerX: null,
      centerY: null,
      offsetX: null,
      offsetY: null,
      centerScore: 0,
      hue: null,
      saturation: null,
      value: null,
    };
  }

  const sharpness = measureSharpness(imageData, bestBounds);
  const centerX = (bestBounds.minX + bestBounds.maxX) / 2;
  const centerY = (bestBounds.minY + bestBounds.maxY) / 2;
  const offsetX = (centerX - width / 2) / (width / 2);
  const offsetY = (centerY - height / 2) / (height / 2);
  const centerDistance = Math.hypot(offsetX, offsetY);
  const minEdgeMargin = Math.min(
    bestBounds.minX,
    width - 1 - bestBounds.maxX,
    bestBounds.minY,
    height - 1 - bestBounds.maxY,
  );
  const edgeSafetyScore = clamp(
    Math.round(
      (minEdgeMargin / (Math.min(width, height) * EDGE_MARGIN_TARGET_RATIO)) * 100,
    ),
    0,
    100,
  );
  const looseCenterScore = clamp(
    Math.round((1 - centerDistance / CENTER_SCORE_MAX_OFFSET) * 100),
    0,
    100,
  );

  return {
    color: 'Blau',
    count: bestArea,
    score: clamp(Math.round((bestArea / FULL_MARKER_PIXELS) * 100), 1, 100),
    sharpness,
    sharpnessScore: clamp(Math.round((sharpness / SHARPNESS_TARGET) * 100), 0, 100),
    centerX: Math.round((centerX / width) * 100),
    centerY: Math.round((centerY / height) * 100),
    offsetX,
    offsetY,
    centerScore: Math.min(edgeSafetyScore, looseCenterScore),
    hue: bestHue,
    saturation: bestSaturation,
    value: bestValue,
  };
}
