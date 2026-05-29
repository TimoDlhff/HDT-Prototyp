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
  MeshBuilder,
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

type MeshTriangles = {
  triangles: Array<[Vector3, Vector3, Vector3]>;
  cumulativeAreas: number[];
  totalArea: number;
};

type BodyBounds = {
  min: Vector3;
  max: Vector3;
  center: Vector3;
  size: Vector3;
  maxDimension: number;
};

type DataCluster = {
  id: string;
  label: string;
  detail: string;
  amount: string;
  normalizedPosition: { x: number; y: number; z: number };
  radius: number;
  color: Color3;
};

const MODEL_ROOT = '/models/';
const MODEL_FILE = 'untitled.glb';
const BASE_POINT_COUNT = 4200;
const EXTRA_CLUSTER_POINT_FACTOR = 1.55;
const WIRE_MATERIAL_NAME = 'dataBodyWireMaterial';

const DATA_CLUSTERS: DataCluster[] = [
  {
    id: 'shoulder',
    label: 'Hohe Aktivitaet',
    detail: 'Schulter / oberer Rumpf',
    amount: '15+',
    normalizedPosition: { x: 0.3, y: 0.72, z: -0.18 },
    radius: 0.13,
    color: new Color3(1, 0.05, 0.28),
  },
  {
    id: 'ribs',
    label: 'Mittlere Aktivitaet',
    detail: 'Seitlicher Rumpf',
    amount: '5-15',
    normalizedPosition: { x: 0.22, y: 0.48, z: -0.16 },
    radius: 0.1,
    color: new Color3(1, 0.18, 0.48),
  },
  {
    id: 'knee',
    label: 'Niedrige Aktivitaet',
    detail: 'Knie / Beinachse',
    amount: '1-5',
    normalizedPosition: { x: -0.1, y: 0.22, z: -0.12 },
    radius: 0.075,
    color: new Color3(0.72, 0.88, 1),
  },
];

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

function sampleSurfacePoints(meshes: AbstractMesh[], pointCount: number) {
  const { triangles, cumulativeAreas, totalArea } = collectTriangles(meshes);
  const random = seededRandom(13091991);
  const points: Vector3[] = [];

  if (!triangles.length || totalArea <= 0) {
    return points;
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
    points.push(a.add(b.subtract(a).scale(u)).add(c.subtract(a).scale(v)));
  }

  return points;
}

