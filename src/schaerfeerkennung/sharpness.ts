export type SharpnessSourceRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CameraFrameSource = HTMLVideoElement | HTMLCanvasElement | HTMLImageElement;

function getSourceDimensions(source: CameraFrameSource) {
  if (source instanceof HTMLVideoElement) {
    return {
      width: source.videoWidth,
      height: source.videoHeight,
    };
  }

  if (source instanceof HTMLImageElement) {
    return {
      width: source.naturalWidth,
      height: source.naturalHeight,
    };
  }

  return {
    width: source.width,
    height: source.height,
  };
}

export type SharpnessResult = {
  score: number;
  isSharp: boolean;
  brightness: number;
  contrast: number;
  isWellExposed: boolean;
  hasEnoughContrast: boolean;
  qualityScore: number;
  isGoodQuality: boolean;
  region: SharpnessSourceRegion | null;
};

type SharpnessOptions = {
  region?: SharpnessSourceRegion | null;
};

export const SHARPNESS_THRESHOLD = 110;
export const SHARPNESS_HISTORY_SIZE = 8;
export const REQUIRED_SHARP_FRAMES = 5;
export const SHARPNESS_SCAN_INTERVAL_MS = 180;
export const BRIGHTNESS_MIN = 35;
export const BRIGHTNESS_MAX = 235;
export const CONTRAST_THRESHOLD = 12;

const FALLBACK_REGION_RATIO = 0.58;
const SAMPLE_MAX_SIZE = 220;
const SAMPLE_MIN_SIZE = 96;

