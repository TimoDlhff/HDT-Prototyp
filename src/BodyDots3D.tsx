import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Engine,
  Mesh,
  Scene,
  SceneLoader,
  Vector3,
  VertexBuffer,
  type AbstractMesh,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';

type SampledPoint = {
  id: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
};

type ProjectedPoint = {
  id: number;
  x: number;
  y: number;
  facing: number;
  depth: number;
};

const VIEW_WIDTH = 360;
const VIEW_HEIGHT = 720;
const SAMPLE_COUNT = 3200;
const HOVER_RADIUS_DEFAULT = 32;
const HOVER_RADIUS_MIN = 6;
const HOVER_RADIUS_MAX = 220;
const VIEW_PADDING = 8;
const ANIMATION_DURATION_MS = 720;

function seededRandom(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function sampleModelPoints(meshes: AbstractMesh[], pointCount: number): SampledPoint[] {
  type Triangle = {
    a: Vector3;
    b: Vector3;
    c: Vector3;
    normal: Vector3;
    area: number;
  };

  const triangles: Triangle[] = [];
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

    const consumeTriangle = (a: Vector3, b: Vector3, c: Vector3) => {
      const cross = Vector3.Cross(b.subtract(a), c.subtract(a));
      const area = cross.length() * 0.5;

      if (area <= 0.0000001) {
        return;
      }

      const normal = cross.normalizeToNew();
      triangles.push({ a, b, c, normal, area });
      totalArea += area;
      cumulativeAreas.push(totalArea);
    };

    if (indices?.length) {
      for (let index = 0; index < indices.length - 2; index += 3) {
        consumeTriangle(
          vertexAt(indices[index]),
          vertexAt(indices[index + 1]),
          vertexAt(indices[index + 2]),
        );
      }
    } else {
      for (let index = 0; index < positions.length / 3 - 2; index += 3) {
        consumeTriangle(vertexAt(index), vertexAt(index + 1), vertexAt(index + 2));
      }
    }
  }

  if (!triangles.length || totalArea <= 0) {
    return [];
  }

  const random = seededRandom(20260430);
  const samples: SampledPoint[] = [];

  function pickTriangleIndex(target: number) {
    let low = 0;
    let high = cumulativeAreas.length - 1;

    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (cumulativeAreas[mid] < target) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low;
  }

  for (let index = 0; index < pointCount; index += 1) {
    const triangle = triangles[pickTriangleIndex(random() * totalArea)];
    let u = random();
    let v = random();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }

    const point = triangle.a
      .add(triangle.b.subtract(triangle.a).scale(u))
      .add(triangle.c.subtract(triangle.a).scale(v));

    samples.push({
      id: index,
      x: point.x,
      y: point.y,
      z: point.z,
      nx: triangle.normal.x,
      ny: triangle.normal.y,
      nz: triangle.normal.z,
    });
  }

  return samples;
}

