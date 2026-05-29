import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArcRotateCamera,
  Color4,
  Engine,
  HemisphericLight,
  PointsCloudSystem,
  Scene,
  Vector3,
} from '@babylonjs/core';
import {
  ANNY_CHARACTER_STORAGE_KEY,
  ANNY_POINT_CLOUD_ENDPOINT,
  type SavedAnnyCharacter,
} from './annyCharacter';

type PointCloudResponse = {
  pointCount: number;
  bounds: {
    min: number[];
    max: number[];
    center: number[];
    size: number[];
  };
  points: number[][];
};

function loadSavedCharacter() {
  try {
    const stored = window.localStorage.getItem(ANNY_CHARACTER_STORAGE_KEY);
    if (!stored) return null;

    return JSON.parse(stored) as SavedAnnyCharacter;
  } catch {
    return null;
  }
}

function framePointCamera(camera: ArcRotateCamera, cloud: PointCloudResponse) {
  const center = new Vector3(
    cloud.bounds.center[0],
    cloud.bounds.center[1],
    cloud.bounds.center[2],
  );
  const size = cloud.bounds.size;
  const maxDimension = Math.max(size[0], size[1], size[2], 0.25);

  camera.alpha = -Math.PI / 2;
  camera.beta = Math.PI / 2.18;
  camera.target = center;
  camera.radius = Math.max(maxDimension * 2.18, 0.65);
  camera.lowerRadiusLimit = Math.max(maxDimension * 0.18, 0.12);
  camera.upperRadiusLimit = Math.max(maxDimension * 5, 2.5);
}

