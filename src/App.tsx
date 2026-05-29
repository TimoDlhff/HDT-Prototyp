import { Link } from 'react-router-dom';
import CameraScanner from './components/CameraScanner';

function App() {
  return (
    <>
      <main className="app-shell" style={{ paddingBottom: 0 }}>
        <section className="card">
          <Link to="/3d-modell" className="nav-3d-link">
            <span className="link-icon">🧍</span>
            3D Körpermodell öffnen
          </Link>
          <Link to="/3d-punktmodell" className="nav-3d-link">
            <span className="link-icon">•</span>
            3D Punktmodell öffnen
          </Link>
          <Link to="/daten-koerperkarte" className="nav-3d-link nav-data-link">
            <span className="link-icon">•</span>
            Daten-Körperkarte öffnen
          </Link>
          <Link to="/koerperkarte-2d" className="nav-3d-link nav-2d-link">
            <span className="link-icon">◎</span>
            2D Körperkarte öffnen
          </Link>
          <Link to="/punktekoerper-2d" className="nav-3d-link nav-dots-link">
            <span className="link-icon">∴</span>
            2D Punktekörper öffnen
          </Link>
          <Link to="/punktekoerper-3d" className="nav-3d-link nav-dots-3d-link">
            <span className="link-icon">∴</span>
            3D Punkte (2D Ansicht) öffnen
          </Link>
          <Link to="/anny-einstellungen" className="nav-anny-link">
            <span className="link-icon">A</span>
            Anny Einstellungen
          </Link>
          <Link to="/anny-punktmodell" className="nav-anny-link">
            <span className="link-icon">•</span>
            Anny Punktmodell
          </Link>
          <Link to="/usertest" className="nav-3d-link nav-usertest-link">
            <span className="link-icon">U</span>
            Usertest
          </Link>
        </section>
      </main>
      <CameraScanner />
    </>
  );
}

export default App;
