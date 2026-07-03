import "./style.css";
import "@babylonjs/loaders/glTF";
import {
  Color3,
  Color4,
  AbstractMesh,
  AnimationGroup,
  DirectionalLight,
  Engine,
  HemisphericLight,
  Material,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  Quaternion,
  Scene,
  SceneLoader,
  Skeleton,
  StandardMaterial,
  TransformNode,
  UniversalCamera,
  Vector3
} from "@babylonjs/core";
import { AssetLoader } from "./game/AssetLoader";
import {
  ASSET_TIMEOUT_MS,
  BASE_SPEED,
  CALORIE_LIMIT,
  ENERGY_LIMIT,
  FOOD_CONFIGS,
  FOOD_COUNT,
  IDEAL_MAX,
  IDEAL_MIN,
  JUMP_DURATION,
  JUMP_HEIGHT,
  LANES,
  MAX_SPEED,
  MIN_SPEED,
  OBSTACLE_COUNT,
  PLAYER_Z,
  ROAD_COUNT,
  ROAD_LENGTH,
  START_CALORIES,
  START_ENERGY,
  VERSION,
  type FoodConfig,
  type GameOverReason,
  type LaneIndex,
  readFeatureFlags
} from "./game/Config";

interface RunnerItem {
  root: TransformNode;
  mesh: Mesh;
  fallbackKey: string;
  modelRoot: TransformNode | null;
  modelKey: string | null;
  loadToken: number;
  lane: LaneIndex;
  z: number;
  config: FoodConfig;
  collected: boolean;
  spin: number;
}

interface ObstacleItem {
  root: TransformNode;
  mesh: Mesh;
  lane: LaneIndex;
  z: number;
  hit: boolean;
}

interface RoadSegment {
  root: TransformNode;
  z: number;
}

const flags = readFeatureFlags();
const FOOD_MODEL_COUNT = FOOD_CONFIGS.filter((food) => food.modelFile).length;
const PLAYER_COLLISION_RADIUS = 0.42;
const OBSTACLE_COLLISION_RADIUS = 0.62;

const state = {
  started: false,
  paused: false,
  gameOver: false,
  targetLane: 1 as LaneIndex,
  calories: START_CALORIES,
  energy: START_ENERGY,
  score: 0,
  best: readNumber("calorie-runner-best", 0),
  distance: 0,
  speed: BASE_SPEED,
  jumpTime: 0,
  jumpCooldown: 0,
  speedBoostTime: 0,
  hitSlowTime: 0,
  combo: 1,
  bootStep: "boot"
};

const bootLines: string[] = [];
function log(message: string, data?: unknown): void {
  const line = `${new Date().toISOString()} | ${message}${data === undefined ? "" : ` | ${safeStringify(data)}`}`;
  bootLines.push(line);
  if (bootLines.length > 180) bootLines.shift();
  try { localStorage.setItem("calorie-runner-last-boot-log", bootLines.join("\n")); } catch {}
  console.info(`[CalorieRunner] ${line}`);
  updateDebugPanel();
}

function safeStringify(value: unknown): string {
  try { return JSON.stringify(value); } catch { return String(value); }
}

function readNumber(key: string, fallback: number): number {
  const value = Number(localStorage.getItem(key));
  return Number.isFinite(value) ? value : fallback;
}

const missingElementIds: string[] = [];
const buttonIds = new Set([
  "start-button",
  "restart-button",
  "pause-restart-button",
  "pause-button",
  "resume-button",
  "left-button",
  "right-button",
  "jump-button"
]);

function byId<T extends HTMLElement>(id: string): T {
  const existing = document.getElementById(id) as T | null;
  if (existing) return existing;

  const tagName = id === "game-canvas" ? "canvas" : buttonIds.has(id) ? "button" : "div";
  const fallback = document.createElement(tagName);
  fallback.id = id;
  fallback.hidden = true;
  fallback.style.display = "none";
  if (fallback instanceof HTMLButtonElement) fallback.type = "button";
  document.body.appendChild(fallback);
  missingElementIds.push(id);
  return fallback as unknown as T;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function foodModeLabel(): string {
  return flags.noFoodModels || FOOD_MODEL_COUNT === 0 ? "fallback" : "GLB/fallback";
}

const canvas = byId<HTMLCanvasElement>("game-canvas");
const startScreen = byId<HTMLElement>("start-screen");
const pauseScreen = byId<HTMLElement>("pause-screen");
const gameOverPanel = byId<HTMLElement>("game-over");
const startButton = byId<HTMLButtonElement>("start-button");
const restartButton = byId<HTMLButtonElement>("restart-button");
const pauseRestartButton = byId<HTMLButtonElement>("pause-restart-button");
const pauseButton = byId<HTMLButtonElement>("pause-button");
const resumeButton = byId<HTMLButtonElement>("resume-button");
const leftButton = byId<HTMLButtonElement>("left-button");
const rightButton = byId<HTMLButtonElement>("right-button");
const jumpButton = byId<HTMLButtonElement>("jump-button");
const scoreValue = byId<HTMLElement>("score-value");
const bestValue = byId<HTMLElement>("best-value");
const calorieValue = byId<HTMLElement>("calorie-value");
const calorieLimit = byId<HTMLElement>("calorie-limit");
const calorieFill = byId<HTMLDivElement>("calorie-fill");
const energyValue = byId<HTMLElement>("energy-value");
const energyFill = byId<HTMLDivElement>("energy-fill");
const weightValue = byId<HTMLElement>("weight-value");
const speedValue = byId<HTMLElement>("speed-value");
const powerValue = byId<HTMLElement>("power-value");
const comboValue = byId<HTMLElement>("combo-value");
const challengeValue = byId<HTMLElement>("challenge-value");
const assetStatus = byId<HTMLElement>("asset-status");
const animationStatus = byId<HTMLElement>("animation-status");
const modelStatus = byId<HTMLElement>("model-status");
const finalScore = byId<HTMLElement>("final-score");
const finalBest = byId<HTMLElement>("final-best");
const finalReason = byId<HTMLElement>("final-reason");
const floatLayer = byId<HTMLDivElement>("float-layer");
const screenFx = byId<HTMLDivElement>("screen-fx");

let playerModelRoot: AbstractMesh | null = null;
let playerModelMeshes: AbstractMesh[] = [];

function createDebugPanel(): HTMLDivElement {
  const panel = document.createElement("div");
  panel.id = "internal-debug-panel";
  panel.style.cssText = [
    "position:fixed", "left:8px", "bottom:8px", "z-index:120", "max-width:min(520px,calc(100vw - 16px))",
    "max-height:42vh", "overflow:auto", "direction:ltr", "white-space:pre-wrap", "font:11px ui-monospace,Menlo,monospace",
    "color:#d1fae5", "background:rgba(2,6,23,.86)", "border:1px solid rgba(125,211,252,.55)",
    "border-radius:12px", "padding:9px", "box-shadow:0 12px 40px rgba(0,0,0,.35)", "display:none"
  ].join(";");
  document.body.appendChild(panel);

  const toggle = document.createElement("button");
  toggle.textContent = "دیباگ";
  toggle.type = "button";
  toggle.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:121;border:0;border-radius:999px;padding:8px 12px;background:#0f172a;color:#fff;font:12px system-ui";
  toggle.onclick = () => {
    panel.style.display = panel.style.display === "none" ? "block" : "none";
    updateDebugPanel();
  };
  document.body.appendChild(toggle);
  if (flags.debug) panel.style.display = "block";
  return panel;
}

const debugPanel = createDebugPanel();

function createPlayerOrientationPanel(): void {
  const panel = document.createElement("div");
  panel.id = "player-orientation-panel";
  panel.style.cssText = [
    "position:fixed", "right:8px", "bottom:8px", "z-index:122", "direction:ltr",
    "display:flex", "gap:5px", "flex-wrap:wrap", "max-width:230px",
    "background:rgba(15,23,42,.72)", "border:1px solid rgba(255,255,255,.18)",
    "border-radius:14px", "padding:7px", "backdrop-filter:blur(10px)"
  ].join(";");
  const title = document.createElement("span");
  title.textContent = "جهت کاراکتر";
  title.style.cssText = "width:100%;direction:rtl;color:#fff;font:11px system-ui;margin-bottom:2px";
  panel.appendChild(title);
  const makeButton = (label: string, onClick: () => void): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.style.cssText = "border:0;border-radius:10px;padding:7px 8px;background:#0f172a;color:#fff;font:11px ui-monospace,Menlo,monospace;min-width:42px";
    button.onclick = (event) => { event.preventDefault(); event.stopPropagation(); onClick(); };
    return button;
  };
  panel.appendChild(makeButton("X-90", () => rotatePlayer("x", -Math.PI / 2)));
  panel.appendChild(makeButton("X+90", () => rotatePlayer("x", Math.PI / 2)));
  panel.appendChild(makeButton("Y-90", () => rotatePlayer("y", -Math.PI / 2)));
  panel.appendChild(makeButton("Y+90", () => rotatePlayer("y", Math.PI / 2)));
  panel.appendChild(makeButton("Z-90", () => rotatePlayer("z", -Math.PI / 2)));
  panel.appendChild(makeButton("Z+90", () => rotatePlayer("z", Math.PI / 2)));
  panel.appendChild(makeButton("RESET", resetPlayerOrientation));
  document.body.appendChild(panel);
}

// Orientation panel removed in v6.6.5: fixed production rotation is used.
// createPlayerOrientationPanel();
function updateDebugPanel(): void {
  if (!debugPanel || debugPanel.style.display === "none") return;
  debugPanel.textContent = [
    `${VERSION}`,
    `flags=${JSON.stringify(flags)} missingUi=${missingElementIds.join(",") || "-"}`,
    `step=${state.bootStep} started=${state.started} paused=${state.paused} over=${state.gameOver}`,
    `score=${Math.floor(state.score)} calorie=${Math.round(state.calories)} energy=${Math.round(state.energy)} speed=${state.speed.toFixed(1)}`,
    `playerRotation=fixed-runner model=${playerModelRoot ? "real" : "fallback"}`,
    "--- log ---",
    ...bootLines.slice(-55)
  ].join("\n");
}

window.addEventListener("error", (event) => log("window error", { message: event.message, file: event.filename, line: event.lineno, col: event.colno }));
window.addEventListener("unhandledrejection", (event) => log("unhandled rejection", String(event.reason)));

log("DOM OK", { flags, missingUi: missingElementIds });
assetStatus.textContent = flags.lite
  ? "Lite: assetهای سنگین غیرفعال"
  : `Core: پایدار / غذای ${foodModeLabel()}`;
animationStatus.textContent = "انیمیشن: سبک و پایدار";
modelStatus.textContent = VERSION;
calorieLimit.textContent = String(CALORIE_LIMIT);
bestValue.textContent = String(Math.floor(state.best));

let engine: Engine;
let scene: Scene;
let camera: UniversalCamera;
let assetLoader: AssetLoader;
let playerRoot: TransformNode;
let playerVisual: TransformNode;
const roadSegments: RoadSegment[] = [];
const foodItems: RunnerItem[] = [];
const obstacleItems: ObstacleItem[] = [];

