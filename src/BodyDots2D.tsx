import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

type DotPoint = {
  id: number;
  x: number;
  y: number;
  accent: number;
};

type Ellipse = { cx: number; cy: number; rx: number; ry: number };
type Rectangle = { x: number; y: number; w: number; h: number };

type BodyShape = {
  width: number;
  height: number;
  ellipses: Ellipse[];
  rectangles: Rectangle[];
  accentEllipses: Ellipse[];
};

const VIEW_WIDTH = 360;
const VIEW_HEIGHT = 720;
const DOT_SPACING = 7;
const HOVER_RADIUS = 56;
const HOVER_RADIUS_SQ = HOVER_RADIUS * HOVER_RADIUS;

const BODY_SHAPE: BodyShape = {
  width: VIEW_WIDTH,
  height: VIEW_HEIGHT,
  ellipses: [
    { cx: 180, cy: 64, rx: 34, ry: 42 },
    { cx: 180, cy: 102, rx: 22, ry: 14 },
    { cx: 180, cy: 124, rx: 16, ry: 12 },
    { cx: 180, cy: 154, rx: 86, ry: 24 },
    { cx: 180, cy: 200, rx: 92, ry: 38 },
    { cx: 180, cy: 250, rx: 78, ry: 30 },
    { cx: 180, cy: 296, rx: 68, ry: 28 },
    { cx: 180, cy: 340, rx: 60, ry: 28 },
    { cx: 180, cy: 384, rx: 76, ry: 30 },
    { cx: 180, cy: 422, rx: 70, ry: 22 },
    { cx: 100, cy: 174, rx: 22, ry: 22 },
    { cx: 260, cy: 174, rx: 22, ry: 22 },
    { cx: 92, cy: 226, rx: 19, ry: 44 },
    { cx: 268, cy: 226, rx: 19, ry: 44 },
    { cx: 86, cy: 282, rx: 16, ry: 16 },
    { cx: 274, cy: 282, rx: 16, ry: 16 },
    { cx: 80, cy: 336, rx: 17, ry: 46 },
    { cx: 280, cy: 336, rx: 17, ry: 46 },
    { cx: 76, cy: 388, rx: 13, ry: 12 },
    { cx: 284, cy: 388, rx: 13, ry: 12 },
    { cx: 72, cy: 426, rx: 20, ry: 28 },
    { cx: 288, cy: 426, rx: 20, ry: 28 },
    { cx: 148, cy: 458, rx: 30, ry: 26 },
    { cx: 212, cy: 458, rx: 30, ry: 26 },
    { cx: 144, cy: 514, rx: 28, ry: 42 },
    { cx: 216, cy: 514, rx: 28, ry: 42 },
    { cx: 142, cy: 566, rx: 22, ry: 18 },
    { cx: 218, cy: 566, rx: 22, ry: 18 },
    { cx: 142, cy: 612, rx: 22, ry: 36 },
    { cx: 218, cy: 612, rx: 22, ry: 36 },
    { cx: 144, cy: 658, rx: 14, ry: 14 },
    { cx: 216, cy: 658, rx: 14, ry: 14 },
  ],
  rectangles: [
    { x: 124, y: 668, w: 38, h: 24 },
    { x: 198, y: 668, w: 38, h: 24 },
  ],
  accentEllipses: [
    { cx: 180, cy: 76, rx: 20, ry: 18 },
    { cx: 180, cy: 154, rx: 14, ry: 8 },
    { cx: 152, cy: 198, rx: 26, ry: 18 },
    { cx: 208, cy: 198, rx: 26, ry: 18 },
    { cx: 180, cy: 232, rx: 8, ry: 16 },
    { cx: 180, cy: 256, rx: 12, ry: 12 },
    { cx: 180, cy: 286, rx: 14, ry: 12 },
    { cx: 180, cy: 316, rx: 14, ry: 12 },
    { cx: 158, cy: 256, rx: 6, ry: 12 },
    { cx: 202, cy: 256, rx: 6, ry: 12 },
    { cx: 158, cy: 286, rx: 6, ry: 10 },
    { cx: 202, cy: 286, rx: 6, ry: 10 },
    { cx: 158, cy: 316, rx: 6, ry: 10 },
    { cx: 202, cy: 316, rx: 6, ry: 10 },
    { cx: 156, cy: 388, rx: 12, ry: 10 },
    { cx: 204, cy: 388, rx: 12, ry: 10 },
    { cx: 144, cy: 506, rx: 12, ry: 28 },
    { cx: 216, cy: 506, rx: 12, ry: 28 },
    { cx: 144, cy: 566, rx: 8, ry: 8 },
    { cx: 216, cy: 566, rx: 8, ry: 8 },
    { cx: 144, cy: 612, rx: 8, ry: 22 },
    { cx: 216, cy: 612, rx: 8, ry: 22 },
  ],
};

