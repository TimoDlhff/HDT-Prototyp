import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import {
  ANALYSIS_HEIGHT,
  ANALYSIS_WIDTH,
  CAPTURE_CENTER_SCORE,
  CAPTURE_SHARPNESS_SCORE,
  CAPTURE_SIGNAL_SCORE,
  MAX_MARKER_PIXELS,
  MIN_MARKER_PIXELS,
  analyseBlueSticker,
  clamp,
  getCenterDirection,
  type DetectedColor,
  type DetectionResult,
} from '../tracking/blueStickerDetection';
import {
  REQUIRED_SHARP_FRAMES,
  BRIGHTNESS_MAX,
  BRIGHTNESS_MIN,
  SHARPNESS_HISTORY_SIZE,
  SHARPNESS_SCAN_INTERVAL_MS,
  SHARPNESS_THRESHOLD,
  calculateSharpness,
  getVideoSourceRegionForElement,
  type SharpnessSourceRegion,
} from '../schaerfeerkennung/sharpness';

export type CaptureMode = 'Manuell' | 'Automatisch';

export type CapturedPhoto = {
  id: string;
  dataUrl: string;
  color: DetectedColor;
  time: string;
  captureMode?: CaptureMode;
  capturedAfterMs?: number;
  capturedAtIso?: string;
  startedAtIso?: string;
  sharpnessScore?: number;
  signalScore?: number;
  centerScore?: number;
  pixelCount?: number;
  centerDirection?: string;
  hsvText?: string;
  cameraSharpnessScore?: number;
  cameraIsSharp?: boolean;
  cameraQualityScore?: number;
  cameraIsGoodQuality?: boolean;
  cameraQualityFrames?: number;
  cameraSharpFrames?: number;
  cameraSharpFramesRequired?: number;
  cameraFramesAnalyzed?: number;
  cameraSharpnessThreshold?: number;
  cameraBrightness?: number;
  cameraContrast?: number;
  cameraIsWellExposed?: boolean;
  cameraHasEnoughContrast?: boolean;
  cameraSharpnessRegion?: SharpnessSourceRegion | null;
  cameraMotionScore?: number;
  cameraIsStable?: boolean;
  cameraStableFrames?: number;
  firstSharpAfterMs?: number;
  firstGoodQualityAfterMs?: number;
  burstCount?: number;
};

type HdtDevicePlugin = {
  vibrate(options: { duration?: number; pattern?: number[] }): Promise<void>;
  cancel(): Promise<void>;
  playSignal(): Promise<void>;
  getTorchAvailability(): Promise<{ available: boolean; enabled: boolean }>;
  setTorchEnabled(options: { enabled: boolean }): Promise<{
    available: boolean;
    enabled: boolean;
  }>;
  startCameraSession(): Promise<{
    available: boolean;
    enabled: boolean;
    width: number;
    height: number;
  }>;
  stopCameraSession(): Promise<void>;
  captureCameraFrame(): Promise<{
    dataUrl: string;
    width: number;
    height: number;
  }>;
};

type MediaTrackCapabilitiesWithTorch = MediaTrackCapabilities & {
  torch?: boolean;
};

type MediaTrackConstraintSetWithTorch = MediaTrackConstraintSet & {
  torch?: boolean;
};

type MediaTrackSettingsWithTorch = MediaTrackSettings & {
  torch?: boolean;
};

type TorchBackend = 'track' | 'native' | null;

type UseBlueStickerCameraTrackingOptions = {
  storageKey?: string;
  initialStatusText?: string;
  stoppedStatusText?: string;
  autoCaptureEnabled?: boolean;
  hapticsEnabled?: boolean;
  requireCameraSharpness?: boolean;
  maxPhotos?: number;
};

const SCAN_INTERVAL_MS = 650;
const REQUIRED_STABLE_FRAMES = 2;
const CAPTURE_COOLDOWN_MS = 3500;
const BURST_FRAME_COUNT = 5;
const BURST_TOTAL_DURATION_MS = 1000;
const BURST_FRAME_DELAY_MS = BURST_TOTAL_DURATION_MS / (BURST_FRAME_COUNT - 1);
const HAPTIC_SEARCH_INTERVAL_MS = 1150;
const HAPTIC_SEARCH_DURATION_MS = 22;
const HAPTIC_DETECTED_INTERVAL_MS = 620;
const HAPTIC_DETECTED_MIN_PAUSE_MS = 70;
const HAPTIC_DETECTED_MAX_PAUSE_MS = 170;
const HAPTIC_DETECTED_PULSE_MS = 38;
const TORCH_AUTO_ON_BRIGHTNESS = BRIGHTNESS_MIN + 60;
const TORCH_AUTO_OFF_BRIGHTNESS = BRIGHTNESS_MAX - 45;
const TORCH_MIN_TOGGLE_INTERVAL_MS = 1800;
// Abstand zwischen den Analyse-Frames vom nativen Plugin. Die SICHTBARE
// Vorschau ist nativ (fluessig) - diese gepollten Frames speisen nur die
// Bildanalyse, daher reicht eine niedrige Rate und entlastet die Bridge.
const NATIVE_FRAME_INTERVAL_MS = 150;
const CAMERA_MOTION_MAX_DELTA = 18;
const REQUIRED_CAMERA_STABLE_FRAMES = 2;
const CAMERA_SHARPNESS_OVERRIDES_MOTION = SHARPNESS_THRESHOLD * 1.55;
export const DEFAULT_PHOTOS_STORAGE_KEY = 'hdt-color-marker-last-photos';

const hdtDevice = registerPlugin<HdtDevicePlugin>('HdtDevice');

type CameraMotionSample = {
  width: number;
  height: number;
  gray: Uint8Array;
};

function formatClock(date: Date) {
  return new Intl.DateTimeFormat('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function getNativeDevice() {
  return Capacitor.isNativePlatform() ? hdtDevice : null;
}

function isIosNative() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
}

function shouldUseNativeIosCamera() {
  // iOS nutzt eine native Kamera-Vorschau (AVCaptureVideoPreviewLayer hinter
  // dem transparenten WebView). Diese Session besitzt Kamera UND Blitz - die
  // Vorschau laeuft fluessig und der Blitz funktioniert zuverlaessig.
  // Die per Bridge gepollten Frames dienen nur noch der Bildanalyse.
  return isIosNative();
}

function formatHsvText(result: DetectionResult | null) {
  if (
    !result ||
    result.hue === null ||
    result.saturation === null ||
    result.value === null
  ) {
    return '-';
  }

  return `H ${Math.round(result.hue)} / S ${Math.round(result.saturation)}% / V ${Math.round(result.value)}%`;
}