const foods: FoodConfig[] = FOOD_CONFIGS;
const CAMERA_BASE_POSITION = new Vector3(0, 6.6, -16.2);
const CAMERA_BASE_TARGET = new Vector3(0, 1.55, 19.5);
const CAMERA_BASE_FOV = 0.66;
let cameraShakeTime = 0;
let cameraShakeStrength = 0;
let cameraImpulseTime = 0;
let cameraImpulseDuration = 1;
let cameraImpulseMode: "hit" | "jump" | "speed" | "none" = "none";
let audioContext: AudioContext | null = null;

function makeMat(name: string, color: Color3, emissive = 0): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.diffuseColor = color;
  mat.specularColor = new Color3(0.18, 0.18, 0.18);
  mat.specularPower = 32;
  if (emissive > 0) mat.emissiveColor = color.scale(emissive);
  return mat;
}

type SfxKind = "start" | "jump" | "good" | "bad" | "power" | "hit" | "gameOver";
type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

function ensureAudio(): void {
  if (audioContext) {
    if (audioContext.state === "suspended") void audioContext.resume();
    return;
  }
  const AudioContextCtor = window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
  if (!AudioContextCtor) return;
  audioContext = new AudioContextCtor();
}

function playTone(frequency: number, duration: number, type: OscillatorType, volume: number, delay = 0): void {
  if (!audioContext) return;
  const start = audioContext.currentTime + delay;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.03);
}

function playSfx(kind: SfxKind): void {
  ensureAudio();
  if (!audioContext) return;
  if (kind === "start") {
    playTone(392, 0.08, "sine", 0.035);
    playTone(587, 0.12, "sine", 0.03, 0.06);
  } else if (kind === "jump") {
    playTone(280, 0.09, "triangle", 0.028);
    playTone(440, 0.13, "triangle", 0.024, 0.055);
  } else if (kind === "good") {
    playTone(523, 0.08, "sine", 0.03);
    playTone(784, 0.12, "sine", 0.026, 0.07);
  } else if (kind === "power") {
    playTone(659, 0.09, "triangle", 0.032);
    playTone(988, 0.16, "sine", 0.026, 0.06);
  } else if (kind === "bad") {
    playTone(196, 0.13, "sawtooth", 0.025);
    playTone(147, 0.14, "triangle", 0.018, 0.055);
  } else if (kind === "hit") {
    playTone(118, 0.16, "sawtooth", 0.045);
    playTone(76, 0.18, "square", 0.025, 0.04);
  } else {
    playTone(165, 0.18, "triangle", 0.03);
    playTone(98, 0.22, "sawtooth", 0.025, 0.08);
  }
}

function triggerScreenFx(kind: "good" | "bad" | "gold" | "blue" | "danger"): void {
  screenFx.className = "";
  void screenFx.offsetWidth;
  screenFx.classList.add(`screen-fx-${kind}`);
  window.setTimeout(() => {
    if (screenFx.classList.contains(`screen-fx-${kind}`)) screenFx.className = "";
  }, kind === "danger" ? 620 : 430);
}

function mobilePulse(kind: "soft" | "good" | "bad" | "power" = "soft"): void {
  const navigatorWithVibrate = window.navigator as Navigator & { vibrate?: (pattern: number | number[]) => boolean };
  if (!navigatorWithVibrate.vibrate) return;
  if (kind === "bad") navigatorWithVibrate.vibrate([28, 30, 44]);
  else if (kind === "power") navigatorWithVibrate.vibrate([18, 24, 18]);
  else if (kind === "good") navigatorWithVibrate.vibrate(16);
  else navigatorWithVibrate.vibrate(10);
}

function startCameraShake(strength = 0.08, duration = 0.28): void {
  cameraShakeStrength = Math.max(cameraShakeStrength, strength);
  cameraShakeTime = Math.max(cameraShakeTime, duration);
}

function startCameraImpulse(mode: "hit" | "jump" | "speed", duration = 0.45): void {
  cameraImpulseMode = mode;
  cameraImpulseDuration = Math.max(0.01, duration);
  cameraImpulseTime = Math.max(cameraImpulseTime, duration);
}

function updateCameraEffects(delta: number): void {
  if (!camera) return;
  cameraShakeTime = Math.max(0, cameraShakeTime - delta);
  cameraImpulseTime = Math.max(0, cameraImpulseTime - delta);
  const shakeRatio = cameraShakeTime > 0 ? cameraShakeTime / Math.max(0.01, cameraImpulseDuration) : 0;
  const shake = cameraShakeStrength * shakeRatio;
  const impulse = cameraImpulseTime > 0 ? Math.sin((cameraImpulseTime / cameraImpulseDuration) * Math.PI) : 0;
  const laneLook = playerRoot ? playerRoot.position.x * 0.12 : 0;
  const position = CAMERA_BASE_POSITION.clone();
  position.x += laneLook + (Math.random() - 0.5) * shake;
  position.y += (Math.random() - 0.5) * shake * 0.55 + (cameraImpulseMode === "jump" ? impulse * 0.16 : 0);
  position.z += cameraImpulseMode === "hit" ? -impulse * 0.32 : cameraImpulseMode === "speed" ? impulse * 0.22 : 0;
  const target = CAMERA_BASE_TARGET.clone();
  target.x += laneLook * 1.7;
  target.y += cameraImpulseMode === "jump" ? impulse * 0.18 : 0;
  camera.position.copyFrom(Vector3.Lerp(camera.position, position, clamp(delta * 12, 0, 1)));
  camera.setTarget(Vector3.Lerp(CAMERA_BASE_TARGET, target, clamp(delta * 10, 0, 1)));
  const fovTarget = CAMERA_BASE_FOV + (state.speedBoostTime > 0 ? 0.035 : 0) + (cameraImpulseMode === "speed" ? impulse * 0.025 : 0);
  camera.fov += (fovTarget - camera.fov) * clamp(delta * 7, 0, 1);
  if (cameraShakeTime <= 0) cameraShakeStrength = Math.max(0, cameraShakeStrength - delta);
  if (cameraImpulseTime <= 0) cameraImpulseMode = "none";
}

function setupEngine(): void {
  state.bootStep = "engine";
  log("creating engine");
  engine = new Engine(canvas, true, {
    preserveDrawingBuffer: false,
    stencil: false
  });
  scene = new Scene(engine);
  scene.onAfterAnimationsObservable.add(() => {
    if (state.started && !state.gameOver) lockPlayerModelTransform();
  });
  assetLoader = new AssetLoader(scene, log);
  scene.clearColor = new Color4(0.55, 0.78, 0.86, 1);
  camera = new UniversalCamera("camera", CAMERA_BASE_POSITION.clone(), scene);
  camera.inputs.clear();
  camera.setTarget(CAMERA_BASE_TARGET);
  camera.fov = CAMERA_BASE_FOV;
  new HemisphericLight("ambient", new Vector3(0, 1, 0), scene).intensity = 0.88;
  const sun = new DirectionalLight("sun", new Vector3(-0.42, -0.8, 0.55), scene);
  sun.intensity = 1.15;
  setupScene();
  engine.runRenderLoop(() => {
    const delta = Math.min(engine.getDeltaTime() / 1000, 0.033);
    updateGame(delta);
    updateCameraEffects(delta);
    scene.render();
  });
  window.addEventListener("resize", () => engine.resize());
  state.bootStep = "ready";
  log("engine ready", { webgl: engine.webGLVersion });
}

let matRoad: StandardMaterial;
let matLane: StandardMaterial;
let matGrass: StandardMaterial;
let matSidewalk: StandardMaterial;
let matCurb: StandardMaterial;
let matPlayer: StandardMaterial;
let matPlayerAccent: StandardMaterial;
let matPlayerSkin: StandardMaterial;
let matPlayerHair: StandardMaterial;
let matPlayerEye: StandardMaterial;
let matPlayerShirt: StandardMaterial;
let matPlayerPants: StandardMaterial;
let matPlayerTrim: StandardMaterial;
let matHealthy: StandardMaterial;
let matBanana: StandardMaterial;
let matSalad: StandardMaterial;
let matJunk: StandardMaterial;
let matBurger: StandardMaterial;
let matBurgerBun: StandardMaterial;
let matCheese: StandardMaterial;
let matLettuce: StandardMaterial;
let matTomato: StandardMaterial;
let matFriesBox: StandardMaterial;
let matFry: StandardMaterial;
let matDonutDough: StandardMaterial;
let matDonutGlaze: StandardMaterial;
let matPizzaCrust: StandardMaterial;
let matPizzaCheese: StandardMaterial;
let matPepperoni: StandardMaterial;
let matCarrot: StandardMaterial;
let matWaterCap: StandardMaterial;
let matWater: StandardMaterial;
let matPower: StandardMaterial;
let matObstacle: StandardMaterial;
let matObstacleStripe: StandardMaterial;
let matObstacleDark: StandardMaterial;
let matCityA: StandardMaterial;
let matCityB: StandardMaterial;
let matWindow: StandardMaterial;
let matTreeTrunk: StandardMaterial;
let matTreeLeaf: StandardMaterial;
let matLamp: StandardMaterial;

function setupMaterials(): void {
  matRoad = makeMat("road", new Color3(0.09, 0.12, 0.17));
  matLane = makeMat("lane", new Color3(0.92, 0.98, 1), 0.16);
  matGrass = makeMat("grass", new Color3(0.10, 0.48, 0.26));
  matSidewalk = makeMat("sidewalk", new Color3(0.58, 0.63, 0.66));
  matCurb = makeMat("curb", new Color3(0.95, 0.98, 0.98), 0.05);
  matPlayer = makeMat("player", new Color3(0.12, 0.62, 0.88));
  matPlayerAccent = makeMat("player-accent", new Color3(1.0, 0.75, 0.22), 0.12);
  matPlayerSkin = makeMat("player-skin", new Color3(0.95, 0.66, 0.42), 0.04);
  matPlayerHair = makeMat("player-hair", new Color3(0.18, 0.11, 0.07), 0.02);
  matPlayerEye = makeMat("player-eye", new Color3(0.04, 0.07, 0.1), 0.05);
  matPlayerShirt = makeMat("player-shirt", new Color3(0.05, 0.56, 0.68), 0.08);
  matPlayerPants = makeMat("player-pants", new Color3(0.08, 0.15, 0.28), 0.02);
  matPlayerTrim = makeMat("player-trim", new Color3(0.86, 0.94, 0.98), 0.08);
  matHealthy = makeMat("healthy-vivid", new Color3(0.04, 0.95, 0.3), 0.2);
  matBanana = makeMat("banana-vivid", new Color3(1.0, 0.92, 0.02), 0.24);
  matSalad = makeMat("salad-vivid", new Color3(0.02, 0.9, 0.24), 0.2);
  matJunk = makeMat("junk-vivid", new Color3(1.0, 0.28, 0.04), 0.18);
  matBurger = makeMat("burger-patty-vivid", new Color3(0.52, 0.2, 0.07), 0.08);
  matBurgerBun = makeMat("burger-bun-vivid", new Color3(1.0, 0.55, 0.1), 0.14);
  matCheese = makeMat("cheese-vivid", new Color3(1.0, 0.9, 0.02), 0.22);
  matLettuce = makeMat("lettuce-vivid", new Color3(0.0, 0.82, 0.2), 0.18);
  matTomato = makeMat("tomato-vivid", new Color3(1.0, 0.02, 0.02), 0.2);
  matFriesBox = makeMat("fries-box-vivid", new Color3(1.0, 0.02, 0.06), 0.18);
  matFry = makeMat("fry-vivid", new Color3(1.0, 0.78, 0.02), 0.22);
  matDonutDough = makeMat("donut-dough-vivid", new Color3(0.86, 0.34, 0.08), 0.12);
  matDonutGlaze = makeMat("donut-glaze-vivid", new Color3(1.0, 0.06, 0.52), 0.24);
  matPizzaCrust = makeMat("pizza-crust-vivid", new Color3(0.92, 0.34, 0.04), 0.12);
  matPizzaCheese = makeMat("pizza-cheese-vivid", new Color3(1.0, 0.86, 0.03), 0.22);
  matPepperoni = makeMat("pepperoni-vivid", new Color3(0.92, 0.02, 0.04), 0.2);
  matCarrot = makeMat("carrot-vivid", new Color3(1.0, 0.28, 0.0), 0.22);
  matWaterCap = makeMat("water-cap-vivid", new Color3(0.0, 0.18, 1.0), 0.26);
  matWater = makeMat("water-vivid", new Color3(0.0, 0.64, 1.0), 0.34);
  matPower = makeMat("lightning-power", new Color3(1.0, 0.92, 0.0), 0.65);
  matObstacle = makeMat("obstacle", new Color3(1.0, 0.48, 0.05), 0.1);
  matObstacleStripe = makeMat("obstacle-stripe", new Color3(1.0, 0.88, 0.12), 0.16);
  matObstacleDark = makeMat("obstacle-dark", new Color3(0.07, 0.08, 0.1), 0.04);
  matCityA = makeMat("city-a", new Color3(0.47, 0.58, 0.68));
  matCityB = makeMat("city-b", new Color3(0.62, 0.53, 0.44));
  matWindow = makeMat("city-window", new Color3(0.1, 0.18, 0.28), 0.16);
  matTreeTrunk = makeMat("tree-trunk", new Color3(0.43, 0.25, 0.12));
  matTreeLeaf = makeMat("tree-leaf", new Color3(0.12, 0.55, 0.25), 0.06);
  matLamp = makeMat("lamp", new Color3(1, 0.88, 0.52), 0.35);
}

