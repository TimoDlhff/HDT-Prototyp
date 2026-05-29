import BlueStickerTrackingView from './BlueStickerTrackingView';
import {
  DEFAULT_PHOTOS_STORAGE_KEY,
  useBlueStickerCameraTracking,
} from '../hooks/useBlueStickerCameraTracking';

export type CameraScannerProps = {
  spotId?: string;
  onClose?: () => void;
};

export default function CameraScanner({ spotId, onClose }: CameraScannerProps) {
  const storageKey = spotId
    ? `hdt-color-marker-spot-${spotId}-photos`
    : DEFAULT_PHOTOS_STORAGE_KEY;
  const tracking = useBlueStickerCameraTracking({ storageKey });

  return (
    <BlueStickerTrackingView
      tracking={tracking}
      title={spotId ? 'Fotos fuer diesen Punkt' : 'Farbmarker Kamera-Test'}
      intro="Einfache Demo: Die App erkennt nur kompakte blaue Marker per HSV-Farbanalyse. Schwarze, weisse, graue und hautfarbene Flaechen werden ignoriert."
      onClose={onClose}
    />
  );
}