export function useBlueStickerCameraTracking(options: UseBlueStickerCameraTrackingOptions = {}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const nativePreviewImageRef = useRef<HTMLImageElement | null>(null);
  const focusRegionRef = useRef<HTMLDivElement | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sharpnessCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const photoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const sharpnessTimerRef = useRef<number | null>(null);
  const nativeFrameTimerRef = useRef<number | null>(null);
  const nativeFrameGenerationRef = useRef(0);
  const usesNativeIosCameraRef = useRef(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const stableFramesRef = useRef(0);
  const lastCaptureAtRef = useRef(0);
  const lastHapticAtRef = useRef(0);
  const burstInProgressRef = useRef(false);
  const autoCaptureEnabledRef = useRef(options.autoCaptureEnabled ?? true);
  const hapticsEnabledRef = useRef(options.hapticsEnabled ?? true);
  const requireCameraSharpnessRef = useRef(options.requireCameraSharpness ?? true);
  const scanStartedAtRef = useRef<number | null>(null);
  const scanStartedAtIsoRef = useRef<string | null>(null);
  const sharpHistoryRef = useRef<boolean[]>([]);
  const qualityHistoryRef = useRef<boolean[]>([]);
  const cameraSharpnessScoreRef = useRef(0);
  const cameraIsSharpRef = useRef(false);
  const cameraQualityScoreRef = useRef(0);
  const cameraIsGoodQualityRef = useRef(false);
  const cameraSharpFramesRef = useRef(0);
  const cameraQualityFramesRef = useRef(0);
  const cameraFramesAnalyzedRef = useRef(0);
  const cameraBrightnessRef = useRef(0);
  const cameraContrastRef = useRef(0);
  const cameraIsWellExposedRef = useRef(false);
  const cameraHasEnoughContrastRef = useRef(false);
  const cameraSharpnessRegionRef = useRef<SharpnessSourceRegion | null>(null);
  const cameraMotionSampleRef = useRef<CameraMotionSample | null>(null);
  const cameraMotionScoreRef = useRef(0);
  const cameraIsStableRef = useRef(false);
  const cameraStableFramesRef = useRef(0);
  const firstSharpAfterMsRef = useRef<number | undefined>(undefined);
  const firstGoodQualityAfterMsRef = useRef<number | undefined>(undefined);
  const torchAvailableRef = useRef(false);
  const torchEnabledRef = useRef(false);
  const torchBackendRef = useRef<TorchBackend>(null);
  const torchAutoAttemptedRef = useRef(false);
  const torchManualLockRef = useRef(false);
  const torchLastChangedAtRef = useRef(0);

  const storageKey = options.storageKey ?? DEFAULT_PHOTOS_STORAGE_KEY;
  const maxPhotos = options.maxPhotos ?? 5;
  const initialStatusText =
    options.initialStatusText ??
    'Bereit. Tippe auf Kamera starten und halte einen kleinen blauen Marker ins Bild.';
  const stoppedStatusText =
    options.stoppedStatusText ??
    'Kamera gestoppt. Tippe auf Kamera starten, um erneut zu scannen.';

  const [cameraLive, setCameraLive] = useState(false);
  const [statusText, setStatusText] = useState(initialStatusText);
  const [signalScore, setSignalScore] = useState(0);
  const [detectedColor, setDetectedColor] = useState<DetectedColor | null>(null);
  const [pixelCount, setPixelCount] = useState(0);
  const [hsvText, setHsvText] = useState('-');
  const [sharpnessScore, setSharpnessScore] = useState(0);
  const [cameraSharpnessScore, setCameraSharpnessScore] = useState(0);
  const [cameraIsSharp, setCameraIsSharp] = useState(false);
  const [cameraQualityScore, setCameraQualityScore] = useState(0);
  const [cameraIsGoodQuality, setCameraIsGoodQuality] = useState(false);
  const [cameraSharpFrames, setCameraSharpFrames] = useState(0);
  const [cameraQualityFrames, setCameraQualityFrames] = useState(0);
  const [cameraFramesAnalyzed, setCameraFramesAnalyzed] = useState(0);
  const [cameraBrightness, setCameraBrightness] = useState(0);
  const [cameraContrast, setCameraContrast] = useState(0);
  const [cameraIsWellExposed, setCameraIsWellExposed] = useState(false);
  const [cameraHasEnoughContrast, setCameraHasEnoughContrast] = useState(false);
  const [cameraSharpnessRegion, setCameraSharpnessRegion] =
    useState<SharpnessSourceRegion | null>(null);
  const [cameraMotionScore, setCameraMotionScore] = useState(0);
  const [cameraIsStable, setCameraIsStable] = useState(false);
  const [cameraStableFrames, setCameraStableFrames] = useState(0);
  const [firstSharpAfterMs, setFirstSharpAfterMs] = useState<number | undefined>(undefined);
  const [firstGoodQualityAfterMs, setFirstGoodQualityAfterMs] =
    useState<number | undefined>(undefined);
  const [centerScore, setCenterScore] = useState(0);
  const [centerDirection, setCenterDirection] = useState('-');
  const [photos, setPhotos] = useState<CapturedPhoto[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchEnabled, setTorchEnabledState] = useState(false);
  const [torchError, setTorchError] = useState<string | null>(null);
  const [usesNativePreview, setUsesNativePreview] = useState(false);

  useEffect(() => {
    autoCaptureEnabledRef.current = options.autoCaptureEnabled ?? true;
  }, [options.autoCaptureEnabled]);

  useEffect(() => {
    hapticsEnabledRef.current = options.hapticsEnabled ?? true;

    if (!hapticsEnabledRef.current) {
      stopHaptics();
    }
  }, [options.hapticsEnabled]);

  useEffect(() => {
    requireCameraSharpnessRef.current = options.requireCameraSharpness ?? true;
  }, [options.requireCameraSharpness]);

  useEffect(() => {
    try {
      const storedPhotos = window.localStorage.getItem(storageKey);
      if (!storedPhotos) {
        setPhotos([]);
        return;
      }

      const parsedPhotos = JSON.parse(storedPhotos) as CapturedPhoto[];
      if (Array.isArray(parsedPhotos)) {
        setPhotos(parsedPhotos.slice(0, maxPhotos));
      }
    } catch {
      window.localStorage.removeItem(storageKey);
    }
  }, [maxPhotos, storageKey]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify(photos.slice(0, maxPhotos)),
      );
    } catch {
      setStatusText(
        'Fotos konnten nicht dauerhaft gespeichert werden. Die Galerie bleibt fuer diese Sitzung erhalten.',
      );
    }
  }, [maxPhotos, photos, storageKey]);

  useEffect(() => {
    return () => {
      stopCamera({ updateStatus: false });
      if (audioContextRef.current) {
        void audioContextRef.current.close();
      }
      stopHaptics();
    };
  }, []);

  // Bei aktiver nativer Vorschau muss der WebView-Inhalt transparent sein,
  // damit die native Kamera-Ebene dahinter sichtbar wird. Die Klasse auf
  // <html> schaltet die passenden Hintergruende durchsichtig.
  useEffect(() => {
    const rootElement = document.documentElement;

    if (usesNativePreview) {
      rootElement.classList.add('hdt-native-camera-active');
    } else {
      rootElement.classList.remove('hdt-native-camera-active');
    }

    return () => {
      rootElement.classList.remove('hdt-native-camera-active');
    };
  }, [usesNativePreview]);

  function vibrateWithBrowser(pattern: VibratePattern) {
    return typeof navigator.vibrate === 'function' && navigator.vibrate(pattern);
  }

  function vibrate(pattern: VibratePattern) {
    const nativeDevice = getNativeDevice();

    if (nativeDevice) {
      const vibrationOptions =
        typeof pattern === 'number'
          ? { duration: pattern }
          : { pattern };

      void nativeDevice.vibrate(vibrationOptions).catch(() => {
        vibrateWithBrowser(pattern);
      });
      return true;
    }

    return vibrateWithBrowser(pattern);
  }

  function stopHaptics() {
    const nativeDevice = getNativeDevice();

    if (nativeDevice) {
      void nativeDevice.cancel().catch(() => {
        vibrateWithBrowser(0);
      });
      return;
    }

    vibrateWithBrowser(0);
  }

  function vibratePulse(duration: number, interval: number, pattern?: VibratePattern) {
    if (!hapticsEnabledRef.current) {
      return;
    }

    const now = Date.now();

    if (now - lastHapticAtRef.current < interval) {
      return;
    }

    lastHapticAtRef.current = now;
    vibrate(pattern ?? duration);
  }

  function vibrateForSearch() {
    vibratePulse(HAPTIC_SEARCH_DURATION_MS, HAPTIC_SEARCH_INTERVAL_MS);
  }

  function vibrateForGuidance(score: number) {
    const clampedScore = clamp(score, 1, 100);
    const pulseCount =
      clampedScore >= CAPTURE_SIGNAL_SCORE ? 4 : clampedScore >= 55 ? 3 : 2;
    const pause = Math.round(
      HAPTIC_DETECTED_MAX_PAUSE_MS -
        ((HAPTIC_DETECTED_MAX_PAUSE_MS - HAPTIC_DETECTED_MIN_PAUSE_MS) * clampedScore) / 100,
    );
    const pattern: number[] = [];

    for (let pulse = 0; pulse < pulseCount; pulse += 1) {
      pattern.push(HAPTIC_DETECTED_PULSE_MS);

      if (pulse < pulseCount - 1) {
        pattern.push(pause);
      }
    }

    vibratePulse(HAPTIC_DETECTED_PULSE_MS, HAPTIC_DETECTED_INTERVAL_MS, pattern);
  }

  function vibrateCaptureConfirmation() {
    if (!hapticsEnabledRef.current) {
      return;
    }

    lastHapticAtRef.current = Date.now();
    vibrate([45, 35, 95]);
  }

  async function playSignal() {
    try {
      const nativeDevice = getNativeDevice();

      if (nativeDevice) {
        await nativeDevice.playSignal();
        return;
      }

      const AudioContextCtor =
        window.AudioContext ??
        (
          window as Window &
            typeof globalThis & {
              webkitAudioContext?: typeof AudioContext;
            }
        ).webkitAudioContext;

      if (!AudioContextCtor) {
        return;
      }

      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContextCtor();
      }

      if (audioContextRef.current.state === 'suspended') {
        await audioContextRef.current.resume();
      }

      const context = audioContextRef.current;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const now = context.currentTime;

      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(880, now);
      oscillator.frequency.setValueAtTime(1320, now + 0.09);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(now);
      oscillator.stop(now + 0.24);
    } catch {
      setStatusText('Farbe erkannt, aber Audio konnte nicht abgespielt werden.');
    }
  }

  function resetCameraSharpness() {
    sharpHistoryRef.current = [];
    qualityHistoryRef.current = [];
    cameraSharpnessScoreRef.current = 0;
    cameraIsSharpRef.current = false;
    cameraQualityScoreRef.current = 0;
    cameraIsGoodQualityRef.current = false;
    cameraSharpFramesRef.current = 0;
    cameraQualityFramesRef.current = 0;
    cameraFramesAnalyzedRef.current = 0;
    cameraBrightnessRef.current = 0;
    cameraContrastRef.current = 0;
    cameraIsWellExposedRef.current = false;
    cameraHasEnoughContrastRef.current = false;
    cameraSharpnessRegionRef.current = null;
    cameraMotionSampleRef.current = null;
    cameraMotionScoreRef.current = 0;
    cameraIsStableRef.current = false;
    cameraStableFramesRef.current = 0;
    firstSharpAfterMsRef.current = undefined;
    firstGoodQualityAfterMsRef.current = undefined;
    setCameraSharpnessScore(0);
    setCameraIsSharp(false);
    setCameraQualityScore(0);
    setCameraIsGoodQuality(false);
    setCameraSharpFrames(0);
    setCameraQualityFrames(0);
    setCameraFramesAnalyzed(0);
    setCameraBrightness(0);
    setCameraContrast(0);
    setCameraIsWellExposed(false);
    setCameraHasEnoughContrast(false);
    setCameraSharpnessRegion(null);
    setCameraMotionScore(0);
    setCameraIsStable(false);
    setCameraStableFrames(0);
    setFirstSharpAfterMs(undefined);
    setFirstGoodQualityAfterMs(undefined);
  }

  function measureCameraMotion(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d', { willReadFrequently: true });

    if (!context || canvas.width === 0 || canvas.height === 0) {
      return {
        score: 0,
        isStable: false,
        stableFrames: 0,
      };
    }

    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const gray = new Uint8Array(canvas.width * canvas.height);

    for (let i = 0, pixel = 0; i < imageData.data.length; i += 4, pixel += 1) {
      gray[pixel] = Math.round(
        0.299 * imageData.data[i] +
          0.587 * imageData.data[i + 1] +
          0.114 * imageData.data[i + 2],
      );
    }

    const previousSample = cameraMotionSampleRef.current;
    cameraMotionSampleRef.current = {
      width: canvas.width,
      height: canvas.height,
      gray,
    };

    if (
      !previousSample ||
      previousSample.width !== canvas.width ||
      previousSample.height !== canvas.height
    ) {
      cameraStableFramesRef.current = 0;
      return {
        score: 0,
        isStable: false,
        stableFrames: 0,
      };
    }

    let diffSum = 0;

    for (let index = 0; index < gray.length; index += 1) {
      diffSum += Math.abs(gray[index] - previousSample.gray[index]);
    }

    const averageDelta = diffSum / gray.length;
    const score = clamp(
      Math.round(100 - (averageDelta / CAMERA_MOTION_MAX_DELTA) * 100),
      0,
      100,
    );

    cameraStableFramesRef.current =
      averageDelta <= CAMERA_MOTION_MAX_DELTA
        ? Math.min(REQUIRED_CAMERA_STABLE_FRAMES, cameraStableFramesRef.current + 1)
        : 0;

    return {
      score,
      isStable: cameraStableFramesRef.current >= REQUIRED_CAMERA_STABLE_FRAMES,
      stableFrames: cameraStableFramesRef.current,
    };
  }

  function deletePhoto(photoId: string) {
    setPhotos((currentPhotos) => currentPhotos.filter((photo) => photo.id !== photoId));
  }

  function getVideoTrack() {
    return streamRef.current?.getVideoTracks()[0] ?? null;
  }

  function getCameraDisplaySource() {
    if (usesNativeIosCameraRef.current) {
      return nativePreviewImageRef.current;
    }

    return videoRef.current;
  }

  function getCameraSourceDimensions(source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement) {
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

  function getTrackTorchCapabilities() {
    const track = getVideoTrack();
    const capabilities = track?.getCapabilities?.() as MediaTrackCapabilitiesWithTorch | undefined;
    return Boolean(capabilities?.torch);
  }

  function readTrackTorchEnabled() {
    const track = getVideoTrack();
    const settings = track?.getSettings?.() as MediaTrackSettingsWithTorch | undefined;
    return settings?.torch === true;
  }

  async function applyTrackTorch(enabled: boolean) {
    const track = getVideoTrack();

    if (!track) {
      throw new Error('Blitz ist ohne aktiven Kamerastream nicht verfuegbar.');
    }

    try {
      await track.applyConstraints({
        advanced: [{ torch: enabled } as MediaTrackConstraintSetWithTorch],
      });
      return;
    } catch {
      await track.applyConstraints({
        torch: enabled,
      } as MediaTrackConstraintSetWithTorch);
    }
  }

  async function setNativeTorchEnabled(enabled: boolean) {
    const nativeDevice = getNativeDevice();

    if (!nativeDevice) {
      throw new Error('Native Blitzsteuerung ist nicht verfuegbar.');
    }

    const result = await nativeDevice.setTorchEnabled({ enabled });
    torchBackendRef.current = 'native';
    torchAvailableRef.current = result.available;
    torchEnabledRef.current = result.enabled;
    torchLastChangedAtRef.current = Date.now();

    if (!enabled) {
      torchAutoAttemptedRef.current = false;
    }

    setTorchAvailable(result.available);
    setTorchEnabledState(result.enabled);
    setTorchError(null);
    return result.enabled === enabled;
  }

  function refreshTorchAvailability() {
    if (usesNativeIosCameraRef.current) {
      const nativeDevice = getNativeDevice();

      if (nativeDevice) {
        void nativeDevice.getTorchAvailability().then((result) => {
          torchBackendRef.current = result.available ? 'native' : null;
          torchAvailableRef.current = result.available;
          torchEnabledRef.current = result.enabled;
          setTorchAvailable(result.available);
          setTorchEnabledState(result.enabled);
        }).catch(() => {
          torchBackendRef.current = null;
          torchAvailableRef.current = false;
          setTorchAvailable(false);
        });
        return true;
      }
    }

    if (getTrackTorchCapabilities()) {
      torchBackendRef.current = 'track';
      torchAvailableRef.current = true;
      torchEnabledRef.current = readTrackTorchEnabled();
      setTorchAvailable(true);
      setTorchEnabledState(torchEnabledRef.current);
      return true;
    }

    if (isIosNative()) {
      const nativeDevice = getNativeDevice();

      if (nativeDevice) {
        void nativeDevice.getTorchAvailability().then((result) => {
          if (getTrackTorchCapabilities()) {
            return;
          }

          torchAvailableRef.current = result.available;
          setTorchAvailable(result.available);
        }).catch(() => {
          if (!getTrackTorchCapabilities()) {
            setTorchAvailable(false);
          }
        });
        return true;
      }
    }

    torchBackendRef.current = null;
    torchAvailableRef.current = false;
    setTorchAvailable(false);
    return false;
  }

  async function setTorchEnabled(enabled: boolean, automated = false) {
    // Auf iOS kann der Blitz nicht ueber den Web-Track gesteuert werden
    // (WKWebView unterstuetzt keine torch-Constraint). Daher laeuft die
    // Blitzsteuerung dort weiterhin ueber das native HdtDevice-Plugin -
    // auch jetzt, wo die Vorschau ueber getUserMedia kommt.
    if (isIosNative()) {
      try {
        return await setNativeTorchEnabled(enabled);
      } catch {
        torchEnabledRef.current = false;
        setTorchEnabledState(false);
        setTorchError(
          automated
            ? 'Blitz konnte nicht automatisch aktiviert werden.'
            : 'Blitz konnte nicht aktiviert werden.',
        );
        return false;
      }
    }

    const track = getVideoTrack();

    if (!track) {
      if (!automated) {
        setTorchError('Blitz ist ohne aktiven Kamerastream nicht verfuegbar.');
      }
      return false;
    }

    try {
      await applyTrackTorch(enabled);
      torchBackendRef.current = 'track';
      torchEnabledRef.current = enabled;
      torchLastChangedAtRef.current = Date.now();

      if (!enabled) {
        torchAutoAttemptedRef.current = false;
      }

      setTorchAvailable(true);
      setTorchEnabledState(enabled);
      setTorchError(null);
      return true;
    } catch {
      torchEnabledRef.current = false;
      setTorchEnabledState(false);
      setTorchError(
        automated
          ? 'Blitz konnte nicht automatisch aktiviert werden.'
          : 'Blitz konnte nicht aktiviert werden.',
      );
      return false;
    }
  }

  async function drawNativeCameraFrame() {
    const nativeDevice = getNativeDevice();
    const image = nativePreviewImageRef.current;

    if (!nativeDevice || !image || !usesNativeIosCameraRef.current) {
      return;
    }

    const frame = await nativeDevice.captureCameraFrame();

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        window.clearTimeout(timeoutId);
        image.onload = null;
        image.onerror = null;
      };

      const finish = (handler: () => void) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        handler();
      };

      const timeoutId = window.setTimeout(() => {
        finish(() =>
          reject(new Error('Natives Kamerabild hat das Zeitlimit ueberschritten.')),
        );
      }, 1500);

      image.onload = () => finish(resolve);
      image.onerror = () =>
        finish(() =>
          reject(new Error('Native Kamerabild konnte nicht geladen werden.')),
        );
      image.src = frame.dataUrl;
    });
  }

  function startNativeFrameLoop() {
    // Einen evtl. laufenden Loop sauber stoppen, bevor ein neuer startet.
    if (nativeFrameTimerRef.current) {
      window.clearTimeout(nativeFrameTimerRef.current);
      nativeFrameTimerRef.current = null;
    }

    nativeFrameGenerationRef.current += 1;
    const generation = nativeFrameGenerationRef.current;

    const isCurrent = () =>
      generation === nativeFrameGenerationRef.current &&
      usesNativeIosCameraRef.current;

    // Selbst-planende Schleife: der naechste Frame startet ERST, wenn der
    // vorherige komplett fertig ist. So koennen sich Bridge-Aufrufe nie stapeln.
    const runFrameTick = async () => {
      if (!isCurrent()) {
        return;
      }

      try {
        await drawNativeCameraFrame();
      } catch {
        // Einzelner Frame fehlgeschlagen - der naechste Tick versucht es erneut.
      }

      if (!isCurrent()) {
        return;
      }

      nativeFrameTimerRef.current = window.setTimeout(() => {
        void runFrameTick();
      }, NATIVE_FRAME_INTERVAL_MS);
    };

    void runFrameTick();
  }

  async function startNativeIosCamera() {
    const nativeDevice = getNativeDevice();

    if (!nativeDevice || !nativePreviewImageRef.current) {
      throw new Error('Native Kamera ist nicht verfuegbar.');
    }

    const session = await nativeDevice.startCameraSession();
    usesNativeIosCameraRef.current = true;
    setUsesNativePreview(true);
    torchBackendRef.current = 'native';
    torchAvailableRef.current = session.available;
    torchEnabledRef.current = session.enabled;
    torchAutoAttemptedRef.current = false;
    torchManualLockRef.current = false;
    torchLastChangedAtRef.current = 0;
    setTorchAvailable(session.available);
    setTorchEnabledState(session.enabled);
    setTorchError(null);

    // Erst auf das erste verwertbare Kamerabild warten, DANN den Loop starten.
    // So laufen Warm-up und Frame-Loop nie gleichzeitig auf demselben <img>.
    for (let attempt = 0; attempt < 25; attempt += 1) {
      try {
        await drawNativeCameraFrame();
        startNativeFrameLoop();
        return;
      } catch {
        await wait(120);
      }
    }

    throw new Error('Native Kamerabild konnte nicht geladen werden.');
  }

  function stopNativeIosCamera() {
    // Generation hochzaehlen invalidiert jeden noch laufenden Frame-Loop.
    nativeFrameGenerationRef.current += 1;

    if (nativeFrameTimerRef.current) {
      window.clearTimeout(nativeFrameTimerRef.current);
      nativeFrameTimerRef.current = null;
    }

    const wasNative = usesNativeIosCameraRef.current;
    usesNativeIosCameraRef.current = false;
    setUsesNativePreview(false);

    if (wasNative) {
      const nativeDevice = getNativeDevice();
      void nativeDevice?.stopCameraSession().catch(() => undefined);
    }
  }

  async function toggleTorch() {
    const nextEnabled = !torchEnabledRef.current;
    const changed = await setTorchEnabled(nextEnabled);

    if (changed) {
      torchManualLockRef.current = nextEnabled;
    }

    return changed;
  }

  function maybeEnableTorchForLowLight(brightness: number) {
    const now = Date.now();

    if (
      brightness <= 0 ||
      brightness >= TORCH_AUTO_ON_BRIGHTNESS ||
      torchAutoAttemptedRef.current ||
      torchEnabledRef.current ||
      now - torchLastChangedAtRef.current < TORCH_MIN_TOGGLE_INTERVAL_MS
    ) {
      return;
    }

    torchAutoAttemptedRef.current = true;

    if (torchAvailableRef.current || refreshTorchAvailability()) {
      void setTorchEnabled(true, true);
    }
  }

  function maybeDisableTorchForEnoughLight(brightness: number) {
    if (!torchEnabledRef.current) {
      return;
    }

    if (torchManualLockRef.current) {
      return;
    }

    if (brightness < TORCH_AUTO_OFF_BRIGHTNESS) {
      return;
    }

    if (Date.now() - torchLastChangedAtRef.current < TORCH_MIN_TOGGLE_INTERVAL_MS) {
      return;
    }

    void setTorchEnabled(false, true);
  }

  function measureCameraSharpness() {
    const source = getCameraDisplaySource();
    const canvas = sharpnessCanvasRef.current;

    if (!source || !canvas) {
      return;
    }

    const { width, height } = getCameraSourceDimensions(source);

    if (width === 0 || height === 0) {
      return;
    }

    const focusRegion = getVideoSourceRegionForElement(source, focusRegionRef.current);
    const result = calculateSharpness(source, canvas, { region: focusRegion });
    const motionResult = measureCameraMotion(canvas);
    const nextHistory = [...sharpHistoryRef.current, result.isSharp].slice(
      -SHARPNESS_HISTORY_SIZE,
    );
    const nextQualityHistory = [
      ...qualityHistoryRef.current,
      result.isGoodQuality,
    ].slice(-SHARPNESS_HISTORY_SIZE);
    const sharpFrames = nextHistory.filter(Boolean).length;
    const qualityFrames = nextQualityHistory.filter(Boolean).length;
    const stableSharp = sharpFrames >= REQUIRED_SHARP_FRAMES;
    const stableGoodQuality = qualityFrames >= REQUIRED_SHARP_FRAMES;
    const stableEnoughForCapture =
      motionResult.isStable ||
      (result.isGoodQuality && result.score >= CAMERA_SHARPNESS_OVERRIDES_MOTION);
    const nextFramesAnalyzed = cameraFramesAnalyzedRef.current + 1;

    sharpHistoryRef.current = nextHistory;
    qualityHistoryRef.current = nextQualityHistory;
    cameraSharpnessScoreRef.current = result.score;
    cameraIsSharpRef.current = stableSharp;
    cameraQualityScoreRef.current = result.qualityScore;
    cameraIsGoodQualityRef.current = stableGoodQuality;
    cameraSharpFramesRef.current = sharpFrames;
    cameraQualityFramesRef.current = qualityFrames;
    cameraFramesAnalyzedRef.current = nextFramesAnalyzed;
    cameraBrightnessRef.current = result.brightness;
    cameraContrastRef.current = result.contrast;
    cameraIsWellExposedRef.current = result.isWellExposed;
    cameraHasEnoughContrastRef.current = result.hasEnoughContrast;
    cameraSharpnessRegionRef.current = result.region;
    cameraMotionScoreRef.current = motionResult.score;
    cameraIsStableRef.current = stableEnoughForCapture;

    if (
      stableSharp &&
      firstSharpAfterMsRef.current === undefined &&
      scanStartedAtRef.current
    ) {
      firstSharpAfterMsRef.current = Date.now() - scanStartedAtRef.current;
    }

    if (
      stableGoodQuality &&
      firstGoodQualityAfterMsRef.current === undefined &&
      scanStartedAtRef.current
    ) {
      firstGoodQualityAfterMsRef.current = Date.now() - scanStartedAtRef.current;
    }

    setCameraSharpnessScore(result.score);
    setCameraIsSharp(stableSharp);
    setCameraQualityScore(result.qualityScore);
    setCameraIsGoodQuality(stableGoodQuality);
    setCameraSharpFrames(sharpFrames);
    setCameraQualityFrames(qualityFrames);
    setCameraFramesAnalyzed(nextFramesAnalyzed);
    setCameraBrightness(result.brightness);
    setCameraContrast(result.contrast);
    setCameraIsWellExposed(result.isWellExposed);
    setCameraHasEnoughContrast(result.hasEnoughContrast);
    setCameraSharpnessRegion(result.region);
    setCameraMotionScore(motionResult.score);
    setCameraIsStable(stableEnoughForCapture);
    setCameraStableFrames(
      stableEnoughForCapture
        ? Math.max(motionResult.stableFrames, REQUIRED_CAMERA_STABLE_FRAMES)
        : motionResult.stableFrames,
    );
    setFirstSharpAfterMs(firstSharpAfterMsRef.current);
    setFirstGoodQualityAfterMs(firstGoodQualityAfterMsRef.current);
    maybeDisableTorchForEnoughLight(result.brightness);
    maybeEnableTorchForLowLight(result.brightness);
  }

  function startSharpnessLoop() {
    if (sharpnessTimerRef.current) {
      window.clearInterval(sharpnessTimerRef.current);
    }

    sharpnessTimerRef.current = window.setInterval(
      measureCameraSharpness,
      SHARPNESS_SCAN_INTERVAL_MS,
    );
    window.setTimeout(measureCameraSharpness, 120);
  }

  async function startCamera() {
    if (cameraLive) {
      return;
    }

    setErrorText(null);
    setStatusText('Kamera wird gestartet...');
    resetCameraSharpness();

    try {
      if (shouldUseNativeIosCamera()) {
        await startNativeIosCamera();

        const scanStartedAt = Date.now();
        scanStartedAtRef.current = scanStartedAt;
        scanStartedAtIsoRef.current = new Date(scanStartedAt).toISOString();
        lastCaptureAtRef.current = 0;
        setCameraLive(true);
        setStatusText('Kamera laeuft. Suche nur nach kompakten blauen Markern.');
        startSharpnessLoop();
        startScanLoop();
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorText('Kamerazugriff ist auf diesem Geraet nicht verfuegbar.');
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      const video = videoRef.current;
      if (!video) {
        throw new Error('Videoelement fehlt.');
      }

      streamRef.current = stream;
      video.srcObject = stream;
      await video.play();
      refreshTorchAvailability();
      window.setTimeout(refreshTorchAvailability, 350);
      window.setTimeout(refreshTorchAvailability, 1200);
      torchAutoAttemptedRef.current = false;
      torchManualLockRef.current = false;
      torchLastChangedAtRef.current = 0;

      const scanStartedAt = Date.now();
      scanStartedAtRef.current = scanStartedAt;
      scanStartedAtIsoRef.current = new Date(scanStartedAt).toISOString();
      lastCaptureAtRef.current = 0;
      setCameraLive(true);
      setStatusText('Kamera laeuft. Suche nur nach kompakten blauen Markern.');
      startSharpnessLoop();
      startScanLoop();
    } catch (error) {
      stopNativeIosCamera();
      setCameraLive(false);
      setErrorText(
        error instanceof Error
          ? error.message
          : 'Kamera konnte nicht gestartet werden.',
      );
      setStatusText('Kamera konnte nicht gestartet werden.');
    }
  }

  function stopCamera(stopOptions: { updateStatus?: boolean } = {}) {
    if (scanTimerRef.current) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }

    if (sharpnessTimerRef.current) {
      window.clearInterval(sharpnessTimerRef.current);
      sharpnessTimerRef.current = null;
    }

    const activeTrack = getVideoTrack();
    const nativeDevice = getNativeDevice();

    if (torchEnabledRef.current) {
      if (torchBackendRef.current === 'track' && activeTrack) {
        void applyTrackTorch(false).catch(() => undefined);
      } else if (torchBackendRef.current === 'native' && nativeDevice) {
        void nativeDevice.setTorchEnabled({ enabled: false }).catch(() => undefined);
      }
    }

    void stopNativeIosCamera();

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }

    stableFramesRef.current = 0;
    burstInProgressRef.current = false;
    scanStartedAtRef.current = null;
    scanStartedAtIsoRef.current = null;
    setCameraLive(false);
    setSignalScore(0);
    setDetectedColor(null);
    setPixelCount(0);
    setHsvText('-');
    setSharpnessScore(0);
    resetCameraSharpness();
    setCenterScore(0);
    setCenterDirection('-');
    torchAvailableRef.current = false;
    torchEnabledRef.current = false;
    torchBackendRef.current = null;
    torchAutoAttemptedRef.current = false;
    torchManualLockRef.current = false;
    torchLastChangedAtRef.current = 0;
    setTorchAvailable(false);
    setTorchEnabledState(false);
    setTorchError(null);
    stopHaptics();

    if (stopOptions.updateStatus !== false) {
      setStatusText(stoppedStatusText);
    }
  }

  function startScanLoop() {
    if (scanTimerRef.current) {
      window.clearInterval(scanTimerRef.current);
    }

    scanTimerRef.current = window.setInterval(scanFrame, SCAN_INTERVAL_MS);
    window.setTimeout(scanFrame, 250);
  }

  function captureFrameForAnalysis() {
    const source = getCameraDisplaySource();
    const canvas = analysisCanvasRef.current;

    if (!source || !canvas) {
      return null;
    }

    const { width, height } = getCameraSourceDimensions(source);

    if (width === 0 || height === 0) {
      return null;
    }

    canvas.width = ANALYSIS_WIDTH;
    canvas.height = ANALYSIS_HEIGHT;

    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      return null;
    }

    context.drawImage(source, 0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
    return context.getImageData(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  }

  function captureFramePhoto(
    fallbackColor: DetectedColor,
    captureMode: CaptureMode,
    burstCount?: number,
  ) {
    const source = getCameraDisplaySource();
    const canvas = photoCanvasRef.current;

    if (!source || !canvas) {
      return null;
    }

    const { width: sourceWidth, height: sourceHeight } = getCameraSourceDimensions(source);

    if (sourceWidth === 0 || sourceHeight === 0) {
      return null;
    }

    const maxWidth = 720;
    const scale = Math.min(1, maxWidth / sourceWidth);
    canvas.width = Math.round(sourceWidth * scale);
    canvas.height = Math.round(sourceHeight * scale);

    const context = canvas.getContext('2d');
    if (!context) {
      return null;
    }

    context.drawImage(source, 0, 0, canvas.width, canvas.height);

    const analysisCanvas = analysisCanvasRef.current;
    let analysisResult: DetectionResult | null = null;

    if (analysisCanvas) {
      analysisCanvas.width = ANALYSIS_WIDTH;
      analysisCanvas.height = ANALYSIS_HEIGHT;

      const analysisContext = analysisCanvas.getContext('2d', {
        willReadFrequently: true,
      });

      if (analysisContext) {
        analysisContext.drawImage(canvas, 0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
        analysisResult = analyseBlueSticker(
          analysisContext.getImageData(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT),
        );
      }
    }

    const signalScore = analysisResult?.score ?? 0;
    const sharpnessScore = analysisResult?.sharpnessScore ?? 0;
    const centerScore = analysisResult?.centerScore ?? 0;
    const markerBonus = analysisResult?.color ? 200 : 0;
    const now = new Date();
    const capturedAt = now.getTime();
    const capturedAfterMs = scanStartedAtRef.current
      ? capturedAt - scanStartedAtRef.current
      : undefined;
    const frameColor = analysisResult?.color ?? fallbackColor;

    return {
      id: `${capturedAt}-${captureMode}`,
      dataUrl: canvas.toDataURL('image/jpeg', 0.78),
      color: frameColor,
      time: formatClock(now),
      captureMode,
      capturedAfterMs,
      capturedAtIso: now.toISOString(),
      startedAtIso: scanStartedAtIsoRef.current ?? undefined,
      sharpnessScore,
      signalScore,
      centerScore,
      pixelCount: analysisResult?.count ?? 0,
      centerDirection: getCenterDirection(
        analysisResult?.offsetX ?? null,
        analysisResult?.offsetY ?? null,
      ),
      hsvText: formatHsvText(analysisResult),
      cameraSharpnessScore: cameraSharpnessScoreRef.current,
      cameraIsSharp: cameraIsSharpRef.current,
      cameraQualityScore: cameraQualityScoreRef.current,
      cameraIsGoodQuality: cameraIsGoodQualityRef.current,
      cameraQualityFrames: cameraQualityFramesRef.current,
      cameraSharpFrames: cameraSharpFramesRef.current,
      cameraSharpFramesRequired: REQUIRED_SHARP_FRAMES,
      cameraFramesAnalyzed: cameraFramesAnalyzedRef.current,
      cameraSharpnessThreshold: SHARPNESS_THRESHOLD,
      cameraBrightness: cameraBrightnessRef.current,
      cameraContrast: cameraContrastRef.current,
      cameraIsWellExposed: cameraIsWellExposedRef.current,
      cameraHasEnoughContrast: cameraHasEnoughContrastRef.current,
      cameraSharpnessRegion: cameraSharpnessRegionRef.current,
      cameraMotionScore: cameraMotionScoreRef.current,
      cameraIsStable: cameraIsStableRef.current,
      cameraStableFrames: cameraStableFramesRef.current,
      firstSharpAfterMs: firstSharpAfterMsRef.current,
      firstGoodQualityAfterMs: firstGoodQualityAfterMsRef.current,
      burstCount,
      quality: markerBonus + sharpnessScore * 3 + centerScore * 2 + signalScore,
    };
  }

  async function captureBestBurstPhoto(
    color: DetectedColor,
    captureMode: CaptureMode = 'Automatisch',
  ) {
    if (burstInProgressRef.current) {
      return;
    }

    burstInProgressRef.current = true;
    let bestFrame: (CapturedPhoto & { quality: number }) | null = null;

    try {
      for (let frame = 0; frame < BURST_FRAME_COUNT; frame += 1) {
        if (!burstInProgressRef.current || (!streamRef.current && !usesNativeIosCameraRef.current)) {
          return;
        }

        setStatusText(
          `Burst-Aufnahme ${frame + 1}/${BURST_FRAME_COUNT}: waehle das schaerfste Bild.`,
        );

        const burstFrame = captureFramePhoto(color, captureMode, BURST_FRAME_COUNT);

        if (burstFrame && (!bestFrame || burstFrame.quality > bestFrame.quality)) {
          bestFrame = burstFrame;
        }

        if (frame < BURST_FRAME_COUNT - 1) {
          await wait(BURST_FRAME_DELAY_MS);
        }
      }

      if (!bestFrame) {
        setStatusText('Burst konnte kein Foto speichern. Bitte Marker erneut suchen.');
        return;
      }

      const { quality: _quality, ...photo } = bestFrame;
      setPhotos((currentPhotos) => [photo, ...currentPhotos].slice(0, maxPhotos));
      setStatusText(
        `${color} gespeichert: bestes aus ${BURST_FRAME_COUNT} Bildern, Schaerfe ${photo.sharpnessScore ?? 0}%, Position ${photo.centerScore ?? 0}%.`,
      );
    } finally {
      burstInProgressRef.current = false;
    }
  }

  async function captureManualPhoto() {
    if (!cameraLive) {
      setStatusText('Starte zuerst die Kamera, bevor du ein Foto aufnimmst.');
      return false;
    }

    if (
      requireCameraSharpnessRef.current &&
      (!cameraIsGoodQualityRef.current || !cameraIsStableRef.current)
    ) {
      setStatusText('Foto noch gesperrt: Halte Kamera und Zielkasten kurz ruhig.');
      return false;
    }

    lastCaptureAtRef.current = Date.now();
    vibrateCaptureConfirmation();
    void playSignal();
    await captureBestBurstPhoto(detectedColor ?? 'Blau', 'Manuell');
    return true;
  }

  function scanFrame() {
    if (burstInProgressRef.current) {
      return;
    }

    const imageData = captureFrameForAnalysis();
    if (!imageData) {
      return;
    }

    const result = analyseBlueSticker(imageData);
    setSignalScore(result.score);
    setDetectedColor(result.color);
    setPixelCount(result.count);
    setSharpnessScore(result.sharpnessScore);
    setCenterScore(result.centerScore);
    setCenterDirection(getCenterDirection(result.offsetX, result.offsetY));
    setHsvText(formatHsvText(result));

    if (!result.color) {
      stableFramesRef.current = 0;
      setCenterDirection('-');
      vibrateForSearch();
      setStatusText('Kein blauer Marker erkannt. Zeige einen kompakten blauen Punkt ins Bild.');
      return;
    }

    const markerIsLargeEnough = result.count >= MIN_MARKER_PIXELS;
    const markerIsNotTooClose = result.count <= MAX_MARKER_PIXELS;
    const markerDistanceIsReady = markerIsLargeEnough && markerIsNotTooClose;
    const signalIsReady = result.score >= CAPTURE_SIGNAL_SCORE;
    const imageIsSharp = result.sharpnessScore >= CAPTURE_SHARPNESS_SCORE;
    const cameraQualityIsGoodEnough =
      !requireCameraSharpnessRef.current ||
      (cameraIsGoodQualityRef.current && cameraIsStableRef.current);
    const markerIsCentered = result.centerScore >= CAPTURE_CENTER_SCORE;
    const guidanceScore = Math.min(
      result.score,
      markerDistanceIsReady ? result.sharpnessScore : result.score,
      result.centerScore,
    );

    if (
      !markerDistanceIsReady ||
      !signalIsReady ||
      !imageIsSharp ||
      !markerIsCentered ||
      !cameraQualityIsGoodEnough
    ) {
      stableFramesRef.current = 0;
      vibrateForGuidance(guidanceScore);

      if (!markerIsLargeEnough) {
        setStatusText(
          `${result.color} leicht erkannt. Die Haptik piept jetzt schneller.`,
        );
        return;
      }

      if (!markerIsNotTooClose) {
        setStatusText(
          `${result.color} sehr gross im Bild. Geh etwas weiter weg, bis der Abstand passt.`,
        );
        return;
      }

      if (!markerIsCentered) {
        setStatusText(
          `${getCenterDirection(result.offsetX, result.offsetY)}. Der Sticker soll grob mittig und nicht am Rand abgeschnitten sein.`,
        );
        return;
      }

      if (!signalIsReady) {
        setStatusText(
          `${result.color} erkannt. Halte den Marker ruhig, bis Bild und Signal passen.`,
        );
        return;
      }

      if (!cameraQualityIsGoodEnough) {
        if (!cameraIsStableRef.current) {
          setStatusText(
            `${result.color} erkannt. Kamera noch kurz ruhig halten.`,
          );
          return;
        }

        if (!cameraIsSharpRef.current) {
          setStatusText(
            `${result.color} erkannt. Zielkasten noch ruhig halten, bis die Schaerfe stabil ist.`,
          );
          return;
        }

        if (!cameraIsWellExposedRef.current) {
          setStatusText(
            `${result.color} erkannt. Zielkasten ist zu dunkel oder ueberbelichtet.`,
          );
          return;
        }

        if (!cameraHasEnoughContrastRef.current) {
          setStatusText(
            `${result.color} erkannt. Zielkasten hat noch zu wenig Detail/Kontrast.`,
          );
          return;
        }

        setStatusText(
          `${result.color} erkannt. Qualitaet im Zielkasten wird noch stabilisiert.`,
        );
        return;
      }

      setStatusText(
        `${result.color} gut erkannt, aber das Bild ist noch nicht scharf genug.`,
      );
      return;
    }

    vibrateForGuidance(100);
    stableFramesRef.current += 1;
    setStatusText(
      `${result.color} scharf erkannt (${stableFramesRef.current}/${REQUIRED_STABLE_FRAMES}).`,
    );

    const outsideCooldown =
      Date.now() - lastCaptureAtRef.current > CAPTURE_COOLDOWN_MS;

    if (
      stableFramesRef.current >= REQUIRED_STABLE_FRAMES &&
      outsideCooldown &&
      !autoCaptureEnabledRef.current
    ) {
      setStatusText(`${result.color} scharf erkannt. Manuelle Aufnahme ist bereit.`);
      return;
    }

    if (
      stableFramesRef.current >= REQUIRED_STABLE_FRAMES &&
      outsideCooldown &&
      autoCaptureEnabledRef.current
    ) {
      lastCaptureAtRef.current = Date.now();
      stableFramesRef.current = 0;
      setStatusText(`${result.color} scharf erkannt. Ton + Burst-Foto werden ausgeloest.`);
      vibrateCaptureConfirmation();
      void playSignal();
      void captureBestBurstPhoto(result.color, 'Automatisch');
    }
  }

  return {
    analysisCanvasRef,
    captureManualPhoto,
    cameraBrightness,
    cameraContrast,
    cameraFramesAnalyzed,
    cameraHasEnoughContrast,
    cameraIsStable,
    cameraIsGoodQuality,
    cameraLive,
    cameraIsSharp,
    cameraIsWellExposed,
    cameraQualityFrames,
    cameraQualityScore,
    cameraSharpFrames,
    cameraSharpFramesRequired: REQUIRED_SHARP_FRAMES,
    cameraSharpnessRegion,
    cameraSharpnessScore,
    cameraSharpnessThreshold: SHARPNESS_THRESHOLD,
    cameraMotionScore,
    cameraStableFrames,
    cameraStableFramesRequired: REQUIRED_CAMERA_STABLE_FRAMES,
    centerDirection,
    centerScore,
    detectedColor,
    deletePhoto,
    errorText,
    firstSharpAfterMs,
    firstGoodQualityAfterMs,
    focusRegionRef,
    hapticsAvailable: getNativeDevice() !== null || typeof navigator.vibrate === 'function',
    hsvText,
    isLowLight: cameraBrightness > 0 && cameraBrightness < BRIGHTNESS_MIN,
    latestPhotoTime: photos[0]?.time ?? '-',
    photos,
    photoCanvasRef,
    pixelCount,
    playSignal,
    sharpnessCanvasRef,
    sharpnessScore,
    signalScore,
    startCamera,
    statusText,
    stopCamera,
    torchAvailable,
    torchEnabled,
    torchError,
    toggleTorch,
    usesNativePreview,
    vibrateCaptureConfirmation,
    videoRef,
    nativePreviewImageRef,
  };
}

export type BlueStickerCameraTracking = ReturnType<typeof useBlueStickerCameraTracking>;