function setupScene(): void {
  state.bootStep = "scene";
  setupMaterials();
  createRoad();
  createPlayer();
  if (flags.noPlayerModel) {
    modelStatus.textContent = "کاراکتر: fallback سبک با flag";
    playerVisual.setEnabled(true);
    log("player model skipped by flag");
  } else {
    void loadPlayerModel();
  }
  for (let i = 0; i < FOOD_COUNT; i++) foodItems.push(createFood(i, 14 + i * 7));
  for (let i = 0; i < OBSTACLE_COUNT; i++) obstacleItems.push(createObstacle(i, 58 + i * 29));
  updateHud();
  log("scene ready", { foods: foodItems.length, obstacles: obstacleItems.length, meshes: scene.meshes.length });
}

function createRoad(): void {
  for (let i = 0; i < ROAD_COUNT; i++) {
    const root = new TransformNode(`road-${i}`, scene);
    root.position.z = i * ROAD_LENGTH;
    const road = MeshBuilder.CreateBox(`road-base-${i}`, { width: 6.2, height: 0.08, depth: ROAD_LENGTH + 0.2 }, scene);
    road.position.y = -0.04;
    road.material = matRoad;
    road.parent = root;
    const grassL = MeshBuilder.CreateBox(`grass-l-${i}`, { width: 7, height: 0.06, depth: ROAD_LENGTH + 0.2 }, scene);
    grassL.position.set(-6.7, -0.05, 0);
    grassL.material = matGrass;
    grassL.parent = root;
    const grassR = grassL.clone(`grass-r-${i}`)!;
    grassR.position.x = 6.7;
    grassR.parent = root;
    [-1, 1].forEach((side) => {
      const sidewalk = MeshBuilder.CreateBox(`sidewalk-${i}-${side}`, { width: 1.35, height: 0.12, depth: ROAD_LENGTH + 0.2 }, scene);
      sidewalk.position.set(side * 3.75, 0.01, 0);
      sidewalk.material = matSidewalk;
      sidewalk.parent = root;
      const curb = MeshBuilder.CreateBox(`curb-${i}-${side}`, { width: 0.16, height: 0.18, depth: ROAD_LENGTH + 0.2 }, scene);
      curb.position.set(side * 3.02, 0.06, 0);
      curb.material = matCurb;
      curb.parent = root;
    });
    [-0.85, 0.85].forEach((x, laneIndex) => {
      for (let d = -14; d <= 14; d += 5.5) {
        const dash = MeshBuilder.CreateBox(`lane-${i}-${laneIndex}-${d}`, { width: 0.08, height: 0.025, depth: 1.5 }, scene);
        dash.position.set(x, 0.025, d);
        dash.material = matLane;
        dash.parent = root;
      }
    });
    if (!flags.noCity) createCityOnSegment(root, i);
    roadSegments.push({ root, z: root.position.z });
  }
}

function createCityOnSegment(parent: TransformNode, index: number): void {
  for (let side = -1; side <= 1; side += 2) {
    const buildingFile = index % 3 === 0 ? "Building_Large_2.gltf" : index % 3 === 1 ? "Building_Medium_2_001.gltf" : "Building_Small_1.gltf";
    placeCityAsset(parent, buildingFile, `city-asset-building-${index}-${side}`, new Vector3(side * 6.25, 0.02, -6 + (index % 2) * 5), 0.18, side * 0.08);
    for (let j = 0; j < 4; j++) {
      const h = 2.4 + ((index * 2 + j) % 5) * 0.62;
      const w = 1.05 + ((index + j) % 2) * 0.35;
      const b = MeshBuilder.CreateBox(`city-${index}-${side}-${j}`, { width: w, height: h, depth: 1.25 }, scene);
      b.position.set(side * (5.0 + (j % 2) * 0.62), h / 2 - 0.02, -13 + j * 8.4 + ((index % 2) * 1.4));
      b.rotation.y = side * (0.05 + j * 0.012);
      b.material = (index + j) % 2 ? matCityA : matCityB;
      b.parent = parent;
      for (let r = 0; r < Math.floor(h); r++) {
        const win = MeshBuilder.CreateBox(`window-${index}-${side}-${j}-${r}`, { width: 0.18, height: 0.24, depth: 0.03 }, scene);
        win.position.set(b.position.x - side * 0.63, 0.65 + r * 0.7, b.position.z - 0.64);
        win.rotation.y = b.rotation.y;
        win.material = matWindow;
        win.parent = parent;
      }
    }
    for (let p = 0; p < 2; p++) {
      const z = -8 + p * 15 + (index % 2) * 2.5;
      const pole = MeshBuilder.CreateCylinder(`lamp-pole-${index}-${side}-${p}`, { height: 1.75, diameter: 0.06, tessellation: 10 }, scene);
      pole.position.set(side * 3.35, 0.9, z);
      pole.material = matWindow;
      pole.parent = parent;
      const lamp = MeshBuilder.CreateSphere(`lamp-head-${index}-${side}-${p}`, { diameter: 0.23, segments: 10 }, scene);
      lamp.position.set(side * 3.35, 1.82, z);
      lamp.material = matLamp;
      lamp.parent = parent;
    }
    const trunk = MeshBuilder.CreateCylinder(`tree-trunk-${index}-${side}`, { height: 0.78, diameter: 0.13, tessellation: 10 }, scene);
    trunk.position.set(side * 4.2, 0.39, index % 2 ? 6 : -6);
    trunk.material = matTreeTrunk;
    trunk.parent = parent;
    const crown = MeshBuilder.CreateSphere(`tree-crown-${index}-${side}`, { diameter: 0.78, segments: 12 }, scene);
    crown.position.set(side * 4.2, 0.98, index % 2 ? 6 : -6);
    crown.material = matTreeLeaf;
    crown.parent = parent;
    placeCityAsset(parent, "Prop_Planter_Single.gltf", `city-asset-planter-${index}-${side}`, new Vector3(side * 3.65, 0.08, 9 - (index % 2) * 5), 0.48, 0);
    placeCityAsset(parent, "Prop_Bollard.gltf", `city-asset-bollard-a-${index}-${side}`, new Vector3(side * 3.12, 0.08, -12), 0.95, 0);
    placeCityAsset(parent, "Prop_Bollard.gltf", `city-asset-bollard-b-${index}-${side}`, new Vector3(side * 3.12, 0.08, 13), 0.95, 0);
  }
  if (index % 3 === 0) {
    placeCityAsset(parent, "Decal_Crosswalk_Wide.gltf", `city-asset-crosswalk-${index}`, new Vector3(0, 0.13, -14.5), 1.0, Math.PI / 2);
  }
  if (index % 2 === 0) {
    placeCityAsset(parent, "Prop_ManholeCover.gltf", `city-asset-manhole-${index}`, new Vector3(0.72, 0.08, 4), 1.05, 0);
  }
}

function placeCityAsset(
  parent: TransformNode,
  fileName: string,
  name: string,
  position: Vector3,
  scale: number,
  rotationY: number
): void {
  void assetLoader.loadTemplate({
    key: `city:${fileName}`,
    rootUrl: CITY_ASSET_ROOT,
    fileName,
    templateName: `city-template-${fileName}`,
    timeoutMs: ASSET_TIMEOUT_MS
  }).then((template) => {
    const clone = template.clone(name, parent, false);
    if (!clone) return;
    clone.position.copyFrom(position);
    clone.scaling.setAll(scale);
    clone.rotation.set(0, rotationY, 0);
    setNodeTreeEnabled(clone, true);
    const meshes = clone.getChildMeshes(true);
    for (let index = 0; index < meshes.length; index++) {
      const mesh = meshes[index];
      mesh.isPickable = false;
      mesh.checkCollisions = false;
      if (!mesh.material) mesh.material = materialForCityAsset(fileName, index);
    }
  }).catch((error) => {
    log("city asset skipped", {
      file: fileName,
      error: error instanceof Error ? error.message : String(error)
    });
  });
}

function materialForCityAsset(fileName: string, index: number): StandardMaterial {
  if (fileName.includes("Building")) return index % 5 === 0 ? matWindow : index % 2 === 0 ? matCityA : matCityB;
  if (fileName.includes("Planter")) return index % 2 === 0 ? matTreeLeaf : matCityB;
  if (fileName.includes("Bollard")) return matObstacleDark;
  if (fileName.includes("Manhole")) return matWindow;
  if (fileName.includes("Crosswalk")) return matLane;
  return matCityA;
}

function createPlayer(): void {
  playerRoot = new TransformNode("player-root", scene);
  playerRoot.position.set(0, 0, PLAYER_Z);
  playerVisual = new TransformNode("player-visual", scene);
  playerVisual.parent = playerRoot;
  const body = MeshBuilder.CreateCapsule("player-body", { height: 1.45, radius: 0.34, tessellation: 16 }, scene);
  body.position.y = 1.0;
  body.material = matPlayer;
  body.parent = playerVisual;
  const head = MeshBuilder.CreateSphere("player-head", { diameter: 0.48, segments: 16 }, scene);
  head.position.y = 1.9;
  head.material = matPlayerAccent;
  head.parent = playerVisual;
  [-0.22, 0.22].forEach((x) => {
    const foot = MeshBuilder.CreateBox("player-foot", { width: 0.23, height: 0.16, depth: 0.48 }, scene);
    foot.position.set(x, 0.12, -0.05);
    foot.material = matPlayerAccent;
    foot.parent = playerVisual;
  });
}