function isInsideEllipse(x: number, y: number, ellipse: Ellipse) {
  const dx = (x - ellipse.cx) / ellipse.rx;
  const dy = (y - ellipse.cy) / ellipse.ry;
  return dx * dx + dy * dy <= 1;
}

function isInsideBody(x: number, y: number) {
  for (const ellipse of BODY_SHAPE.ellipses) {
    if (isInsideEllipse(x, y, ellipse)) {
      return true;
    }
  }

  for (const rect of BODY_SHAPE.rectangles) {
    if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
      return true;
    }
  }

  return false;
}

function accentValueAt(x: number, y: number) {
  let strongest = 0;

  for (const ellipse of BODY_SHAPE.accentEllipses) {
    const dx = (x - ellipse.cx) / ellipse.rx;
    const dy = (y - ellipse.cy) / ellipse.ry;
    const value = 1 - (dx * dx + dy * dy);
    if (value > strongest) {
      strongest = value;
    }
  }

  return Math.max(0, Math.min(strongest, 1));
}

function generateDots(): DotPoint[] {
  const points: DotPoint[] = [];
  let id = 0;

  for (let y = DOT_SPACING / 2; y <= VIEW_HEIGHT; y += DOT_SPACING) {
    const offset = Math.round(y / DOT_SPACING) % 2 === 0 ? 0 : DOT_SPACING / 2;
    for (let x = DOT_SPACING / 2 + offset; x <= VIEW_WIDTH; x += DOT_SPACING) {
      if (isInsideBody(x, y)) {
        points.push({ id, x, y, accent: accentValueAt(x, y) });
        id += 1;
      }
    }
  }

  return points;
}

function BodyDots2D() {
  const dots = useMemo(generateDots, []);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [accentHue, setAccentHue] = useState(196);

  useEffect(() => {
    const handlePointerLeave = () => setPointer(null);
    window.addEventListener('pointerleave', handlePointerLeave);
    return () => window.removeEventListener('pointerleave', handlePointerLeave);
  }, []);

  function handlePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg) return;

    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * VIEW_WIDTH;
    const y = ((event.clientY - rect.top) / rect.height) * VIEW_HEIGHT;
    setPointer({ x, y });
  }

  return (
    <main className="body-dots-page">
      <header className="body-dots-header">
        <Link to="/" className="body-dots-back">Start</Link>
        <div>
          <p>2D Punktekörper</p>
          <h1>Lokalisierung durch Berührung</h1>
        </div>
      </header>

      <section className="body-dots-shell" aria-label="Punkte-Körper">
        <svg
          ref={svgRef}
          className="body-dots-canvas"
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          preserveAspectRatio="xMidYMid meet"
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setPointer(null)}
          role="img"
          aria-label="Neutraler 2D Koerper aus Punkten"
        >
          <defs>
            <filter id="bodyDotsGlow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="0.9" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <g filter="url(#bodyDotsGlow)">
            {dots.map((dot) => {
              let intensity = 0;
              if (pointer) {
                const dx = dot.x - pointer.x;
                const dy = dot.y - pointer.y;
                const distanceSq = dx * dx + dy * dy;
                if (distanceSq <= HOVER_RADIUS_SQ) {
                  intensity = 1 - Math.sqrt(distanceSq) / HOVER_RADIUS;
                }
              }

              const accent = dot.accent;
              const baseLight = 36 + accent * 26;
              const baseAlpha = 0.62 + accent * 0.32;
              const radius = 1.05 + accent * 0.6 + intensity * 1.5;

              const fill = intensity > 0
                ? `hsl(${accentHue}, 96%, ${56 + intensity * 22}%)`
                : `hsla(${accentHue}, 88%, ${baseLight}%, ${baseAlpha})`;

              return (
                <circle
                  key={dot.id}
                  cx={dot.x}
                  cy={dot.y}
                  r={radius}
                  fill={fill}
                />
              );
            })}
          </g>
        </svg>

        <aside className="body-dots-panel">
          <p>Akzentfarbe</p>
          <div className="body-dots-color-swatches" role="group" aria-label="Akzentfarbe">
            <button
              type="button"
              className={accentHue === 196 ? 'active' : ''}
              style={{ background: 'hsl(196, 96%, 60%)' }}
              onClick={() => setAccentHue(196)}
              aria-label="Cyan"
            />
            <button
              type="button"
              className={accentHue === 340 ? 'active' : ''}
              style={{ background: 'hsl(340, 92%, 60%)' }}
              onClick={() => setAccentHue(340)}
              aria-label="Pink"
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

          <p>Hinweis</p>
          <strong>Bewege den Cursor oder Finger ueber den Koerper.</strong>
          <small>Punkte in der Naehe leuchten in der Akzentfarbe.</small>
        </aside>
      </section>
    </main>
  );
}

export default BodyDots2D;
