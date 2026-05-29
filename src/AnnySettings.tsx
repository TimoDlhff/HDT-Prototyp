import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArcRotateCamera,
  Color4,
  Engine,
  HemisphericLight,
  Scene,
  SceneLoader,
  Vector3,
  type AbstractMesh,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import {
  ANNY_CHARACTER_STORAGE_KEY,
  ANNY_PREVIEW_ENDPOINT,
  type SavedAnnyCharacter,
} from './annyCharacter';

type SettingsTab = 'model' | 'shape' | 'pose' | 'output';
type ModelKind = 'fullbody' | 'left-hand' | 'right-hand' | 'head';
type TopologyOption =
  | 'default'
  | 'default-noeyes'
  | 'default-notongue'
  | 'default-noeyes-notongue'
  | 'notoes_collapse10pc'
  | 'notoes_collapse5pc'
  | 'smplx';
type RigOption =
  | 'default'
  | 'mixamo'
  | 'default-noeyes-notongue-noexpression-nobreasts-notoes'
  | 'default-noeyes-notongue-noexpression-nobreasts-notoes-nohands';
type PoseParameterization = 'root_relative_world' | 'root_relative';

type PoseValue = {
  x: number;
  y: number;
  z: number;
};

type AnnySettingsState = {
  modelKind: ModelKind;
  topology: TopologyOption;
  rig: RigOption;
  poseParameterization: PoseParameterization;
  localChangesEnabled: boolean;
  removeUnattachedVertices: boolean;
  triangulateFaces: boolean;
  allPhenotypes: boolean;
  extrapolatePhenotypes: boolean;
  headEyes: boolean;
  headTongue: boolean;
  showBones: boolean;
  showSelfIntersections: boolean;
  batchSize: number;
  phenotypeValues: Record<string, number>;
  localChangeValues: Record<string, number>;
  poseValues: Record<string, PoseValue>;
  activePhenotype: string;
  activeLocalChange: string;
  activeBone: string;
};

type ExportPayload = {
  project: string;
  source: string;
  generatedAt: string;
  model: {
    kind: ModelKind;
    topology: TopologyOption;
    rig: RigOption;
    poseParameterization: PoseParameterization;
    localChanges: boolean;
    removeUnattachedVertices: boolean;
    triangulateFaces: boolean;
    allPhenotypes: boolean;
    extrapolatePhenotypes: boolean;
    headEyes: boolean;
    headTongue: boolean;
  };
  preview: {
    showBones: boolean;
    showSelfIntersections: boolean;
  };
  batchSize: number;
  phenotype_kwargs: Record<string, number>;
  local_changes_kwargs: Record<string, number>;
  pose_rotvec_degrees: Record<string, PoseValue>;
};

const STORAGE_KEY = 'hdt-anny-settings';

const PHENOTYPE_LABELS = [
  'age',
  'gender',
  'height',
  'weight',
  'muscle',
  'proportions',
  'african',
  'asian',
  'caucasian',
  'breast-size',
  'hip-width',
  'shoulder-width',
  'torso-length',
  'leg-length',
];

const LOCAL_CHANGE_LABELS = [
  'stomach-pregnant-incr',
  'upperarm-fat-incr',
  'lowerarm-fat-incr',
  'thigh-fat-incr',
  'calf-fat-incr',
  'head-fat-incr',
  'feet-width-incr',
  'torso-muscle-incr',
  'breast-volume-incr',
  'waist-width-incr',
];