function AnnyPointModel() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<ArcRotateCamera | null>(null);
  const pcsRef = useRef<PointsCloudSystem | null>(null);

  const [character, setCharacter] = useState<SavedAnnyCharacter | null>(() => loadSavedCharacter());
  const [pointCount, setPointCount] = useState(1800);
  const [loadedPoints, setLoadedPoints] = useState(0);
  const [statusText, setStatusText] = useState('Warte auf Charakter');
  const [errorText, setErrorText] = useState<string | null>(null);
  const payload = character?.payload;

  const savedAtText = useMemo(() => {
    if (!character?.savedAt) return '-';

    return new Intl.DateTimeFormat('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(character.savedAt));
  }, [character]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.style.touchAction = 'none';

    const engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
    });
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.045, 0.058, 0.07, 1);

    const camera = new ArcRotateCamera(
      'annyPointCamera',
      -Math.PI / 2,
      Math.PI / 2.18,
      4,
      Vector3.Zero(),
      scene,
    );
    camera.attachControl(canvas, true);
    camera.wheelDeltaPercentage = 0.02;
    camera.pinchDeltaPercentage = 0.004;
    camera.panningSensibility = 0;
    camera.minZ = 0.01;

    const keyLight = new HemisphericLight('annyPointKey', new Vector3(0, 1, 0.2), scene);
    keyLight.intensity = 1.15;
    const fillLight = new HemisphericLight('annyPointFill', new Vector3(0, -0.55, -1), scene);
    fillLight.intensity = 0.45;

    sceneRef.current = scene;
    cameraRef.current = camera;

    engine.runRenderLoop(() => scene.render());
    const handleResize = () => engine.resize();
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      pcsRef.current?.dispose();
      engine.stopRenderLoop();
      scene.dispose();
      engine.dispose();
      sceneRef.current = null;
      cameraRef.current = null;
      pcsRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!payload) {
      setStatusText('Kein Charakter gespeichert');
      setLoadedPoints(0);
      return;
    }

    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!scene || !camera) return;

    const controller = new AbortController();
    setStatusText('Punkte werden berechnet');
    setErrorText(null);

    fetch(`${ANNY_POINT_CLOUD_ENDPOINT}?count=${pointCount}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          const text = await response.text();
          throw new Error(text);
        }

        return response.json() as Promise<PointCloudResponse>;
      })
      .then(async (cloud) => {
        if (controller.signal.aborted) return;

        pcsRef.current?.dispose();
        const pcs = new PointsCloudSystem('annyCharacterPoints', 2.6, scene, { updatable: false });
        const minY = cloud.bounds.min[1];
        const height = Math.max(cloud.bounds.size[1], 0.01);

        pcs.addPoints(cloud.points.length, (particle: { position: Vector3; color: Color4 }, index: number) => {
          const point = cloud.points[index];
          const vertical = (point[1] - minY) / height;
          particle.position = new Vector3(point[0], point[1], point[2]);
          particle.color = new Color4(
            0.44 + vertical * 0.18,
            0.86 + vertical * 0.08,
            0.92,
            1,
          );
        });

        const mesh = await pcs.buildMeshAsync();
        mesh.alwaysSelectAsActiveMesh = true;
        pcsRef.current = pcs;
        framePointCamera(camera, cloud);
        setLoadedPoints(cloud.pointCount);
        setStatusText('Punktmodell bereit');
        window.setTimeout(() => scene.getEngine().resize(), 50);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;

        setLoadedPoints(0);
        setStatusText('Server offline');
        setErrorText(error instanceof Error ? error.message : 'Punktmodell konnte nicht geladen werden.');
      });

    return () => controller.abort();
  }, [payload, pointCount]);

  function reloadCharacter() {
    setCharacter(loadSavedCharacter());
  }

  function resetCamera() {
    const mesh = pcsRef.current?.mesh;
    const camera = cameraRef.current;
    if (!mesh || !camera) return;

    const bounds = mesh.getBoundingInfo().boundingBox;
    const center = bounds.centerWorld;
    const size = bounds.maximumWorld.subtract(bounds.minimumWorld);
    const maxDimension = Math.max(size.x, size.y, size.z, 0.25);

    camera.target = center;
    camera.radius = Math.max(maxDimension * 2.18, 0.65);
  }

  return (
    <main className="point-page">
      <header className="point-header">
        <Link to="/anny-einstellungen" className="anny-back-link">
          Editor
        </Link>
        <div>
          <p>Anny Body</p>
          <h1>Punktmodell</h1>
        </div>
        <button type="button" className="anny-secondary-button" onClick={reloadCharacter}>
          Reload
        </button>
      </header>

      <section className="point-toolbar" aria-label="Punktmodell Steuerung">
        <div>
          <span>Charakter</span>
          <strong>{character?.label ?? 'Nicht gespeichert'}</strong>
        </div>
        <div>
          <span>Gespeichert</span>
          <strong>{savedAtText}</strong>
        </div>
        <label htmlFor="point-count">
          <span>Punkte</span>
          <select
            id="point-count"
            value={pointCount}
            onChange={(event) => setPointCount(Number(event.target.value))}
          >
            <option value={800}>800</option>
            <option value={1800}>1800</option>
            <option value={3200}>3200</option>
            <option value={5000}>5000</option>
          </select>
        </label>
        <button type="button" onClick={resetCamera}>
          Center
        </button>
      </section>

      <section className="point-viewer" aria-label="Anny Punktmodell Viewer">
        <canvas ref={canvasRef} className="point-canvas" tabIndex={0} />
        <div className="point-badge">{statusText}</div>
        {errorText && (
          <div className="point-error">
            Anny Server starten: <code>npm run anny:server</code>
          </div>
        )}
        {!character && (
          <div className="point-empty">
            <Link to="/anny-einstellungen">Charakter im Editor speichern</Link>
          </div>
        )}
      </section>

      <section className="point-stats" aria-label="Punktmodell Daten">
        <div>
          <span>Geladene Punkte</span>
          <strong>{loadedPoints}</strong>
        </div>
        <div>
          <span>Quelle</span>
          <strong>naver/anny</strong>
        </div>
      </section>
    </main>
  );
}

export default AnnyPointModel;
