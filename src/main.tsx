import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import App from './App';
import BodyViewer from './BodyViewer';
import BodyPointModel from './BodyPointModel';
import DataBodyMap from './DataBodyMap';
import BodyMap2D from './BodyMap2D';
import BodyDots2D from './BodyDots2D';
import BodyDots3D from './BodyDots3D';
import AnnySettings from './AnnySettings';
import AnnyPointModel from './AnnyPointModel';
import UsertestPage from './UsertestPage';
import './App.css';
import './BodyViewer.css';
import './BodyPointModel.css';
import './DataBodyMap.css';
import './BodyMap2D.css';
import './BodyDots2D.css';
import './BodyDots3D.css';
import './AnnySettings.css';
import './AnnyPointModel.css';
import './UsertestPage.css';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<App />} />
      <Route path="/3d-modell" element={<BodyViewer />} />
      <Route path="/3d-punktmodell" element={<BodyPointModel />} />
      <Route path="/daten-koerperkarte" element={<DataBodyMap />} />
      <Route path="/koerperkarte-2d" element={<BodyMap2D />} />
      <Route path="/punktekoerper-2d" element={<BodyDots2D />} />
      <Route path="/punktekoerper-3d" element={<BodyDots3D />} />
      <Route path="/anny-einstellungen" element={<AnnySettings />} />
      <Route path="/anny-punktmodell" element={<AnnyPointModel />} />
      <Route path="/usertest" element={<UsertestPage />} />
    </Routes>
  </BrowserRouter>,
);