let playerAnimations: AnimationGroup[] = [];
let playerSkeletons: Skeleton[] = [];
let activePlayerAnimation: AnimationGroup | null = null;
let playerOneShotToken = 0;
const PLAYER_MODEL_SCALE = 0.9;
const PLAYER_ROTATION_KEY = "calorie-runner-player-rotation-fixed-v664";
const FOOD_MODEL_WORLD_SCALE = 3.05;
const CITY_ASSET_ROOT = "/assets/city/";
// Fixed runner direction: upright, facing forward into the road (+Z), back toward the camera.
const DEFAULT_PLAYER_ROTATION = { x: 0, y: 0, z: 0 };
let playerRotation = { ...DEFAULT_PLAYER_ROTATION };
type RestTransform = {
  position: Vector3;
  rotation: Vector3;
  rotationQuaternion: Quaternion | null;
  scaling: Vector3;
};
const playerRestTransforms = new Map<TransformNode, RestTransform>();

function readPlayerRotation(): { x: number; y: number; z: number } {
  return { ...DEFAULT_PLAYER_ROTATION };
}

function savePlayerRotation(): void {
  try { localStorage.setItem(PLAYER_ROTATION_KEY, JSON.stringify(playerRotation)); } catch {}
}

function degrees(value: number): number {
  return Math.round(value * 180 / Math.PI);
}

function playerRotationLabel(): string {
  return `X ${degrees(playerRotation.x)}° / Y ${degrees(playerRotation.y)}° / Z ${degrees(playerRotation.z)}°`;
}

function applyPlayerOrientation(): void {
  if (!playerModelRoot) return;
  playerModelRoot.rotationQuaternion = null;
  playerModelRoot.rotation.set(DEFAULT_PLAYER_ROTATION.x, DEFAULT_PLAYER_ROTATION.y, DEFAULT_PLAYER_ROTATION.z);
  playerModelRoot.position.set(0, 0, 0);
  modelStatus.textContent = "کاراکتر: GLB واقعی | جهت ثابت runner";
  updateDebugPanel();
}

function lockPlayerModelTransform(): void {
  if (!playerModelRoot) return;
  playerModelRoot.rotationQuaternion = null;
  playerModelRoot.rotation.set(DEFAULT_PLAYER_ROTATION.x, DEFAULT_PLAYER_ROTATION.y, DEFAULT_PLAYER_ROTATION.z);
  playerModelRoot.position.set(0, 0, 0);
}

function stopPlayerAnimations(): void {
  for (const group of playerAnimations) {
    group.stop();
    group.reset();
  }
  activePlayerAnimation = null;
}

function capturePlayerRestPose(root: TransformNode): void {
  playerRestTransforms.clear();
  const nodes = [root, ...root.getChildTransformNodes(false), ...root.getChildMeshes(false)];
  for (const node of nodes) {
    playerRestTransforms.set(node, {
      position: node.position.clone(),
      rotation: node.rotation.clone(),
      rotationQuaternion: node.rotationQuaternion?.clone() ?? null,
      scaling: node.scaling.clone()
    });
  }
}

function restorePlayerRestPose(): void {
  for (const [node, transform] of playerRestTransforms) {
    node.position.copyFrom(transform.position);
    node.scaling.copyFrom(transform.scaling);
    node.rotationQuaternion = transform.rotationQuaternion?.clone() ?? null;
    node.rotation.copyFrom(transform.rotation);
  }
  for (const skeleton of playerSkeletons) {
    skeleton.returnToRest();
    skeleton.computeAbsoluteMatrices();
  }
}

function resetPlayerPoseForRun(): void {
  playerOneShotToken += 1;
  stopPlayerAnimations();
  restorePlayerRestPose();
  playerRoot.rotationQuaternion = null;
  playerRoot.rotation.set(0, 0, 0);
  playerRoot.scaling.set(1, 1, 1);
  playerVisual.rotationQuaternion = null;
  playerVisual.rotation.set(0, 0, 0);
  lockPlayerModelTransform();
  updatePlayerModelScale();
}

function rotatePlayer(axis: "x" | "y" | "z", step: number): void {
  playerRotation[axis] += step;
  savePlayerRotation();
  applyPlayerOrientation();
  log("player orientation changed", { x: degrees(playerRotation.x), y: degrees(playerRotation.y), z: degrees(playerRotation.z) });
}

function resetPlayerOrientation(): void {
  playerRotation = { ...DEFAULT_PLAYER_ROTATION };
  savePlayerRotation();
  applyPlayerOrientation();
  log("player orientation reset", { x: degrees(playerRotation.x), y: degrees(playerRotation.y), z: degrees(playerRotation.z) });
}

function findPlayerAnimation(name: string): AnimationGroup | undefined {
  const lower = name.toLowerCase();
  return playerAnimations.find((group) => group.name.toLowerCase() === lower)
    ?? playerAnimations.find((group) => group.name.toLowerCase().includes(lower));
}

function playPlayerAnimation(name: string, loop = true): void {
  if (!playerAnimations.length) return;
  const next = findPlayerAnimation(name) ?? findPlayerAnimation("Run") ?? playerAnimations[0];
  if (!next || activePlayerAnimation === next && next.isPlaying) return;
  for (const group of playerAnimations) {
    if (group !== next) group.stop();
  }
  next.enableBlending = true;
  next.blendingSpeed = 0.08;
  next.speedRatio = name.toLowerCase().includes("run") ? runAnimationSpeedRatio() : 1;
  next.reset();
  next.start(loop, 1.0);
  activePlayerAnimation = next;
  animationStatus.textContent = `انیمیشن: ${next.name}`;
}

function runAnimationSpeedRatio(): number {
  return clamp(state.speed / BASE_SPEED + (state.speedBoostTime > 0 ? 0.18 : 0), 0.82, 2.15);
}

function syncRunAnimationSpeed(): void {
  if (!activePlayerAnimation || !activePlayerAnimation.name.toLowerCase().includes("run")) return;
  activePlayerAnimation.speedRatio = runAnimationSpeedRatio();
}

function playOneShotPlayerAnimation(names: string[], durationMs: number): void {
  if (!playerAnimations.length || !state.started || state.gameOver) return;
  const group = names.map((name) => findPlayerAnimation(name)).find(Boolean);
  if (!group) return;
  const run = findPlayerAnimation("Run");
  if (run && group === run) return;
  const token = ++playerOneShotToken;
  for (const animation of playerAnimations) animation.stop();
  group.enableBlending = true;
  group.blendingSpeed = 0.08;
  group.speedRatio = 1.25;
  group.reset();
  group.start(false, 1.0);
  activePlayerAnimation = group;
  animationStatus.textContent = `انیمیشن: ${group.name}`;
  window.setTimeout(() => {
    if (token !== playerOneShotToken || !state.started || state.gameOver) return;
    resetPlayerPoseForRun();
    playPlayerAnimation("Run", true);
  }, durationMs);
}

function bodyProfile(): { heavy: number; lean: number; starving: number } {
  const heavy = clamp((state.calories - IDEAL_MAX) / (CALORIE_LIMIT - IDEAL_MAX), 0, 1);
  const lean = clamp((IDEAL_MAX - state.calories) / (IDEAL_MAX - IDEAL_MIN), 0, 1);
  const starving = clamp((IDEAL_MIN - state.calories) / 120, 0, 1);
  return { heavy, lean, starving };
}

function updatePlayerModelScale(): void {
  const { heavy, lean, starving } = bodyProfile();
  const width = 1 + heavy * 0.46 - lean * 0.2 - starving * 0.05;
  const depth = 1 + heavy * 0.4 - lean * 0.16 - starving * 0.04;
  const height = 1 - heavy * 0.08 + lean * 0.08 - starving * 0.06;
  playerVisual.scaling.set(width, height, depth);
  if (playerModelRoot) {
    playerModelRoot.scaling.set(
      PLAYER_MODEL_SCALE * width,
      PLAYER_MODEL_SCALE * height,
      PLAYER_MODEL_SCALE * depth
    );
  }
  modelStatus.textContent = playerModelRoot
    ? `کاراکتر: GLB واقعی | بدن ${bodyLabel()}`
    : `کاراکتر: fallback | بدن ${bodyLabel()}`;
}

function bodyLabel(): string {
  const { heavy, lean, starving } = bodyProfile();
  if (heavy > 0.72) return "خیلی سنگین";
  if (heavy > 0.25) return "سنگین";
  if (starving > 0.35) return "خیلی لاغر";
  if (lean > 0.45) return "سبک";
  return "نرمال";
}

function playerMaterialForName(name: string): StandardMaterial {
  const key = name.toLowerCase();
  if (key.includes("hair")) return matPlayerHair;
  if (key.includes("eye")) return matPlayerEye;
  if (key.includes("skin") || key.includes("head") || key.includes("face")) return matPlayerSkin;
  if (key.includes("pant") || key.includes("leg")) return matPlayerPants;
  if (key.includes("shirt") || key.includes("body") || key.includes("under")) return matPlayerShirt;
  if (key.includes("white") || key.includes("shoe") || key.includes("trim")) return matPlayerTrim;
  return matPlayerShirt;
}

function applyPlayerMaterials(meshes: AbstractMesh[]): void {
  for (const mesh of meshes) {
    const sourceMaterial = mesh.material;
    if (sourceMaterial instanceof MultiMaterial) {
      sourceMaterial.subMaterials = sourceMaterial.subMaterials.map((material, index) => {
        const sourceName = material?.name ?? `${mesh.name}-${index}`;
        return playerMaterialForName(sourceName);
      });
      continue;
    }
    if (sourceMaterial) {
      mesh.material = playerMaterialForName(sourceMaterial.name || mesh.name);
    } else {
      mesh.material = playerMaterialForName(mesh.name);
    }
  }
}

async function loadPlayerModel(): Promise<void> {
  state.bootStep = "player-model";
  modelStatus.textContent = "کاراکتر: در حال لود GLB";
  log("player model load start");
  try {
    const result = await SceneLoader.ImportMeshAsync("", "/models/", "player.glb", scene);
    if (!result.meshes.length) throw new Error("player.glb loaded with no meshes");
    const root = result.meshes[0];
    root.name = "player-real-model-root";
    root.parent = playerRoot;
    root.position.set(0, 0, 0);
    root.rotationQuaternion = null;
    root.rotation.set(DEFAULT_PLAYER_ROTATION.x, DEFAULT_PLAYER_ROTATION.y, DEFAULT_PLAYER_ROTATION.z);
    root.scaling.setAll(PLAYER_MODEL_SCALE);
    for (const mesh of result.meshes) {
      mesh.isPickable = false;
      mesh.checkCollisions = false;
    }
    applyPlayerMaterials(result.meshes);
    playerModelRoot = root;
    playerModelMeshes = result.meshes;
    playerSkeletons = result.skeletons;
    playerAnimations = result.animationGroups;
    capturePlayerRestPose(root);
    playerVisual.setEnabled(false);
    updatePlayerModelScale();
    applyPlayerOrientation();
    assetStatus.textContent = `Core + player.glb + غذای ${foodModeLabel()} | ${flags.noCity ? "بدون شهر" : "شهر سبک"}`;
    log("player model loaded", { meshes: result.meshes.length, animations: result.animationGroups.map((g) => g.name) });
    resetPlayerPoseForRun();
    playPlayerAnimation(state.started ? "Run" : "Idle", true);
  } catch (error) {
    modelStatus.textContent = "کاراکتر: fallback سبک فعال";
    assetStatus.textContent = `Core + غذای ${foodModeLabel()}؛ player.glb لود نشد`;
    playerVisual.setEnabled(true);
    playerModelMeshes = [];
    log("player model load failed", error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error));
  } finally {
    state.bootStep = "ready";
  }
}