const BONE_LABELS = [
  'root',
  'pelvis',
  'spine',
  'spine01',
  'spine02',
  'spine03',
  'neck01',
  'neck02',
  'neck03',
  'head',
  'jaw',
  'clavicle.L',
  'upperarm.L',
  'lowerarm.L',
  'wrist.L',
  'clavicle.R',
  'upperarm.R',
  'lowerarm.R',
  'wrist.R',
  'upperleg.L',
  'lowerleg.L',
  'foot.L',
  'toe1-1.L',
  'upperleg.R',
  'lowerleg.R',
  'foot.R',
  'toe1-1.R',
  'finger1-1.L',
  'finger1-2.L',
  'finger1-3.L',
  'finger2-1.L',
  'finger2-2.L',
  'finger2-3.L',
  'finger3-1.L',
  'finger3-2.L',
  'finger3-3.L',
  'finger4-1.L',
  'finger4-2.L',
  'finger4-3.L',
  'finger5-1.L',
  'finger5-2.L',
  'finger5-3.L',
  'finger1-1.R',
  'finger1-2.R',
  'finger1-3.R',
  'finger2-1.R',
  'finger2-2.R',
  'finger2-3.R',
  'finger3-1.R',
  'finger3-2.R',
  'finger3-3.R',
  'finger4-1.R',
  'finger4-2.R',
  'finger4-3.R',
  'finger5-1.R',
  'finger5-2.R',
  'finger5-3.R',
  'eye.L',
  'eye.R',
  'tongue00',
];

const DEFAULT_PHENOTYPES = PHENOTYPE_LABELS.reduce<Record<string, number>>(
  (values, label) => ({ ...values, [label]: 0.5 }),
  {},
);

const DEFAULT_LOCAL_CHANGES = LOCAL_CHANGE_LABELS.reduce<Record<string, number>>(
  (values, label) => ({ ...values, [label]: 0 }),
  {},
);

const DEFAULT_SETTINGS: AnnySettingsState = {
  modelKind: 'fullbody',
  topology: 'default',
  rig: 'default',
  poseParameterization: 'root_relative_world',
  localChangesEnabled: true,
  removeUnattachedVertices: true,
  triangulateFaces: false,
  allPhenotypes: false,
  extrapolatePhenotypes: false,
  headEyes: true,
  headTongue: true,
  showBones: false,
  showSelfIntersections: false,
  batchSize: 1,
  phenotypeValues: DEFAULT_PHENOTYPES,
  localChangeValues: DEFAULT_LOCAL_CHANGES,
  poseValues: {},
  activePhenotype: 'age',
  activeLocalChange: 'stomach-pregnant-incr',
  activeBone: 'root',
};

const TAB_LABELS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'model', label: 'Modell' },
  { id: 'shape', label: 'Shape' },
  { id: 'pose', label: 'Pose' },
  { id: 'output', label: 'Export' },
];

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function formatNumber(value: number) {
  if (Number.isInteger(value)) {
    return String(value);
  }

  return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function mergeSettings(value: Partial<AnnySettingsState>): AnnySettingsState {
  return {
    ...DEFAULT_SETTINGS,
    ...value,
    phenotypeValues: {
      ...DEFAULT_PHENOTYPES,
      ...value.phenotypeValues,
    },
    localChangeValues: {
      ...DEFAULT_LOCAL_CHANGES,
      ...value.localChangeValues,
    },
    poseValues: {
      ...value.poseValues,
    },
  };
}

function loadSettings() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) {
      return DEFAULT_SETTINGS;
    }

    return mergeSettings(JSON.parse(stored) as Partial<AnnySettingsState>);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function filterChangedValues(values: Record<string, number>, baseline: number) {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => Math.abs(value - baseline) > 0.0001),
  );
}

function filterPoseValues(values: Record<string, PoseValue>) {
  return Object.fromEntries(
    Object.entries(values).filter(([, pose]) => (
      Math.abs(pose.x) > 0.0001 ||
      Math.abs(pose.y) > 0.0001 ||
      Math.abs(pose.z) > 0.0001
    )),
  );
}

function createExportPayload(settings: AnnySettingsState): ExportPayload {
  return {
    project: 'naver/anny',
    source: 'https://github.com/naver/anny',
    generatedAt: new Date().toISOString(),
    model: {
      kind: settings.modelKind,
      topology: settings.topology,
      rig: settings.rig,
      poseParameterization: settings.poseParameterization,
      localChanges: settings.localChangesEnabled,
      removeUnattachedVertices: settings.removeUnattachedVertices,
      triangulateFaces: settings.triangulateFaces,
      allPhenotypes: settings.allPhenotypes,
      extrapolatePhenotypes: settings.extrapolatePhenotypes,
      headEyes: settings.headEyes,
      headTongue: settings.headTongue,
    },
    preview: {
      showBones: settings.showBones,
      showSelfIntersections: settings.showSelfIntersections,
    },
    batchSize: settings.batchSize,
    phenotype_kwargs: filterChangedValues(settings.phenotypeValues, 0.5),
    local_changes_kwargs: settings.localChangesEnabled
      ? filterChangedValues(settings.localChangeValues, 0)
      : {},
    pose_rotvec_degrees: filterPoseValues(settings.poseValues),
  };
}

