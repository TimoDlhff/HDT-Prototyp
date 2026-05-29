import { useEffect, useRef, useState } from 'react';
import { useBlueStickerCameraTracking } from './hooks/useBlueStickerCameraTracking';
import {
  CAPTURE_CENTER_SCORE,
  CAPTURE_SHARPNESS_SCORE,
  CAPTURE_SIGNAL_SCORE,
  MAX_MARKER_PIXELS,
  MIN_MARKER_PIXELS,
} from './tracking/blueStickerDetection';

const USERTEST_PHOTOS_STORAGE_KEY = 'hdt-usertest-blue-sticker-photos';

type UsertestCaptureMode = 'manual' | 'auto';
type UsertestView = 'start' | 'camera' | 'review' | 'result';

function formatPhotoDate(capturedAtIso: string | undefined, fallback: string) {
  if (!capturedAtIso) {
    return fallback;
  }

  const capturedAt = new Date(capturedAtIso);

  if (Number.isNaN(capturedAt.getTime())) {
    return fallback;
  }

  return new Intl.DateTimeFormat('de-DE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(capturedAt);
}

export default function UsertestPage() {
  const [view, setView] = useState<UsertestView>('start');
  const [cameraStartRequested, setCameraStartRequested] = useState(false);
  const [captureMode, setCaptureMode] = useState<UsertestCaptureMode>('manual');
  const [pendingPhotoId, setPendingPhotoId] = useState<string | null>(null);
  const [keptPhotoId, setKeptPhotoId] = useState<string | null>(null);
  const lastSeenPhotoIdRef = useRef<string | null>(null);
  const scanningWithAutoHaptics =
    view === 'camera' && captureMode === 'auto' && pendingPhotoId === null;
  const tracking = useBlueStickerCameraTracking({
    storageKey: USERTEST_PHOTOS_STORAGE_KEY,
    initialStatusText: 'Bereit. Tippe auf Test starten.',
    stoppedStatusText: 'Scan gestoppt.',
    autoCaptureEnabled: scanningWithAutoHaptics,
    hapticsEnabled: scanningWithAutoHaptics,
    requireCameraSharpness: true,
    maxPhotos: 30,
  });

  const latestPhotoId = tracking.photos[0]?.id;
  const pendingPhoto = pendingPhotoId
    ? tracking.photos.find((photo) => photo.id === pendingPhotoId) ?? null
    : null;
  const keptPhoto = keptPhotoId
    ? tracking.photos.find((photo) => photo.id === keptPhotoId) ?? null
    : null;
  const centerReady = tracking.cameraLive && tracking.centerScore >= CAPTURE_CENTER_SCORE;
  const steadyReady =
    tracking.cameraLive &&
    tracking.cameraIsStable &&
    tracking.cameraIsGoodQuality &&
    tracking.sharpnessScore >= CAPTURE_SHARPNESS_SCORE;
  const distanceReady =
    tracking.cameraLive &&
    tracking.pixelCount >= MIN_MARKER_PIXELS &&
    tracking.pixelCount <= MAX_MARKER_PIXELS &&
    tracking.signalScore >= CAPTURE_SIGNAL_SCORE;
  const captureReady = centerReady && steadyReady && distanceReady;
  const fulfilledCount = [centerReady, distanceReady, steadyReady].filter(Boolean).length;
  const shutterEnabled = view === 'camera' && captureReady && pendingPhotoId === null;
  const isReviewingPhoto = view === 'review' && pendingPhoto !== null;
  const keptPhotoDate = keptPhoto
    ? formatPhotoDate(keptPhoto.capturedAtIso, keptPhoto.time)
    : '';

  useEffect(() => {
    if (view !== 'camera' || !cameraStartRequested) {
      return;
    }

    setCameraStartRequested(false);
    void tracking.startCamera();
  }, [cameraStartRequested, view]);

  useEffect(() => {
    if (
      view !== 'camera' ||
      !latestPhotoId ||
      latestPhotoId === lastSeenPhotoIdRef.current
    ) {
      return;
    }

    lastSeenPhotoIdRef.current = latestPhotoId;
    setPendingPhotoId(latestPhotoId);
    setView('review');
  }, [latestPhotoId, view]);

  function handleStartTest() {
    setPendingPhotoId(null);
    setKeptPhotoId(null);
    lastSeenPhotoIdRef.current = tracking.photos[0]?.id ?? null;
    setView('camera');
    setCameraStartRequested(true);
  }

  function handleCaptureModeChange(nextMode: UsertestCaptureMode) {
    setCaptureMode(nextMode);
    lastSeenPhotoIdRef.current = tracking.photos[0]?.id ?? null;
  }

  function handleStopScan(nextView: UsertestView = 'start') {
    tracking.stopCamera();
    setCameraStartRequested(false);
    setPendingPhotoId(null);
    setKeptPhotoId(null);
    setView(nextView);
  }

  async function handleManualCapture() {
    if (!shutterEnabled) {
      return;
    }

    await tracking.captureManualPhoto();
  }

  function handleKeepPhoto() {
    if (pendingPhotoId) {
      setKeptPhotoId(pendingPhotoId);
      lastSeenPhotoIdRef.current = pendingPhotoId;
    }

    tracking.stopCamera();
    setCameraStartRequested(false);
    setPendingPhotoId(null);
    setView('result');
  }

  function handleDiscardPhoto() {
    if (pendingPhotoId) {
      tracking.deletePhoto(pendingPhotoId);
    }

    tracking.stopCamera();
    setCameraStartRequested(false);
    lastSeenPhotoIdRef.current = tracking.photos[0]?.id ?? null;
    setPendingPhotoId(null);
    setView('start');
  }

  function handleRestartTest() {
    tracking.stopCamera();
    setCameraStartRequested(false);
    setPendingPhotoId(null);
    setKeptPhotoId(null);
    setView('start');
  }

  if (view === 'start') {
    return (
      <div className="usertest-page">
        <section className="usertest-start">
          <button
            type="button"
            className="usertest-start-button"
            onClick={handleStartTest}
          >
            Test starten
          </button>
        </section>
      </div>
    );
  }

  return (
    <div
      className={`usertest-page usertest-page-camera is-${captureMode} ${view === 'camera' ? '' : 'is-reviewing'}`}
    >
      <div className="usertest-camera-layer" aria-hidden={isReviewingPhoto}>
        <header className="usertest-camera-top">
          <button
            type="button"
            className="usertest-icon-button usertest-close-button"
            onClick={() => handleStopScan()}
            aria-label="Scan abbrechen"
          >
            X
          </button>
          <button
            type="button"
            className={`usertest-icon-button usertest-flash-button ${tracking.torchEnabled ? 'is-active' : ''}`}
            onClick={() => void tracking.toggleTorch()}
            disabled={!tracking.cameraLive && !tracking.torchEnabled}
            aria-label={tracking.torchEnabled ? 'Blitz ausschalten' : 'Blitz einschalten'}
          >
            &#9889;
          </button>
        </header>

        <main className="usertest-camera-stage">
          <div className="usertest-mode-choice" role="group" aria-label="Scanmodus waehlen">
            <button
              type="button"
              className={captureMode === 'manual' ? 'is-active' : ''}
              onClick={() => handleCaptureModeChange('manual')}
            >
              Manuell
            </button>
            <button
              type="button"
              className={captureMode === 'auto' ? 'is-active' : ''}
              onClick={() => handleCaptureModeChange('auto')}
            >
              Auto
            </button>
          </div>

          <div className="usertest-viewfinder">
            <video
              ref={tracking.videoRef}
              className="usertest-camera-video"
              style={tracking.usesNativePreview ? { display: 'none' } : undefined}
              autoPlay
              muted
              playsInline
            />

            {/* Verstecktes Bild: dient nur als Decode-Puffer fuer die
                Analyse-Frames. Die sichtbare Vorschau ist die native Ebene. */}
            <img
              ref={tracking.nativePreviewImageRef}
              className="usertest-camera-video"
              style={{ display: 'none' }}
              alt=""
              aria-hidden="true"
            />

            <div className="usertest-focus-vignette" aria-hidden="true">
              <span className="usertest-focus-blur usertest-focus-blur-top" />
              <span className="usertest-focus-blur usertest-focus-blur-right" />
              <span className="usertest-focus-blur usertest-focus-blur-bottom" />
              <span className="usertest-focus-blur usertest-focus-blur-left" />
            </div>

            {tracking.cameraLive ? (
              <div
                ref={tracking.focusRegionRef}
                className="usertest-center-guide"
                aria-hidden="true"
              />
            ) : null}

            {!tracking.cameraLive ? (
              <div className="usertest-camera-placeholder">
                <strong>{tracking.errorText ? 'Kamera konnte nicht starten' : 'Kamera wird gestartet...'}</strong>
                {tracking.errorText ? <span>{tracking.errorText}</span> : null}
                {tracking.errorText ? (
                  <button type="button" onClick={() => setCameraStartRequested(true)}>
                    Erneut versuchen
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="usertest-readiness-row" aria-label="Aufnahmebedingungen">
            <span className="usertest-fulfilled-count">
              {fulfilledCount}/3 erfuellt!
            </span>
            <span
              className={`usertest-condition-pill ${centerReady ? 'is-ready' : 'is-blocked'}`}
            >
              Motiv mittig
            </span>
            <span
              className={`usertest-condition-pill ${distanceReady ? 'is-ready' : 'is-blocked'}`}
            >
              Abstand passt
            </span>
            <span
              className={`usertest-condition-pill ${steadyReady ? 'is-ready' : 'is-blocked'}`}
            >
              Kamera ruhig
            </span>
          </div>

          {captureMode === 'manual' ? (
            <button
              type="button"
              className="usertest-shutter-button"
              onClick={() => void handleManualCapture()}
              disabled={!shutterEnabled}
              aria-label="Foto aufnehmen"
            >
              <span aria-hidden="true" />
            </button>
          ) : null}
        </main>

      </div>

      {isReviewingPhoto ? (
        <section className="usertest-review-screen" aria-live="polite">
          <img src={pendingPhoto.dataUrl} alt="Aufgenommenes Bild" />
          <div className="usertest-review-actions">
            <button
              type="button"
              className="usertest-keep-button"
              onClick={handleKeepPhoto}
              aria-label="Bild behalten"
            >
              &#10003;
            </button>
            <button
              type="button"
              className="usertest-discard-button"
              onClick={handleDiscardPhoto}
              aria-label="Bild verwerfen"
            >
              X
            </button>
          </div>
        </section>
      ) : null}

      {view === 'result' && keptPhoto ? (
        <section className="usertest-result-screen" aria-live="polite">
          <img src={keptPhoto.dataUrl} alt="Gespeichertes Bild" />
          <span className="usertest-photo-date">{keptPhotoDate}</span>
          <button
            type="button"
            className="usertest-restart-button"
            onClick={handleRestartTest}
          >
            Zurueck zum Test starten
          </button>
        </section>
      ) : null}

      <canvas ref={tracking.analysisCanvasRef} hidden />
      <canvas ref={tracking.sharpnessCanvasRef} hidden />
      <canvas ref={tracking.photoCanvasRef} hidden />
    </div>
  );
}