function randomLane(): LaneIndex {
  return Math.floor(Math.random() * 3) as LaneIndex;
}

function pickFood(): FoodConfig {
  const r = Math.random();
  const pool = r < 0.42 ? foods.filter((f) => f.kind === "healthy" || f.kind === "water") : foods.filter((f) => f.kind === "junk" || f.kind === "power");
  return pool[Math.floor(Math.random() * pool.length)];
}

function materialForFood(config: FoodConfig): StandardMaterial {
  if (config.id === "banana") return matBanana;
  if (config.id === "salad") return matSalad;
  if (config.id === "burger") return matBurger;
  if (config.kind === "healthy") return matHealthy;
  if (config.kind === "water") return matWater;
  if (config.kind === "power") return matPower;
  return matJunk;
}

let foodModelsLoaded = 0;
let foodModelsFailed = 0;
let foodModelsApplied = 0;
const foodModelLoadedKeys = new Set<string>();
const foodModelFailedKeys = new Set<string>();
const foodModelDisabledKeys = new Set<string>();
function makeFallbackFoodMesh(config: FoodConfig, name: string): Mesh {
  const root = MeshBuilder.CreateBox(name, { width: 0.05, height: 0.05, depth: 0.05 }, scene);
  root.isVisible = false;
  root.isPickable = false;

  if (config.id === "banana") createBananaVisual(root, name);
  else if (config.id === "salad") createSaladVisual(root, name);
  else if (config.id === "carrot") createCarrotVisual(root, name);
  else if (config.id === "water") createWaterVisual(root, name);
  else if (config.id === "burger") createBurgerVisual(root, name);
  else if (config.id === "fries") createFriesVisual(root, name);
  else if (config.id === "donut") createDonutVisual(root, name);
  else if (config.id === "pizza") createPizzaVisual(root, name);
  else if (config.id === "bolt") createLightningPowerVisual(root, name);
  else createGenericFoodVisual(root, name, materialForFood(config));

  return root;
}

function attachMesh<T extends Mesh>(mesh: T, parent: Mesh, material: StandardMaterial): T {
  mesh.parent = parent;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.checkCollisions = false;
  return mesh;
}

function createBananaVisual(parent: Mesh, name: string): void {
  const pieces = [
    { x: -0.24, y: -0.03, z: 0.02, r: Math.PI / 2.8 },
    { x: 0, y: 0.08, z: 0, r: Math.PI / 2 },
    { x: 0.24, y: -0.03, z: -0.02, r: Math.PI / 1.38 }
  ];
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    const body = attachMesh(MeshBuilder.CreateCapsule(`${name}-banana-body-${i}`, { height: 0.36, radius: 0.13, tessellation: 14 }, scene), parent, matBanana);
    body.position.set(piece.x, piece.y, piece.z);
    body.rotation.set(0.12, 0, piece.r);
  }
  const inner = attachMesh(MeshBuilder.CreateCapsule(`${name}-banana-inner-curve`, { height: 0.42, radius: 0.055, tessellation: 10 }, scene), parent, matCheese);
  inner.position.set(0, 0.0, -0.045);
  inner.rotation.set(0.12, 0, Math.PI / 2);
  const tipA = attachMesh(MeshBuilder.CreateSphere(`${name}-banana-tip-a`, { diameter: 0.11, segments: 8 }, scene), parent, matBurger);
  tipA.position.set(-0.45, -0.11, 0.04);
  const tipB = attachMesh(MeshBuilder.CreateSphere(`${name}-banana-tip-b`, { diameter: 0.1, segments: 8 }, scene), parent, matBurger);
  tipB.position.set(0.45, -0.1, -0.04);
}

function createSaladVisual(parent: Mesh, name: string): void {
  const bowl = attachMesh(MeshBuilder.CreateCylinder(`${name}-salad-bowl`, { height: 0.26, diameterTop: 0.82, diameterBottom: 0.56, tessellation: 24 }, scene), parent, matCurb);
  bowl.position.y = -0.08;
  for (let i = 0; i < 7; i++) {
    const leaf = attachMesh(MeshBuilder.CreateSphere(`${name}-salad-leaf-${i}`, { diameter: 0.22 + (i % 2) * 0.05, segments: 8 }, scene), parent, i % 3 === 0 ? matLettuce : matSalad);
    leaf.position.set((i - 3) * 0.09, 0.08 + (i % 2) * 0.04, Math.sin(i * 1.7) * 0.19);
    leaf.scaling.y = 0.55;
  }
  for (let i = 0; i < 2; i++) {
    const tomato = attachMesh(MeshBuilder.CreateSphere(`${name}-salad-tomato-${i}`, { diameter: 0.14, segments: 8 }, scene), parent, matTomato);
    tomato.position.set(i ? 0.2 : -0.18, 0.16, i ? -0.12 : 0.13);
  }
}

function createCarrotVisual(parent: Mesh, name: string): void {
  const body = attachMesh(MeshBuilder.CreateCylinder(`${name}-carrot-body`, { height: 0.9, diameterTop: 0.08, diameterBottom: 0.34, tessellation: 18 }, scene), parent, matCarrot);
  body.rotation.z = Math.PI / 2;
  body.position.set(0.02, 0.02, 0);
  for (let i = 0; i < 3; i++) {
    const ridge = attachMesh(MeshBuilder.CreateBox(`${name}-carrot-ridge-${i}`, { width: 0.07, height: 0.025, depth: 0.24 - i * 0.035 }, scene), parent, matPizzaCrust);
    ridge.position.set(0.1 + i * 0.14, 0.09 - i * 0.025, 0.01);
    ridge.rotation.z = -0.16;
  }
  for (let i = 0; i < 3; i++) {
    const leaf = attachMesh(MeshBuilder.CreateBox(`${name}-carrot-leaf-${i}`, { width: 0.09, height: 0.4, depth: 0.05 }, scene), parent, matLettuce);
    leaf.position.set(-0.48, 0.18, (i - 1) * 0.09);
    leaf.rotation.z = -0.65 + i * 0.25;
    leaf.rotation.x = (i - 1) * 0.22;
  }
}

function createWaterVisual(parent: Mesh, name: string): void {
  const body = attachMesh(MeshBuilder.CreateCylinder(`${name}-water-body`, { height: 1.08, diameterTop: 0.36, diameterBottom: 0.5, tessellation: 24 }, scene), parent, matWater);
  body.position.y = 0.08;
  const shoulder = attachMesh(MeshBuilder.CreateCylinder(`${name}-water-shoulder`, { height: 0.2, diameterTop: 0.24, diameterBottom: 0.36, tessellation: 20 }, scene), parent, matWater);
  shoulder.position.y = 0.72;
  const neck = attachMesh(MeshBuilder.CreateCylinder(`${name}-water-neck`, { height: 0.22, diameter: 0.22, tessellation: 18 }, scene), parent, matWater);
  neck.position.y = 0.91;
  const cap = attachMesh(MeshBuilder.CreateCylinder(`${name}-water-cap`, { height: 0.15, diameter: 0.29, tessellation: 18 }, scene), parent, matWaterCap);
  cap.position.y = 1.08;
  const label = attachMesh(MeshBuilder.CreateBox(`${name}-water-label`, { width: 0.58, height: 0.3, depth: 0.06 }, scene), parent, matCurb);
  label.position.set(0, 0.18, -0.255);
  const labelWave = attachMesh(MeshBuilder.CreateBox(`${name}-water-label-wave`, { width: 0.4, height: 0.065, depth: 0.07 }, scene), parent, matWaterCap);
  labelWave.position.set(0, 0.18, -0.295);
  const highlight = attachMesh(MeshBuilder.CreateBox(`${name}-water-highlight`, { width: 0.06, height: 0.7, depth: 0.065 }, scene), parent, matCurb);
  highlight.position.set(-0.16, 0.18, -0.27);
}

function createBurgerVisual(parent: Mesh, name: string): void {
  const bottom = attachMesh(MeshBuilder.CreateCylinder(`${name}-burger-bottom`, { height: 0.16, diameter: 0.76, tessellation: 24 }, scene), parent, matBurgerBun);
  bottom.position.y = -0.18;
  const patty = attachMesh(MeshBuilder.CreateCylinder(`${name}-burger-patty`, { height: 0.16, diameter: 0.72, tessellation: 24 }, scene), parent, matBurger);
  patty.position.y = -0.02;
  const cheese = attachMesh(MeshBuilder.CreateBox(`${name}-burger-cheese`, { width: 0.72, height: 0.05, depth: 0.72 }, scene), parent, matCheese);
  cheese.position.y = 0.1;
  cheese.rotation.y = Math.PI / 4;
  const lettuce = attachMesh(MeshBuilder.CreateCylinder(`${name}-burger-lettuce`, { height: 0.06, diameter: 0.78, tessellation: 18 }, scene), parent, matLettuce);
  lettuce.position.y = 0.18;
  const top = attachMesh(MeshBuilder.CreateSphere(`${name}-burger-top`, { diameter: 0.78, segments: 16 }, scene), parent, matBurgerBun);
  top.position.y = 0.32;
  top.scaling.y = 0.42;
}

function createFriesVisual(parent: Mesh, name: string): void {
  const box = attachMesh(MeshBuilder.CreateBox(`${name}-fries-box`, { width: 0.58, height: 0.48, depth: 0.18 }, scene), parent, matFriesBox);
  box.position.y = -0.08;
  box.rotation.x = -0.05;
  for (let i = 0; i < 6; i++) {
    const fry = attachMesh(MeshBuilder.CreateBox(`${name}-fry-${i}`, { width: 0.07, height: 0.62 + (i % 2) * 0.12, depth: 0.07 }, scene), parent, matFry);
    fry.position.set((i - 2.5) * 0.08, 0.22 + (i % 2) * 0.05, -0.02 + (i % 3) * 0.04);
    fry.rotation.z = -0.18 + i * 0.07;
  }
}

function createDonutVisual(parent: Mesh, name: string): void {
  const donut = attachMesh(MeshBuilder.CreateTorus(`${name}-donut-dough`, { diameter: 0.72, thickness: 0.2, tessellation: 32 }, scene), parent, matDonutDough);
  donut.rotation.x = Math.PI / 2;
  const glaze = attachMesh(MeshBuilder.CreateTorus(`${name}-donut-glaze`, { diameter: 0.73, thickness: 0.095, tessellation: 32 }, scene), parent, matDonutGlaze);
  glaze.rotation.x = Math.PI / 2;
  glaze.position.y = 0.055;
  for (let i = 0; i < 10; i++) {
    const sprinkle = attachMesh(MeshBuilder.CreateBox(`${name}-sprinkle-${i}`, { width: 0.12, height: 0.025, depth: 0.035 }, scene), parent, i % 2 ? matCheese : matWater);
    sprinkle.position.set(Math.cos(i * 0.9) * 0.21, 0.13, Math.sin(i * 0.9) * 0.21);
    sprinkle.rotation.y = i * 0.6;
  }
}