function pythonLiteral(value: unknown) {
  return JSON.stringify(value, null, 2)
    .replace(/\btrue\b/g, 'True')
    .replace(/\bfalse\b/g, 'False')
    .replace(/\bnull\b/g, 'None');
}

function buildModelFactory(settings: AnnySettingsState) {
  const commonArgs = [
    `local_changes=${settings.localChangesEnabled ? 'True' : 'False'}`,
    `remove_unattached_vertices=${settings.removeUnattachedVertices ? 'True' : 'False'}`,
    `triangulate_faces=${settings.triangulateFaces ? 'True' : 'False'}`,
    `default_pose_parameterization="${settings.poseParameterization}"`,
    `extrapolate_phenotypes=${settings.extrapolatePhenotypes ? 'True' : 'False'}`,
    `all_phenotypes=${settings.allPhenotypes ? 'True' : 'False'}`,
  ];

  if (settings.modelKind === 'left-hand' || settings.modelKind === 'right-hand') {
    return `anny.create_hand_model(
    side="${settings.modelKind === 'left-hand' ? 'L' : 'R'}",
    ${commonArgs.join(',\n    ')}
)`;
  }

  if (settings.modelKind === 'head') {
    return `anny.create_head_model(
    eyes=${settings.headEyes ? 'True' : 'False'},
    tongue=${settings.headTongue ? 'True' : 'False'},
    ${commonArgs.join(',\n    ')}
)`;
  }

  return `anny.create_fullbody_model(
    rig="${settings.rig}",
    topology="${settings.topology}",
    ${commonArgs.join(',\n    ')}
)`;
}

function createPythonSnippet(settings: AnnySettingsState) {
  const payload = createExportPayload(settings);

  return `import anny
import roma
import torch

dtype = torch.float32
device = torch.device("cpu")

model = ${buildModelFactory(settings)}.to(dtype=dtype, device=device)

phenotype_kwargs = {
    key: torch.full((${settings.batchSize},), 0.5, dtype=dtype, device=device)
    for key in model.phenotype_labels
}
for key, value in ${pythonLiteral(payload.phenotype_kwargs)}.items():
    phenotype_kwargs[key] = torch.full((${settings.batchSize},), value, dtype=dtype, device=device)

local_changes_kwargs = {}
for key, value in ${pythonLiteral(payload.local_changes_kwargs)}.items():
    local_changes_kwargs[key] = torch.full((${settings.batchSize},), value, dtype=dtype, device=device)

bones_rotvec = torch.zeros((model.bone_count, 3), dtype=dtype, device=device)
pose_by_label = ${pythonLiteral(payload.pose_rotvec_degrees)}
for label, rotation in pose_by_label.items():
    bone_index = model.bone_labels.index(label)
    bones_rotvec[bone_index] = torch.tensor(
        [rotation["x"], rotation["y"], rotation["z"]],
        dtype=dtype,
        device=device,
    )

bones_rotmat = roma.rotvec_to_rotmat(torch.deg2rad(bones_rotvec))
pose_parameters = roma.Rigid(
    bones_rotmat,
    torch.zeros((model.bone_count, 3), dtype=dtype, device=device),
)[None].to_homogeneous()

output = model(
    pose_parameters=pose_parameters,
    phenotype_kwargs=phenotype_kwargs,
    local_changes_kwargs=local_changes_kwargs,
    return_bone_ends=${settings.showBones ? 'True' : 'False'},
)
vertices = output["vertices"]
faces = model.faces`;
}

function updateMapValue(
  values: Record<string, number>,
  key: string,
  value: number,
) {
  return {
    ...values,
    [key]: value,
  };
}

