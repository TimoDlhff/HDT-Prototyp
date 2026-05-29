import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArcRotateCamera,
  Color3,
  Color4,
  Engine,
  HemisphericLight,
  Material,
  Mesh,
  PointsCloudSystem,
  Scene,
  SceneLoader,
  StandardMaterial,
  Vector3,
  VertexBuffer,
  VertexData,
  type AbstractMesh,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';

type SampledPointCloud = {
  points: Vector3[];
  min: Vector3;
  max: Vector3;
  center: Vector3;
  size: Vector3;
};

type MeshTriangles = {
  triangles: Array<[Vector3, Vector3, Vector3]>;
  cumulativeAreas: number[];
  totalArea: number;
};

function seededRandom(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function collectTriangles(meshes: AbstractMesh[]): MeshTriangles {
  const triangles: Array<[Vector3, Vector3, Vector3]> = [];
  const cumulativeAreas: number[] = [];
  let totalArea = 0;

  for (const abstractMesh of meshes) {
    if (!(abstractMesh instanceof Mesh) || abstractMesh.getTotalVertices() === 0) {
      continue;
    }

    const positions = abstractMesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) {
      continue;
    }

    const indices = abstractMesh.getIndices();
    const world = abstractMesh.computeWorldMatrix(true);
    const vertexAt = (vertexIndex: number) => Vector3.TransformCoordinates(
      new Vector3(
        positions[vertexIndex * 3],
        positions[vertexIndex * 3 + 1],
        positions[vertexIndex * 3 + 2],
      ),
      world,
    );

    if (indices?.length) {
      for (let index = 0; index < indices.length - 2; index += 3) {
        const a = vertexAt(indices[index]);
        const b = vertexAt(indices[index + 1]);
        const c = vertexAt(indices[index + 2]);
        const area = Vector3.Cross(b.subtract(a), c.subtract(a)).length() * 0.5;

        if (area <= 0.0000001) {
          continue;
        }

        triangles.push([a, b, c]);
        totalArea += area;
        cumulativeAreas.push(totalArea);
      }
      continue;
    }

    for (let index = 0; index < positions.length / 3 - 2; index += 3) {
      const a = vertexAt(index);
      const b = vertexAt(index + 1);
      const c = vertexAt(index + 2);
      const area = Vector3.Cross(b.subtract(a), c.subtract(a)).length() * 0.5;

      if (area <= 0.0000001) {
        continue;
      }

      triangles.push([a, b, c]);
      totalArea += area;
      cumulativeAreas.push(totalArea);
    }
  }

  return { triangles, cumulativeAreas, totalArea };
}

function chooseTriangleIndex(cumulativeAreas: number[], targetArea: number) {
  let low = 0;
  let high = cumulativeAreas.length - 1;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (cumulativeAreas[mid] < targetArea) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  return low;
}

function sampleSurfacePoints(meshes: AbstractMesh[], pointCount: number): SampledPointCloud {
  const { triangles, cumulativeAreas, totalArea } = collectTriangles(meshes);
  const random = seededRandom(pointCount * 2654435761);
  const points: Vector3[] = [];
  const min = new Vector3(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
  const max = new Vector3(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY);

  if (!triangles.length || totalArea <= 0) {
    return {
      points,
      min: Vector3.Zero(),
      max: Vector3.Zero(),
      center: Vector3.Zero(),
      size: Vector3.Zero(),
    };
  }

  for (let index = 0; index < pointCount; index += 1) {
    const triangle = triangles[chooseTriangleIndex(cumulativeAreas, random() * totalArea)];
    let u = random();
    let v = random();

    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }

    const [a, b, c] = triangle;
    const point = a
      .add(b.subtract(a).scale(u))
      .add(c.subtract(a).scale(v));

    points.push(point);
    min.minimizeInPlace(point);
    max.maximizeInPlace(point);
  }

  const center = min.add(max).scale(0.5);
  const size = max.subtract(min);

  return { points, min, max, center, size };
}

function frameCamera(camera: ArcRotateCamera, cloud: SampledPointCloud) {
  const maxDimension = Math.max(cloud.size.x, cloud.size.y, cloud.size.z, 0.5);
  camera.alpha = -Math.PI / 2;
  camera.beta = Math.PI / 2.2;
  camera.target = cloud.center;
  camera.radius = Math.max(maxDimension * 2.15, 1.1);
  camera.lowerRadiusLimit = Math.max(maxDimension * 0.16, 0.18);
  camera.upperRadiusLimit = Math.max(maxDimension * 5, 4);
}

