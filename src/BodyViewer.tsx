import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Engine,
  Scene,
  ArcRotateCamera,
  HemisphericLight,
  Vector3,
  Color3,
  Color4,
  SceneLoader,
  MeshBuilder,
  StandardMaterial,
  Animation,
  type AbstractMesh,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import CameraScanner from './components/CameraScanner';

const LONG_PRESS_MS = 500;
const LONG_PRESS_MAX_MOVE = 10;
const SPOT_DIAMETER = 0.016;
const HITBOX_DIAMETER = 0.08;
const SPOTS_STORAGE_KEY = 'hdt-spots-data';

type SavedSpot = {
  id: string;
  localPosition: { x: number; y: number; z: number };
  parentMeshName: string;
};

function BodyViewer() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const modelMeshIds = useRef(new Set<string>());
  const addModeRef = useRef(false);
  const spotsRef = useRef<AbstractMesh[]>([]);

  const [addMode, setAddMode] = useState(false);
  const [activeSpotId, setActiveSpotId] = useState<string | null>(null);
  const navigate = useNavigate();

  // Keep ref in sync with state so the pointer handler can read it
  useEffect(() => {
    addModeRef.current = addMode;
  }, [addMode]);

  const toggleAddMode = useCallback(() => {
    setAddMode((prev) => !prev);
  }, []);

  const closeScannerModal = useCallback(() => {
    setActiveSpotId(null);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.style.touchAction = 'none';

    const engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
    });
    engineRef.current = engine;

    const scene = new Scene(engine);
    sceneRef.current = scene;
    scene.clearColor = new Color4(0.06, 0.065, 0.09, 1);

    /* ── Temporary camera ───────────────────────────────── */
    const tempCam = new ArcRotateCamera(
      'temp', 0, Math.PI / 2, 5, Vector3.Zero(), scene,
    );
    tempCam.attachControl(canvas, true);

    /* ── Lights ──────────────────────────────────────────── */
    const mainLight = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene);
    mainLight.intensity = 1.1;
    const fillLight = new HemisphericLight('fill', new Vector3(0, -0.5, -1), scene);
    fillLight.intensity = 0.5;

    /* ── Pivot marker (hidden) ──────────────────────────── */
    const pivotMarker = MeshBuilder.CreateSphere('pivotMarker', { diameter: 0.02 }, scene);
    const pivotMat = new StandardMaterial('pivotMat', scene);
    pivotMat.emissiveColor = new Color3(0.3, 0.55, 1);
    pivotMat.disableLighting = true;
    pivotMarker.material = pivotMat;
    pivotMarker.isPickable = false;
    pivotMarker.setEnabled(false);

    /* ── Shared green material for spots ─────────────────── */
    const spotMat = new StandardMaterial('spotMat', scene);
    spotMat.emissiveColor = new Color3(0.15, 0.85, 0.3);
    spotMat.diffuseColor = new Color3(0.15, 0.85, 0.3);
    spotMat.disableLighting = true;
    spotMat.zOffset = -2; // Pulls the material towards the camera during depth test to prevent z-fighting without showing through the body

    function createSpotMesh(id: string, localPos: Vector3, parentMesh: AbstractMesh) {
      // Invisible hitbox for much easier clicking
      const hitbox = MeshBuilder.CreateSphere(id, { diameter: HITBOX_DIAMETER }, scene);
      hitbox.visibility = 0;
      hitbox.isPickable = true;
      hitbox.parent = parentMesh;
      hitbox.position = localPos;

      // Visual spot
      const spot = MeshBuilder.CreateSphere(id + '_visual', {
        diameter: SPOT_DIAMETER,
      }, scene);
      spot.material = spotMat;
      spot.isPickable = false;
      spot.parent = hitbox;

      spotsRef.current.push(hitbox);
    }

    /* ── Load GLB model ─────────────────────────────────── */
    SceneLoader.ImportMeshAsync('', '/models/', 'untitled.glb', scene).then(
      (result) => {
        for (const mesh of result.meshes) {
          modelMeshIds.current.add(mesh.uniqueId.toString());
        }

        // Restore saved spots
        try {
          const storedSpotsStr = window.localStorage.getItem(SPOTS_STORAGE_KEY);
          if (storedSpotsStr) {
            const storedSpots = JSON.parse(storedSpotsStr) as SavedSpot[];
            for (const s of storedSpots) {
              const parentMesh = scene.getMeshByName(s.parentMeshName);
              if (parentMesh) {
                createSpotMesh(
                  s.id,
                  new Vector3(s.localPosition.x, s.localPosition.y, s.localPosition.z),
                  parentMesh
                );
              }
            }
          }
        } catch (e) {
          console.error('Failed to load saved spots', e);
        }

        scene.createDefaultCameraOrLight(true, true, true);

        const cam = scene.activeCamera as ArcRotateCamera;
        if (cam) {
          cam.alpha = -Math.PI / 2;
          cam.beta = Math.PI / 2.2;
          cam.lowerRadiusLimit = 0.3;
          cam.upperRadiusLimit = 20;
          cam.wheelDeltaPercentage = 0.02;
          cam.pinchDeltaPercentage = 0.004;
          cam.panningSensibility = 0; // Disable panning (moving the model)
          cam.minZ = 0.01;
          cam.attachControl(canvas, true);
        }
        tempCam.dispose();

        /* ── Pointer logic ──────────────────────────────── */
        let longPressTimer: number | null = null;
        let pressStartX = 0;
        let pressStartY = 0;
        let pointerMoved = false;

        function clearLongPress() {
          if (longPressTimer !== null) {
            window.clearTimeout(longPressTimer);
            longPressTimer = null;
          }
        }

        function pickOnModel(clientX: number, clientY: number) {
          if (!canvas) return null;
          const rect = canvas.getBoundingClientRect();
          return scene.pick(
            clientX - rect.left,
            clientY - rect.top,
            (m) => modelMeshIds.current.has(m.uniqueId.toString()),
          );
        }

        function pickOnSpots(clientX: number, clientY: number) {
          if (!canvas) return null;
          const rect = canvas.getBoundingClientRect();
          return scene.pick(
            clientX - rect.left,
            clientY - rect.top,
            (m) => m.name.startsWith('spot_')
          );
        }

        function handlePointerDown(e: PointerEvent) {
          pressStartX = e.clientX;
          pressStartY = e.clientY;
          pointerMoved = false;

          if (!addModeRef.current) {
            clearLongPress();
            longPressTimer = window.setTimeout(() => {
              trySetPivot(e);
            }, LONG_PRESS_MS);
          }
        }

        function handlePointerMove(e: PointerEvent) {
          const dx = e.clientX - pressStartX;
          const dy = e.clientY - pressStartY;
          if (Math.hypot(dx, dy) > LONG_PRESS_MAX_MOVE) {
            pointerMoved = true;
            clearLongPress();
          }
        }

        function handlePointerUp(e: PointerEvent) {
          clearLongPress();

          if (!pointerMoved) {
            if (addModeRef.current) {
              placeSpot(e);
            } else {
              // Not in add mode, check if we clicked a spot to open modal
              const spotPick = pickOnSpots(e.clientX, e.clientY);
              if (spotPick?.hit && spotPick.pickedMesh) {
                setActiveSpotId(spotPick.pickedMesh.name);
              }
            }
          }
        }

        function trySetPivot(e: PointerEvent) {
          const activeCam = scene.activeCamera as ArcRotateCamera | null;
          if (!activeCam) return;

          const spotPick = pickOnSpots(e.clientX, e.clientY);
          if (spotPick?.hit) return; // Don't set pivot on spots

          const pick = pickOnModel(e.clientX, e.clientY);
          if (!pick?.hit || !pick.pickedPoint) return;

          const target = pick.pickedPoint.clone();
          pivotMarker.position = target.clone();
          pivotMarker.setEnabled(true);
          setTimeout(() => pivotMarker.setEnabled(false), 1500);

          const startTarget = activeCam.target.clone();
          const anim = new Animation(
            'pivotAnim', 'target', 60,
            Animation.ANIMATIONTYPE_VECTOR3,
            Animation.ANIMATIONLOOPMODE_CONSTANT,
          );
          anim.setKeys([
            { frame: 0, value: startTarget },
            { frame: 20, value: target },
          ]);
          activeCam.animations = [anim];
          scene.beginAnimation(activeCam, 0, 20, false);
        }

        function placeSpot(e: PointerEvent) {
          const pick = pickOnModel(e.clientX, e.clientY);
          if (!pick?.hit || !pick.pickedPoint || !pick.getNormal(true) || !pick.pickedMesh) return;

          const point = pick.pickedPoint;
          const normal = pick.getNormal(true)!;
          const spotId = `spot_${Date.now()}`;

          // Offset slightly along the surface normal so it sits ON the skin
          const worldPos = point.add(normal.scale(SPOT_DIAMETER * 0.3));
          
          const invWorld = pick.pickedMesh.getWorldMatrix().clone().invert();
          const localPos = Vector3.TransformCoordinates(worldPos, invWorld);

          createSpotMesh(spotId, localPos, pick.pickedMesh);

          // Save to localStorage
          try {
            const storedStr = window.localStorage.getItem(SPOTS_STORAGE_KEY);
            const savedSpots: SavedSpot[] = storedStr ? JSON.parse(storedStr) : [];
            savedSpots.push({
              id: spotId,
              localPosition: { x: localPos.x, y: localPos.y, z: localPos.z },
              parentMeshName: pick.pickedMesh.name,
            });
            window.localStorage.setItem(SPOTS_STORAGE_KEY, JSON.stringify(savedSpots));
          } catch (e) {
            console.error('Failed to save spot', e);
          }
        }

        canvas.addEventListener('pointerdown', handlePointerDown);
        canvas.addEventListener('pointermove', handlePointerMove);
        canvas.addEventListener('pointerup', handlePointerUp);
        canvas.addEventListener('pointercancel', () => clearLongPress());

        (canvas as any).__cleanupPointers = () => {
          canvas.removeEventListener('pointerdown', handlePointerDown);
          canvas.removeEventListener('pointermove', handlePointerMove);
          canvas.removeEventListener('pointerup', handlePointerUp);
        };
      },
    ).catch((err) => {
      console.error('GLB load failed:', err);
    });

    /* ── Render loop ────────────────────────────────────── */
    engine.runRenderLoop(() => scene.render());

    const handleResize = () => engine.resize();
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      (canvas as any).__cleanupPointers?.();
      engine.stopRenderLoop();
      scene.dispose();
      engine.dispose();
      engineRef.current = null;
      sceneRef.current = null;
    };
  }, []);

  return (
    <div className="viewer-page">
      <header className="viewer-header">
        <button
          type="button"
          className="viewer-back-btn"
          onClick={() => navigate('/')}
          aria-label="Zurück zur Startseite"
        >
          ← Zurück
        </button>
        <h1 className="viewer-title">3D Körpermodell</h1>

        <button
          type="button"
          className={`viewer-add-btn ${addMode ? 'active' : ''}`}
          onClick={toggleAddMode}
        >
          {addMode ? '✕ Fertig' : '＋ Add'}
        </button>
      </header>

      <div className="viewer-hint">
        {addMode
          ? 'Tippe auf das Modell, um einen Fleck zu setzen'
          : 'Ziehen zum Drehen · Lang drücken für Drehpunkt · Scrollen zum Zoomen'}
      </div>

      <canvas
        ref={canvasRef}
        className={`viewer-canvas ${addMode ? 'add-cursor' : ''}`}
        tabIndex={0}
      />

      {/* ── Modal for CameraScanner ─────────────────────── */}
      {activeSpotId && (
        <div className="scanner-modal-overlay">
          <div className="scanner-modal-content">
            <CameraScanner spotId={activeSpotId} onClose={closeScannerModal} />
          </div>
        </div>
      )}
    </div>
  );
}

export default BodyViewer;