function getProjectionFrame(points: SampledPoint[]) {
  if (!points.length) {
    return { centerX: 0, centerY: 0, centerZ: 0, scale: 1, depthRange: 1 };
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
    if (point.z < minZ) minZ = point.z;
    if (point.z > maxZ) maxZ = point.z;
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const centerZ = (minZ + maxZ) / 2;

  const horizontalRadius = Math.max(
    Math.abs(maxX - centerX),
    Math.abs(centerX - minX),
    Math.abs(maxZ - centerZ),
    Math.abs(centerZ - minZ),
    0.0001,
  );
  const verticalRadius = Math.max((maxY - minY) / 2, 0.0001);
  const targetWidth = VIEW_WIDTH / 2 - VIEW_PADDING;
  const targetHeight = VIEW_HEIGHT / 2 - VIEW_PADDING;
  const scale = Math.min(targetWidth / horizontalRadius, targetHeight / verticalRadius);
  const depthRange = Math.max(maxZ - minZ, 0.0001);

  return { centerX, centerY, centerZ, scale, depthRange };
}

function projectPoints(
  points: SampledPoint[],
  frame: ReturnType<typeof getProjectionFrame>,
  angle: number,
  zoom: number,
): ProjectedPoint[] {
  const cosAngle = Math.cos(angle);
  const sinAngle = Math.sin(angle);
  const effectiveScale = frame.scale * zoom;

  return points.map((point) => {
    const localX = point.x - frame.centerX;
    const localY = point.y - frame.centerY;
    const localZ = point.z - frame.centerZ;

    const rotatedX = localX * cosAngle + localZ * sinAngle;
    const rotatedZ = -localX * sinAngle + localZ * cosAngle;
    const rotatedNX = point.nx * cosAngle + point.nz * sinAngle;
    const rotatedNZ = -point.nx * sinAngle + point.nz * cosAngle;

    const screenX = VIEW_WIDTH / 2 + rotatedX * effectiveScale;
    const screenY = VIEW_HEIGHT / 2 - localY * effectiveScale;
    const facing = Math.max(0, Math.min((rotatedNZ + 0.18) / 0.85, 1));
    const depth = (rotatedZ - (-frame.depthRange / 2)) / frame.depthRange;

    return {
      id: point.id,
      x: screenX,
      y: screenY,
      facing,
      depth,
    };
  });
}

async function loadModelSamples(): Promise<SampledPoint[]> {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 4;
  canvas.style.position = 'absolute';
  canvas.style.left = '-9999px';
  canvas.style.top = '-9999px';
  document.body.appendChild(canvas);

  const engine = new Engine(canvas, false, { preserveDrawingBuffer: false });
  const scene = new Scene(engine);

  try {
    const result = await SceneLoader.ImportMeshAsync('', '/models/', 'untitled.glb', scene);
    const meshList = result.meshes.filter((mesh) => (
      mesh instanceof Mesh
      && mesh.getTotalVertices() > 0
      && Boolean(mesh.getVerticesData(VertexBuffer.PositionKind))
    ));

    return sampleModelPoints(meshList, SAMPLE_COUNT);
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

function easeInOut(value: number) {
  return 0.5 - Math.cos(Math.max(0, Math.min(value, 1)) * Math.PI) / 2;
}

function BodyDots3D() {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [samples, setSamples] = useState<SampledPoint[]>([]);
  const [view, setView] = useState<'front' | 'back'>('front');
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [accentHue, setAccentHue] = useState(196);
  const [statusText, setStatusText] = useState('Modell wird geladen');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [angle, setAngle] = useState(0);
  const [pulse, setPulse] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [hoverRadius, setHoverRadius] = useState(HOVER_RADIUS_DEFAULT);
  const animationFrameRef = useRef<number | null>(null);
  const animationStartAngleRef = useRef(0);

  useEffect(() => {
    let mounted = true;

    loadModelSamples()
      .then((points) => {
        if (!mounted) return;
        setSamples(points);
        setStatusText(`${points.length.toLocaleString('de-DE')} Punkte`);
      })
      .catch((error) => {
        console.error('3D Punktemodell konnte nicht geladen werden:', error);
        if (!mounted) return;
        setStatusText('Modell fehlt');
        setErrorText('Lege das Modell als public/models/untitled.glb ab und versuche es erneut.');
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const targetAngle = view === 'front' ? 0 : Math.PI;
    const startAngle = animationStartAngleRef.current;

    if (Math.abs(angle - targetAngle) < 0.001) {
      setPulse(0);
      return;
    }

    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current);
    }

    const startTime = performance.now();
    const initialAngle = angle;
    const totalDelta = targetAngle - initialAngle;

    function tick(time: number) {
      const elapsed = time - startTime;
      const progress = Math.min(elapsed / ANIMATION_DURATION_MS, 1);
      const eased = easeInOut(progress);
      const nextAngle = initialAngle + totalDelta * eased;
      const nextPulse = Math.sin(progress * Math.PI);

      setAngle(nextAngle);
      setPulse(nextPulse);

      if (progress < 1) {
        animationFrameRef.current = requestAnimationFrame(tick);
      } else {
        animationFrameRef.current = null;
        animationStartAngleRef.current = targetAngle;
      }
    }

    animationStartAngleRef.current = startAngle;
    animationFrameRef.current = requestAnimationFrame(tick);

    return () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const frame = useMemo(() => getProjectionFrame(samples), [samples]);
  const projected = useMemo(
    () => projectPoints(samples, frame, angle, zoom),
    [samples, frame, angle, zoom],
  );

  function handlePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg) return;

    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * VIEW_WIDTH;
    const y = ((event.clientY - rect.top) / rect.height) * VIEW_HEIGHT;
    setPointer({ x, y });
  }

  const hoverHue = (accentHue + 160) % 360;

  return (
    <main className="body-dots-3d-page">
      <header className="body-dots-3d-header">
        <Link to="/" className="body-dots-3d-back">Start</Link>
        <div>
          <p>3D Modell · 2D Ansicht</p>
          <h1>Punkte aus untitled.glb</h1>
        </div>
        <div className="body-dots-3d-view-toggle" role="group" aria-label="Ansicht waehlen">
          <button
            type="button"
            className={view === 'front' ? 'active' : ''}
            onClick={() => setView('front')}
          >
            Vorderseite
          </button>
          <button
            type="button"
            className={view === 'back' ? 'active' : ''}
            onClick={() => setView('back')}
          >
            Rückseite
          </button>
        </div>
      </header>

      <section className="body-dots-3d-shell" aria-label="3D Modell als 2D Punkte">
        <svg
          ref={svgRef}
          className="body-dots-3d-canvas"
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          preserveAspectRatio="xMidYMid meet"
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setPointer(null)}
          role="img"
          aria-label={`Punktekoerper ${view === 'front' ? 'Vorderansicht' : 'Rueckansicht'}`}
        >
          <defs>
            <filter id="bodyDots3dGlow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="0.9" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <g filter="url(#bodyDots3dGlow)">
            {projected.map((dot) => {
              if (dot.facing <= 0.001) {
                return null;
              }

              let hoverIntensity = 0;
              if (pointer) {
                const dx = dot.x - pointer.x;
                const dy = dot.y - pointer.y;
                const distanceSq = dx * dx + dy * dy;
                const radiusSq = hoverRadius * hoverRadius;
                if (distanceSq <= radiusSq) {
                  hoverIntensity = (1 - Math.sqrt(distanceSq) / hoverRadius) * dot.facing;
                }
              }

              const baseRadius = 0.7 + dot.facing * 0.7 + dot.depth * 0.3;
              const animatedRadius = baseRadius + pulse * 0.9 + hoverIntensity * 1.5;
              const baseLight = 30 + dot.facing * 24;
              const baseAlpha = 0.18 + dot.facing * 0.66;

              const fill = hoverIntensity > 0
                ? `hsl(${hoverHue}, 96%, ${58 + hoverIntensity * 18}%)`
                : `hsla(${accentHue}, 90%, ${baseLight}%, ${baseAlpha})`;

              return (
                <circle
                  key={dot.id}
                  cx={dot.x}
                  cy={dot.y}
                  r={animatedRadius}
                  fill={fill}
                />
              );
            })}
          </g>
        </svg>

        <aside className="body-dots-3d-panel">
          <p>Modellfarbe</p>
          <div className="body-dots-3d-color-swatches" role="group" aria-label="Modellfarbe">
            <button
              type="button"
              className={accentHue === 196 ? 'active' : ''}
              style={{ background: 'hsl(196, 96%, 60%)' }}
              onClick={() => setAccentHue(196)}
              aria-label="Cyan"
            />
            <button
              type="button"
              className={accentHue === 270 ? 'active' : ''}
              style={{ background: 'hsl(270, 90%, 64%)' }}
              onClick={() => setAccentHue(270)}
              aria-label="Lila"
            />
            <button
              type="button"
              className={accentHue === 142 ? 'active' : ''}
              style={{ background: 'hsl(142, 76%, 50%)' }}
              onClick={() => setAccentHue(142)}
              aria-label="Gruen"
            />
            <button
              type="button"
              className={accentHue === 38 ? 'active' : ''}
              style={{ background: 'hsl(38, 96%, 58%)' }}
              onClick={() => setAccentHue(38)}
              aria-label="Gelb"
            />
          </div>

          <p>Hover-Farbe</p>
          <div
            className="body-dots-3d-hover-preview"
            style={{ background: `hsl(${hoverHue}, 96%, 60%)` }}
          />

          <label htmlFor="body-dots-3d-zoom" className="body-dots-3d-zoom-label">
            <span>Zoom</span>
            <strong>{zoom.toFixed(2)}x</strong>
          </label>
          <input
            id="body-dots-3d-zoom"
            type="range"
            min={0.5}
            max={2}
            step={0.01}
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
          />

          <label htmlFor="body-dots-3d-hover" className="body-dots-3d-zoom-label">
            <span>Hover-Radius</span>
            <strong>{Math.round(hoverRadius)}</strong>
          </label>
          <input
            id="body-dots-3d-hover"
            type="range"
            min={HOVER_RADIUS_MIN}
            max={HOVER_RADIUS_MAX}
            step={1}
            value={hoverRadius}
            onChange={(event) => setHoverRadius(Number(event.target.value))}
          />

          <p>Status</p>
          <strong>{statusText}</strong>
          <small>Bewege den Cursor oder Finger ueber den Koerper – Punkte in der Naehe leuchten in der Hover-Farbe.</small>

          {errorText && <em className="body-dots-3d-error">{errorText}</em>}
        </aside>
      </section>
    </main>
  );
}

export default BodyDots3D;