function createPizzaVisual(parent: Mesh, name: string): void {
  const crust = attachMesh(MeshBuilder.CreateCylinder(`${name}-pizza-crust`, { height: 0.12, diameter: 0.82, tessellation: 3 }, scene), parent, matPizzaCrust);
  crust.rotation.y = Math.PI / 6;
  crust.rotation.x = Math.PI / 2;
  const cheese = attachMesh(MeshBuilder.CreateCylinder(`${name}-pizza-cheese`, { height: 0.13, diameter: 0.68, tessellation: 3 }, scene), parent, matPizzaCheese);
  cheese.position.y = 0.04;
  cheese.rotation.y = Math.PI / 6;
  cheese.rotation.x = Math.PI / 2;
  for (let i = 0; i < 3; i++) {
    const pepperoni = attachMesh(MeshBuilder.CreateCylinder(`${name}-pepperoni-${i}`, { height: 0.025, diameter: 0.12, tessellation: 12 }, scene), parent, matPepperoni);
    pepperoni.position.set((i - 1) * 0.14, 0.13, i === 1 ? 0.1 : -0.06);
    pepperoni.rotation.x = Math.PI / 2;
  }
}

function createLightningPowerVisual(parent: Mesh, name: string): void {
  const halo = attachMesh(MeshBuilder.CreateTorus(`${name}-bolt-halo`, { diameter: 1.18, thickness: 0.04, tessellation: 40 }, scene), parent, matPower);
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 0.03;
  const aura = attachMesh(MeshBuilder.CreateTorus(`${name}-bolt-aura`, { diameter: 0.82, thickness: 0.025, tessellation: 32 }, scene), parent, matWaterCap);
  aura.rotation.x = Math.PI / 2;
  aura.position.y = 0.05;

  const top = attachMesh(MeshBuilder.CreateBox(`${name}-bolt-top`, { width: 0.26, height: 0.72, depth: 0.16 }, scene), parent, matPower);
  top.position.set(-0.12, 0.34, 0);
  top.rotation.z = -0.42;
  const middle = attachMesh(MeshBuilder.CreateBox(`${name}-bolt-middle`, { width: 0.28, height: 0.62, depth: 0.18 }, scene), parent, matObstacleStripe);
  middle.position.set(0.13, 0.04, 0);
  middle.rotation.z = 0.74;
  const bottom = attachMesh(MeshBuilder.CreateBox(`${name}-bolt-bottom`, { width: 0.24, height: 0.74, depth: 0.16 }, scene), parent, matPower);
  bottom.position.set(-0.03, -0.35, 0);
  bottom.rotation.z = -0.42;
  const core = attachMesh(MeshBuilder.CreateBox(`${name}-bolt-core`, { width: 0.14, height: 1.18, depth: 0.2 }, scene), parent, matCheese);
  core.position.set(0.0, 0.02, 0.02);
  core.rotation.z = -0.08;
  core.scaling.x = 0.65;

  for (let i = 0; i < 5; i++) {
    const spark = attachMesh(MeshBuilder.CreateBox(`${name}-bolt-spark-${i}`, { width: 0.08, height: 0.26, depth: 0.06 }, scene), parent, i % 2 ? matWaterCap : matPower);
    spark.position.set(Math.cos(i * 1.25) * 0.54, 0.05 + Math.sin(i * 1.25) * 0.36, Math.sin(i * 0.8) * 0.05);
    spark.rotation.z = i * 0.8;
  }
}

function createGenericFoodVisual(parent: Mesh, name: string, material: StandardMaterial): void {
  const mesh = attachMesh(MeshBuilder.CreateSphere(`${name}-generic`, { diameter: 0.68, segments: 14 }, scene), parent, material);
  mesh.position.y = 0.02;
}

function loadFoodTemplate(config: FoodConfig): Promise<TransformNode> | null {
  if (!config.modelFile || flags.noFoodModels || foodModelDisabledKeys.has(config.modelFile)) return null;
  return assetLoader.loadTemplate({
    key: `food:${config.modelFile}`,
    rootUrl: "/assets/food/",
    fileName: config.modelFile,
    templateName: `food-template-${config.id}`,
    timeoutMs: ASSET_TIMEOUT_MS
  })
    .then((template) => {
      if (config.modelFile && !foodModelLoadedKeys.has(config.modelFile)) {
        foodModelLoadedKeys.add(config.modelFile);
        foodModelsLoaded = foodModelLoadedKeys.size;
      }
      return template;
    })
    .catch((error) => {
      if (config.modelFile && !foodModelFailedKeys.has(config.modelFile)) {
        foodModelFailedKeys.add(config.modelFile);
        foodModelsFailed = foodModelFailedKeys.size;
      }
      if (config.modelFile) foodModelDisabledKeys.add(config.modelFile);
      log("food model fallback active", {
        id: config.id,
        file: config.modelFile,
        error: error instanceof Error ? error.message : String(error)
      });
      throw error;
    });
}

function disposeFoodModel(item: RunnerItem): void {
  if (item.modelRoot) {
    // Clones share GLB materials; disposing materials here can make later food white.
    item.modelRoot.dispose(false, false);
    item.modelRoot = null;
    item.modelKey = null;
  }
}

function setNodeTreeEnabled(node: TransformNode | AbstractMesh, enabled: boolean): void {
  node.setEnabled(enabled);
  for (const child of node.getChildren(undefined, false)) {
    if (child instanceof TransformNode || child instanceof AbstractMesh) {
      setNodeTreeEnabled(child, enabled);
    }
  }
}

function applyFoodModel(item: RunnerItem): void {
  const config = item.config;
  disposeFoodModel(item);
  item.mesh.material = materialForFood(config);
  item.mesh.scaling.setAll(1);
  item.mesh.setEnabled(!item.collected);
  const promise = loadFoodTemplate(config);
  if (!promise) return;
  const token = ++item.loadToken;
  promise.then((template) => {
    if (token !== item.loadToken || item.config.id !== config.id || item.collected) return;
    const clone = template.clone(`food-model-${item.root.name}-${config.id}`, item.root, false);
    if (!clone) return;
    clone.position.set(0, config.modelYOffset ?? -0.05, 0);
    clone.scaling.setAll((config.modelScale ?? 1) * FOOD_MODEL_WORLD_SCALE);
    clone.rotation.set(config.modelRotation?.x ?? 0, config.modelRotation?.y ?? 0, config.modelRotation?.z ?? 0);
    setNodeTreeEnabled(clone, true);
    const childMeshes = clone.getChildMeshes(true);
    for (let index = 0; index < childMeshes.length; index++) {
      const node = childMeshes[index];
      node.isPickable = false;
      node.checkCollisions = false;
      if (config.id === "water" || !node.material) {
        node.material = materialForFoodModel(config, node.name, index);
      } else {
        polishImportedMaterial(node.material);
      }
    }
    item.modelRoot = clone;
    item.modelKey = config.modelFile ?? null;
    item.mesh.setEnabled(false);
    foodModelsApplied += 1;
    log("food model applied", { id: config.id, file: config.modelFile, childMeshes: clone.getChildMeshes(true).length });
  }).catch(() => {
    item.mesh.setEnabled(!item.collected);
  });
}

function materialForFoodModel(config: FoodConfig, meshName: string, index: number): StandardMaterial {
  const name = meshName.toLowerCase();
  if (config.id === "water") return name.includes("cap") || index > 0 ? matWaterCap : matWater;
  if (config.id === "banana") return matBanana;
  if (config.id === "carrot") return matCarrot;
  if (config.id === "donut") return matDonutGlaze;
  if (config.id === "pizza") return index % 4 === 0 ? matPizzaCrust : index % 3 === 0 ? matPepperoni : matPizzaCheese;
  if (config.id === "fries") return index === 0 ? matFriesBox : matFry;
  if (config.id === "salad") return name.includes("tomato") ? matTomato : name.includes("bowl") ? matCurb : matSalad;
  if (config.id === "burger") {
    if (name.includes("cheese")) return matCheese;
    if (name.includes("patty")) return matBurger;
    if (name.includes("salad") || name.includes("lettuce")) return matLettuce;
    if (name.includes("tomato")) return matTomato;
    return matBurgerBun;
  }
  return materialForFood(config);
}

function polishImportedMaterial(material: Material | null): void {
  if (!material) return;
  const mat = material as Material & {
    ambientColor?: Color3;
    emissiveColor?: Color3;
    specularColor?: Color3;
    specularPower?: number;
    metallic?: number;
    roughness?: number;
  };
  mat.specularColor = new Color3(0.08, 0.08, 0.08);
  mat.specularPower = 28;
  if (mat.emissiveColor) {
    mat.emissiveColor = mat.emissiveColor.add(new Color3(0.025, 0.025, 0.025));
  }
  if (mat.ambientColor) {
    mat.ambientColor = new Color3(0.12, 0.12, 0.12);
  }
  if (typeof mat.metallic === "number") mat.metallic = 0;
  if (typeof mat.roughness === "number") mat.roughness = Math.min(0.88, Math.max(0.42, mat.roughness));
}

function setFoodVisible(item: RunnerItem, visible: boolean): void {
  item.mesh.setEnabled(visible && !item.modelRoot);
  if (item.modelRoot) {
    setNodeTreeEnabled(item.modelRoot, visible);
  }
}

function createFood(index: number, z: number): RunnerItem {
  const root = new TransformNode(`food-${index}`, scene);
  const config = pickFood();
  const mesh = makeFallbackFoodMesh(config, `food-fallback-${index}`);
  mesh.material = materialForFood(config);
  mesh.parent = root;
  root.position.set(LANES[randomLane()], 0.55, z);
  const item: RunnerItem = {
    root,
    mesh,
    fallbackKey: config.id,
    modelRoot: null,
    modelKey: null,
    loadToken: 0,
    lane: 1,
    z,
    config,
    collected: false,
    spin: Math.random() * 2 + 1
  };
  resetFood(item, z);
  return item;
}

function setFoodConfig(item: RunnerItem, config: FoodConfig): void {
  item.config = config;
  if (item.fallbackKey !== config.id) {
    // Procedural food uses shared materials; keep them alive across respawns.
    item.mesh.dispose(false, false);
    item.mesh = makeFallbackFoodMesh(config, `food-fallback-${item.root.name}-${config.id}`);
    item.mesh.parent = item.root;
    item.fallbackKey = config.id;
  }
  item.mesh.scaling.setAll(fallbackScaleForFood(config));
  item.mesh.material = materialForFood(config);
  setFoodVisible(item, true);
  applyFoodModel(item);
}

function fallbackScaleForFood(config: FoodConfig): number {
  if (config.id === "water") return 2.05;
  if (config.id === "shoe") return 2.15;
  if (config.id === "donut" || config.id === "pizza") return 1.85;
  return 1.7;
}

function pickFreePlacement(
  minZ: number,
  range: number,
  kind: "food" | "obstacle",
  skip?: RunnerItem | ObstacleItem
): { lane: LaneIndex; z: number } {
  for (let attempt = 0; attempt < 18; attempt++) {
    const lane = randomLane();
    const z = minZ + Math.random() * range;
    if (isPlacementFree(lane, z, kind, skip)) return { lane, z };
  }
  return { lane: randomLane(), z: minZ + range * 0.72 + Math.random() * range * 0.28 };
}

