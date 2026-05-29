import { useState } from 'react';
import { Link } from 'react-router-dom';

type Marker = {
  id: string;
  label: string;
  detail: string;
  x: number;
  y: number;
  intensity: 'hoch' | 'mittel' | 'niedrig';
};

const MARKERS: Marker[] = [
  {
    id: 'shoulder',
    label: 'Schulter',
    detail: 'Hohe Aktivitaet',
    x: 66,
    y: 25,
    intensity: 'hoch',
  },
  {
    id: 'chest',
    label: 'Brust',
    detail: 'Mittlere Aktivitaet',
    x: 52,
    y: 34,
    intensity: 'mittel',
  },
  {
    id: 'hip',
    label: 'Huefte',
    detail: 'Niedrige Aktivitaet',
    x: 44,
    y: 52,
    intensity: 'niedrig',
  },
  {
    id: 'knee',
    label: 'Knie',
    detail: 'Mittlere Aktivitaet',
    x: 58,
    y: 72,
    intensity: 'mittel',
  },
];

function BodyMap2D() {
  const [showGuides, setShowGuides] = useState(true);
  const [activeMarkerId, setActiveMarkerId] = useState(MARKERS[0].id);
  const activeMarker = MARKERS.find((marker) => marker.id === activeMarkerId) ?? MARKERS[0];

  return (
    <main className="body-map-2d-page">
      <header className="body-map-2d-header">
        <Link to="/" className="body-map-2d-back">Start</Link>
        <div>
          <p>Lokalisierung</p>
          <h1>2D Körperkarte</h1>
        </div>
      </header>

      <section className="body-map-2d-shell" aria-label="2D Koerperkarte">
        <div className="body-map-2d-stage">
          <img
            src="/models/model.png"
            alt="Neutrales 2D Koerpermodell"
            className="body-map-2d-model"
            draggable={false}
          />

          {showGuides && (
            <div className="body-map-2d-guides" aria-hidden="true">
              <span style={{ top: '17%' }} />
              <span style={{ top: '29%' }} />
              <span style={{ top: '42%' }} />
              <span style={{ top: '56%' }} />
              <span style={{ top: '77%' }} />
              <span style={{ top: '92%' }} />
            </div>
          )}

          <div className="body-map-2d-markers">
            {MARKERS.map((marker) => (
              <button
                key={marker.id}
                type="button"
                className={`body-map-2d-marker ${marker.intensity} ${activeMarkerId === marker.id ? 'active' : ''}`}
                style={{ left: `${marker.x}%`, top: `${marker.y}%` }}
                onClick={() => setActiveMarkerId(marker.id)}
                aria-label={`${marker.label}: ${marker.detail}`}
              >
                <span />
              </button>
            ))}
          </div>
        </div>

        <aside className="body-map-2d-panel">
          <p>Aktive Stelle</p>
          <h2>{activeMarker.label}</h2>
          <strong>{activeMarker.detail}</strong>
          <button type="button" onClick={() => setShowGuides((value) => !value)}>
            {showGuides ? 'Hilfslinien aus' : 'Hilfslinien an'}
          </button>
        </aside>
      </section>
    </main>
  );
}

export default BodyMap2D;
