export const ANNY_CHARACTER_STORAGE_KEY = 'hdt-anny-character';
export const ANNY_PREVIEW_ENDPOINT = 'http://127.0.0.1:8787/preview.glb';
export const ANNY_POINT_CLOUD_ENDPOINT = 'http://127.0.0.1:8787/point-cloud.json';

export type SavedAnnyCharacter = {
  label: string;
  savedAt: string;
  payload: unknown;
};