function isPlacementFree(
  lane: LaneIndex,
  z: number,
  kind: "food" | "obstacle",
  skip?: RunnerItem | ObstacleItem
): boolean {
  const foodGap = kind === "food" ? 4.8 : 8.5;
  const obstacleGap = kind === "food" ? 8.5 : 11.5;
  for (const food of foodItems) {
    if (food === skip || food.collected || food.lane !== lane) continue;
    if (Math.abs(food.root.position.z - z) < foodGap) return false;
  }
  for (const obstacle of obstacleItems) {
    if (obstacle === skip || obstacle.lane !== lane) continue;
    if (Math.abs(obstacle.root.position.z - z) < obstacleGap) return false;
  }
  return true;
}

function resetFood(item: RunnerItem, minZ = 38): void {
  const config = pickFood();
  const placement = pickFreePlacement(minZ, 42, "food", item);
  item.lane = placement.lane;
  item.z = placement.z;
  item.collected = false;
  item.root.position.set(LANES[item.lane], 0.86, item.z);
  setFoodConfig(item, config);
}

function createObstacle(index: number, z: number): ObstacleItem {
  const root = new TransformNode(`obstacle-${index}`, scene);
  const mesh = MeshBuilder.CreateBox(`obstacle-root-${index}`, { width: 0.05, height: 0.05, depth: 0.05 }, scene);
  mesh.isVisible = false;
  mesh.isPickable = false;
  mesh.parent = root;
  createRoadblockVisual(mesh, `obstacle-${index}`);
  const item: ObstacleItem = { root, mesh, lane: 1, z, hit: false };
  resetObstacle(item, z);
  return item;
}

function createRoadblockVisual(parent: Mesh, name: string): void {
  const barrier = attachMesh(MeshBuilder.CreateBox(`${name}-barrier`, { width: 1.18, height: 0.36, depth: 0.18 }, scene), parent, matObstacle);
  barrier.position.y = 0.62;
  barrier.rotation.z = -0.03;
  for (let i = 0; i < 3; i++) {
    const stripe = attachMesh(MeshBuilder.CreateBox(`${name}-stripe-${i}`, { width: 0.18, height: 0.4, depth: 0.205 }, scene), parent, matObstacleStripe);
    stripe.position.set(-0.34 + i * 0.34, 0.63, -0.01);
    stripe.rotation.z = -0.52;
  }
  [-0.45, 0.45].forEach((x) => {
    const leg = attachMesh(MeshBuilder.CreateBox(`${name}-leg-${x}`, { width: 0.14, height: 0.48, depth: 0.16 }, scene), parent, matObstacleDark);
    leg.position.set(x, 0.28, 0);
    const foot = attachMesh(MeshBuilder.CreateBox(`${name}-foot-${x}`, { width: 0.34, height: 0.1, depth: 0.34 }, scene), parent, matObstacleDark);
    foot.position.set(x, 0.05, 0);
  });
  [-0.7, 0.7].forEach((x) => {
    const cone = attachMesh(MeshBuilder.CreateCylinder(`${name}-cone-${x}`, { height: 0.48, diameterTop: 0.08, diameterBottom: 0.28, tessellation: 16 }, scene), parent, matObstacle);
    cone.position.set(x, 0.24, 0.12);
    const band = attachMesh(MeshBuilder.CreateCylinder(`${name}-cone-band-${x}`, { height: 0.05, diameter: 0.22, tessellation: 16 }, scene), parent, matObstacleStripe);
    band.position.set(x, 0.25, 0.12);
  });
}

function resetObstacle(item: ObstacleItem, minZ = 60): void {
  const placement = pickFreePlacement(minZ, 85, "obstacle", item);
  item.lane = placement.lane;
  item.z = placement.z;
  item.hit = false;
  item.root.position.set(LANES[item.lane], 0, item.z);
  item.mesh.setEnabled(true);
}

function startGame(): void {
  if (state.started && !state.paused && !state.gameOver) {
    log("start ignored; game already running");
    return;
  }
  playSfx("start");
  log("start requested");
  state.started = true;
  state.paused = false;
  state.gameOver = false;
  state.targetLane = 1;
  state.calories = START_CALORIES;
  state.energy = START_ENERGY;
  state.score = 0;
  state.distance = 0;
  state.speed = BASE_SPEED;
  state.combo = 1;
  state.jumpTime = 0;
  state.jumpCooldown = 0;
  state.speedBoostTime = 0;
  state.hitSlowTime = 0;
  playerRoot.position.set(0, 0, PLAYER_Z);
  resetPlayerPoseForRun();
  playPlayerAnimation("Run", true);
  foodItems.forEach((item, i) => resetFood(item, 14 + i * 7));
  obstacleItems.forEach((item, i) => resetObstacle(item, 55 + i * 26));
  startScreen.classList.add("hidden");
  pauseScreen.classList.add("hidden");
  gameOverPanel.classList.add("hidden");
  pauseButton.classList.remove("hidden");
  updateHud();
}

function endGame(reason: string, mode: GameOverReason): void {
  if (state.gameOver) return;
  log("game over", { mode, reason });
  playSfx("gameOver");
  triggerScreenFx("danger");
  mobilePulse("bad");
  startCameraShake(0.18, 0.55);
  state.gameOver = true;
  state.paused = false;
  state.started = false;
  resetPlayerPoseForRun();
  playPlayerAnimation("Idle", true);
  state.best = Math.max(state.best, Math.floor(state.score));
  localStorage.setItem("calorie-runner-best", String(state.best));
  pauseButton.classList.add("hidden");
  finalScore.textContent = `امتیاز: ${Math.floor(state.score)}`;
  finalBest.textContent = `رکورد: ${Math.floor(state.best)}`;
  finalReason.textContent = reason;
  gameOverPanel.classList.remove("hidden");
  updateHud();
}

function updateGame(delta: number): void {
  if (!state.started || state.paused || state.gameOver) {
    animatePreview(delta);
    return;
  }
  state.distance += state.speed * delta;
  state.energy = clamp(state.energy - (2.2 + state.speed * 0.025) * delta, 0, ENERGY_LIMIT);
  state.speedBoostTime = Math.max(0, state.speedBoostTime - delta);
  state.hitSlowTime = Math.max(0, state.hitSlowTime - delta);
  const { heavy, lean, starving } = bodyProfile();
  const lowEnergy = clamp(1 - state.energy / ENERGY_LIMIT, 0, 1);
  const balanced = state.calories >= IDEAL_MIN && state.calories <= IDEAL_MAX && state.energy > 22;
  state.combo = balanced ? clamp(state.combo + delta * 0.12, 1, 2.8) : clamp(state.combo - delta * 0.55, 1, 2.8);
  state.speed = clamp(
    BASE_SPEED
      + state.distance * 0.006
      + lean * (1 - starving) * 3.2
      + (balanced ? 0.55 : 0)
      + (state.speedBoostTime > 0 ? 3.1 : 0)
      - heavy * 5.8
      - starving * 3.2
      - lowEnergy * 2.4
      - (state.hitSlowTime > 0 ? 2.1 : 0),
    MIN_SPEED,
    MAX_SPEED
  );
  state.score += (balanced ? 22 : 8) * state.combo * delta;
  if (state.jumpCooldown > 0) state.jumpCooldown -= delta;
  if (state.jumpTime > 0) {
    state.jumpTime = Math.max(0, state.jumpTime - delta);
    const progress = 1 - state.jumpTime / JUMP_DURATION;
    playerRoot.position.y = Math.sin(progress * Math.PI) * JUMP_HEIGHT;
  } else {
    playerRoot.position.y += (0 - playerRoot.position.y) * clamp(delta * 12, 0, 1);
  }
  playerRoot.position.x += (LANES[state.targetLane] - playerRoot.position.x) * clamp(delta * 14, 0, 1);
  playerVisual.rotation.z = (LANES[state.targetLane] - playerRoot.position.x) * -0.055;
  playerVisual.rotation.x = Math.sin(state.distance * 1.1) * 0.02;
  lockPlayerModelTransform();
  updatePlayerModelScale();
  syncRunAnimationSpeed();
  if (playerModelRoot && (!activePlayerAnimation || !activePlayerAnimation.isPlaying)) playPlayerAnimation("Run", true);
  updateRoad(delta);
  updateItems(delta);
  if (state.calories > CALORIE_LIMIT) endGame("کالری از حد مجاز رد شد. باید خوراکی‌های پرکالری را جاخالی بدهی.", "calorie");
  if (state.energy <= 0) endGame("انرژی صفر شد. فقط نخوردن کافی نیست؛ باید انرژی هم نگه داری.", "energy");
  updateHud();
}

function animatePreview(delta: number): void {
  if (!playerRoot) return;
  playerVisual.rotation.y += delta * 0.25;
  if (playerModelRoot && !state.started && !state.gameOver) playPlayerAnimation("Idle", true);
}

function updateRoad(delta: number): void {
  const move = state.speed * delta;
  for (const segment of roadSegments) {
    segment.root.position.z -= move;
    if (segment.root.position.z < -ROAD_LENGTH) segment.root.position.z += ROAD_LENGTH * ROAD_COUNT;
  }
}

function isPlayerNear(root: TransformNode, radius: number, zRange: number): boolean {
  const dx = Math.abs(root.position.x - playerRoot.position.x);
  const dz = Math.abs(root.position.z - PLAYER_Z);
  return dx < PLAYER_COLLISION_RADIUS + radius && dz < zRange;
}

function updateItems(delta: number): void {
  const move = state.speed * delta;
  for (const item of foodItems) {
    item.root.position.z -= move;
    item.z = item.root.position.z;
    item.root.rotation.y += delta * item.spin;
    item.root.position.y = 0.86 + Math.sin(state.distance * 0.55 + item.spin) * 0.055;
    if (item.root.position.z < -8) resetFood(item, 70);
    if (!item.collected && isPlayerNear(item.root, item.config.collisionRadius, 0.86) && playerRoot.position.y < 0.68) {
      collectFood(item);
    }
  }
  for (const item of obstacleItems) {
    item.root.position.z -= move;
    item.z = item.root.position.z;
    if (item.root.position.z < -9) resetObstacle(item, 90);
    if (!item.hit && isPlayerNear(item.root, OBSTACLE_COLLISION_RADIUS, 0.78)) {
      if (playerRoot.position.y > 0.82) {
        clearObstacle(item);
      } else {
        hitObstacle(item);
      }
    }
  }
}

function clearObstacle(item: ObstacleItem): void {
  item.hit = true;
  state.score += 95;
  playSfx("good");
  triggerScreenFx("good");
  mobilePulse("good");
  startCameraImpulse("jump", 0.42);
  showFloat("پرش موفق +95", "#86efac");
  resetObstacle(item, 100);
}

function hitObstacle(item: ObstacleItem): void {
  item.hit = true;
  state.energy = clamp(state.energy - 22, 0, ENERGY_LIMIT);
  state.calories = clamp(state.calories + 20, 80, CALORIE_LIMIT + 100);
  state.score = Math.max(0, state.score - 120);
  state.hitSlowTime = 0.85;
  playSfx("hit");
  triggerScreenFx("bad");
  mobilePulse("bad");
  startCameraShake(0.17, 0.4);
  startCameraImpulse("hit", 0.42);
  playOneShotPlayerAnimation(["RecieveHit", "ReceiveHit", "Recieve", "Receive", "Hurt", "Hit", "Damage"], 460);
  showFloat("برخورد! انرژی -22", "#fca5a5");
  if (state.energy <= 0) endGame("برخورد و افت انرژی باعث پایان بازی شد.", "hit");
  resetObstacle(item, 96);
}