function getBounds(points: Vector3[]): BodyBounds {
  const min = new Vector3(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
  const max = new Vector3(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY);

  for (const point of points) {
    min.minimizeInPlace(point);
    max.maximizeInPlace(point);
  }

  if (!points.length) {
    min.copyFromFloats(-0.5, 0, -0.5);
    max.copyFromFloats(0.5, 1.8, 0.5);
  }

  const center = min.add(max).scale(0.5);
  const size = max.subtract(min);
  const maxDimension = Math.max(size.x, size.y, size.z, 0.5);

  return { min, max, center, size, maxDimension };
}

function positionFromBounds(cluster: DataCluster, bounds: BodyBounds) {
  return new Vector3(
    bounds.center.x + cluster.normalizedPosition.x * bounds.size.x,
    bounds.min.y + cluster.normalizedPosition.y * bounds.size.y,
    bounds.center.z + cluster.normalizedPosition.z * bounds.size.z,
  );
}

function strongestCluster(point: Vector3, bounds: BodyBounds) {
  let activeCluster: DataCluster | null = null;
  let strongestIntensity = 0;

  for (const cluster of DATA_CLUSTERS) {
    const center = positionFromBounds(cluster, bounds);
    const radius = cluster.radius * bounds.maxDimension;
    const distance = Vector3.Distance(point, center);
    const intensity = Math.max(0, 1 - distance / radius);

    if (intensity > strongestIntensity) {
      strongestIntensity = intensity;
      activeCluster = cluster;
    }
  }

  return { cluster: activeCluster, intensity: strongestIntensity };
}

function createDenseClusterPoints(points: Vector3[], bounds: BodyBounds, density: number) {
  const random = seededRandom(771238 + Math.round(density * 100));
  const densePoints: Array<{ position: Vector3; color: Color4; sizeBoost: number }> = [];

  if (density <= 1) {
    return densePoints;
  }

  for (const cluster of DATA_CLUSTERS) {
    const candidates = points
      .map((point) => ({ point, result: strongestCluster(point, bounds) }))
      .filter(({ result }) => result.cluster?.id === cluster.id && result.intensity > 0.2);
    const extraCount = Math.round(candidates.length * (density - 1) * EXTRA_CLUSTER_POINT_FACTOR);

    for (let index = 0; index < extraCount; index += 1) {
      const candidate = candidates[Math.floor(random() * candidates.length)];
      if (!candidate) {
        continue;
      }

      const jitter = new Vector3(
        (random() - 0.5) * bounds.maxDimension * 0.004,
        (random() - 0.5) * bounds.maxDimension * 0.004,
        (random() - 0.5) * bounds.maxDimension * 0.004,
      );
      densePoints.push({
        position: candidate.point.add(jitter),
        color: new Color4(
          Math.min(cluster.color.r + 0.18, 1),
          Math.min(cluster.color.g + 0.12, 1),
          Math.min(cluster.color.b + 0.16, 1),
          0.9,
        ),
        sizeBoost: 1 + candidate.result.intensity * 0.9,
      });
    }
  }

  return densePoints;
}

function frameDataCamera(camera: ArcRotateCamera, bounds: BodyBounds) {
  camera.alpha = -Math.PI / 2;
  camera.beta = Math.PI / 2.08;
  camera.fov = 0.52;
  camera.target = bounds.center.add(new Vector3(0, bounds.size.y * 0.04, 0));
  camera.radius = Math.max(bounds.maxDimension * 3.15, 4.2);
  camera.lowerRadiusLimit = Math.max(bounds.maxDimension * 1.15, 1.8);
  camera.upperRadiusLimit = Math.max(bounds.maxDimension * 6.5, 10);
  camera.minZ = 0.05;
  camera.maxZ = Math.max(bounds.maxDimension * 18, 80);
}

function hideSourceMeshes(meshes: AbstractMesh[]) {
  for (const mesh of meshes) {
    if (!(mesh instanceof Mesh) || mesh.getTotalVertices() === 0) {
      continue;
    }

    mesh.isVisible = false;
    mesh.isPickable = false;
  }
}

function createWireframeBodyMesh(sourceMeshes: AbstractMesh[], scene: Scene) {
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

  const wireMesh = new Mesh('dataBodyGeneratedWireframe', scene);
  vertexData.applyToMesh(wireMesh);

  const wireMaterial = new StandardMaterial(WIRE_MATERIAL_NAME, scene);
  wireMaterial.diffuseColor = new Color3(0.58, 0.72, 0.82);
  wireMaterial.emissiveColor = new Color3(0.42, 0.62, 0.76);
  wireMaterial.specularColor = new Color3(0.22, 0.34, 0.42);
  wireMaterial.alpha = 0.92;
  wireMaterial.wireframe = true;
  wireMaterial.transparencyMode = Material.MATERIAL_ALPHABLEND;
  wireMaterial.disableDepthWrite = false;
  wireMaterial.backFaceCulling = false;

  wireMesh.material = wireMaterial;
  wireMesh.isPickable = false;
  wireMesh.alwaysSelectAsActiveMesh = true;
  wireMesh.renderingGroupId = 0;
  wireMesh.isVisible = false;

  return wireMesh;
}

async function buildDenseClusterPcs(
  scene: Scene,
  surfacePoints: Vector3[],
  bounds: BodyBounds,
  density: number,
) {
  const densePoints = createDenseClusterPoints(surfacePoints, bounds, density);
  if (!densePoints.length) {
    return null;
  }

  const densePcs = new PointsCloudSystem('dataBodyDenseDots', 2.0, scene, { updatable: false });
  densePcs.addPoints(
    densePoints.length,
    (particle: { position: Vector3; color: Color4 }, index: number) => {
      const point = densePoints[index];
      particle.position = point.position;
      particle.color = point.color;
    },
  );
  const denseMesh = await densePcs.buildMeshAsync();
  denseMesh.alwaysSelectAsActiveMesh = true;
  denseMesh.renderingGroupId = 2;
  if (denseMesh.material) {
    denseMesh.material.disableDepthWrite = true;
    denseMesh.material.needDepthPrePass = false;
  }

  return densePcs;
}

function DataBodyMap() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<ArcRotateCamera | null>(null);
  const boundsRef = useRef<BodyBounds | null>(null);
  const surfacePointsRef = useRef<Vector3[]>([]);
  const meshRefs = useRef<AbstractMesh[]>([]);
  const basePcsRef = useRef<PointsCloudSystem | null>(null);
  const densePcsRef = useRef<PointsCloudSystem | null>(null);
  const hotspotRefs = useRef<AbstractMesh[]>([]);
  const denseBuildIdRef = useRef(0);
  const [clusterDensity, setClusterDensity] = useState(2);
  const [wireIntensity, setWireIntensity] = useState(0.42);
  const [displayMode, setDisplayMode] = useState<'points' | 'mesh'>('points');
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
    scene.clearColor = new Color4(0.01, 0.015, 0.024, 1);

    const camera = new ArcRotateCamera(
      'dataBodyCamera',
      -Math.PI / 2,
      Math.PI / 2.08,
      7,
      Vector3.Zero(),
      scene,
    );
    camera.attachControl(canvas, true);
    camera.wheelDeltaPercentage = 0.02;
    camera.pinchDeltaPercentage = 0.004;
    camera.panningSensibility = 0;
    camera.minZ = 0.01;

    const keyLight = new HemisphericLight('dataBodyKey', new Vector3(0, 1, 0.3), scene);
    keyLight.intensity = 1.3;
    const rimLight = new HemisphericLight('dataBodyRim', new Vector3(-0.6, 0.15, -1), scene);
    rimLight.intensity = 0.65;

    sceneRef.current = scene;
    cameraRef.current = camera;

    let disposed = false;

    SceneLoader.ImportMeshAsync('', MODEL_ROOT, MODEL_FILE, scene)
      .then(async (result) => {
        if (disposed) {
          return;
        }

        const meshList = result.meshes.filter((mesh) => (
          mesh instanceof Mesh &&
          mesh.getTotalVertices() > 0 &&
          Boolean(mesh.getVerticesData(VertexBuffer.PositionKind))
        ));

        if (!meshList.length) {
          throw new Error('Im GLB wurden keine renderbaren Meshes gefunden.');
        }

        hideSourceMeshes(meshList);
        meshRefs.current = [createWireframeBodyMesh(meshList, scene)];

        const surfacePoints = sampleSurfacePoints(meshList, BASE_POINT_COUNT);
        const bounds = getBounds(surfacePoints);
        surfacePointsRef.current = surfacePoints;
        boundsRef.current = bounds;

        const basePcs = new PointsCloudSystem('dataBodyBaseDots', 1.2, scene, { updatable: false });
        basePcs.addPoints(surfacePoints.length, (particle: { position: Vector3; color: Color4 }, index: number) => {
          const point = surfacePoints[index];
          const { cluster, intensity } = strongestCluster(point, bounds);

          particle.position = point;
          if (cluster && intensity > 0.05) {
            particle.color = new Color4(
              0.8 + cluster.color.r * 0.2,
              0.72 + cluster.color.g * 0.25,
              0.86 + cluster.color.b * 0.12,
              0.75 + intensity * 0.25,
            );
            return;
          }

          particle.color = new Color4(0.78, 0.9, 1, 0.62);
        });

        const baseMesh = await basePcs.buildMeshAsync();
        baseMesh.alwaysSelectAsActiveMesh = true;
        baseMesh.renderingGroupId = 1;
        if (baseMesh.material) {
          baseMesh.material.disableDepthWrite = true;
          baseMesh.material.needDepthPrePass = false;
        }
        basePcsRef.current = basePcs;

        for (const cluster of DATA_CLUSTERS) {
          const position = positionFromBounds(cluster, bounds);
          const size = cluster.radius * bounds.maxDimension * 0.5;
          const halo = MeshBuilder.CreateSphere(`dataHalo-${cluster.id}`, {
            diameter: size * 1.6,
            segments: 32,
          }, scene);
          const core = MeshBuilder.CreateSphere(`dataCore-${cluster.id}`, {
            diameter: size * 0.72,
            segments: 24,
          }, scene);
          const haloMaterial = new StandardMaterial(`dataHaloMaterial-${cluster.id}`, scene);
          const coreMaterial = new StandardMaterial(`dataCoreMaterial-${cluster.id}`, scene);

          halo.position = position;
          core.position = position;
          haloMaterial.emissiveColor = cluster.color;
          haloMaterial.diffuseColor = cluster.color;
          haloMaterial.alpha = 0.18;
          haloMaterial.disableLighting = true;
          haloMaterial.transparencyMode = Material.MATERIAL_ALPHABLEND;
          halo.material = haloMaterial;
          halo.isPickable = false;
          halo.renderingGroupId = 2;
          hotspotRefs.current.push(halo);

          coreMaterial.emissiveColor = cluster.color;
          coreMaterial.diffuseColor = cluster.color;
          coreMaterial.alpha = 0.86;
          coreMaterial.disableLighting = true;
          core.material = coreMaterial;
          core.isPickable = false;
          core.renderingGroupId = 3;
          hotspotRefs.current.push(core);
        }

        frameDataCamera(camera, bounds);
        setModelReady(true);
        setStatusText('Datenmodell bereit');
        window.setTimeout(() => scene.getEngine().resize(), 50);
      })
      .catch((error) => {
        if (disposed) {
          return;
        }

        console.error('Data body map load failed:', error);
        setStatusText('Modell fehlt');
        setErrorText('Lege das Modell als public/models/untitled.glb ab und baue die App erneut.');
      });

    engine.runRenderLoop(() => scene.render());
    const handleResize = () => engine.resize();
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      window.removeEventListener('resize', handleResize);
      densePcsRef.current?.dispose();
      engine.stopRenderLoop();
      scene.dispose();
      engine.dispose();
      sceneRef.current = null;
      cameraRef.current = null;
      boundsRef.current = null;
      surfacePointsRef.current = [];
      meshRefs.current = [];
      basePcsRef.current = null;
      densePcsRef.current = null;
      hotspotRefs.current = [];
    };
  }, []);

  useEffect(() => {
    const showPoints = displayMode === 'points';

    for (const mesh of meshRefs.current) {
      mesh.isVisible = !showPoints;
    }

    const baseMesh = basePcsRef.current?.mesh;
    if (baseMesh) {
      baseMesh.isVisible = showPoints;
    }

    const denseMesh = densePcsRef.current?.mesh;
    if (denseMesh) {
      denseMesh.isVisible = showPoints;
    }

    for (const hotspot of hotspotRefs.current) {
      hotspot.isVisible = showPoints;
    }
  }, [displayMode, modelReady]);

  useEffect(() => {
    const scene = sceneRef.current;
    const material = scene?.getMaterialByName(WIRE_MATERIAL_NAME);
    if (!(material instanceof StandardMaterial)) {
      return;
    }

    const clamped = Math.max(0.12, Math.min(wireIntensity, 1));
    material.alpha = 0.12 + clamped * 0.78;
    material.emissiveColor = new Color3(0.12 + clamped * 0.42, 0.18 + clamped * 0.52, 0.24 + clamped * 0.62);
    material.diffuseColor = new Color3(0.18 + clamped * 0.5, 0.24 + clamped * 0.54, 0.3 + clamped * 0.58);
  }, [wireIntensity, modelReady]);

  useEffect(() => {
    const scene = sceneRef.current;
    const bounds = boundsRef.current;
    const surfacePoints = surfacePointsRef.current;

    if (!modelReady || !scene || !bounds || surfacePoints.length === 0) {
      return;
    }

    const buildId = denseBuildIdRef.current + 1;
    denseBuildIdRef.current = buildId;
    setStatusText('Cluster-Dichte wird aktualisiert');

    buildDenseClusterPcs(scene, surfacePoints, bounds, clusterDensity).then((densePcs) => {
      if (denseBuildIdRef.current !== buildId) {
        densePcs?.dispose();
        return;
      }

      densePcsRef.current?.dispose();
      densePcsRef.current = densePcs;
      if (densePcsRef.current?.mesh) {
        densePcsRef.current.mesh.isVisible = displayMode === 'points';
      }
      setStatusText('Datenmodell bereit');
    });
  }, [clusterDensity, displayMode, modelReady]);

  return (
    <main className="data-body-page">
      <section className="data-body-stage" aria-label="Abstrakte Koerper-Datenvisualisierung">
        <canvas ref={canvasRef} className="data-body-canvas" tabIndex={0} />

        <header className="data-body-title">
          <Link to="/" className="data-body-back-link">Start</Link>
          <p>Datenvisualisierung</p>
          <h1>Point Clusters / Dots</h1>
        </header>

        <aside className="data-body-panel data-body-legend" aria-label="Legende Datenmenge">
          <h2>Datenmenge</h2>
          <div><span className="dot dot-xl" /> <strong>15+</strong><small>sehr hoch</small></div>
          <div><span className="dot dot-lg" /> <strong>5-15</strong><small>hoch</small></div>
          <div><span className="dot dot-md" /> <strong>1-5</strong><small>mittel</small></div>
          <div><span className="dot dot-sm" /> <strong>0-1</strong><small>niedrig</small></div>
          <div><span className="dot dot-xs" /> <strong>0</strong><small>keine Daten</small></div>
        </aside>

        <aside className="data-body-panel data-body-explainer" aria-label="Was die Visualisierung zeigt">
          <h2>Was es zeigt</h2>
          <p><span>Cluster</span>Dichte = Aktivitaet</p>
          <p><span>Groesse</span>Datenmenge / Staerke</p>
          <p><span>Linien</span>Zusammenhaenge</p>
          <p><span>Fokus</span>Gezielte Analyse</p>
        </aside>

        <aside className="data-body-panel data-body-density" aria-label="Punktdichte der markierten Stellen">
          <h2>Markierte Stellen</h2>
          <div className="data-body-mode-toggle" role="group" aria-label="Darstellungsmodus">
            <button
              type="button"
              className={displayMode === 'points' ? 'active' : ''}
              onClick={() => setDisplayMode('points')}
            >
              Punkte
            </button>
            <button
              type="button"
              className={displayMode === 'mesh' ? 'active' : ''}
              onClick={() => setDisplayMode('mesh')}
            >
              Gitter
            </button>
          </div>
          <label htmlFor="cluster-density">
            <span>Dichte</span>
            <strong>{clusterDensity.toFixed(1)}x</strong>
          </label>
          <input
            id="cluster-density"
            type="range"
            min={1}
            max={4}
            step={0.25}
            value={clusterDensity}
            disabled={displayMode === 'mesh'}
            onChange={(event) => setClusterDensity(Number(event.target.value))}
          />
          <label htmlFor="wire-intensity">
            <span>Gitter</span>
            <strong>{Math.round(wireIntensity * 100)}%</strong>
          </label>
          <input
            id="wire-intensity"
            type="range"
            min={0.12}
            max={1}
            step={0.02}
            value={wireIntensity}
            onChange={(event) => setWireIntensity(Number(event.target.value))}
          />
        </aside>

        <div className="data-callout data-callout-primary">
          <strong>Hohe Aktivitaet</strong>
          <span>viele & grosse Punkte</span>
        </div>

        <div className="data-callout data-callout-secondary">
          <strong>Mittlere Aktivitaet</strong>
          <span>weniger & kleinere Punkte</span>
        </div>

        <footer className="data-body-status">
          <span>{statusText}</span>
          <strong>{displayMode === 'points' ? `${BASE_POINT_COUNT.toLocaleString('de-DE')} + Cluster` : 'Gitter-Mesh'}</strong>
        </footer>

        {errorText && <div className="data-body-error">{errorText}</div>}
      </section>
    </main>
  );
}

export default DataBodyMap;