function emptyResult(): SharpnessResult {
  return {
    score: 0,
    isSharp: false,
    brightness: 0,
    contrast: 0,
    isWellExposed: false,
    hasEnoughContrast: false,
    qualityScore: 0,
    isGoodQuality: false,
    region: null,
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function getFallbackCenterRegion(sourceWidth: number, sourceHeight: number) {
  const side = Math.min(sourceWidth, sourceHeight) * FALLBACK_REGION_RATIO;

  return {
    x: (sourceWidth - side) / 2,
    y: (sourceHeight - side) / 2,
    width: side,
    height: side,
  };
}

function normalizeRegion(
  sourceWidth: number,
  sourceHeight: number,
  region?: SharpnessSourceRegion | null,
) {
  const nextRegion = region ?? getFallbackCenterRegion(sourceWidth, sourceHeight);
  const x = clamp(nextRegion.x, 0, sourceWidth - 1);
  const y = clamp(nextRegion.y, 0, sourceHeight - 1);
  const width = clamp(nextRegion.width, 1, sourceWidth - x);
  const height = clamp(nextRegion.height, 1, sourceHeight - y);

  return { x, y, width, height };
}

function calculateQualityScore(score: number, brightness: number, contrast: number) {
  const sharpnessScore = clamp((score / (SHARPNESS_THRESHOLD * 1.8)) * 100, 0, 100);
  const exposureCenter = (BRIGHTNESS_MIN + BRIGHTNESS_MAX) / 2;
  const exposureRange = (BRIGHTNESS_MAX - BRIGHTNESS_MIN) / 2;
  const exposureScore = clamp(
    100 - (Math.abs(brightness - exposureCenter) / exposureRange) * 100,
    0,
    100,
  );
  const contrastScore = clamp((contrast / (CONTRAST_THRESHOLD * 2.2)) * 100, 0, 100);

  return Math.round(sharpnessScore * 0.58 + exposureScore * 0.2 + contrastScore * 0.22);
}

export function getVideoSourceRegionForElement(
  source: CameraFrameSource,
  regionElement: HTMLElement | null,
): SharpnessSourceRegion | null {
  const { width: sourceWidth, height: sourceHeight } = getSourceDimensions(source);

  if (!regionElement || sourceWidth === 0 || sourceHeight === 0) {
    return null;
  }

  // Sichtbares Anzeige-Rechteck der Kameraquelle bestimmen.
  let sourceRect: { left: number; top: number; width: number; height: number } =
    source.getBoundingClientRect();

  // Ist die Quelle ausgeblendet (native Vorschau: das <img> dient nur als
  // Decode-Puffer), deckt der native Vollbild-Layer den Viewport ab. Dann gilt
  // das Viewport-Rechteck als Anzeigeflaeche - die native Vorschau nutzt
  // resizeAspectFill, also dieselbe Cover-Skalierung wie unten berechnet.
  if (sourceRect.width <= 0 || sourceRect.height <= 0) {
    sourceRect = {
      left: 0,
      top: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    };
  }

  const regionRect = regionElement.getBoundingClientRect();

  if (
    sourceRect.width <= 0 ||
    sourceRect.height <= 0 ||
    regionRect.width <= 0 ||
    regionRect.height <= 0
  ) {
    return null;
  }

  const scale = Math.max(
    sourceRect.width / sourceWidth,
    sourceRect.height / sourceHeight,
  );
  const renderedWidth = sourceWidth * scale;
  const renderedHeight = sourceHeight * scale;
  const renderedLeft = sourceRect.left + (sourceRect.width - renderedWidth) / 2;
  const renderedTop = sourceRect.top + (sourceRect.height - renderedHeight) / 2;

  const sourceX = (regionRect.left - renderedLeft) / scale;
  const sourceY = (regionRect.top - renderedTop) / scale;
  const sourceWidthRegion = regionRect.width / scale;
  const sourceHeightRegion = regionRect.height / scale;

  return normalizeRegion(sourceWidth, sourceHeight, {
    x: sourceX,
    y: sourceY,
    width: sourceWidthRegion,
    height: sourceHeightRegion,
  });
}

export function calculateSharpness(
  source: CameraFrameSource,
  canvas: HTMLCanvasElement,
  options: SharpnessOptions = {},
): SharpnessResult {
  const { width: sourceWidth, height: sourceHeight } = getSourceDimensions(source);

  if (sourceWidth === 0 || sourceHeight === 0) {
    return emptyResult();
  }

  const sourceRegion = normalizeRegion(sourceWidth, sourceHeight, options.region);
  const sampleScale = SAMPLE_MAX_SIZE / Math.max(sourceRegion.width, sourceRegion.height);
  const sampleWidth = Math.max(SAMPLE_MIN_SIZE, Math.round(sourceRegion.width * sampleScale));
  const sampleHeight = Math.max(SAMPLE_MIN_SIZE, Math.round(sourceRegion.height * sampleScale));

  canvas.width = sampleWidth;
  canvas.height = sampleHeight;

  const context = canvas.getContext('2d', { willReadFrequently: true });

  if (!context) {
    return emptyResult();
  }

  context.drawImage(
    source,
    sourceRegion.x,
    sourceRegion.y,
    sourceRegion.width,
    sourceRegion.height,
    0,
    0,
    sampleWidth,
    sampleHeight,
  );

  const imageData = context.getImageData(0, 0, sampleWidth, sampleHeight);
  const gray = new Float32Array(sampleWidth * sampleHeight);
  let graySum = 0;
  let graySquares = 0;

  for (let i = 0, pixel = 0; i < imageData.data.length; i += 4, pixel += 1) {
    const red = imageData.data[i];
    const green = imageData.data[i + 1];
    const blue = imageData.data[i + 2];
    const grayValue = 0.299 * red + 0.587 * green + 0.114 * blue;
    gray[pixel] = grayValue;
    graySum += grayValue;
    graySquares += grayValue * grayValue;
  }

  let sum = 0;
  let sumSquares = 0;
  let count = 0;

  for (let y = 1; y < sampleHeight - 1; y += 1) {
    for (let x = 1; x < sampleWidth - 1; x += 1) {
      const index = y * sampleWidth + x;
      const laplacian =
        gray[index - sampleWidth] +
        gray[index - 1] -
        4 * gray[index] +
        gray[index + 1] +
        gray[index + sampleWidth];

      sum += laplacian;
      sumSquares += laplacian * laplacian;
      count += 1;
    }
  }

  const laplacianMean = sum / count;
  const variance = sumSquares / count - laplacianMean * laplacianMean;
  const pixelCount = sampleWidth * sampleHeight;
  const brightness = graySum / pixelCount;
  const contrast = Math.sqrt(Math.max(0, graySquares / pixelCount - brightness * brightness));
  const score = Math.max(0, Math.round(variance));
  const isSharp = score >= SHARPNESS_THRESHOLD;
  const isWellExposed = brightness >= BRIGHTNESS_MIN && brightness <= BRIGHTNESS_MAX;
  const hasEnoughContrast = contrast >= CONTRAST_THRESHOLD;
  const qualityScore = calculateQualityScore(score, brightness, contrast);

  return {
    score,
    isSharp,
    brightness: Math.round(brightness),
    contrast: Math.round(contrast),
    isWellExposed,
    hasEnoughContrast,
    qualityScore,
    isGoodQuality: isSharp && isWellExposed && hasEnoughContrast,
    region: {
      x: Math.round(sourceRegion.x),
      y: Math.round(sourceRegion.y),
      width: Math.round(sourceRegion.width),
      height: Math.round(sourceRegion.height),
    },
  };
}