function collectFood(item: RunnerItem): void {
  item.collected = true;
  item.loadToken += 1;
  setFoodVisible(item, false);
  state.calories = clamp(state.calories + item.config.calories, 80, CALORIE_LIMIT + 120);
  state.energy = clamp(state.energy + item.config.energy, 0, ENERGY_LIMIT);
  state.score += item.config.score * state.combo;
  if (item.config.id === "shoe") {
    state.speedBoostTime = Math.max(state.speedBoostTime, 6.5);
    startCameraImpulse("speed", 0.9);
    triggerScreenFx("blue");
    playSfx("power");
    mobilePulse("power");
  } else if (item.config.kind === "water") {
    triggerScreenFx("blue");
    playSfx("power");
    mobilePulse("power");
  } else if (item.config.kind === "junk") {
    triggerScreenFx("bad");
    playSfx("bad");
    mobilePulse("bad");
  } else {
    triggerScreenFx("good");
    playSfx("good");
    mobilePulse("good");
  }
  const sign = item.config.calories >= 0 ? "+" : "";
  const suffix = item.config.id === "shoe" ? " | سرعت" : "";
  showFloat(`${item.config.label} ${sign}${item.config.calories} کالری${suffix}`, item.config.kind === "junk" ? "#fdba74" : "#86efac");
  resetFood(item, 78);
}

function moveLeft(): void {
  if (!state.started || state.paused || state.gameOver) return;
  state.targetLane = clamp(state.targetLane - 1, 0, 2) as LaneIndex;
}

function moveRight(): void {
  if (!state.started || state.paused || state.gameOver) return;
  state.targetLane = clamp(state.targetLane + 1, 0, 2) as LaneIndex;
}

function jump(): void {
  if (!state.started || state.paused || state.gameOver || state.jumpCooldown > 0 || state.jumpTime > 0 || state.energy < 4) return;
  playSfx("jump");
  mobilePulse("soft");
  startCameraImpulse("jump", 0.42);
  state.jumpTime = JUMP_DURATION;
  state.jumpCooldown = 0.24;
  state.energy = clamp(state.energy - 2.5, 0, ENERGY_LIMIT);
}

function togglePause(): void {
  if (!state.started || state.gameOver) return;
  state.paused = !state.paused;
  pauseScreen.classList.toggle("hidden", !state.paused);
}

function updateHud(): void {
  scoreValue.textContent = String(Math.floor(state.score));
  bestValue.textContent = String(Math.floor(state.best));
  calorieValue.textContent = String(Math.round(state.calories));
  const calorieRatio = clamp(state.calories / CALORIE_LIMIT, 0, 1);
  calorieFill.style.width = `${Math.round(calorieRatio * 100)}%`;
  const energyRatio = clamp(state.energy / ENERGY_LIMIT, 0, 1);
  energyFill.style.width = `${Math.round(energyRatio * 100)}%`;
  energyValue.textContent = `انرژی: ${Math.round(state.energy)}`;
  const weight = state.calories < IDEAL_MIN ? "کم‌انرژی" : state.calories <= IDEAL_MAX ? "نرمال" : state.calories < CALORIE_LIMIT ? "سنگین" : "خطرناک";
  weightValue.textContent = weight;
  speedValue.textContent = `سرعت: ${(state.speed / BASE_SPEED).toFixed(1)}x`;
  comboValue.textContent = `ضریب: ${state.combo.toFixed(1)}x`;
  const playerMode = playerModelRoot ? "واقعی" : "fallback";
  const foodMode = foodModeLabel();
  const activePower = state.speedBoostTime > 0 ? `کفش ${Math.ceil(state.speedBoostTime)}ث` : "-";
  powerValue.textContent = `آیتم: ${activePower} | کاراکتر: ${playerMode} | غذا: ${foodMode}`;
  document.body.classList.toggle("power-speed", state.speedBoostTime > 0);
  challengeValue.textContent = state.started
    ? `غذا: loaded ${foodModelsLoaded} / applied ${foodModelsApplied} / خطا ${foodModelsFailed}`
    : flags.lite ? "آماده | Lite" : "آماده";
  updateDebugPanel();
}

function showFloat(text: string, color: string): void {
  const el = document.createElement("div");
  el.textContent = text;
  el.style.cssText = `position:absolute;left:50%;top:42%;transform:translate(-50%,-50%);color:${color};font-weight:800;text-shadow:0 2px 8px rgba(0,0,0,.55);pointer-events:none;animation:floatUp 900ms ease-out forwards;z-index:60;`;
  floatLayer.appendChild(el);
  window.setTimeout(() => el.remove(), 950);
}

const style = document.createElement("style");
style.textContent = "@keyframes floatUp{from{opacity:1;transform:translate(-50%,-20%) scale(1)}to{opacity:0;transform:translate(-50%,-130%) scale(1.05)}}";
document.head.appendChild(style);

function bindButton(element: HTMLElement, handler: (event: Event) => void): void {
  const wrapped = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    handler(event);
  };
  element.addEventListener("pointerdown", wrapped, { passive: false });
  element.addEventListener("click", wrapped, { passive: false });
  element.addEventListener("touchstart", wrapped, { passive: false });
}

bindButton(startButton, () => startGame());
bindButton(restartButton, () => startGame());
bindButton(pauseRestartButton, () => startGame());
bindButton(resumeButton, () => { state.paused = false; pauseScreen.classList.add("hidden"); });
bindButton(pauseButton, () => togglePause());
bindButton(leftButton, () => moveLeft());
bindButton(rightButton, () => moveRight());
bindButton(jumpButton, () => jump());

startScreen.addEventListener("pointerdown", (event) => {
  const target = event.target as Element | null;
  if (target?.closest?.("#start-button")) startGame();
}, { passive: false, capture: true });

window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (key === "arrowleft" || key === "a") moveLeft();
  if (key === "arrowright" || key === "d") moveRight();
  if (key === "arrowup" || key === "w" || key === " ") jump();
  if (key === "enter" || key === "s") startGame();
  if (key === "escape" || key === "p") togglePause();
});

let touchX: number | null = null;
let touchY: number | null = null;
canvas.addEventListener("touchstart", (event) => {
  touchX = event.touches[0]?.clientX ?? null;
  touchY = event.touches[0]?.clientY ?? null;
}, { passive: true });
canvas.addEventListener("touchend", (event) => {
  if (touchX === null || touchY === null) return;
  const x = event.changedTouches[0]?.clientX ?? touchX;
  const y = event.changedTouches[0]?.clientY ?? touchY;
  const dx = x - touchX;
  const dy = y - touchY;
  if (Math.abs(dy) > Math.abs(dx) && dy < -35) jump();
  else if (Math.abs(dx) > 35) dx > 0 ? moveRight() : moveLeft();
  touchX = null;
  touchY = null;
}, { passive: true });

try {
  setupEngine();
  updateHud();
  log("stable core boot complete");
} catch (error) {
  log("fatal boot error", error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error));
  assetStatus.textContent = "خطای Boot؛ دیباگ را باز کن";
}

type CalorieRunnerDebugWindow = Window & {
  __calorieRunnerStart?: () => void;
  __calorieRunnerLog?: string[];
  __calorieRunnerDebug?: {
    setCalories: (value: number) => void;
    collect: (id: string) => void;
    forceObstacleHit: () => void;
    forceFoodRespawns: (cycles?: number) => void;
    showcaseFoods: (ids?: string[]) => void;
    forceGameOver: () => void;
    snapshot: () => unknown;
  };
};

const debugWindow = window as CalorieRunnerDebugWindow;
debugWindow.__calorieRunnerStart = startGame;
debugWindow.__calorieRunnerLog = bootLines;
debugWindow.__calorieRunnerDebug = {
  setCalories(value: number) {
    state.calories = clamp(value, 80, CALORIE_LIMIT + 120);
    updatePlayerModelScale();
    updateHud();
  },
  collect(id: string) {
    const item = foodItems.find((food) => food.config.id === id) ?? foodItems[0];
    const config = FOOD_CONFIGS.find((food) => food.id === id);
    if (!item || !config) return;
    item.collected = false;
      item.root.position.set(playerRoot.position.x, 0.86, PLAYER_Z + 0.2);
    setFoodConfig(item, config);
    collectFood(item);
    updateHud();
  },
  forceObstacleHit() {
    const item = obstacleItems[0];
    if (!item) return;
    item.hit = false;
    item.root.position.set(playerRoot.position.x, 0, PLAYER_Z + 0.2);
    hitObstacle(item);
    updateHud();
  },
  forceFoodRespawns(cycles = 8) {
    for (let i = 0; i < cycles; i++) {
      foodItems.forEach((item, index) => resetFood(item, 42 + index * 4));
    }
    updateHud();
  },
  showcaseFoods(ids = ["carrot", "banana", "donut", "pizza", "fries", "burger", "salad", "water", "shoe"]) {
    ids.forEach((id, index) => {
      const item = foodItems[index];
      const config = FOOD_CONFIGS.find((food) => food.id === id);
      if (!item || !config) return;
      item.lane = (index % 3) as LaneIndex;
      item.z = 8.5 + index * 4.9;
      item.collected = false;
      item.root.position.set(LANES[item.lane], 0.86, item.z);
      item.root.rotation.set(0, 0, 0);
      setFoodConfig(item, config);
    });
    updateHud();
  },
  forceGameOver() {
    endGame("تست دیباگ پایان بازی.", "hit");
  },
  snapshot() {
    return {
      calories: state.calories,
      energy: state.energy,
      speed: state.speed,
      speedBoostTime: state.speedBoostTime,
      hitSlowTime: state.hitSlowTime,
      body: bodyProfile(),
      bodyLabel: bodyLabel(),
      playerRootRotation: playerRoot?.rotation.asArray(),
      playerVisualRotation: playerVisual?.rotation.asArray(),
      playerModelRotation: playerModelRoot?.rotation.asArray() ?? null,
      playerVisualScale: playerVisual?.scaling.asArray(),
      playerModelScale: playerModelRoot?.scaling.asArray() ?? null,
      activeAnimation: activePlayerAnimation?.name ?? null,
      playerMaterials: playerModelMeshes
        .map((mesh) => mesh.material?.name ?? null)
        .filter((name): name is string => Boolean(name))
        .slice(0, 20),
      foodVisuals: foodItems.map((item) => {
        const childMeshes = item.mesh.getChildMeshes(false);
        const modelMeshes = item.modelRoot?.getChildMeshes(true) ?? [];
        const materials = childMeshes
          .map((mesh) => mesh.material)
          .filter((material): material is Material => material !== null);
        const modelMaterials = modelMeshes
          .map((mesh) => mesh.material)
          .filter((material): material is Material => material !== null);
        return {
          id: item.config.id,
          modelFile: item.config.modelFile ?? null,
          modelApplied: Boolean(item.modelRoot),
          modelChildMeshes: modelMeshes.length,
          modelMissingMaterials: modelMeshes.length - modelMaterials.length,
          modelMaterialNames: Array.from(new Set(modelMaterials.map((material) => material.name))).slice(0, 6),
          childMeshes: childMeshes.length,
          missingMaterials: childMeshes.length - materials.length,
          disposedMaterials: materials.filter((material) => Boolean((material as unknown as { _isDisposed?: boolean })._isDisposed)).length,
          materialNames: Array.from(new Set(materials.map((material) => material.name))).slice(0, 6)
        };
      })
    };
  }
};