function updatePoseAxis(
  values: Record<string, PoseValue>,
  key: string,
  axis: keyof PoseValue,
  value: number,
) {
  return {
    ...values,
    [key]: {
      x: values[key]?.x ?? 0,
      y: values[key]?.y ?? 0,
      z: values[key]?.z ?? 0,
      [axis]: value,
    },
  };
}

function configurePreviewCamera(camera: ArcRotateCamera) {
  camera.alpha = -Math.PI / 2;
  camera.beta = Math.PI / 2.15;
  camera.radius = 6.2;
  camera.target = new Vector3(0, 0.2, 0);
  camera.lowerRadiusLimit = 0.55;
  camera.upperRadiusLimit = 14;
  camera.wheelDeltaPercentage = 0.02;
  camera.pinchDeltaPercentage = 0.004;
  camera.panningSensibility = 0;
  camera.minZ = 0.01;
}

function framePreviewModel(camera: ArcRotateCamera, meshes: AbstractMesh[]) {
  const min = new Vector3(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
  const max = new Vector3(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY);
  let hasBounds = false;

  for (const mesh of meshes) {
    if (mesh.getTotalVertices() === 0) {
      continue;
    }

    const vectors = mesh.getBoundingInfo().boundingBox.vectorsWorld;
    for (const point of vectors) {
      min.minimizeInPlace(point);
      max.maximizeInPlace(point);
      hasBounds = true;
    }
  }

  if (!hasBounds) {
    configurePreviewCamera(camera);
    return;
  }

  const center = min.add(max).scale(0.5);
  const size = max.subtract(min);
  const maxDimension = Math.max(size.x, size.y, size.z);

  camera.target = center;
  camera.radius = Math.max(maxDimension * 2.25, 0.6);
}

function AnnyModelPreview({
  payload,
  settings,
  changedPhenotypes,
  changedLocalChanges,
  changedPoseBones,
}: {
  payload: ExportPayload;
  settings: AnnySettingsState;
  changedPhenotypes: number;
  changedLocalChanges: number;
  changedPoseBones: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<ArcRotateCamera | null>(null);
  const modelMeshesRef = useRef<AbstractMesh[]>([]);
  const objectUrlRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const [previewState, setPreviewState] = useState('Anny wartet');
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.style.touchAction = 'none';

    const engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
    });
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.055, 0.07, 0.085, 1);

    const camera = new ArcRotateCamera(
      'annyPreviewCamera',
      -Math.PI / 2,
      Math.PI / 2.15,
      3.2,
      new Vector3(0, 0.88, 0),
      scene,
    );
    configurePreviewCamera(camera);
    camera.attachControl(canvas, true);
    sceneRef.current = scene;
    cameraRef.current = camera;

    const keyLight = new HemisphericLight('annyPreviewKey', new Vector3(0, 1, 0.35), scene);
    keyLight.intensity = 1.2;
    const fillLight = new HemisphericLight('annyPreviewFill', new Vector3(0, -0.5, -1), scene);
    fillLight.intensity = 0.42;

    engine.runRenderLoop(() => scene.render());

    const handleResize = () => engine.resize();
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      engine.stopRenderLoop();
      scene.dispose();
      engine.dispose();
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      sceneRef.current = null;
      cameraRef.current = null;
      objectUrlRef.current = null;
      modelMeshesRef.current = [];
    };
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!scene || !camera) return;

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      setPreviewState('Anny rendert');
      setPreviewError(null);

      fetch(ANNY_PREVIEW_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, batchSize: 1 }),
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) {
            const text = await response.text();
            throw new Error(text);
          }

          return response.blob();
        })
        .then(async (blob) => {
          if (requestIdRef.current !== requestId) return;

          const objectUrl = URL.createObjectURL(blob);
          const previousMeshes = modelMeshesRef.current;
          const previousObjectUrl = objectUrlRef.current;
          modelMeshesRef.current = [];
          objectUrlRef.current = objectUrl;

          for (const mesh of previousMeshes) {
            mesh.dispose(false, true);
          }

          const result = await SceneLoader.ImportMeshAsync(
            '',
            '',
            objectUrl,
            scene,
            undefined,
            '.glb',
          );

          if (requestIdRef.current !== requestId) {
            for (const mesh of result.meshes) {
              mesh.dispose(false, true);
            }
            URL.revokeObjectURL(objectUrl);
            return;
          }

          modelMeshesRef.current = result.meshes;
          framePreviewModel(camera, result.meshes);
          setPreviewState('Anny Mesh');
          setPreviewError(null);
          window.setTimeout(() => scene.getEngine().resize(), 50);

          if (previousObjectUrl) {
            URL.revokeObjectURL(previousObjectUrl);
          }
        })
        .catch((error) => {
          if (controller.signal.aborted || requestIdRef.current !== requestId) return;

          const message = error instanceof Error ? error.message : 'Unbekannter Renderfehler';
          setPreviewState('Server offline');
          setPreviewError(message);
        });
    }, 450);

    return () => {
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [payload]);

  function resetCamera() {
    const camera = cameraRef.current;
    if (!camera) return;
    framePreviewModel(camera, modelMeshesRef.current);
  }

  return (
    <section className="anny-preview-panel" aria-label="3D Modell Vorschau">
      <div className="anny-preview-header">
        <div>
          <span>3D Preview</span>
          <strong>{settings.modelKind}</strong>
        </div>
        <button type="button" className="anny-secondary-button" onClick={resetCamera}>
          Center
        </button>
      </div>
      <div className="anny-preview-canvas-wrap">
        <canvas ref={canvasRef} className="anny-preview-canvas" tabIndex={0} />
        <div className="anny-preview-badge">{previewState}</div>
        {previewError && (
          <div className="anny-preview-error">
            Anny Preview Server starten: <code>npm run anny:server</code>
          </div>
        )}
      </div>
      <div className="anny-preview-meta">
        <div>
          <span>Topology</span>
          <strong>{settings.topology}</strong>
        </div>
        <div>
          <span>Rig</span>
          <strong>{settings.rig}</strong>
        </div>
        <div>
          <span>Shape</span>
          <strong>{changedPhenotypes + changedLocalChanges}</strong>
        </div>
        <div>
          <span>Pose</span>
          <strong>{changedPoseBones}</strong>
        </div>
      </div>
    </section>
  );
}

