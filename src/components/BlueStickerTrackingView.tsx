import type { BlueStickerCameraTracking } from '../hooks/useBlueStickerCameraTracking';

type BlueStickerTrackingViewProps = {
  tracking: BlueStickerCameraTracking;
  title: string;
  intro?: string;
  onClose?: () => void;
  showCameraStartButton?: boolean;
  showStopButton?: boolean;
  showTestControls?: boolean;
  showGallery?: boolean;
  startButtonLabel?: string;
  onStop?: () => void;
};

export default function BlueStickerTrackingView({
  tracking,
  title,
  intro,
  onClose,
  showCameraStartButton = true,
  showStopButton = true,
  showTestControls = true,
  showGallery = true,
  startButtonLabel = 'Kamera starten',
  onStop,
}: BlueStickerTrackingViewProps) {
  const {
    analysisCanvasRef,
    cameraBrightness,
    cameraContrast,
    cameraHasEnoughContrast,
    cameraIsGoodQuality,
    cameraIsSharp,
    cameraIsWellExposed,
    cameraQualityFrames,
    cameraQualityScore,
    cameraSharpFrames,
    cameraSharpFramesRequired,
    cameraSharpnessScore,
    cameraSharpnessThreshold,
    cameraLive,
    centerDirection,
    centerScore,
    detectedColor,
    errorText,
    focusRegionRef,
    hapticsAvailable,
    hsvText,
    latestPhotoTime,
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
    vibrateCaptureConfirmation,
    videoRef,
  } = tracking;

  const hasControls = showCameraStartButton || showStopButton || showTestControls;

  return (
    <main className="app-shell camera-scanner-shell">
      <section className="card">
        {onClose && (
          <button type="button" onClick={onClose} style={{ marginBottom: '16px', background: '#475569' }}>
            x Schliessen
          </button>
        )}
        <h1>{title}</h1>
        {intro ? <p>{intro}</p> : null}

        <div className="video-box">
          <video ref={videoRef} autoPlay muted playsInline />
          {cameraLive ? (
            <div ref={focusRegionRef} className="center-guide" aria-hidden="true" />
          ) : null}
          {!cameraLive ? (
            <div className="video-placeholder">Kamera noch nicht gestartet</div>
          ) : null}
        </div>

        {hasControls ? (
          <div className="controls">
            {showCameraStartButton ? (
              <button type="button" onClick={() => void startCamera()} disabled={cameraLive}>
                {startButtonLabel}
              </button>
            ) : null}
            {showStopButton ? (
              <button type="button" onClick={onStop ?? (() => stopCamera())} disabled={!cameraLive}>
                Stoppen
              </button>
            ) : null}
            {showTestControls ? (
              <>
                <button type="button" onClick={() => void playSignal()}>
                  Ton testen
                </button>
                <button type="button" onClick={vibrateCaptureConfirmation}>
                  Vibration testen
                </button>
              </>
            ) : null}
          </div>
        ) : null}

        <div className="status-box">
          <strong>{statusText}</strong>
          <span>Signal: {signalScore}%</span>
          <span>Kasten-Qualitaet: {cameraIsGoodQuality ? 'true' : 'false'} ({cameraQualityScore}%)</span>
          <span>Kamera-Schaerfe: {cameraIsSharp ? 'true' : 'false'} ({cameraSharpnessScore}/{cameraSharpnessThreshold})</span>
          <span>Belichtung: {cameraBrightness} ({cameraIsWellExposed ? 'ok' : 'nicht ok'})</span>
          <span>Kontrast: {cameraContrast} ({cameraHasEnoughContrast ? 'ok' : 'zu niedrig'})</span>
          <span>Stabile Qualitaet-Frames: {cameraQualityFrames}/{cameraSharpFramesRequired}</span>
          <span>Stabile Schaerfe-Frames: {cameraSharpFrames}/{cameraSharpFramesRequired}</span>
          <span>Schaerfe: {sharpnessScore}%</span>
          <span>Position: {centerScore}%</span>
          <span>Hinweis: {centerDirection}</span>
          <span>Farbe: {detectedColor ?? '-'}</span>
          <span>HSV: {hsvText}</span>
          <span>Pixel: {pixelCount}</span>
          <span>Haptik: {hapticsAvailable ? 'aktiv' : 'nicht verfuegbar'}</span>
          <span>Letztes Foto: {latestPhotoTime}</span>
          <span>Gespeicherte Fotos: {photos.length}/5</span>
        </div>

        {errorText ? <p className="error-box">{errorText}</p> : null}
      </section>

      {showGallery ? (
        <section className="card">
          <h2>Letzte 5 Aufnahmen</h2>
          {photos.length > 0 ? (
            <div className="photo-grid">
              {photos.map((photo, index) => (
                <figure className="photo-card" key={photo.id}>
                  <img
                    className="photo"
                    src={photo.dataUrl}
                    alt={`Automatisch aufgenommen ${photo.color}`}
                  />
                  <figcaption>
                    {index + 1}. {photo.color} um {photo.time}
                    {photo.burstCount
                      ? ` - bestes aus ${photo.burstCount}, Schaerfe ${photo.sharpnessScore ?? 0}%, Position ${photo.centerScore ?? 0}%`
                      : ''}
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <div className="empty-photo">Noch kein Foto aufgenommen.</div>
          )}
        </section>
      ) : null}

      <canvas ref={analysisCanvasRef} hidden />
      <canvas ref={sharpnessCanvasRef} hidden />
      <canvas ref={photoCanvasRef} hidden />
    </main>
  );
}