function createBodySurfaceMesh(
  sourceMeshes: AbstractMesh[],
  scene: Scene,
  material: StandardMaterial,
) {
  const { triangles } = collectTriangles(sourceMeshes);
  const positions: number[] = [];
  const indices: number[] = [];

  triangles.forEach(([a, b, c], triangleIndex) => {
    const vertexIndex = triangleIndex * 3;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    indices.push(vertexIndex, vertexIndex + 1, vertexIndex + 2);
  });

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.normals = normals;

  const mesh = new Mesh('bodyPointVisibleSurface', scene);
  vertexData.applyToMesh(mesh);
  mesh.material = material;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.renderingGroupId = 0;

  return mesh;
}

function applyModelStyle(meshes: AbstractMesh[], opacity: number, visible: boolean) {
  const alpha = visible ? opacity : 0;

  for (const mesh of meshes) {
    mesh.isVisible = visible;
    mesh.visibility = alpha;

    if (!mesh.material) {
      continue;
    }

    mesh.material.alpha = alpha;
    mesh.material.transparencyMode = Material.MATERIAL_ALPHABLEND;
    mesh.material.disableDepthWrite = true;
  }
}

function BodyPointModel() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<ArcRotateCamera | null>(null);
  const meshesRef = useRef<AbstractMesh[]>([]);
  const surfaceMeshRef = useRef<Mesh | null>(null);
  const pcsRef = useRef<PointsCloudSystem | null>(null);
  const cloudRef = useRef<SampledPointCloud | null>(null);

  const [pointCount, setPointCount] = useState(2400);
  const [modelOpacity, setModelOpacity] = useState(1);
  const [modelVisible, setModelVisible] = useState(true);
  const [loadedPoints, setLoadedPoints] = useState(0);
  const [modelReady, setModelReady] = useState(false);
  const [statusText, setStatusText] = useState('Modell wird geladen');
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.style.touchAction = 'none';

    const engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
    });
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.045, 0.055, 0.07, 1);

    const camera = new ArcRotateCamera(
      'bodyPointCamera',
      -Math.PI / 2,
      Math.PI / 2.2,
      5,
      Vector3.Zero(),
      scene,
    );
    camera.attachControl(canvas, true);
    camera.wheelDeltaPercentage = 0.02;
    camera.pinchDeltaPercentage = 0.004;
    camera.panningSensibility = 0;
    camera.minZ = 0.01;

    const keyLight = new HemisphericLight('bodyPointKey', new Vector3(0, 1, 0.25), scene);
    keyLight.intensity = 1.18;
    const fillLight = new HemisphericLight('bodyPointFill', new Vector3(0, -0.6, -1), scene);
    fillLight.intensity = 0.46;

    sceneRef.current = scene;
    cameraRef.current = camera;

    let disposed = false;

    SceneLoader.ImportMeshAsync('', '/models/', 'untitled.glb', scene)
      .then((result) => {
        if (disposed) {
          return;
        }

        const meshList = result.meshes.filter((mesh) => (
          mesh instanceof Mesh &&
          mesh.getTotalVertices() > 0 &&
          Boolean(mesh.getVerticesData(VertexBuffer.PositionKind))
        ));

        meshesRef.current = meshList;
        const bodyMaterial = new StandardMaterial('bodyPointBodyMaterial', scene);
        bodyMaterial.diffuseColor = new Color3(0.32, 0.43, 0.48);
        bodyMaterial.emissiveColor = new Color3(0.32, 0.43, 0.48);
        bodyMaterial.specularColor = new Color3(0.08, 0.1, 0.11);
        bodyMaterial.disableLighting = true;
        bodyMaterial.alpha = modelOpacity;
        bodyMaterial.transparencyMode = Material.MATERIAL_ALPHABLEND;
        bodyMaterial.disableDepthWrite = true;
        bodyMaterial.backFaceCulling = false;

        for (const mesh of meshesRef.current) {
          mesh.isPickable = false;
          mesh.isVisible = false;
          mesh.visibility = 0;
        }

        const surfaceMesh = createBodySurfaceMesh(meshesRef.current, scene, bodyMaterial);
        surfaceMeshRef.current = surfaceMesh;
        applyModelStyle([surfaceMesh], modelOpacity, modelVisible);
        setModelReady(true);
        setStatusText('Punkte werden erzeugt');
      })
      .catch((error) => {
        if (disposed) {
          return;
        }

        console.error('GLB point model load failed:', error);
        setStatusText('Modell fehlt');
        setErrorText('Das GLB konnte nicht geladen werden.');
      });

    engine.runRenderLoop(() => scene.render());
    const handleResize = () => engine.resize();
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      window.removeEventListener('resize', handleResize);
      pcsRef.current?.dispose();
      engine.stopRenderLoop();
      scene.dispose();
      engine.dispose();
      sceneRef.current = null;
      cameraRef.current = null;
      meshesRef.current = [];
      surfaceMeshRef.current = null;
      pcsRef.current = null;
      cloudRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (surfaceMeshRef.current) {
      applyModelStyle([surfaceMeshRef.current], modelOpacity, modelVisible);
    }
  }, [modelOpacity, modelVisible]);

  useEffect(() => {
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!modelReady || !scene || !camera || meshesRef.current.length === 0) {
      return;
    }

    let disposed = false;
    setStatusText('Punkte werden erzeugt');

    window.setTimeout(async () => {
      if (disposed || !sceneRef.current || !cameraRef.current) {
        return;
      }

      pcsRef.current?.dispose();
      const cloud = sampleSurfacePoints(meshesRef.current, pointCount);

      if (!cloud.points.length) {
        setLoadedPoints(0);
        setStatusText('Keine Punkte gefunden');
        return;
      }

      const pcs = new PointsCloudSystem('bodySurfacePoints', 1.25, scene, { updatable: false });
      const minY = cloud.min.y;
      const height = Math.max(cloud.size.y, 0.01);

      pcs.addPoints(cloud.points.length, (particle: { position: Vector3; color: Color4 }, index: number) => {
        const point = cloud.points[index];
        const vertical = (point.y - minY) / height;
        particle.position = point;
        particle.color = new Color4(
          0.2 + vertical * 0.18,
          0.88 + vertical * 0.1,
          1,
          1,
        );
      });

      const mesh = await pcs.buildMeshAsync();
      if (disposed) {
        pcs.dispose();
        return;
      }

      mesh.alwaysSelectAsActiveMesh = true;
      mesh.renderingGroupId = 1;
      if (mesh.material) {
        mesh.material.disableDepthWrite = true;
      }
      pcsRef.current = pcs;
      cloudRef.current = cloud;
      frameCamera(camera, cloud);
      setLoadedPoints(cloud.points.length);
      setStatusText('Punktmodell bereit');
      window.setTimeout(() => scene.getEngine().resize(), 50);
    }, 80);

    return () => {
      disposed = true;
    };
  }, [pointCount, modelReady]);

  function resetCamera() {
    const cloud = cloudRef.current;
    const camera = cameraRef.current;
    if (!cloud || !camera) return;

    frameCamera(camera, cloud);
  }

  return (
    <main className="body-point-page">
      <header className="body-point-header">
        <Link to="/" className="anny-back-link">
          Start
        </Link>
        <div>
          <p>GLB Körpermodell</p>
          <h1>Punktmodell</h1>
        </div>
        <Link to="/3d-modell" className="body-point-header-link">
          3D Modell
        </Link>
      </header>

      <section className="body-point-toolbar" aria-label="GLB Punktmodell Steuerung">
        <label htmlFor="body-point-count">
          <span>Punkte</span>
          <select
            id="body-point-count"
            value={pointCount}
            onChange={(event) => setPointCount(Number(event.target.value))}
          >
            <option value={900}>900</option>
            <option value={2400}>2400</option>
            <option value={4200}>4200</option>
            <option value={6500}>6500</option>
          </select>
        </label>
        <label htmlFor="body-model-opacity">
          <span>Modell</span>
          <strong>{modelVisible ? `${Math.round(modelOpacity * 100)}%` : 'Aus'}</strong>
          <input
            id="body-model-opacity"
            type="range"
            min={0.45}
            max={1}
            step={0.01}
            value={modelOpacity}
            disabled={!modelVisible}
            onChange={(event) => setModelOpacity(Number(event.target.value))}
          />
        </label>
        <button type="button" onClick={() => setModelVisible((value) => !value)}>
          {modelVisible ? 'Mesh aus' : 'Mesh an'}
        </button>
        <button type="button" className="anny-secondary-button" onClick={resetCamera}>
          Center
        </button>
      </section>

      <section className="body-point-viewer" aria-label="GLB Körper Punktmodell Viewer">
        <canvas ref={canvasRef} className="body-point-canvas" tabIndex={0} />
        <div className="body-point-badge">{statusText}</div>
        {errorText && <div className="body-point-error">{errorText}</div>}
      </section>

      <section className="body-point-stats" aria-label="GLB Punktmodell Daten">
        <div>
          <span>Quelle</span>
          <strong>untitled.glb</strong>
        </div>
        <div>
          <span>Geladene Punkte</span>
          <strong>{loadedPoints.toLocaleString('de-DE')}</strong>
        </div>
        <div>
          <span>Darstellung</span>
          <strong>Mesh + Punkte</strong>
        </div>
      </section>
    </main>
  );
}

export default BodyPointModel;