function RangeControl({
  id,
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="anny-range" htmlFor={id}>
      <span>
        {label}
        <strong>{formatNumber(value)}</strong>
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function ToggleControl({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="anny-toggle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span aria-hidden="true" />
      {label}
    </label>
  );
}

function SelectControl<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="anny-field" htmlFor={id}>
      <span>{label}</span>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

function CustomLabelForm({
  label,
  placeholder,
  onAdd,
}: {
  label: string;
  placeholder: string;
  onAdd: (label: string) => void;
}) {
  const [value, setValue] = useState('');
  const inputId = `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-custom`;

  return (
    <form
      className="anny-add-row"
      onSubmit={(event) => {
        event.preventDefault();
        const normalized = value.trim();
        if (!normalized) return;
        onAdd(normalized);
        setValue('');
      }}
    >
      <label htmlFor={inputId}>
        <span>{label}</span>
        <input
          id={inputId}
          type="text"
          value={value}
          placeholder={placeholder}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <button type="submit">Add</button>
    </form>
  );
}

function AnnySettings() {
  const [settings, setSettings] = useState<AnnySettingsState>(() => loadSettings());
  const [activeTab, setActiveTab] = useState<SettingsTab>('model');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [saveState, setSaveState] = useState('Noch nicht gespeichert');
  const navigate = useNavigate();

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  }, [settings]);

  const exportPayload = useMemo(() => createExportPayload(settings), [settings]);
  const exportJson = useMemo(() => JSON.stringify(exportPayload, null, 2), [exportPayload]);
  const pythonSnippet = useMemo(() => createPythonSnippet(settings), [settings]);
  const activePose = settings.poseValues[settings.activeBone] ?? { x: 0, y: 0, z: 0 };
  const phenotypeLabels = Object.keys(settings.phenotypeValues).sort();
  const localChangeLabels = Object.keys(settings.localChangeValues).sort();
  const boneLabels = Array.from(
    new Set([...BONE_LABELS, ...Object.keys(settings.poseValues)]),
  ).sort();

  const changedPhenotypes = Object.keys(exportPayload.phenotype_kwargs).length;
  const changedLocalChanges = Object.keys(exportPayload.local_changes_kwargs).length;
  const changedPoseBones = Object.keys(exportPayload.pose_rotvec_degrees).length;

  function updateSettings(update: Partial<AnnySettingsState>) {
    setSettings((current) => ({ ...current, ...update }));
  }

  function resetSettings() {
    setSettings(DEFAULT_SETTINGS);
    setCopyState('idle');
  }

  function downloadJson() {
    const blob = new Blob([exportJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'anny-settings.json';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function copyPythonSnippet() {
    try {
      await navigator.clipboard.writeText(pythonSnippet);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }

    window.setTimeout(() => setCopyState('idle'), 1800);
  }

  function saveCharacter() {
    const character: SavedAnnyCharacter = {
      label: `${settings.modelKind} character`,
      savedAt: new Date().toISOString(),
      payload: {
        ...exportPayload,
        batchSize: 1,
      },
    };

    window.localStorage.setItem(ANNY_CHARACTER_STORAGE_KEY, JSON.stringify(character));
    setSaveState('Gespeichert');
    window.setTimeout(() => setSaveState('Bereit fuer Punktmodell'), 1600);
  }

  function saveAndOpenPointModel() {
    saveCharacter();
    navigate('/anny-punktmodell');
  }

  return (
    <main className="anny-page">
      <header className="anny-header">
        <Link to="/" className="anny-back-link" aria-label="Zurueck zur Startseite">
          Zurueck
        </Link>
        <div>
          <p>Anny Body</p>
          <h1>Konfigurator</h1>
        </div>
        <button type="button" className="anny-secondary-button" onClick={resetSettings}>
          Reset
        </button>
      </header>

      <section className="anny-summary-bar" aria-label="Anny Zusammenfassung">
        <div>
          <span>Model</span>
          <strong>{settings.modelKind}</strong>
        </div>
        <div>
          <span>Shape</span>
          <strong>{changedPhenotypes + changedLocalChanges}</strong>
        </div>
        <div>
          <span>Pose</span>
          <strong>{changedPoseBones}</strong>
        </div>
        <div>
          <span>Batch</span>
          <strong>{settings.batchSize}</strong>
        </div>
      </section>

      <nav className="anny-tabs" aria-label="Anny Einstellungen">
        {TAB_LABELS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={activeTab === tab.id ? 'active' : ''}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <section className="anny-character-actions" aria-label="Anny Charakter Workflow">
        <div>
          <span>Charakter</span>
          <strong>{saveState}</strong>
        </div>
        <button type="button" onClick={saveCharacter}>
          Charakter speichern
        </button>
        <button type="button" className="anny-secondary-button" onClick={saveAndOpenPointModel}>
          Punktmodell
        </button>
      </section>

      <div className="anny-layout">
        <section className="anny-panel">
          {activeTab === 'model' && (
            <div className="anny-control-grid">
              <SelectControl
                id="anny-model-kind"
                label="Modell"
                value={settings.modelKind}
                options={['fullbody', 'left-hand', 'right-hand', 'head']}
                onChange={(modelKind) => updateSettings({
                  modelKind,
                  poseParameterization: modelKind === 'fullbody'
                    ? 'root_relative_world'
                    : 'root_relative',
                })}
              />
              <SelectControl
                id="anny-topology"
                label="Topology"
                value={settings.topology}
                options={[
                  'default',
                  'default-noeyes',
                  'default-notongue',
                  'default-noeyes-notongue',
                  'notoes_collapse10pc',
                  'notoes_collapse5pc',
                  'smplx',
                ]}
                onChange={(topology) => updateSettings({ topology })}
              />
              <SelectControl
                id="anny-rig"
                label="Rig"
                value={settings.rig}
                options={[
                  'default',
                  'mixamo',
                  'default-noeyes-notongue-noexpression-nobreasts-notoes',
                  'default-noeyes-notongue-noexpression-nobreasts-notoes-nohands',
                ]}
                onChange={(rig) => updateSettings({ rig })}
              />
              <SelectControl
                id="anny-pose-mode"
                label="Pose Mode"
                value={settings.poseParameterization}
                options={['root_relative_world', 'root_relative']}
                onChange={(poseParameterization) => updateSettings({ poseParameterization })}
              />

              <div className="anny-toggle-grid">
                <ToggleControl
                  label="Local changes"
                  checked={settings.localChangesEnabled}
                  onChange={(localChangesEnabled) => updateSettings({ localChangesEnabled })}
                />
                <ToggleControl
                  label="Remove unattached vertices"
                  checked={settings.removeUnattachedVertices}
                  onChange={(removeUnattachedVertices) => updateSettings({ removeUnattachedVertices })}
                />
                <ToggleControl
                  label="Triangulate faces"
                  checked={settings.triangulateFaces}
                  onChange={(triangulateFaces) => updateSettings({ triangulateFaces })}
                />
                <ToggleControl
                  label="All phenotypes"
                  checked={settings.allPhenotypes}
                  onChange={(allPhenotypes) => updateSettings({ allPhenotypes })}
                />
                <ToggleControl
                  label="Extrapolate phenotypes"
                  checked={settings.extrapolatePhenotypes}
                  onChange={(extrapolatePhenotypes) => updateSettings({ extrapolatePhenotypes })}
                />
                <ToggleControl
                  label="Head eyes"
                  checked={settings.headEyes}
                  onChange={(headEyes) => updateSettings({ headEyes })}
                />
                <ToggleControl
                  label="Head tongue"
                  checked={settings.headTongue}
                  onChange={(headTongue) => updateSettings({ headTongue })}
                />
              </div>
            </div>
          )}

          {activeTab === 'shape' && (
            <div className="anny-control-grid">
              <SelectControl
                id="anny-phenotype"
                label="Phenotype"
                value={settings.activePhenotype}
                options={phenotypeLabels}
                onChange={(activePhenotype) => updateSettings({ activePhenotype })}
              />
              <RangeControl
                id="anny-phenotype-value"
                label={settings.activePhenotype}
                value={settings.phenotypeValues[settings.activePhenotype] ?? 0.5}
                min={settings.extrapolatePhenotypes ? -0.3 : 0}
                max={settings.extrapolatePhenotypes ? 1.3 : 1}
                step={0.01}
                onChange={(value) => updateSettings({
                  phenotypeValues: updateMapValue(
                    settings.phenotypeValues,
                    settings.activePhenotype,
                    value,
                  ),
                })}
              />
              <CustomLabelForm
                label="Phenotype Label"
                placeholder="custom-label"
                onAdd={(label) => updateSettings({
                  activePhenotype: label,
                  phenotypeValues: updateMapValue(settings.phenotypeValues, label, 0.5),
                })}
              />

              <div className="anny-quick-grid">
                {['age', 'gender', 'height', 'weight', 'muscle'].map((label) => (
                  <RangeControl
                    key={label}
                    id={`anny-quick-${label}`}
                    label={label}
                    value={settings.phenotypeValues[label] ?? 0.5}
                    min={settings.extrapolatePhenotypes ? -0.3 : 0}
                    max={settings.extrapolatePhenotypes ? 1.3 : 1}
                    step={0.01}
                    onChange={(value) => updateSettings({
                      phenotypeValues: updateMapValue(settings.phenotypeValues, label, value),
                    })}
                  />
                ))}
              </div>

              <SelectControl
                id="anny-local-change"
                label="Local change"
                value={settings.activeLocalChange}
                options={localChangeLabels}
                onChange={(activeLocalChange) => updateSettings({ activeLocalChange })}
              />
              <RangeControl
                id="anny-local-change-value"
                label={settings.activeLocalChange}
                value={settings.localChangeValues[settings.activeLocalChange] ?? 0}
                min={-1}
                max={1}
                step={0.01}
                onChange={(value) => updateSettings({
                  localChangeValues: updateMapValue(
                    settings.localChangeValues,
                    settings.activeLocalChange,
                    value,
                  ),
                })}
              />
              <CustomLabelForm
                label="Local Label"
                placeholder="custom-local-change"
                onAdd={(label) => updateSettings({
                  activeLocalChange: label,
                  localChangeValues: updateMapValue(settings.localChangeValues, label, 0),
                })}
              />
            </div>
          )}

          {activeTab === 'pose' && (
            <div className="anny-control-grid">
              <SelectControl
                id="anny-bone"
                label="Bone"
                value={settings.activeBone}
                options={boneLabels}
                onChange={(activeBone) => updateSettings({ activeBone })}
              />
              <RangeControl
                id="anny-bone-x"
                label="X"
                value={activePose.x}
                min={-180}
                max={180}
                step={1}
                onChange={(value) => updateSettings({
                  poseValues: updatePoseAxis(settings.poseValues, settings.activeBone, 'x', value),
                })}
              />
              <RangeControl
                id="anny-bone-y"
                label="Y"
                value={activePose.y}
                min={-180}
                max={180}
                step={1}
                onChange={(value) => updateSettings({
                  poseValues: updatePoseAxis(settings.poseValues, settings.activeBone, 'y', value),
                })}
              />
              <RangeControl
                id="anny-bone-z"
                label="Z"
                value={activePose.z}
                min={-180}
                max={180}
                step={1}
                onChange={(value) => updateSettings({
                  poseValues: updatePoseAxis(settings.poseValues, settings.activeBone, 'z', value),
                })}
              />
              <CustomLabelForm
                label="Bone Label"
                placeholder="custom.bone"
                onAdd={(label) => updateSettings({
                  activeBone: label,
                  poseValues: {
                    ...settings.poseValues,
                    [label]: settings.poseValues[label] ?? { x: 0, y: 0, z: 0 },
                  },
                })}
              />
              <button
                type="button"
                className="anny-secondary-button"
                onClick={() => updateSettings({ poseValues: {} })}
              >
                Pose reset
              </button>
            </div>
          )}

          {activeTab === 'output' && (
            <div className="anny-control-grid">
              <RangeControl
                id="anny-batch-size"
                label="Batch size"
                value={settings.batchSize}
                min={1}
                max={32}
                step={1}
                onChange={(batchSize) => updateSettings({ batchSize: clamp(batchSize, 1, 32) })}
              />
              <div className="anny-toggle-grid">
                <ToggleControl
                  label="Show bones"
                  checked={settings.showBones}
                  onChange={(showBones) => updateSettings({ showBones })}
                />
                <ToggleControl
                  label="Show self intersections"
                  checked={settings.showSelfIntersections}
                  onChange={(showSelfIntersections) => updateSettings({ showSelfIntersections })}
                />
              </div>
              <div className="anny-action-row">
                <button type="button" onClick={downloadJson}>
                  JSON
                </button>
                <button type="button" className="anny-secondary-button" onClick={copyPythonSnippet}>
                  {copyState === 'copied'
                    ? 'Kopiert'
                    : copyState === 'failed'
                      ? 'Fehler'
                      : 'Python'}
                </button>
              </div>
            </div>
          )}
        </section>

        <AnnyModelPreview
          payload={exportPayload}
          settings={settings}
          changedPhenotypes={changedPhenotypes}
          changedLocalChanges={changedLocalChanges}
          changedPoseBones={changedPoseBones}
        />

        <aside className="anny-export-panel">
          <div className="anny-output-header">
            <span>anny-settings.json</span>
            <button type="button" onClick={downloadJson}>
              Export
            </button>
          </div>
          <pre>{exportJson}</pre>
          <div className="anny-output-header">
            <span>pipeline.py</span>
            <button type="button" className="anny-secondary-button" onClick={copyPythonSnippet}>
              Copy
            </button>
          </div>
          <pre>{pythonSnippet}</pre>
        </aside>
      </div>
    </main>
  );
}

export default AnnySettings;
