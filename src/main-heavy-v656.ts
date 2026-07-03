import "./style.css";
import "@babylonjs/loaders/glTF";
import {
  AbstractMesh,
  AnimationGroup,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  GlowLayer,
  HemisphericLight,
  KeyboardEventTypes,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  Scene,
  SceneLoader,
  StandardMaterial,
  TransformNode,
  UniversalCamera,
  Vector3
} from "@babylonjs/core";
import { initTelegram, submitTelegramScore } from "./telegram";

type CalorieRunnerDebugWindow = Window & {
  __CALORIE_RUNNER_SAFE_MODE?: boolean;
  __CALORIE_RUNNER_DEBUG_MODE?: boolean;
  __calorieRunnerBootLog?: string[];
  __calorieRunnerStart?: () => void;
};

const debugWindow = window as CalorieRunnerDebugWindow;
const urlFlags = new URLSearchParams(window.location.search);
const DEBUG_SAFE_MODE = Boolean(debugWindow.__CALORIE_RUNNER_SAFE_MODE || urlFlags.has("safe"));
const DEBUG_VERBOSE_MODE = Boolean(debugWindow.__CALORIE_RUNNER_DEBUG_MODE || urlFlags.has("debug") || DEBUG_SAFE_MODE);

function bootLog(message: string, data?: unknown): void {
  if (!DEBUG_VERBOSE_MODE) return;
  const line = `${new Date().toISOString()} | ${message}${data === undefined ? "" : ` | ${safeStringify(data)}`}`;
  debugWindow.__calorieRunnerBootLog ??= [];
  debugWindow.__calorieRunnerBootLog.push(line);
  try { window.localStorage.setItem("calorie-runner-last-boot-log", debugWindow.__calorieRunnerBootLog.join("\n")); } catch {}
  console.info(`[CalorieRunner] ${line}`);
}

function safeStringify(data: unknown): string {
  try {
    if (data instanceof Error) return `${data.name}: ${data.message}\n${data.stack ?? ""}`;
    return JSON.stringify(data);
  } catch {
    return String(data);
  }
}

bootLog("main.ts evaluating", { safe: DEBUG_SAFE_MODE });

const telegramApp = initTelegram();

const canvas = document.querySelector<HTMLCanvasElement>("#game-canvas");
if (!canvas) throw new Error("Canvas #game-canvas not found");

type FoodKind = "healthy" | "junk" | "power";
type PowerEffect = "waterBalance" | "shoes" | "clock" | "scale" | "greens" | "goldenFastFood";
type ObstacleKind = "cone" | "barrier";
type WeightLabel = "لاغر" | "نرمال" | "سنگین" | "خطرناک";

interface FoodData {
  name: string;
  kind: FoodKind;
  calories: number;
  energy: number;
  bonus: number;
  radius: number;
  color: Color3;
  visual: "apple" | "banana" | "avocado" | "carrot" | "tomato" | "salad" | "water" | "burger" | "cheeseburger" | "pizza" | "pizzaSlice" | "donut" | "hotdog" | "waffle" | "iceCream" | "fries" | "cake" | "shoes" | "clock" | "scale" | "goldenBurger" | "greens";
  effect?: PowerEffect;
}

interface FoodItem {
  root: TransformNode;
  visualRoot: TransformNode;
  mesh: Mesh;
  data: FoodData;
  hitCooldown: number;
  visualMeshes: Mesh[];
  visualVersion: number;
  bobOffset: number;
  dodgeEligible: boolean;
}

interface ObstacleItem {
  root: TransformNode;
  visualRoot: TransformNode;
  mesh: Mesh;
  kind: ObstacleKind;
  hitCooldown: number;
  visualMeshes: Mesh[];
  visualVersion: number;
  bobOffset: number;
  dodgeEligible: boolean;
}

interface GymZone {
  root: TransformNode;
  mesh: Mesh;
  pulse: number;
  textCooldown: number;
}

interface VisualEffect {
  root: TransformNode;
  meshes: Mesh[];
  velocity: Vector3;
  age: number;
  life: number;
  spin: number;
}

interface PlayerRig {
  root: TransformNode;
  visualRoot: TransformNode;
  fallbackRoot: TransformNode;
  loadedRoot: TransformNode | null;
  animationGroups: AnimationGroup[];
  runAnimation: AnimationGroup | null;
  walkAnimation: AnimationGroup | null;
  idleAnimation: AnimationGroup | null;
  eatAnimation: AnimationGroup | null;
  tiredAnimation: AnimationGroup | null;
  jumpAnimation: AnimationGroup | null;
  deathAnimation: AnimationGroup | null;
  loadedMeshes: AbstractMesh[];
}

const LANES = [-1.38, 0, 1.38] as const;
const PLAYER_Z = 0;
const START_CALORIES = 220;
const CALORIE_LIMIT = 650;
const START_ENERGY = 72;
const ENERGY_LIMIT = 100;
const IDEAL_MIN = 170;
const IDEAL_MAX = 450;
const ROAD_SEGMENT_LENGTH = 30;
const ROAD_SEGMENT_COUNT = DEBUG_SAFE_MODE ? 3 : 8;
const FAR_Z = 82;
const BASE_SPEED = 10.2;
const MIN_SPEED = 5.9;
const MAX_SPEED = 19.5;
const JUMP_DURATION = 0.78;
const JUMP_HEIGHT = 1.92;
const FOOD_EAT_MAX_PLAYER_Y = 0.34;
const OBSTACLE_CLEAR_MIN_PLAYER_Y = 0.86;
const FOOD_COLLECT_X = 0.46;
const FOOD_COLLECT_Z = 0.74;
const OBSTACLE_HIT_X = 0.58;
const OBSTACLE_HIT_Z = 0.82;
const MODEL_URL = "/models/player.glb";
const MODEL_ROTATION_KEY = "calorie-runner-model-rotation-y";
const DEFAULT_MODEL_ROTATION_Y = 0;
const MODEL_SCALE_KEY = "calorie-runner-v44-model-scale";
const BEST_SCORE_KEY = "calorie-runner-best-score";
const RUN_ANIMATION_SPEED_KEY = "calorie-runner-run-animation-speed";
const FAINT_REVEAL_DELAY_MS = 2400;
const LOW_ENERGY_WARNING = 24;
const STARVATION_CALORIE_WARNING = 120;
const POWERUP_CHANCE = 0.2;
const DAILY_CHALLENGE_TARGET = 60;
const GYM_ZONE_LENGTH = 5.8;
const GYM_BURN_PER_SECOND = 42;

const foodsCatalog: FoodData[] = [
  // v6.4 curated with clearer Kenney Food Kit models. Removed unclear cabbage/apple-like items.
  { name: "موز", kind: "healthy", calories: 26, energy: 22, bonus: 85, radius: 0.52, color: new Color3(1.0, 0.86, 0.08), visual: "banana" },
  { name: "هویج", kind: "healthy", calories: -34, energy: 12, bonus: 92, radius: 0.50, color: new Color3(1.0, 0.42, 0.05), visual: "carrot" },
  { name: "گوجه", kind: "healthy", calories: -24, energy: 10, bonus: 82, radius: 0.48, color: new Color3(1.0, 0.08, 0.06), visual: "tomato" },
  { name: "آووکادو", kind: "healthy", calories: 18, energy: 18, bonus: 96, radius: 0.52, color: new Color3(0.18, 0.82, 0.24), visual: "avocado" },
  { name: "سالاد", kind: "healthy", calories: -42, energy: 16, bonus: 110, radius: 0.56, color: new Color3(0.10, 0.92, 0.22), visual: "salad" },
  { name: "آب", kind: "healthy", calories: -26, energy: 16, bonus: 55, radius: 0.38, color: new Color3(0.28, 0.75, 1), visual: "water" },

  { name: "پیتزا", kind: "junk", calories: 118, energy: 22, bonus: 9, radius: 0.60, color: new Color3(1.0, 0.34, 0.05), visual: "pizza" },
  { name: "دونات", kind: "junk", calories: 132, energy: 28, bonus: 5, radius: 0.58, color: new Color3(1.0, 0.28, 0.72), visual: "donut" },
  { name: "هات داگ", kind: "junk", calories: 108, energy: 22, bonus: 8, radius: 0.58, color: new Color3(0.94, 0.42, 0.08), visual: "hotdog" },
  { name: "وافل", kind: "junk", calories: 126, energy: 26, bonus: 6, radius: 0.58, color: new Color3(1.0, 0.66, 0.20), visual: "waffle" },
  { name: "سیب زمینی", kind: "junk", calories: 92, energy: 20, bonus: 8, radius: 0.56, color: new Color3(1, 0.82, 0.22), visual: "fries" },
  { name: "کیک", kind: "junk", calories: 145, energy: 28, bonus: 2, radius: 0.62, color: new Color3(0.95, 0.35, 0.62), visual: "cake" },
  { name: "بستنی", kind: "junk", calories: 104, energy: 19, bonus: 10, radius: 0.56, color: new Color3(0.55, 0.36, 1.0), visual: "iceCream" },
  { name: "چیزبرگر", kind: "junk", calories: 124, energy: 25, bonus: 7, radius: 0.60, color: new Color3(1.0, 0.56, 0.12), visual: "cheeseburger" },
  { name: "برگر دوبل", kind: "junk", calories: 152, energy: 32, bonus: 5, radius: 0.62, color: new Color3(1.0, 0.56, 0.12), visual: "burger" },

  { name: "آب تعادل", kind: "power", calories: 0, energy: 16, bonus: 90, radius: 0.42, color: new Color3(0.22, 0.85, 1), visual: "water", effect: "waterBalance" },
  { name: "کفش ورزشی", kind: "power", calories: 0, energy: -3, bonus: 120, radius: 0.45, color: new Color3(0.28, 0.55, 1), visual: "shoes", effect: "shoes" },
  { name: "ساعت", kind: "power", calories: 0, energy: -2, bonus: 100, radius: 0.44, color: new Color3(0.62, 0.45, 1), visual: "clock", effect: "clock" },
  { name: "ترازو", kind: "power", calories: 0, energy: 0, bonus: 85, radius: 0.48, color: new Color3(0.86, 0.92, 1), visual: "scale", effect: "scale" },
  { name: "سالاد طلایی", kind: "power", calories: -92, energy: 14, bonus: 125, radius: 0.56, color: new Color3(0.10, 0.92, 0.22), visual: "greens", effect: "greens" },
  { name: "فست فود طلایی", kind: "power", calories: 165, energy: 34, bonus: 420, radius: 0.64, color: new Color3(1, 0.74, 0.12), visual: "goldenBurger", effect: "goldenFastFood" }
];

type FoodVisualName = FoodData["visual"];

interface FoodAssetConfig {
  file: string;
  /** Desired world-space size after GLB normalization. Uploaded food GLBs are tiny. */
  targetSize: number;
  /** Extra local lift after auto-grounding. */
  y: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  shadowWidth: number;
  shadowDepth: number;
}

const FOOD_ASSET_BASE_URL = "/assets/food/";

// v6.4: real GLB food assets from Kenney Food Kit.
// Preserve embedded texture/materials; procedural shapes remain only as fallback.
const foodAssetConfigs: Partial<Record<FoodVisualName, FoodAssetConfig>> = {
  // v6.4: Kenney Food Kit assets. Larger target sizes and per-item rotations.
  // Water stays procedural because realistic bottles read like soda/alcohol in this camera angle.
  banana: { file: "banana.glb", targetSize: 1.72, y: 0.08, rotY: 0.85, rotZ: -0.35, shadowWidth: 0.96, shadowDepth: 0.68 },
  avocado: { file: "avocado.glb", targetSize: 1.58, y: 0.08, rotY: 0.2, shadowWidth: 0.90, shadowDepth: 0.68 },
  carrot: { file: "carrot.glb", targetSize: 1.72, y: 0.08, rotY: 0.55, rotZ: -0.30, shadowWidth: 1.00, shadowDepth: 0.66 },
  tomato: { file: "tomato.glb", targetSize: 1.45, y: 0.08, rotY: 0.1, shadowWidth: 0.86, shadowDepth: 0.62 },
  salad: { file: "salad.glb", targetSize: 1.72, y: 0.08, rotY: Math.PI, shadowWidth: 1.15, shadowDepth: 0.82 },

  cheeseburger: { file: "burger-cheese.glb", targetSize: 1.86, y: 0.08, rotY: 0, shadowWidth: 1.34, shadowDepth: 0.86 },
  burger: { file: "burger.glb", targetSize: 1.88, y: 0.08, rotY: 0, shadowWidth: 1.36, shadowDepth: 0.88 },
  pizza: { file: "pizza.glb", targetSize: 1.86, y: 0.08, rotY: 0.35, shadowWidth: 1.26, shadowDepth: 0.92 },
  pizzaSlice: { file: "pizza.glb", targetSize: 1.78, y: 0.08, rotY: 0.35, shadowWidth: 1.20, shadowDepth: 0.86 },
  donut: { file: "donut-sprinkles.glb", targetSize: 1.66, y: 0.08, rotY: 0.2, shadowWidth: 1.04, shadowDepth: 0.76 },
  hotdog: { file: "hot-dog.glb", targetSize: 1.88, y: 0.08, rotY: Math.PI / 2, shadowWidth: 1.34, shadowDepth: 0.76 },
  waffle: { file: "waffle.glb", targetSize: 1.62, y: 0.08, rotY: 0.25, shadowWidth: 1.08, shadowDepth: 0.76 },
  fries: { file: "fries.glb", targetSize: 1.92, y: 0.08, rotY: 0, shadowWidth: 1.10, shadowDepth: 0.78 },
  cake: { file: "cake.glb", targetSize: 1.76, y: 0.08, rotY: 0.1, shadowWidth: 1.14, shadowDepth: 0.82 },
  iceCream: { file: "ice-cream.glb", targetSize: 1.78, y: 0.08, rotY: 0.25, shadowWidth: 1.00, shadowDepth: 0.70 },

  greens: { file: "salad.glb", targetSize: 1.78, y: 0.08, rotY: Math.PI, shadowWidth: 1.16, shadowDepth: 0.84 },
  goldenBurger: { file: "burger-cheese-double.glb", targetSize: 1.98, y: 0.08, rotY: 0, shadowWidth: 1.44, shadowDepth: 0.96 }
};

const foodAssetTemplates = new Map<FoodVisualName, Mesh[]>();
const foodAssetLoading = new Map<FoodVisualName, Promise<void>>();
const foodAssetFailed = new Set<FoodVisualName>();

type CityAssetName =
  | "street2Lane"
  | "streetAsphalt"
  | "sidewalkStraight"
  | "decalBroken"
  | "decalCrosswalk"
  | "buildingSmall"
  | "buildingMedium"
  | "buildingLarge"
  | "planter"
  | "sidewalkPlanter"
  | "bollard"
  | "manhole";

interface CityAssetConfig {
  file: string;
  targetSize: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  y?: number;
}

const CITY_ASSET_BASE_URL = "/assets/city/";

// v6.1: real Downtown City MegaKit glTF assets. These are decorative only;
// gameplay collision and lanes still use the precise runner logic.
const cityAssetConfigs: Record<CityAssetName, CityAssetConfig> = {
  // v6.3: use the Downtown kit as the visible street set, not just distant props.
  street2Lane: { file: "Street_2Lane.gltf", targetSize: 5.25, y: 0.045 },
  streetAsphalt: { file: "Street_Asphalt_9x9.gltf", targetSize: 5.4, y: 0.04 },
  sidewalkStraight: { file: "Sidewalk_Straight_3m.gltf", targetSize: 1.92, y: 0.055 },
  decalBroken: { file: "Decal_BrokenLine_Straight.gltf", targetSize: 1.15, y: 0.07 },
  decalCrosswalk: { file: "Decal_Crosswalk_Wide.gltf", targetSize: 3.35, y: 0.075 },
  buildingSmall: { file: "Building_Small_1.gltf", targetSize: 5.4, y: -0.06, rotY: Math.PI },
  buildingMedium: { file: "Building_Medium_2_001.gltf", targetSize: 6.8, y: -0.06, rotY: Math.PI },
  buildingLarge: { file: "Building_Large_2.gltf", targetSize: 8.2, y: -0.06, rotY: Math.PI },
  planter: { file: "Prop_Planter_Single.gltf", targetSize: 1.25, y: 0.035 },
  sidewalkPlanter: { file: "Sidewalk_Planter.gltf", targetSize: 2.4, y: 0.035 },
  bollard: { file: "Prop_Bollard.gltf", targetSize: 0.88, y: 0.035 },
  manhole: { file: "Prop_ManholeCover.gltf", targetSize: 0.94, y: 0.055 }
};

const cityAssetTemplates = new Map<CityAssetName, Mesh[]>();
const cityAssetLoading = new Map<CityAssetName, Promise<void>>();
const cityAssetFailed = new Set<CityAssetName>();

function ensureCityAssetLoaded(asset: CityAssetName): Promise<void> {
  if (DEBUG_SAFE_MODE) {
    cityAssetFailed.add(asset);
    return Promise.resolve();
  }
  if (cityAssetTemplates.has(asset)) return Promise.resolve();
  if (cityAssetFailed.has(asset)) return Promise.resolve();
  const existing = cityAssetLoading.get(asset);
  if (existing) return existing;

  const config = cityAssetConfigs[asset];
  const promise = SceneLoader.ImportMeshAsync("", CITY_ASSET_BASE_URL, config.file, scene)
    .then((result) => {
      const holder = new TransformNode(`city-template-${asset}`, scene);
      holder.setEnabled(false);
      const meshes = result.meshes.filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.getTotalVertices() > 0);
      meshes.forEach((mesh) => {
        mesh.parent = holder;
        mesh.setEnabled(false);
        mesh.isVisible = false;
        mesh.receiveShadows = true;
      });
      if (meshes.length === 0) throw new Error(`No renderable meshes in ${config.file}`);
      cityAssetTemplates.set(asset, meshes);
    })
    .catch((error) => {
      cityAssetFailed.add(asset);
      console.warn(`[CalorieRunner] City asset fallback for ${asset}:`, error);
    });

  cityAssetLoading.set(asset, promise);
  return promise;
}

function fitCityAsset(root: TransformNode, meshes: Mesh[], config: CityAssetConfig): void {
  if (meshes.length === 0) return;
  root.computeWorldMatrix(true);
  meshes.forEach((mesh) => mesh.computeWorldMatrix(true));
  const bounds = root.getHierarchyBoundingVectors(true);
  const size = bounds.max.subtract(bounds.min);
  const largest = Math.max(size.x, size.y, size.z, 0.0001);
  const scale = config.targetSize / largest;
  root.scaling.setAll(scale);
  root.computeWorldMatrix(true);
  meshes.forEach((mesh) => mesh.computeWorldMatrix(true));
  const after = root.getHierarchyBoundingVectors(true);
  root.position.y += (config.y ?? 0) - after.min.y;
}


function applyCleanCityMaterial(mesh: Mesh, asset: CityAssetName, variant = 0): void {
  const lower = mesh.name.toLowerCase();
  if (asset.startsWith("building")) {
    if (lower.includes("window") || lower.includes("glass") || lower.includes("interior")) {
      mesh.material = (variant + lower.length) % 5 === 0 ? matCityWindowLit : matCityWindow;
      return;
    }
    if (lower.includes("roof") || lower.includes("cornice")) {
      mesh.material = matCityRoof;
      return;
    }
    if (lower.includes("trim") || lower.includes("column") || lower.includes("door")) {
      mesh.material = matCityTrim;
      return;
    }
    mesh.material = cityFacadePalette[variant % cityFacadePalette.length];
    return;
  }
  if (asset.includes("street") || asset.includes("decal")) {
    mesh.material = asset.includes("decal") ? matDecalWhite : matCityStreetAsset;
    return;
  }
  if (asset.includes("sidewalk")) {
    mesh.material = matCitySidewalkAsset;
    return;
  }
  mesh.material = matCityPropAsset;
}

function addCityAssetInstance(
  parent: TransformNode,
  asset: CityAssetName,
  x: number,
  z: number,
  scale = 1,
  rotY = 0
): TransformNode {
  // v6.5.2 stability mode:
  // Do NOT import heavy Downtown glTF models during startup. The imported city buildings caused
  // mobile/desktop WebGL to stall before the start button felt responsive. We keep a lightweight
  // procedural city here, and later we can lazy-load curated assets after gameplay is stable.
  const root = new TransformNode(`city-lite-${asset}`, scene);
  root.position.set(x, 0, z);
  root.rotation.y = rotY;
  root.parent = parent;

  if (asset.startsWith("building")) {
    const variant = Math.abs(Math.round(x * 13 + z * 7)) % cityFacadePalette.length;
    const heightBase = asset === "buildingLarge" ? 5.2 : asset === "buildingMedium" ? 4.2 : 3.1;
    const widthBase = asset === "buildingLarge" ? 2.2 : asset === "buildingMedium" ? 1.85 : 1.55;
    const depthBase = asset === "buildingLarge" ? 1.35 : asset === "buildingMedium" ? 1.2 : 1.05;
    const height = heightBase * scale;
    const width = widthBase * scale;
    const depth = depthBase * scale;

    const body = MeshBuilder.CreateBox(`lite-${asset}-body`, { width, height, depth }, scene);
    body.position.y = height / 2;
    body.parent = root;
    body.material = cityFacadePalette[variant];
    body.receiveShadows = true;

    const roof = MeshBuilder.CreateBox(`lite-${asset}-roof`, { width: width * 1.06, height: 0.12 * scale, depth: depth * 1.08 }, scene);
    roof.position.y = height + 0.08 * scale;
    roof.parent = root;
    roof.material = matCityRoof;

    const door = MeshBuilder.CreateBox(`lite-${asset}-door`, { width: width * 0.20, height: height * 0.18, depth: 0.035 * scale }, scene);
    door.position.set(0, height * 0.09, (z < 0 ? -1 : 1) * (depth / 2 + 0.02 * scale));
    door.parent = root;
    door.material = matCityWindow;

    const rows = Math.max(2, Math.floor(height / (0.78 * scale)));
    const cols = Math.max(2, Math.floor(width / (0.48 * scale)));
    for (let r = 1; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const win = MeshBuilder.CreateBox(`lite-${asset}-window`, { width: 0.16 * scale, height: 0.22 * scale, depth: 0.028 * scale }, scene);
        win.position.x = (c - (cols - 1) / 2) * (width / Math.max(1, cols));
        win.position.y = 0.55 * scale + r * (height / (rows + 0.45));
        win.position.z = (z < 0 ? -1 : 1) * (depth / 2 + 0.024 * scale);
        win.parent = root;
        win.material = (r + c + variant) % 7 === 0 ? matCityWindowLit : matCityWindow;
      }
    }
    return root;
  }

  if (asset === "sidewalkStraight") {
    const walk = MeshBuilder.CreateBox("lite-sidewalk", { width: 1.45 * scale, height: 0.08 * scale, depth: 4.8 * scale }, scene);
    walk.position.y = 0.04 * scale;
    walk.parent = root;
    walk.material = matCitySidewalkAsset;
    return root;
  }

  if (asset === "decalBroken") {
    for (let i = -2; i <= 2; i++) {
      const dash = MeshBuilder.CreateBox("lite-lane-decal", { width: 0.10 * scale, height: 0.018 * scale, depth: 0.62 * scale }, scene);
      dash.position.set(0, 0.06 * scale, i * 0.86 * scale);
      dash.parent = root;
      dash.material = matDecalWhite;
    }
    return root;
  }

  if (asset === "decalCrosswalk") {
    for (let i = -2; i <= 2; i++) {
      const stripe = MeshBuilder.CreateBox("lite-crosswalk", { width: 0.22 * scale, height: 0.018 * scale, depth: 2.4 * scale }, scene);
      stripe.position.set(i * 0.38 * scale, 0.065 * scale, 0);
      stripe.parent = root;
      stripe.material = matDecalWhite;
    }
    return root;
  }

  if (asset === "bollard") {
    const pole = MeshBuilder.CreateCylinder("lite-bollard", { diameter: 0.14 * scale, height: 0.62 * scale, tessellation: 12 }, scene);
    pole.position.y = 0.31 * scale;
    pole.parent = root;
    pole.material = matCityPropAsset;
    const cap = MeshBuilder.CreateSphere("lite-bollard-cap", { diameter: 0.17 * scale, segments: 10 }, scene);
    cap.position.y = 0.64 * scale;
    cap.parent = root;
    cap.material = matCityTrim;
    return root;
  }

  if (asset === "planter" || asset === "sidewalkPlanter") {
    const base = MeshBuilder.CreateBox("lite-planter-base", { width: 0.75 * scale, height: 0.28 * scale, depth: 0.46 * scale }, scene);
    base.position.y = 0.14 * scale;
    base.parent = root;
    base.material = matCityTrim;
    for (let i = -1; i <= 1; i++) {
      const bush = MeshBuilder.CreateSphere("lite-planter-bush", { diameter: 0.30 * scale, segments: 10 }, scene);
      bush.position.set(i * 0.18 * scale, 0.35 * scale, 0);
      bush.parent = root;
      bush.material = matTreeTop;
    }
    return root;
  }

  if (asset === "manhole") {
    const lid = MeshBuilder.CreateCylinder("lite-manhole", { diameter: 0.55 * scale, height: 0.025 * scale, tessellation: 28 }, scene);
    lid.position.y = 0.025 * scale;
    lid.parent = root;
    lid.material = matCityPropAsset;
    return root;
  }

  if (asset === "street2Lane" || asset === "streetAsphalt") {
    const street = MeshBuilder.CreateBox("lite-city-street", { width: 4.7 * scale, height: 0.04 * scale, depth: 6.3 * scale }, scene);
    street.position.y = 0.02 * scale;
    street.parent = root;
    street.material = matCityStreetAsset;
    return root;
  }

  return root;
}

function addCityDecorAssets(parent: TransformNode, index: number): void {
  // v6.5 City Corridor Polish:
  // Keep the Downtown assets, but compose them like a runner background: buildings
  // sit outside the playable corridor, have varied heights/colors, and never form
  // a red tunnel that blocks the game view.
  const buildingRows = [
    { z: -3.8, scale: 0.42, x: 7.4 },
    { z: 7.8, scale: 0.50, x: 8.4 },
    { z: 18.4, scale: 0.58, x: 9.5 }
  ];
  const buildingKinds: CityAssetName[] = ["buildingSmall", "buildingMedium", "buildingLarge"];

  buildingRows.forEach((row, i) => {
    const leftKind = buildingKinds[(index + i) % buildingKinds.length];
    const rightKind = buildingKinds[(index + i + 2) % buildingKinds.length];
    const zOffset = (index % 2) * 1.8;
    addCityAssetInstance(parent, leftKind, -row.x - (i % 2) * 0.55, row.z + zOffset, row.scale, 0.08);
    addCityAssetInstance(parent, rightKind, row.x + (i % 2) * 0.55, row.z + 4.2 - zOffset, row.scale, -0.08);
  });

  // Keep street details small and off the running lanes.
  addCityAssetInstance(parent, "sidewalkStraight", -3.22, -5.8, 0.82, 0);
  addCityAssetInstance(parent, "sidewalkStraight", 3.22, 5.8, 0.82, Math.PI);
  addCityAssetInstance(parent, "manhole", 0.62, -8.2, 0.72, 0.2);

  if (index % 3 === 0) {
    addCityAssetInstance(parent, "decalCrosswalk", 0, -10.8, 0.72, 0);
  } else if (index % 3 === 1) {
    addCityAssetInstance(parent, "decalBroken", 0, 0.0, 0.82, 0);
  }

  [-2.96, 2.96].forEach((x) => {
    addCityAssetInstance(parent, "bollard", x, -7.4, 0.62);
    addCityAssetInstance(parent, "bollard", x, 1.0, 0.62);
    addCityAssetInstance(parent, "bollard", x, 8.4, 0.62);
  });

  addCityAssetInstance(parent, "planter", -3.45, -2.3, 0.76, 0.2);
  addCityAssetInstance(parent, "planter", 3.45, 3.6, 0.76, -0.15);
  if (index % 2 === 1) {
    addCityAssetInstance(parent, "sidewalkPlanter", -3.78, 7.0, 0.68, 0.1);
    addCityAssetInstance(parent, "sidewalkPlanter", 3.78, -5.5, 0.68, -0.1);
  }
}



bootLog("creating Babylon engine");
const engine = new Engine(canvas, true, {
  preserveDrawingBuffer: true,
  stencil: true
});

const scene = new Scene(engine);
bootLog("Babylon scene created");
scene.clearColor = new Color4(0.50, 0.70, 0.82, 1);
scene.fogMode = Scene.FOGMODE_EXP2;
scene.fogDensity = 0.00165;
scene.fogColor = new Color3(0.48, 0.66, 0.74);

const camera = new UniversalCamera("runner-camera", new Vector3(0, 4.55, -8.2), scene);
camera.inputs.clear();

// v5.4 camera system: keep a clean base frame and apply smooth cinematic
// motion on top of it during gameplay. This makes speed/impact feel stronger
// without permanently breaking the mobile framing.
let baseCameraPosition = new Vector3(0, 4.55, -8.2);
let baseCameraTarget = new Vector3(0, 1.1, 12.5);
let baseCameraFov = 0.86;
let cameraShakeTime = 0;
let cameraShakeStrength = 0;
let cameraImpulseTime = 0;
let cameraImpulseDuration = 1;
let cameraImpulseMode: "speed" | "slow" | "hit" | "jump" | "none" = "none";

function setBaseCamera(position: Vector3, target: Vector3, fov: number): void {
  baseCameraPosition = position.clone();
  baseCameraTarget = target.clone();
  baseCameraFov = fov;
  camera.position.copyFrom(baseCameraPosition);
  camera.setTarget(baseCameraTarget);
  camera.fov = baseCameraFov;
}

function updateAppHeight(): void {
  const viewport = window.visualViewport;
  const height = viewport?.height ?? window.innerHeight;
  document.documentElement.style.setProperty("--app-height", `${Math.round(height)}px`);
}

updateAppHeight();

function configureCameraForViewport(): void {
  const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
  const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
  const aspect = Math.max(0.1, viewportWidth / Math.max(1, viewportHeight));
  const shortPhone = aspect < 0.74 && viewportHeight < 720;

  if (aspect < 0.74) {
    // Mobile portrait: the runner must feel like a phone game, not a desktop crop.
    // The camera is closer, lower, and aimed farther down the road so the road fills
    // the screen and the empty sky area is reduced.
    setBaseCamera(
      new Vector3(0, shortPhone ? 3.0 : 3.18, shortPhone ? -5.75 : -6.0),
      new Vector3(0, shortPhone ? 0.38 : 0.46, shortPhone ? 12.0 : 13.0),
      shortPhone ? 0.84 : 0.8
    );
  } else if (aspect < 1.2) {
    setBaseCamera(new Vector3(0, 4.0, -7.75), new Vector3(0, 0.88, 12.8), 0.76);
  } else {
    setBaseCamera(new Vector3(0, 5.35, -10.35), new Vector3(0, 1.48, 12.8), 0.7);
  }
}

configureCameraForViewport();

const light = new HemisphericLight("main-light", new Vector3(0.2, 1, 0.5), scene);
light.intensity = 0.82;

const sunLight = new DirectionalLight("premium-sun-light", new Vector3(-0.36, -0.92, 0.28), scene);
sunLight.position.set(12, 18, -14);
sunLight.intensity = 1.48;

const glowLayer = new GlowLayer("soft-premium-glow", scene, { blurKernelSize: 48 });
glowLayer.intensity = 0.28;

function makeMaterial(name: string, color: Color3): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = color;
  material.specularColor = new Color3(0.08, 0.08, 0.08);
  return material;
}

const roadMaterial = makeMaterial("road-material", new Color3(0.1, 0.13, 0.22));
const laneMaterial = makeMaterial("lane-material", new Color3(0.62, 0.68, 0.8));
const playerBodyMaterial = makeMaterial("player-body", new Color3(0.45, 0.72, 1));
const playerHeadMaterial = makeMaterial("player-head", new Color3(1, 0.78, 0.55));
const shoeMaterial = makeMaterial("player-shoes", new Color3(0.08, 0.09, 0.12));
const obstacleMaterial = makeMaterial("obstacle-material", new Color3(1, 0.23, 0.23));
const warningMaterial = makeMaterial("warning-material", new Color3(1, 0.78, 0.22));
const foodMaterials = new Map<string, StandardMaterial>();
const matAppleRed = makeMaterial("apple-red", new Color3(0.95, 0.1, 0.18));
const matAppleGreen = makeMaterial("apple-green", new Color3(0.16, 0.8, 0.24));
const matLeaf = makeMaterial("leaf-green", new Color3(0.08, 0.48, 0.14));
const matStem = makeMaterial("stem-brown", new Color3(0.34, 0.18, 0.08));
const matBowl = makeMaterial("salad-bowl", new Color3(0.92, 0.95, 0.88));
const matSalad = makeMaterial("salad-leaves", new Color3(0.1, 0.72, 0.25));
const matTomato = makeMaterial("salad-tomato", new Color3(0.96, 0.16, 0.1));
const matBottle = makeMaterial("water-bottle", new Color3(0.22, 0.76, 1));
matBottle.alpha = 0.7;
const matBottleCap = makeMaterial("water-cap", new Color3(0.06, 0.28, 0.85));
const matBun = makeMaterial("burger-bun", new Color3(0.95, 0.62, 0.25));
const matMeat = makeMaterial("burger-meat", new Color3(0.24, 0.09, 0.04));
const matCheese = makeMaterial("burger-cheese", new Color3(1, 0.82, 0.15));
const matLettuce = makeMaterial("burger-lettuce", new Color3(0.18, 0.7, 0.18));
const matFriesBox = makeMaterial("fries-box", new Color3(0.88, 0.08, 0.1));
const matFries = makeMaterial("fries-stick", new Color3(1, 0.82, 0.22));
const matCake = makeMaterial("cake-body", new Color3(0.98, 0.44, 0.7));
const matCream = makeMaterial("cake-cream", new Color3(1, 0.94, 0.92));
const matCherry = makeMaterial("cake-cherry", new Color3(0.86, 0.03, 0.11));
const matPowerBlue = makeMaterial("power-blue", new Color3(0.18, 0.52, 1));
const matPowerPurple = makeMaterial("power-purple", new Color3(0.52, 0.32, 1));
const matGold = makeMaterial("gold-power", new Color3(1, 0.72, 0.08));
matGold.emissiveColor = new Color3(0.38, 0.2, 0.02);
const matScaleBody = makeMaterial("scale-body", new Color3(0.82, 0.9, 1));
const matGym = makeMaterial("gym-zone", new Color3(0.07, 0.7, 0.34));
matGym.emissiveColor = new Color3(0.02, 0.2, 0.08);
const matGymLine = makeMaterial("gym-zone-line", new Color3(0.85, 1, 0.68));
matGymLine.emissiveColor = new Color3(0.25, 0.45, 0.08);
const matConeOrange = makeMaterial("cone-orange", new Color3(1, 0.42, 0.05));
const matConeWhite = makeMaterial("cone-white", new Color3(0.96, 0.96, 0.9));
const matBarrierDark = makeMaterial("barrier-dark", new Color3(0.12, 0.12, 0.16));
const matBarrierYellow = makeMaterial("barrier-yellow", new Color3(1, 0.82, 0.12));
const matShadow = makeMaterial("soft-shadow", new Color3(0.01, 0.015, 0.03));
matShadow.alpha = 0.42;
const matEffectGood = makeMaterial("effect-good-spark", new Color3(0.16, 1.0, 0.48));
matEffectGood.emissiveColor = new Color3(0.04, 0.42, 0.14);
matEffectGood.alpha = 0.82;
const matEffectBad = makeMaterial("effect-bad-spark", new Color3(1.0, 0.22, 0.12));
matEffectBad.emissiveColor = new Color3(0.42, 0.04, 0.02);
matEffectBad.alpha = 0.82;
const matEffectGold = makeMaterial("effect-gold-spark", new Color3(1.0, 0.82, 0.18));
matEffectGold.emissiveColor = new Color3(0.65, 0.36, 0.03);
const matEffectBlue = makeMaterial("effect-blue-spark", new Color3(0.22, 0.72, 1.0));
matEffectBlue.emissiveColor = new Color3(0.05, 0.34, 0.75);
const matSpeedTrail = makeMaterial("speed-trail-glow", new Color3(0.5, 0.86, 1.0));
matSpeedTrail.emissiveColor = new Color3(0.1, 0.42, 0.86);
matSpeedTrail.alpha = 0.46;
const matSlowAura = makeMaterial("slow-time-aura", new Color3(0.66, 0.52, 1.0));
matSlowAura.emissiveColor = new Color3(0.28, 0.18, 0.72);
matSlowAura.alpha = 0.42;
const matGrass = makeMaterial("park-grass", new Color3(0.05, 0.28, 0.14));
const matCurb = makeMaterial("soft-curb", new Color3(0.27, 0.32, 0.42));
const matRoadEdge = makeMaterial("road-edge", new Color3(0.055, 0.08, 0.14));
const matTreeTrunk = makeMaterial("tree-trunk", new Color3(0.28, 0.15, 0.07));
const matTreeTop = makeMaterial("tree-top", new Color3(0.06, 0.48, 0.2));
const matLampPole = makeMaterial("lamp-pole", new Color3(0.18, 0.22, 0.3));
const matLampGlow = makeMaterial("lamp-glow", new Color3(1, 0.88, 0.44));
matLampGlow.emissiveColor = new Color3(0.7, 0.48, 0.12);
const matBannerBlue = makeMaterial("banner-blue", new Color3(0.1, 0.45, 0.85));
const matBannerGreen = makeMaterial("banner-green", new Color3(0.08, 0.58, 0.28));
const matHorizon = makeMaterial("horizon-buildings", new Color3(0.30, 0.48, 0.68));
const matShoeUpper = makeMaterial("power-sneaker-upper", new Color3(0.08, 0.38, 1.0));
const matShoeHeel = makeMaterial("power-sneaker-heel", new Color3(0.02, 0.08, 0.18));
const matShoeSole = makeMaterial("power-sneaker-sole", new Color3(1.0, 1.0, 0.96));
const matShoeLace = makeMaterial("power-sneaker-lace", new Color3(1.0, 1.0, 1.0));
const matSky = new StandardMaterial("day-sky-material", scene);
matSky.diffuseColor = new Color3(0.62, 0.84, 1.0);
matSky.emissiveColor = new Color3(0.34, 0.58, 0.95);
matSky.specularColor = new Color3(0, 0, 0);
matSky.backFaceCulling = false;
const skyDome = MeshBuilder.CreateSphere("day-sky-dome", { diameter: 140, segments: 24 }, scene);
skyDome.position.set(0, 20, 35);
skyDome.material = matSky;
skyDome.isPickable = false;

// v5.5 Visual Reboot: warmer premium cartoon health-park look.
roadMaterial.diffuseColor = new Color3(0.045, 0.055, 0.065);
roadMaterial.specularColor = new Color3(0.07, 0.10, 0.16);
roadMaterial.specularPower = 18;
laneMaterial.diffuseColor = new Color3(0.92, 0.97, 1.0);
laneMaterial.emissiveColor = new Color3(0.045, 0.07, 0.10);
matGrass.diffuseColor = new Color3(0.10, 0.48, 0.22);
matCurb.diffuseColor = new Color3(0.48, 0.54, 0.58);
matRoadEdge.diffuseColor = new Color3(0.035, 0.045, 0.055);
matSky.diffuseColor = new Color3(0.56, 0.70, 0.78);
matSky.emissiveColor = new Color3(0.26, 0.36, 0.44);
[matAppleRed, matBun, matCheese, matFries, matCake, matGold, matPowerBlue, matPowerPurple].forEach((material) => {
  material.specularColor = new Color3(0.34, 0.34, 0.34);
  material.specularPower = 36;
});

const matSun = makeMaterial("premium-sun", new Color3(1, 0.84, 0.22));
matSun.emissiveColor = new Color3(1, 0.64, 0.14);
const matSunHalo = makeMaterial("premium-sun-halo", new Color3(1, 0.85, 0.36));
matSunHalo.emissiveColor = new Color3(0.8, 0.48, 0.12);
matSunHalo.alpha = 0.34;
const matCloud = makeMaterial("premium-cloud", new Color3(1, 1, 1));
matCloud.emissiveColor = new Color3(0.32, 0.42, 0.5);
const matCloudSoft = makeMaterial("premium-cloud-soft", new Color3(0.82, 0.92, 1));
matCloudSoft.emissiveColor = new Color3(0.18, 0.28, 0.38);
const matSidewalk = makeMaterial("premium-sidewalk", new Color3(0.76, 0.84, 0.88));
const matSidewalkAlt = makeMaterial("premium-sidewalk-alt", new Color3(0.67, 0.78, 0.83));
const matFlowerPink = makeMaterial("flower-pink", new Color3(1, 0.26, 0.58));
matFlowerPink.emissiveColor = new Color3(0.14, 0.02, 0.05);
const matFlowerYellow = makeMaterial("flower-yellow", new Color3(1, 0.85, 0.12));
matFlowerYellow.emissiveColor = new Color3(0.16, 0.09, 0);
const matFlowerPurple = makeMaterial("flower-purple", new Color3(0.56, 0.32, 1));
matFlowerPurple.emissiveColor = new Color3(0.08, 0.02, 0.16);
const matBush = makeMaterial("premium-bush", new Color3(0.05, 0.56, 0.22));
const matBenchWood = makeMaterial("bench-wood", new Color3(0.58, 0.32, 0.12));
const matBenchMetal = makeMaterial("bench-metal", new Color3(0.17, 0.22, 0.3));
const matKiosk = makeMaterial("juice-kiosk", new Color3(1, 0.56, 0.16));
const matKioskRoof = makeMaterial("juice-kiosk-roof", new Color3(0.22, 0.68, 0.38));
const matKioskSign = makeMaterial("juice-kiosk-sign", new Color3(1, 0.95, 0.35));
matKioskSign.emissiveColor = new Color3(0.22, 0.16, 0.02);
const matArch = makeMaterial("health-arch", new Color3(0.18, 0.68, 0.46));
matArch.emissiveColor = new Color3(0.02, 0.11, 0.05);
const matTrackWarm = makeMaterial("warm-road-highlight", new Color3(0.18, 0.26, 0.42));
matTrackWarm.alpha = 0.18;
const matGoalLine = makeMaterial("premium-goal-line", new Color3(0.98, 1, 0.82));
matGoalLine.emissiveColor = new Color3(0.18, 0.18, 0.05);

const matTrackSide = makeMaterial("v55-track-side-mint", new Color3(0.16, 0.82, 0.58));
matTrackSide.emissiveColor = new Color3(0.02, 0.13, 0.08);
const matTrackWarmLine = makeMaterial("v55-track-warm-line", new Color3(1.0, 0.78, 0.32));
matTrackWarmLine.emissiveColor = new Color3(0.16, 0.09, 0.02);
const matParkPath = makeMaterial("v55-city-sidewalk-base", new Color3(0.44, 0.50, 0.54));
const matRoadSheen = makeMaterial("v55-road-sheen", new Color3(0.18, 0.20, 0.23));
matRoadSheen.alpha = 0.18;
const matBackdropHill = makeMaterial("v55-backdrop-hill", new Color3(0.34, 0.78, 0.54));
matBackdropHill.emissiveColor = new Color3(0.04, 0.12, 0.07);
const matBackdropCity = makeMaterial("v55-backdrop-city", new Color3(0.52, 0.66, 0.82));

// v6.5: the Downtown pack source materials can look like red/black checker bricks
// in our mobile camera. Use the imported geometry but apply clean stylized city
// materials so the city reads like a modern runner background, not a texture test.
const cityFacadePalette = [
  makeMaterial("v65-city-facade-warm-stone", new Color3(0.58, 0.52, 0.45)),
  makeMaterial("v65-city-facade-soft-brick", new Color3(0.46, 0.26, 0.22)),
  makeMaterial("v65-city-facade-cool-gray", new Color3(0.42, 0.48, 0.53)),
  makeMaterial("v65-city-facade-sand", new Color3(0.62, 0.55, 0.44)),
  makeMaterial("v65-city-facade-blue-gray", new Color3(0.35, 0.45, 0.56))
];
const matCityWindow = makeMaterial("v65-city-window-glass", new Color3(0.12, 0.20, 0.28));
const matCityWindowLit = makeMaterial("v65-city-window-lit", new Color3(0.95, 0.72, 0.36));
const matCityRoof = makeMaterial("v65-city-roof-clean", new Color3(0.18, 0.20, 0.24));
const matCityTrim = makeMaterial("v65-city-trim-clean", new Color3(0.76, 0.74, 0.68));
const matCityStreetAsset = makeMaterial("v65-city-street-asphalt", new Color3(0.10, 0.12, 0.16));
const matCitySidewalkAsset = makeMaterial("v65-city-sidewalk-clean", new Color3(0.66, 0.69, 0.70));
const matCityPropAsset = makeMaterial("v65-city-prop-clean", new Color3(0.22, 0.26, 0.30));
matBackdropCity.emissiveColor = new Color3(0.05, 0.08, 0.11);
const matSignHealthy = makeMaterial("v55-sign-healthy", new Color3(0.18, 0.76, 0.42));
matSignHealthy.emissiveColor = new Color3(0.02, 0.12, 0.04);
const matSignDanger = makeMaterial("v55-sign-danger", new Color3(1.0, 0.42, 0.18));
matSignDanger.emissiveColor = new Color3(0.18, 0.04, 0.02);
const matDecalWhite = makeMaterial("v55-decal-white", new Color3(0.96, 1.0, 1.0));
matDecalWhite.emissiveColor = new Color3(0.04, 0.06, 0.07);


function materialForFood(food: FoodData): StandardMaterial {
  const existing = foodMaterials.get(food.name);
  if (existing) return existing;

  const material = makeMaterial(`food-${food.name}`, food.color);
  foodMaterials.set(food.name, material);
  return material;
}


// v6.0.3: the uploaded GLBs are geometrically useful but their PBR
// materials still read grey/muddy in a fast mobile runner. Instead of relying
// on their original material brightness, rebuild a vivid toon material palette.
// Multi-material meshes are preserved so burgers/fries still keep component
// colors instead of becoming one flat blob.
const realFoodMaterialCache = new Map<string, StandardMaterial>();
const realFoodMultiMaterialCache = new Map<string, MultiMaterial>();

function fallbackColorForVisual(visual: FoodVisualName): Color3 {
  const fallback: Partial<Record<FoodVisualName, Color3>> = {
    apple: new Color3(1.0, 0.08, 0.06),
    banana: new Color3(1.0, 0.88, 0.04),
    avocado: new Color3(0.14, 0.88, 0.22),
    carrot: new Color3(1.0, 0.42, 0.02),
    tomato: new Color3(1.0, 0.05, 0.04),
    salad: new Color3(0.10, 0.92, 0.22),
    water: new Color3(0.16, 0.78, 1.0),
    burger: new Color3(1.0, 0.58, 0.12),
    cheeseburger: new Color3(1.0, 0.60, 0.12),
    pizza: new Color3(1.0, 0.34, 0.04),
    pizzaSlice: new Color3(1.0, 0.48, 0.06),
    donut: new Color3(1.0, 0.22, 0.68),
    hotdog: new Color3(0.92, 0.34, 0.04),
    waffle: new Color3(1.0, 0.64, 0.18),
    iceCream: new Color3(0.52, 0.36, 1.0),
    fries: new Color3(1.0, 0.84, 0.05),
    cake: new Color3(1.0, 0.24, 0.66),
    greens: new Color3(1.0, 0.42, 0.02),
    goldenBurger: new Color3(1.0, 0.72, 0.02)
  };
  return fallback[visual] ?? new Color3(1.0, 0.78, 0.18);
}
function materialColorFromImportedName(name: string, visual: FoodVisualName): Color3 {
  const key = name.toLowerCase().replace(/[^a-z]/g, "");

  if (key.includes("palegreen")) return new Color3(0.43, 1.0, 0.18);
  if (key.includes("lightgreen")) return new Color3(0.18, 1.0, 0.20);
  if (key.includes("darkgreen")) return new Color3(0.0, 0.62, 0.12);
  if (key.includes("green")) return new Color3(0.10, 0.92, 0.18);
  if (key.includes("darkred")) return new Color3(0.98, 0.02, 0.04);
  if (key.includes("red")) return new Color3(1.0, 0.05, 0.04);
  if (key.includes("cheese")) return new Color3(1.0, 0.92, 0.05);
  if (key.includes("lightyellow")) return new Color3(1.0, 0.68, 0.18);
  if (key.includes("yellow")) return new Color3(1.0, 0.86, 0.04);
  if (key.includes("orange")) return new Color3(1.0, 0.38, 0.02);
  if (key.includes("lightbrown")) return new Color3(1.0, 0.62, 0.26);
  if (key.includes("darkbrown")) return new Color3(0.52, 0.18, 0.04);
  if (key.includes("brown") || key.includes("hotdog")) return new Color3(0.78, 0.34, 0.08);
  if (key.includes("pale pink") || key.includes("palepink")) return new Color3(1.0, 0.56, 0.86);
  if (key.includes("pink")) return new Color3(1.0, 0.22, 0.66);
  if (key.includes("blue")) return new Color3(0.10, 0.58, 1.0);
  if (key.includes("white")) return new Color3(1.0, 0.96, 0.84);
  if (key.includes("grey") || key.includes("gray")) return new Color3(0.82, 0.90, 1.0);
  if (key.includes("bottlecap")) return new Color3(0.05, 0.38, 1.0);

  return fallbackColorForVisual(visual);
}

function stylizedFoodMaterial(sourceName: string, visual: FoodVisualName): StandardMaterial {
  const safeSource = sourceName || "default";
  const cacheKey = `${visual}:${safeSource}`;
  const cached = realFoodMaterialCache.get(cacheKey);
  if (cached) return cached;

  const color = safeSource === "default" ? fallbackColorForVisual(visual) : materialColorFromImportedName(safeSource, visual);
  const material = new StandardMaterial(`v603-real-food-${cacheKey}`, scene);

  material.diffuseColor = color;
  material.ambientColor = color;
  material.emissiveColor = color.scale(0.34);
  material.specularColor = new Color3(0.85, 0.88, 0.9);
  material.specularPower = 80;
  material.disableLighting = false;

  realFoodMaterialCache.set(cacheKey, material);
  return material;
}

function stylizedFoodMultiMaterial(source: MultiMaterial, visual: FoodVisualName): MultiMaterial {
  const cacheKey = `${visual}:${source.name}:${source.subMaterials.map((mat) => mat?.name ?? "default").join("|")}`;
  const cached = realFoodMultiMaterialCache.get(cacheKey);
  if (cached) return cached;

  const multi = new MultiMaterial(`v603-real-food-multi-${cacheKey}`, scene);
  multi.subMaterials = source.subMaterials.map((subMaterial) => stylizedFoodMaterial(subMaterial?.name ?? "default", visual));
  realFoodMultiMaterialCache.set(cacheKey, multi);
  return multi;
}

function vividSingleFoodMaterial(visual: FoodVisualName): StandardMaterial {
  const key = `v62-vivid-single-${visual}`;
  const cached = realFoodMaterialCache.get(key);
  if (cached) return cached;

  const color = fallbackColorForVisual(visual);
  const material = new StandardMaterial(key, scene);
  material.diffuseColor = color;
  material.ambientColor = color;
  material.emissiveColor = color.scale(0.48);
  material.specularColor = new Color3(1.0, 0.96, 0.84);
  material.specularPower = 96;
  material.disableLighting = false;
  realFoodMaterialCache.set(key, material);
  return material;
}

function applyStylizedMaterialToFoodMesh(mesh: Mesh, visual: FoodVisualName): void {
  // v6.4: preserve the Kenney model's own textures/material palette. The previous
  // pack looked muddy, but replacing every sub-material with one flat color made
  // food unreadable and cheap. Here we only brighten imported materials slightly.
  const importedMaterial = mesh.material as any;
  if (importedMaterial) {
    importedMaterial.backFaceCulling = false;
    importedMaterial.disableLighting = false;
    if (importedMaterial.albedoColor) {
      importedMaterial.emissiveColor = importedMaterial.albedoColor.scale(0.10);
      importedMaterial.roughness = Math.min(importedMaterial.roughness ?? 0.72, 0.82);
      importedMaterial.metallic = 0;
    } else if (importedMaterial.diffuseColor) {
      importedMaterial.emissiveColor = importedMaterial.diffuseColor.scale(0.12);
      importedMaterial.specularColor = new Color3(0.35, 0.36, 0.34);
      importedMaterial.specularPower = Math.max(importedMaterial.specularPower ?? 32, 48);
    }
    return;
  }
  mesh.material = vividSingleFoodMaterial(visual);
}

function applyStylizedMaterialsToFoodMeshes(meshes: Mesh[], visual: FoodVisualName): void {
  meshes.forEach((mesh) => applyStylizedMaterialToFoodMesh(mesh, visual));
}

function randomLane(): number {
  return LANES[Math.floor(Math.random() * LANES.length)];
}

function regularFoods(): FoodData[] {
  return foodsCatalog.filter((food) => food.kind !== "power");
}

function powerFoods(): FoodData[] {
  return foodsCatalog.filter((food) => food.kind === "power");
}

function pickFrom(list: FoodData[]): FoodData {
  return list[Math.floor(Math.random() * list.length)];
}

let routeHealthyLaneIndex = 0;
let routeTemptLaneIndex = 2;

function randomFoodForLane(laneX: number): FoodData {
  let laneIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  LANES.forEach((lane, index) => {
    const distanceToLane = Math.abs(lane - laneX);
    if (distanceToLane < bestDistance) {
      bestDistance = distanceToLane;
      laneIndex = index;
    }
  });
  const powers = powerFoods();
  const healthy = foodsCatalog.filter((food) => food.kind === "healthy");
  const junk = foodsCatalog.filter((food) => food.kind === "junk");

  if (Math.random() < POWERUP_CHANCE) return pickFrom(powers);
  if (laneIndex === routeHealthyLaneIndex && Math.random() < 0.72) return pickFrom(healthy);
  if (laneIndex === routeTemptLaneIndex && Math.random() < 0.78) {
    if (Math.random() < 0.12) return foodsCatalog.find((food) => food.effect === "goldenFastFood") ?? pickFrom(junk);
    return pickFrom(junk);
  }
  return pickFrom(regularFoods());
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getSavedNumber(key: string, fallback: number): number {
  const raw = window.localStorage.getItem(key);
  if (raw === null) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

let modelRotationY = DEFAULT_MODEL_ROTATION_Y;
let modelScale = getSavedNumber(MODEL_SCALE_KEY, 0.56);
let runAnimationSpeed = getSavedNumber(RUN_ANIMATION_SPEED_KEY, 2.65);
let bestScore = getSavedNumber(BEST_SCORE_KEY, 0);
let debugAnimationIndex = -1;
let isRunLocked = true;
let oneShotToken = 0;
let comboCelebrateMark = 1;
let lastJumpDustAt = 0;

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id) as T | null;
  if (!element) throw new Error(`Missing element #${id}`);
  return element;
}

const scoreValue = getElement<HTMLElement>("score-value");
const bestValue = getElement<HTMLElement>("best-value");
const calorieValue = getElement<HTMLElement>("calorie-value");
const calorieLimit = getElement<HTMLElement>("calorie-limit");
const calorieFill = getElement<HTMLDivElement>("calorie-fill");
const weightValue = getElement<HTMLElement>("weight-value");
const speedValue = getElement<HTMLElement>("speed-value");
const powerValue = getElement<HTMLElement>("power-value");
const challengeValue = getElement<HTMLElement>("challenge-value");
const energyValue = getElement<HTMLElement>("energy-value");
const energyFill = getElement<HTMLDivElement>("energy-fill");
const comboValue = getElement<HTMLElement>("combo-value");
const assetStatus = getElement<HTMLElement>("asset-status");
const animationStatus = getElement<HTMLElement>("animation-status");
const modelStatus = getElement<HTMLElement>("model-status");
const startScreen = getElement<HTMLElement>("start-screen");
const pauseScreen = getElement<HTMLElement>("pause-screen");
const gameOverPanel = getElement<HTMLElement>("game-over");
const finalScore = getElement<HTMLElement>("final-score");
const finalBest = getElement<HTMLElement>("final-best");
const finalReason = getElement<HTMLElement>("final-reason");
const startButton = getElement<HTMLButtonElement>("start-button");
const pauseButton = getElement<HTMLButtonElement>("pause-button");
const resumeButton = getElement<HTMLButtonElement>("resume-button");
const pauseRestartButton = getElement<HTMLButtonElement>("pause-restart-button");
const restartButton = getElement<HTMLButtonElement>("restart-button");
const leftButton = getElement<HTMLButtonElement>("left-button");
const rightButton = getElement<HTMLButtonElement>("right-button");
const jumpButton = getElement<HTMLButtonElement>("jump-button");
const floatLayer = getElement<HTMLDivElement>("float-layer");
const screenFx = getElement<HTMLDivElement>("screen-fx");

// v6.5.2: bind the start button very early, before heavy scene setup finishes.
// If the user taps شروع while assets are still initializing, we remember it and start as soon as gameplay is ready.
let earlyStartRequested = false;
function markEarlyStartRequest(event?: Event): void {
  event?.preventDefault();
  event?.stopPropagation();
  earlyStartRequested = true;
  startButton.textContent = "در حال آماده‌سازی...";
  startButton.classList.add("loading");
}
["pointerdown", "touchstart", "mousedown", "click"].forEach((eventName) => {
  startButton.addEventListener(eventName, markEarlyStartRequest, { passive: false } as AddEventListenerOptions);
});
startScreen.addEventListener("pointerdown", (event) => {
  const target = event.target as Element | null;
  if (target?.closest?.("#start-button, .main-action")) markEarlyStartRequest(event);
}, { passive: false, capture: true });

calorieLimit.textContent = String(CALORIE_LIMIT);
assetStatus.textContent = telegramApp ? "تلگرام: فعال" : "تلگرام: مرورگر معمولی";
bestValue.textContent = String(Math.floor(bestScore));

function updateModelStatus(): void {
  const degree = Math.round((modelRotationY * 180) / Math.PI);
  modelStatus.textContent = `مدل: چرخش ${degree}° | مقیاس ${modelScale.toFixed(2)}x | سرعت دویدن ${runAnimationSpeed.toFixed(2)}x`;
}


function addBox(parent: TransformNode, name: string, options: { width: number; height: number; depth: number }, position: Vector3, material: StandardMaterial): Mesh {
  const mesh = MeshBuilder.CreateBox(name, options, scene);
  mesh.position = position;
  mesh.material = material;
  mesh.parent = parent;
  return mesh;
}


function addHorizonBlock(parent: TransformNode, x: number, z: number, width: number, height: number): void {
  const building = MeshBuilder.CreateBox("horizon-building", { width, height, depth: 0.58 }, scene);
  building.position.set(x, height / 2 - 0.1, z);
  building.material = matHorizon;
  building.parent = parent;

  const roof = MeshBuilder.CreateBox("horizon-building-roof", { width: width * 1.08, height: 0.08, depth: 0.66 }, scene);
  roof.position.set(x, height - 0.05, z);
  roof.material = matSidewalkAlt;
  roof.parent = parent;

  const windowRows = Math.max(1, Math.floor(height / 0.55));
  const windowCols = Math.max(1, Math.floor(width / 0.32));
  for (let row = 0; row < windowRows; row += 1) {
    for (let col = 0; col < windowCols; col += 1) {
      const wx = x - width * 0.32 + (col / Math.max(1, windowCols - 1)) * width * 0.64;
      const wy = 0.32 + row * 0.45;
      if (wy > height - 0.22) continue;
      const win = MeshBuilder.CreateBox("horizon-building-window", { width: 0.11, height: 0.16, depth: 0.025 }, scene);
      win.position.set(wx, wy, z - 0.31);
      win.material = matCloudSoft;
      win.parent = parent;
    }
  }
}

function addTree(parent: TransformNode, x: number, z: number, scale = 1): void {
  const trunk = MeshBuilder.CreateCylinder("tree-trunk", { height: 1.05 * scale, diameter: 0.16 * scale, tessellation: 10 }, scene);
  trunk.position.set(x, 0.52 * scale, z);
  trunk.material = matTreeTrunk;
  trunk.parent = parent;

  const top = MeshBuilder.CreateSphere("tree-top", { diameter: 0.86 * scale, segments: 10 }, scene);
  top.position.set(x, 1.18 * scale, z);
  top.scaling.set(1, 1.12, 1);
  top.material = matTreeTop;
  top.parent = parent;

  const top2 = MeshBuilder.CreateSphere("tree-top-small", { diameter: 0.56 * scale, segments: 8 }, scene);
  top2.position.set(x + 0.18 * scale, 1.38 * scale, z - 0.08 * scale);
  top2.material = matTreeTop;
  top2.parent = parent;
}

function addStreetLamp(parent: TransformNode, x: number, z: number): void {
  const pole = MeshBuilder.CreateCylinder("street-lamp-pole", { height: 1.65, diameter: 0.06, tessellation: 8 }, scene);
  pole.position.set(x, 0.82, z);
  pole.material = matLampPole;
  pole.parent = parent;

  const arm = MeshBuilder.CreateBox("street-lamp-arm", { width: 0.44, height: 0.05, depth: 0.05 }, scene);
  arm.position.set(x + (x < 0 ? 0.18 : -0.18), 1.58, z);
  arm.material = matLampPole;
  arm.parent = parent;

  const bulb = MeshBuilder.CreateSphere("street-lamp-bulb", { diameter: 0.18, segments: 8 }, scene);
  bulb.position.set(x + (x < 0 ? 0.4 : -0.4), 1.52, z);
  bulb.material = matLampGlow;
  bulb.parent = parent;
}

function addSideBanner(parent: TransformNode, x: number, z: number, material: StandardMaterial): void {
  const poleA = MeshBuilder.CreateCylinder("banner-pole-a", { height: 1.15, diameter: 0.05, tessellation: 8 }, scene);
  poleA.position.set(x, 0.57, z - 0.32);
  poleA.material = matLampPole;
  poleA.parent = parent;

  const poleB = MeshBuilder.CreateCylinder("banner-pole-b", { height: 1.15, diameter: 0.05, tessellation: 8 }, scene);
  poleB.position.set(x, 0.57, z + 0.32);
  poleB.material = matLampPole;
  poleB.parent = parent;

  const board = MeshBuilder.CreateBox("side-banner", { width: 0.08, height: 0.58, depth: 0.78 }, scene);
  board.position.set(x, 0.88, z);
  board.material = material;
  board.parent = parent;
}


function addCloudGroup(x: number, y: number, z: number, scale = 1): void {
  const cloud = new TransformNode("premium-cloud-group", scene);
  cloud.position.set(x, y, z);
  const parts = [
    { x: -0.58, y: 0, z: 0, d: 1.05, sy: 0.55, mat: matCloudSoft },
    { x: 0, y: 0.08, z: 0.04, d: 1.35, sy: 0.62, mat: matCloud },
    { x: 0.72, y: -0.01, z: 0, d: 0.95, sy: 0.52, mat: matCloud },
    { x: 0.22, y: 0.34, z: -0.05, d: 0.78, sy: 0.58, mat: matCloud }
  ];
  parts.forEach((part, index) => {
    const puff = MeshBuilder.CreateSphere(`cloud-puff-${index}`, { diameter: part.d * scale, segments: 12 }, scene);
    puff.position.set(part.x * scale, part.y * scale, part.z * scale);
    puff.scaling.y = part.sy;
    puff.material = part.mat;
    puff.parent = cloud;
    puff.isPickable = false;
  });
}

function createPremiumSkyDetails(): void {
  const sun = MeshBuilder.CreateSphere("premium-sun", { diameter: 4.4, segments: 24 }, scene);
  sun.position.set(-11, 17, 34);
  sun.material = matSun;
  sun.isPickable = false;

  const halo = MeshBuilder.CreateSphere("premium-sun-halo", { diameter: 7.2, segments: 24 }, scene);
  halo.position.copyFrom(sun.position);
  halo.material = matSunHalo;
  halo.isPickable = false;

  addCloudGroup(-9, 11.8, 20, 1.6);
  addCloudGroup(8.5, 13.2, 26, 1.3);
  addCloudGroup(-5.5, 9.9, 46, 1.25);
  addCloudGroup(10.5, 10.8, 54, 1.45);
}

function addFlowerPatch(parent: TransformNode, x: number, z: number): void {
  const colors = [matFlowerPink, matFlowerYellow, matFlowerPurple];
  for (let i = 0; i < 7; i++) {
    const flower = MeshBuilder.CreateSphere(`flower-${i}`, { diameter: 0.11, segments: 6 }, scene);
    flower.position.set(x + (i % 3) * 0.16 - 0.14, 0.02, z + Math.floor(i / 3) * 0.18 - 0.14);
    flower.material = colors[i % colors.length];
    flower.parent = parent;
  }
}

function addBush(parent: TransformNode, x: number, z: number, scale = 1): void {
  [-0.18, 0.1, 0.32].forEach((offset, index) => {
    const bush = MeshBuilder.CreateSphere(`premium-bush-${index}`, { diameter: (0.42 + index * 0.04) * scale, segments: 8 }, scene);
    bush.position.set(x + offset * scale, 0.18 * scale, z + (index % 2) * 0.1 * scale);
    bush.scaling.y = 0.64;
    bush.material = matBush;
    bush.parent = parent;
  });
}

function addBench(parent: TransformNode, x: number, z: number, facingLeft: boolean): void {
  const dir = facingLeft ? -1 : 1;
  const seat = MeshBuilder.CreateBox("premium-bench-seat", { width: 0.92, height: 0.12, depth: 0.36 }, scene);
  seat.position.set(x, 0.22, z);
  seat.rotation.y = Math.PI / 2;
  seat.material = matBenchWood;
  seat.parent = parent;

  const back = MeshBuilder.CreateBox("premium-bench-back", { width: 0.92, height: 0.12, depth: 0.34 }, scene);
  back.position.set(x + dir * 0.16, 0.46, z);
  back.rotation.y = Math.PI / 2;
  back.rotation.z = dir * -0.12;
  back.material = matBenchWood;
  back.parent = parent;

  [-0.3, 0.3].forEach((dz) => {
    const leg = MeshBuilder.CreateBox("premium-bench-leg", { width: 0.06, height: 0.26, depth: 0.06 }, scene);
    leg.position.set(x - dir * 0.04, 0.08, z + dz);
    leg.material = matBenchMetal;
    leg.parent = parent;
  });
}

function addJuiceKiosk(parent: TransformNode, x: number, z: number): void {
  const root = new TransformNode("juice-kiosk-root", scene);
  root.position.set(x, 0, z);
  root.parent = parent;

  const body = MeshBuilder.CreateBox("juice-kiosk-body", { width: 0.9, height: 0.72, depth: 0.74 }, scene);
  body.position.y = 0.36;
  body.material = matKiosk;
  body.parent = root;

  const roof = MeshBuilder.CreateBox("juice-kiosk-roof", { width: 1.12, height: 0.16, depth: 0.94 }, scene);
  roof.position.y = 0.82;
  roof.material = matKioskRoof;
  roof.parent = root;

  const sign = MeshBuilder.CreateBox("juice-kiosk-sign", { width: 0.7, height: 0.2, depth: 0.08 }, scene);
  sign.position.set(0, 1.03, -0.42);
  sign.material = matKioskSign;
  sign.parent = root;

  const cup = MeshBuilder.CreateCylinder("juice-cup", { height: 0.26, diameterTop: 0.14, diameterBottom: 0.1, tessellation: 10 }, scene);
  cup.position.set(-0.22, 0.86, -0.26);
  cup.material = matBottle;
  cup.parent = root;
}

function addHealthArch(parent: TransformNode, z: number): void {
  const left = MeshBuilder.CreateBox("health-arch-left", { width: 0.14, height: 1.8, depth: 0.16 }, scene);
  left.position.set(-2.92, 0.85, z);
  left.material = matArch;
  left.parent = parent;

  const right = MeshBuilder.CreateBox("health-arch-right", { width: 0.14, height: 1.8, depth: 0.16 }, scene);
  right.position.set(2.92, 0.85, z);
  right.material = matArch;
  right.parent = parent;

  const top = MeshBuilder.CreateBox("health-arch-top", { width: 5.98, height: 0.2, depth: 0.18 }, scene);
  top.position.set(0, 1.7, z);
  top.material = matArch;
  top.parent = parent;

  const glow = MeshBuilder.CreateBox("health-arch-glow", { width: 2.2, height: 0.08, depth: 0.2 }, scene);
  glow.position.set(0, 1.84, z - 0.01);
  glow.material = matKioskSign;
  glow.parent = parent;
}

function addPremiumParkDecor(parent: TransformNode, index: number): void {
  for (let z = -12; z <= 12; z += 6) {
    const leftTile = MeshBuilder.CreateBox(`sidewalk-left-${index}-${z}`, { width: 0.82, height: 0.045, depth: 2.4 }, scene);
    leftTile.position.set(-3.18, -0.025, z);
    leftTile.material = (z / 6) % 2 === 0 ? matSidewalk : matSidewalkAlt;
    leftTile.parent = parent;

    const rightTile = MeshBuilder.CreateBox(`sidewalk-right-${index}-${z}`, { width: 0.82, height: 0.045, depth: 2.4 }, scene);
    rightTile.position.set(3.18, -0.025, z + 0.45);
    rightTile.material = (z / 6) % 2 === 0 ? matSidewalkAlt : matSidewalk;
    rightTile.parent = parent;
  }

  addBush(parent, -3.9, -10.4, 0.95);
  addBush(parent, 3.78, 9.4, 0.8);
  addFlowerPatch(parent, -4.38, -4.4);
  addFlowerPatch(parent, 4.3, 4.8);

  if (index % 3 === 0) addBench(parent, -3.35, 7.5, false);
  if (index % 3 === 1) addBench(parent, 3.35, -7.2, true);
  if (index % 4 === 1) addJuiceKiosk(parent, -4.35, 1.8);
  if (index % 4 === 3) addJuiceKiosk(parent, 4.35, -2.2);
  if (index % 5 === 2) addHealthArch(parent, -9.5);

  const warmth = MeshBuilder.CreateBox(`road-warmth-${index}`, { width: 4.72, height: 0.012, depth: ROAD_SEGMENT_LENGTH + 0.65 }, scene);
  warmth.position.set(0, 0.034, 0);
  warmth.material = matTrackWarm;
  warmth.parent = parent;
}

createPremiumSkyDetails();

function addRouteSign(parent: TransformNode, x: number, z: number, mood: "healthy" | "tempt"): void {
  const pole = MeshBuilder.CreateBox(`v55-route-sign-pole-${mood}`, { width: 0.08, height: 0.92, depth: 0.08 }, scene);
  pole.position.set(x, 0.44, z);
  pole.material = matLampPole;
  pole.parent = parent;

  const plate = MeshBuilder.CreateBox(`v55-route-sign-plate-${mood}`, { width: 0.72, height: 0.32, depth: 0.08 }, scene);
  plate.position.set(x, 0.98, z);
  plate.rotation.y = x < 0 ? 0.22 : -0.22;
  plate.material = mood === "healthy" ? matSignHealthy : matSignDanger;
  plate.parent = parent;

  const icon = MeshBuilder.CreateSphere(`v55-route-sign-icon-${mood}`, { diameter: 0.18, segments: 8 }, scene);
  icon.position.set(x, 1.0, z - 0.055);
  icon.material = mood === "healthy" ? matEffectGood : matEffectBad;
  icon.parent = parent;
}

function addPremiumHills(parent: TransformNode, index: number): void {
  if (index < ROAD_SEGMENT_COUNT - 3) return;
  [-8.2, -6.5, 6.5, 8.1].forEach((x, hillIndex) => {
    const hill = MeshBuilder.CreateSphere(`v55-soft-hill-${index}-${hillIndex}`, { diameter: 3.6 + hillIndex * 0.25, segments: 12 }, scene);
    hill.position.set(x, -0.18, 15.5 + (hillIndex % 2) * 1.6);
    hill.scaling.set(1.75, 0.32, 0.78);
    hill.material = matBackdropHill;
    hill.parent = parent;
  });
}

function addTrackDecals(parent: TransformNode, index: number): void {
  for (let z = -10; z <= 10; z += 10) {
    const arrow = MeshBuilder.CreateBox(`v55-track-arrow-${index}-${z}`, { width: 0.52, height: 0.028, depth: 0.12 }, scene);
    arrow.position.set(0, 0.065, z);
    arrow.material = matTrackWarmLine;
    arrow.parent = parent;

    [-0.17, 0.17].forEach((x, sideIndex) => {
      const head = MeshBuilder.CreateBox(`v55-track-arrow-head-${index}-${z}-${sideIndex}`, { width: 0.25, height: 0.028, depth: 0.1 }, scene);
      head.position.set(x, 0.066, z + 0.18);
      head.rotation.y = sideIndex === 0 ? -0.55 : 0.55;
      head.material = matTrackWarmLine;
      head.parent = parent;
    });
  }
}

function createRoad(): TransformNode[] {
  return Array.from({ length: ROAD_SEGMENT_COUNT }, (_, index) => {
    const segment = new TransformNode(`road-segment-${index}`, scene);
    segment.position.z = index * ROAD_SEGMENT_LENGTH;

    if (DEBUG_SAFE_MODE) {
      const road = MeshBuilder.CreateBox(`safe-road-${index}`, { width: 4.6, height: 0.14, depth: ROAD_SEGMENT_LENGTH + 1.0 }, scene);
      road.position.y = -0.08;
      road.material = roadMaterial;
      road.parent = segment;
      addBox(segment, `safe-center-${index}`, { width: 0.07, height: 0.04, depth: ROAD_SEGMENT_LENGTH + 0.6 }, new Vector3(0, 0.05, 0), matTrackWarmLine);
      [-0.72, 0.72].forEach((x, lineIndex) => {
        for (let dash = -10; dash <= 10; dash += 3.6) {
          const line = MeshBuilder.CreateBox(`safe-dash-${index}-${lineIndex}-${dash}`, { width: 0.05, height: 0.045, depth: 1.15 }, scene);
          line.position.set(x, 0.07, dash);
          line.material = laneMaterial;
          line.parent = segment;
        }
      });
      addBox(segment, `safe-grass-left-${index}`, { width: 2.2, height: 0.06, depth: ROAD_SEGMENT_LENGTH + 1.0 }, new Vector3(-3.45, -0.13, 0), matGrass);
      addBox(segment, `safe-grass-right-${index}`, { width: 2.2, height: 0.06, depth: ROAD_SEGMENT_LENGTH + 1.0 }, new Vector3(3.45, -0.13, 0), matGrass);
      return segment;
    }

    // A single overlapped runner-track slab per segment. The extra depth removes
    // visible asphalt gaps while the decorative layers make the road feel designed,
    // not like separate prototype tiles.
    const road = MeshBuilder.CreateBox(
      `v55-running-track-${index}`,
      { width: 4.82, height: 0.16, depth: ROAD_SEGMENT_LENGTH + 1.45 },
      scene
    );
    road.position.y = -0.1;
    road.material = roadMaterial;
    road.parent = segment;

    // Real Downtown kit road on top of the gameplay slab. This is visual only;
    // invisible collision lanes keep the runner precise.
    addCityAssetInstance(segment, "street2Lane", 0, 0, 1.08, 0);

    const sheen = MeshBuilder.CreateBox(`v55-road-sheen-${index}`, { width: 4.42, height: 0.016, depth: ROAD_SEGMENT_LENGTH + 1.1 }, scene);
    sheen.position.set(0, 0.035, 0.02);
    sheen.material = matRoadSheen;
    sheen.parent = segment;

    addBox(segment, `v55-track-side-left-${index}`, { width: 0.18, height: 0.035, depth: ROAD_SEGMENT_LENGTH + 1.1 }, new Vector3(-1.72, 0.055, 0), matTrackSide);
    addBox(segment, `v55-track-side-right-${index}`, { width: 0.18, height: 0.035, depth: ROAD_SEGMENT_LENGTH + 1.1 }, new Vector3(1.72, 0.055, 0), matTrackSide);
    addBox(segment, `v55-track-center-glow-${index}`, { width: 0.08, height: 0.036, depth: ROAD_SEGMENT_LENGTH + 1.1 }, new Vector3(0, 0.056, 0), matTrackWarmLine);

    addBox(segment, `v55-road-edge-left-${index}`, { width: 0.16, height: 0.12, depth: ROAD_SEGMENT_LENGTH + 1.45 }, new Vector3(-2.52, -0.005, 0), matRoadEdge);
    addBox(segment, `v55-road-edge-right-${index}`, { width: 0.16, height: 0.12, depth: ROAD_SEGMENT_LENGTH + 1.45 }, new Vector3(2.52, -0.005, 0), matRoadEdge);
    addBox(segment, `v55-curb-left-${index}`, { width: 0.18, height: 0.16, depth: ROAD_SEGMENT_LENGTH + 1.45 }, new Vector3(-2.75, -0.02, 0), matCurb);
    addBox(segment, `v55-curb-right-${index}`, { width: 0.18, height: 0.16, depth: ROAD_SEGMENT_LENGTH + 1.45 }, new Vector3(2.75, -0.02, 0), matCurb);
    addBox(segment, `v55-park-path-left-${index}`, { width: 0.7, height: 0.055, depth: ROAD_SEGMENT_LENGTH + 1.45 }, new Vector3(-3.22, -0.045, 0), matParkPath);
    addBox(segment, `v55-park-path-right-${index}`, { width: 0.7, height: 0.055, depth: ROAD_SEGMENT_LENGTH + 1.45 }, new Vector3(3.22, -0.045, 0), matParkPath);
    addBox(segment, `v55-grass-left-${index}`, { width: 3.55, height: 0.09, depth: ROAD_SEGMENT_LENGTH + 1.45 }, new Vector3(-4.48, -0.14, 0), matGrass);
    addBox(segment, `v55-grass-right-${index}`, { width: 3.55, height: 0.09, depth: ROAD_SEGMENT_LENGTH + 1.45 }, new Vector3(4.48, -0.14, 0), matGrass);

    [-0.69, 0.69].forEach((x, lineIndex) => {
      for (let dash = -12.5; dash <= 12.5; dash += 3.55) {
        const line = MeshBuilder.CreateBox(
          `v55-lane-dash-${index}-${lineIndex}-${dash}`,
          { width: 0.048, height: 0.046, depth: 1.28 },
          scene
        );
        line.position.set(x, 0.075, dash);
        line.material = laneMaterial;
        line.parent = segment;
      }
    });

    addTrackDecals(segment, index);

    // Premium side composition: fewer random objects, more deliberate clusters.
    addBush(segment, -3.85, -10.0, 0.82);
    addBush(segment, 3.85, 9.0, 0.78);
    addFlowerPatch(segment, -4.4, -4.8);
    addFlowerPatch(segment, 4.4, 4.6);

    if (index % 2 === 0) {
      addTree(segment, -4.1, -7.6, 0.92);
      addTree(segment, 4.18, 6.6, 0.78);
      addStreetLamp(segment, -3.05, 1.8);
      addRouteSign(segment, 3.35, -5.0, "healthy");
    } else {
      addTree(segment, 4.1, -6.2, 0.88);
      addTree(segment, -4.16, 7.2, 0.72);
      addStreetLamp(segment, 3.05, 4.8);
      addRouteSign(segment, -3.35, -3.8, "tempt");
    }

    if (index % 3 === 0) addBench(segment, -3.65, 7.0, false);
    if (index % 3 === 1) addBench(segment, 3.65, -7.0, true);
    if (index % 4 === 1) addJuiceKiosk(segment, -4.55, 1.3);
    if (index % 4 === 3) addJuiceKiosk(segment, 4.55, -2.0);
    if (index % 5 === 2) addHealthArch(segment, -8.8);

    if (index >= ROAD_SEGMENT_COUNT - 2) {
      addHorizonBlock(segment, -5.8, 11.5, 1.1, 1.9);
      addHorizonBlock(segment, -4.5, 12.1, 0.9, 2.7);
      addHorizonBlock(segment, 4.6, 12.0, 1.0, 2.2);
      addHorizonBlock(segment, 5.9, 11.4, 1.2, 1.6);
    }

    addPremiumHills(segment, index);
    addCityDecorAssets(segment, index);

    return segment;
  });
}

function createFallbackPlayer(parent: TransformNode): TransformNode {
  const fallbackRoot = new TransformNode("fallback-player", scene);
  fallbackRoot.parent = parent;

  const body = MeshBuilder.CreateCylinder("fallback-body", { height: 1.55, diameterTop: 0.72, diameterBottom: 0.9 }, scene);
  body.position.y = 1.03;
  body.material = playerBodyMaterial;
  body.parent = fallbackRoot;

  const belly = MeshBuilder.CreateSphere("fallback-belly", { diameter: 0.92 }, scene);
  belly.position.y = 0.82;
  belly.scaling.set(1.08, 0.88, 0.82);
  belly.material = playerBodyMaterial;
  belly.parent = fallbackRoot;

  const head = MeshBuilder.CreateSphere("fallback-head", { diameter: 0.64 }, scene);
  head.position.y = 1.96;
  head.material = playerHeadMaterial;
  head.parent = fallbackRoot;

  [-0.34, 0.34].forEach((x, index) => {
    const foot = MeshBuilder.CreateBox(`fallback-foot-${index}`, { width: 0.36, height: 0.18, depth: 0.72 }, scene);
    foot.position.set(x, 0.1, -0.05);
    foot.material = shoeMaterial;
    foot.parent = fallbackRoot;
  });

  return fallbackRoot;
}

function createPlayer(): PlayerRig {
  const root = new TransformNode("player-root", scene);
  root.position.set(0, 0, PLAYER_Z);

  const visualRoot = new TransformNode("player-visual-root", scene);
  visualRoot.parent = root;

  const fallbackRoot = createFallbackPlayer(visualRoot);

  return {
    root,
    visualRoot,
    fallbackRoot,
    loadedRoot: null,
    animationGroups: [],
    runAnimation: null,
    walkAnimation: null,
    idleAnimation: null,
    eatAnimation: null,
    tiredAnimation: null,
    jumpAnimation: null,
    deathAnimation: null,
    loadedMeshes: []
  };
}

function findAnimation(groups: AnimationGroup[], keywords: string[]): AnimationGroup | null {
  const lowerKeywords = keywords.map((keyword) => keyword.toLowerCase());
  return groups.find((group) => lowerKeywords.some((keyword) => group.name.toLowerCase().includes(keyword))) ?? null;
}

function animationNames(groups: AnimationGroup[]): string {
  return groups.map((group) => group.name).join(", ");
}

async function modelExists(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: "HEAD", cache: "no-store" });
    return response.ok;
  } catch {
    return false;
  }
}

function stopAllAnimations(rig: PlayerRig): void {
  rig.animationGroups.forEach((group) => group.stop());
}

function resetAllAnimationGroups(rig: PlayerRig): void {
  stopAllAnimations(rig);
  rig.animationGroups.forEach((group) => {
    group.reset();
  });
}

function resetVisualPose(rig: PlayerRig): void {
  oneShotToken++;
  isRunLocked = true;
  rig.root.rotation.set(0, 0, 0);
  rig.root.position.y = 0;
  rig.visualRoot.position.set(0, 0, 0);
  rig.visualRoot.rotation.set(0, 0, 0);
  if (rig.loadedRoot) {
    rig.loadedRoot.rotation.x = 0;
    rig.loadedRoot.rotation.y = modelRotationY;
    rig.loadedRoot.rotation.z = 0;
    rig.loadedRoot.position.set(0, 0, 0);
  }
  resetAllAnimationGroups(rig);
}

function isRunLikeAnimation(group: AnimationGroup | null, rig: PlayerRig): boolean {
  if (!group) return false;
  return group === rig.runAnimation || /run|running|jog|sprint|walk/i.test(group.name);
}

function startAnimationGroup(rig: PlayerRig, group: AnimationGroup, loop: boolean, speedRatio = 1): void {
  resetAllAnimationGroups(rig);
  group.enableBlending = true;
  group.blendingSpeed = 0.08;
  group.speedRatio = speedRatio;
  group.reset();
  group.start(loop);
}

function fatigueLevel(): number {
  const energyFatigue = clamp((34 - energy) / 34, 0, 1);
  const heavyFatigue = clamp((calories - IDEAL_MAX) / (CALORIE_LIMIT - IDEAL_MAX), 0, 1) * 0.75;
  const hungerFatigue = clamp((IDEAL_MIN - calories) / IDEAL_MIN, 0, 1) * 0.65;
  return clamp(Math.max(energyFatigue, heavyFatigue, hungerFatigue), 0, 1);
}

function effectiveRunAnimationSpeed(): number {
  const speedRatioFromGame = speed / BASE_SPEED;
  const fatigueMultiplier = 1 - fatigueLevel() * 0.22;
  return clamp(runAnimationSpeed * speedRatioFromGame * fatigueMultiplier, 0.92, 3.85);
}

function startRunAnimation(rig: PlayerRig): void {
  const run = rig.runAnimation ?? rig.walkAnimation ?? rig.idleAnimation;
  if (!run) return;
  isRunLocked = true;
  const effectiveSpeed = effectiveRunAnimationSpeed();
  startAnimationGroup(rig, run, true, effectiveSpeed);
  animationStatus.textContent = `انیمیشن: ${run.name} | دویدن ${effectiveSpeed.toFixed(2)}x`;
}

function applyRunAnimationSpeed(rig: PlayerRig): void {
  runAnimationSpeed = clamp(runAnimationSpeed, 0.7, 3.2);
  window.localStorage.setItem(RUN_ANIMATION_SPEED_KEY, String(runAnimationSpeed));

  const run = rig.runAnimation ?? rig.walkAnimation ?? rig.idleAnimation;
  const effectiveSpeed = effectiveRunAnimationSpeed();
  if (run) run.speedRatio = effectiveSpeed;
  if (isRunLocked && run && !run.isPlaying) startRunAnimation(rig);
  updateModelStatus();
  animationStatus.textContent = run
    ? `انیمیشن: ${run.name} | دویدن ${effectiveSpeed.toFixed(2)}x`
    : `انیمیشن: سرعت دویدن ${effectiveSpeed.toFixed(2)}x`;
}

function adjustRunAnimationSpeed(rig: PlayerRig, amount: number): void {
  runAnimationSpeed += amount;
  applyRunAnimationSpeed(rig);
}

function resetRunAnimationSpeed(rig: PlayerRig): void {
  runAnimationSpeed = 2.65;
  applyRunAnimationSpeed(rig);
}

function applyModelTransform(rig: PlayerRig): void {
  if (!rig.loadedRoot) return;
  rig.loadedRoot.rotation.x = 0;
  rig.loadedRoot.rotation.y = modelRotationY;
  rig.loadedRoot.rotation.z = 0;
  rig.loadedRoot.scaling.setAll(modelScale);
  window.localStorage.setItem(MODEL_ROTATION_KEY, String(modelRotationY));
  window.localStorage.setItem(MODEL_SCALE_KEY, String(modelScale));
  updateModelStatus();
}

async function loadPlayerModel(rig: PlayerRig): Promise<void> {
  if (DEBUG_SAFE_MODE) {
    bootLog("safe mode: skipping player.glb import");
    assetStatus.textContent = "مدل: Safe Mode / کاراکتر ساده";
    animationStatus.textContent = "انیمیشن: شبیه‌سازی امن";
    return;
  }
  assetStatus.textContent = "مدل: جستجو برای player.glb";
  updateModelStatus();

  if (!(await modelExists(MODEL_URL))) {
    assetStatus.textContent = "مدل: کاراکتر ساده داخلی";
    animationStatus.textContent = "انیمیشن: شبیه سازی دویدن";
    return;
  }

  try {
    const result = await SceneLoader.ImportMeshAsync("", "/models/", "player.glb", scene);
    const modelRoot = new TransformNode("loaded-player-model", scene);
    modelRoot.parent = rig.visualRoot;

    result.meshes.forEach((mesh) => {
      if (!mesh.parent) mesh.parent = modelRoot;
    });

    rig.fallbackRoot.setEnabled(false);
    rig.loadedRoot = modelRoot;
    rig.loadedMeshes = result.meshes;
    rig.animationGroups = result.animationGroups;
    rig.walkAnimation = findAnimation(result.animationGroups, ["walk"]);
    rig.runAnimation =
      findAnimation(result.animationGroups, ["run", "running", "jog", "sprint"]) ?? rig.walkAnimation ?? result.animationGroups[0] ?? null;
    rig.idleAnimation = findAnimation(result.animationGroups, ["idle", "stand", "breath"]);
    rig.eatAnimation = findAnimation(result.animationGroups, ["pickup", "pick", "grab", "eat", "bite", "punch", "attack"]);
    rig.tiredAnimation = findAnimation(result.animationGroups, ["recievehit", "receivehit", "recieve", "receive", "hurt", "hit", "damage", "tired", "fall"]);
    rig.jumpAnimation = findAnimation(result.animationGroups, ["jump", "leap"]);
    rig.deathAnimation = findAnimation(result.animationGroups, ["death", "die", "dead", "faint", "collapse", "fall", "ko", "knock"]);

    result.animationGroups.forEach((group) => {
      group.stop();
      group.enableBlending = true;
      group.blendingSpeed = 0.08;
      if (isRunLikeAnimation(group, rig)) group.speedRatio = effectiveRunAnimationSpeed();
    });

    applyModelTransform(rig);

    if (rig.runAnimation) {
      if (hasStarted) forceRunAnimation(rig);
      else playStartPreviewAnimation(rig);
      debugAnimationIndex = Math.max(0, result.animationGroups.indexOf(rig.runAnimation));
      animationStatus.textContent = hasStarted
        ? `انیمیشن: ${rig.runAnimation.name} | دویدن ${effectiveRunAnimationSpeed().toFixed(2)}x (${result.animationGroups.length} گروه)`
        : `انیمیشن: ${rig.walkAnimation?.name ?? rig.idleAnimation?.name ?? rig.runAnimation.name} | پیش نمایش شروع`;
    } else if (result.animationGroups.length === 0) {
      animationStatus.textContent = "انیمیشن: GLB هیچ animation group ندارد";
    } else {
      animationStatus.textContent = "انیمیشن: پیدا نشد";
    }

    assetStatus.textContent = `مدل: player.glb (${rig.loadedMeshes.length} mesh)`;
    if (result.animationGroups.length > 0) {
      console.info("Loaded GLB animation groups:", animationNames(result.animationGroups));
    }
  } catch (error) {
    console.error(error);
    assetStatus.textContent = "مدل: خطا در بارگذاری GLB";
    animationStatus.textContent = "انیمیشن: شبیه سازی دویدن";
  }
}

function forceRunAnimation(rig: PlayerRig): void {
  const run = rig.runAnimation ?? rig.walkAnimation ?? rig.idleAnimation;
  if (!run) return;
  isRunLocked = true;
  startAnimationGroup(rig, run, true, effectiveRunAnimationSpeed());
  animationStatus.textContent = `انیمیشن: ${run.name} | دویدن ${effectiveRunAnimationSpeed().toFixed(2)}x`;
}

function playStartPreviewAnimation(rig: PlayerRig): void {
  const preview = rig.walkAnimation ?? rig.idleAnimation ?? rig.runAnimation;
  if (!preview) return;
  isRunLocked = false;
  startAnimationGroup(rig, preview, true, preview === rig.runAnimation ? 1.05 : 1.15);
  animationStatus.textContent = `انیمیشن: ${preview.name} | پیش نمایش شروع`;
}

function playIdleAnimation(rig: PlayerRig): void {
  const idle = rig.idleAnimation ?? rig.walkAnimation ?? rig.runAnimation;
  if (!idle) return;
  isRunLocked = false;
  startAnimationGroup(rig, idle, true, 1);
  animationStatus.textContent = `انیمیشن: ${idle.name} | توقف`;
}

function playRunAnimation(rig: PlayerRig): void {
  const run = rig.runAnimation ?? rig.walkAnimation ?? rig.idleAnimation;
  if (!run) return;
  if (run.isPlaying) {
    run.speedRatio = effectiveRunAnimationSpeed();
    isRunLocked = true;
    return;
  }
  startRunAnimation(rig);
}

function playShortOneShotAnimation(rig: PlayerRig, group: AnimationGroup | null, durationMs = 420): void {
  if (!group) {
    playRunAnimation(rig);
    return;
  }

  const run = rig.runAnimation ?? rig.walkAnimation ?? rig.idleAnimation;
  if (group === run) {
    playRunAnimation(rig);
    return;
  }

  const token = ++oneShotToken;
  isRunLocked = false;
  startAnimationGroup(rig, group, false, 1.55);

  window.setTimeout(() => {
    if (token !== oneShotToken || isGameOver) return;
    playRunAnimation(rig);
  }, durationMs);

  group.onAnimationGroupEndObservable.addOnce(() => {
    if (token !== oneShotToken || isGameOver) return;
    playRunAnimation(rig);
  });
}

function keepRunAlive(rig: PlayerRig): void {
  if (!isRunLocked || isGameOver) return;
  const run = rig.runAnimation ?? rig.walkAnimation ?? rig.idleAnimation;
  if (!run) return;
  run.speedRatio = effectiveRunAnimationSpeed();
  if (!run.isPlaying) startRunAnimation(rig);
}

function toggleModelFacing(rig: PlayerRig): void {
  modelRotationY = Math.abs(modelRotationY) < 0.01 ? Math.PI : 0;
  applyModelTransform(rig);
}

function adjustModelScale(rig: PlayerRig, amount: number): void {
  modelScale = clamp(modelScale + amount, 0.25, 3);
  applyModelTransform(rig);
}

function cycleDebugAnimation(rig: PlayerRig): void {
  if (rig.animationGroups.length === 0) {
    animationStatus.textContent = "انیمیشن: این GLB انیمیشن ندارد";
    return;
  }

  debugAnimationIndex = (debugAnimationIndex + 1) % rig.animationGroups.length;
  const group = rig.animationGroups[debugAnimationIndex];
  isRunLocked = false;
  startAnimationGroup(rig, group, true, isRunLikeAnimation(group, rig) ? effectiveRunAnimationSpeed() : 1.35);
  animationStatus.textContent = `تست انیمیشن: ${group.name} (${debugAnimationIndex + 1}/${rig.animationGroups.length})`;
}

function clearVisualMeshes(meshes: Mesh[]): void {
  for (let i = meshes.length - 1; i >= 0; i -= 1) {
    meshes[i].dispose();
  }
  meshes.length = 0;
}

function attachMesh(meshes: Mesh[], mesh: Mesh, parent: TransformNode): Mesh {
  mesh.parent = parent;
  meshes.push(mesh);
  return mesh;
}

function createSoftShadow(meshes: Mesh[], parent: TransformNode, width = 0.9, depth = 0.62): void {
  const shadow = attachMesh(meshes, MeshBuilder.CreateDisc("item-shadow", { radius: 0.5, tessellation: 28 }, scene), parent);
  shadow.rotation.x = Math.PI / 2;
  shadow.position.y = -0.03;
  shadow.scaling.set(width, depth, 1);
  shadow.material = matShadow;
}

function ensureFoodAssetLoaded(visual: FoodVisualName): Promise<void> {
  if (DEBUG_SAFE_MODE) {
    foodAssetFailed.add(visual);
    return Promise.resolve();
  }
  if (foodAssetTemplates.has(visual)) return Promise.resolve();
  if (foodAssetFailed.has(visual)) return Promise.resolve();

  const existing = foodAssetLoading.get(visual);
  if (existing) return existing;

  const config = foodAssetConfigs[visual];
  if (!config) return Promise.resolve();

  const promise = SceneLoader.ImportMeshAsync("", FOOD_ASSET_BASE_URL, config.file, scene)
    .then((result) => {
      const holder = new TransformNode(`food-template-${visual}`, scene);
      holder.setEnabled(false);

      const meshes = result.meshes.filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.getTotalVertices() > 0);
      meshes.forEach((mesh) => {
        mesh.parent = holder;
        mesh.setEnabled(false);
        mesh.isVisible = false;
        mesh.receiveShadows = false;
      });

      if (meshes.length === 0) throw new Error(`No renderable meshes in ${config.file}`);
      applyStylizedMaterialsToFoodMeshes(meshes, visual);
      foodAssetTemplates.set(visual, meshes);
    })
    .catch((error) => {
      foodAssetFailed.add(visual);
      console.warn(`[CalorieRunner] Food asset fallback for ${visual}:`, error);
    });

  foodAssetLoading.set(visual, promise);
  return promise;
}

function normalizeRealFoodAsset(holder: Mesh, clones: Mesh[], item: FoodItem, config: FoodAssetConfig): void {
  // Uploaded GLBs from the food pack are valid but extremely tiny. If we just
  // use a constant scale, many foods become invisible on mobile. This measures
  // the cloned hierarchy and fits it to a predictable world-space size.
  if (clones.length === 0) return;

  holder.computeWorldMatrix(true);
  clones.forEach((clone) => clone.computeWorldMatrix(true));

  const before = holder.getHierarchyBoundingVectors(true);
  const rawSize = before.max.subtract(before.min);
  const rawLargest = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.0001);
  const fitScale = config.targetSize / rawLargest;

  holder.scaling.setAll(fitScale);
  holder.computeWorldMatrix(true);
  clones.forEach((clone) => clone.computeWorldMatrix(true));

  const afterScale = holder.getHierarchyBoundingVectors(true);
  const desiredBottomY = item.root.position.y + 0.08;
  const parentScaleY = Math.max(item.visualRoot.scaling.y || 1, 0.001);
  holder.position.y += (desiredBottomY - afterScale.min.y) / parentScaleY + config.y;

  holder.computeWorldMatrix(true);
  clones.forEach((clone) => clone.computeWorldMatrix(true));
}

function applyRealFoodAssetVisual(item: FoodItem, data: FoodData, version: number): boolean {
  const config = foodAssetConfigs[data.visual];
  if (!config) return false;

  const templateMeshes = foodAssetTemplates.get(data.visual);
  if (!templateMeshes) {
    void ensureFoodAssetLoaded(data.visual).then(() => {
      if (item.visualVersion === version && item.data.visual === data.visual) {
        buildFoodVisual(item, item.data);
      }
    });
    return false;
  }

  createSoftShadow(item.visualMeshes, item.visualRoot, config.shadowWidth, config.shadowDepth);
  const holder = attachMesh(item.visualMeshes, MeshBuilder.CreateBox(`real-food-holder-${data.visual}`, { size: 0.01 }, scene), item.visualRoot);
  holder.isVisible = false;
  holder.position.y = 0;
  holder.rotation.set(config.rotX ?? 0, config.rotY ?? 0, config.rotZ ?? 0);
  holder.scaling.setAll(1);

  const clones: Mesh[] = [];
  templateMeshes.forEach((source, index) => {
    const clone = source.clone(`real-food-${data.visual}-${index}`, holder);
    if (clone && clone instanceof Mesh) {
      clone.parent = holder;
      clone.setEnabled(true);
      clone.isVisible = true;
      clone.receiveShadows = true;
      clone.alwaysSelectAsActiveMesh = true;
      applyStylizedMaterialToFoodMesh(clone, data.visual);
      clones.push(clone);
      item.visualMeshes.push(clone);
    }
  });

  normalizeRealFoodAsset(holder, clones, item, config);

  return clones.length > 0;
}

function buildApple(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 0.72, 0.48);
  const apple = attachMesh(meshes, MeshBuilder.CreateSphere("apple-body", { diameter: 0.72, segments: 18 }, scene), parent);
  apple.position.y = 0.38;
  apple.scaling.set(1.04, 0.94, 1);
  apple.material = matAppleRed;

  const leaf = attachMesh(meshes, MeshBuilder.CreateSphere("apple-leaf", { diameter: 0.22, segments: 10 }, scene), parent);
  leaf.position.set(0.16, 0.78, 0);
  leaf.scaling.set(1.35, 0.38, 0.7);
  leaf.rotation.z = 0.65;
  leaf.material = matLeaf;

  const stem = attachMesh(meshes, MeshBuilder.CreateCylinder("apple-stem", { height: 0.22, diameter: 0.06, tessellation: 8 }, scene), parent);
  stem.position.set(0.02, 0.8, 0);
  stem.rotation.z = 0.22;
  stem.material = matStem;
}

function buildSalad(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 0.86, 0.58);
  const bowl = attachMesh(meshes, MeshBuilder.CreateCylinder("salad-bowl", { height: 0.34, diameterTop: 0.92, diameterBottom: 0.66, tessellation: 24 }, scene), parent);
  bowl.position.y = 0.2;
  bowl.material = matBowl;

  for (let i = 0; i < 6; i += 1) {
    const leaf = attachMesh(meshes, MeshBuilder.CreateSphere(`salad-leaf-${i}`, { diameter: 0.24, segments: 8 }, scene), parent);
    const angle = (Math.PI * 2 * i) / 6;
    leaf.position.set(Math.cos(angle) * 0.25, 0.44 + (i % 2) * 0.04, Math.sin(angle) * 0.16);
    leaf.scaling.set(1.2, 0.45, 0.8);
    leaf.material = matSalad;
  }

  const tomato = attachMesh(meshes, MeshBuilder.CreateSphere("salad-tomato", { diameter: 0.18, segments: 8 }, scene), parent);
  tomato.position.set(-0.16, 0.5, 0.13);
  tomato.material = matTomato;
}

function buildWater(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 0.5, 0.42);
  const bottle = attachMesh(meshes, MeshBuilder.CreateCylinder("water-bottle", { height: 0.96, diameter: 0.34, tessellation: 18 }, scene), parent);
  bottle.position.y = 0.52;
  bottle.material = matBottle;

  const neck = attachMesh(meshes, MeshBuilder.CreateCylinder("water-neck", { height: 0.22, diameter: 0.18, tessellation: 12 }, scene), parent);
  neck.position.y = 1.1;
  neck.material = matBottle;

  const cap = attachMesh(meshes, MeshBuilder.CreateCylinder("water-cap", { height: 0.12, diameter: 0.22, tessellation: 12 }, scene), parent);
  cap.position.y = 1.27;
  cap.material = matBottleCap;
}

function buildBurger(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 1.04, 0.68);
  const bottom = attachMesh(meshes, MeshBuilder.CreateCylinder("burger-bottom", { height: 0.18, diameter: 0.88, tessellation: 24 }, scene), parent);
  bottom.position.y = 0.22;
  bottom.material = matBun;

  const meat = attachMesh(meshes, MeshBuilder.CreateCylinder("burger-meat", { height: 0.16, diameter: 0.92, tessellation: 24 }, scene), parent);
  meat.position.y = 0.39;
  meat.material = matMeat;

  const cheese = attachMesh(meshes, MeshBuilder.CreateBox("burger-cheese", { width: 0.84, height: 0.06, depth: 0.72 }, scene), parent);
  cheese.position.y = 0.51;
  cheese.rotation.y = 0.2;
  cheese.material = matCheese;

  const lettuce = attachMesh(meshes, MeshBuilder.CreateCylinder("burger-lettuce", { height: 0.08, diameter: 0.96, tessellation: 18 }, scene), parent);
  lettuce.position.y = 0.61;
  lettuce.scaling.y = 0.7;
  lettuce.material = matLettuce;

  const top = attachMesh(meshes, MeshBuilder.CreateSphere("burger-top", { diameter: 0.92, segments: 18 }, scene), parent);
  top.position.y = 0.79;
  top.scaling.set(1, 0.42, 1);
  top.material = matBun;
}

function buildFries(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 0.78, 0.54);
  const box = attachMesh(meshes, MeshBuilder.CreateBox("fries-box", { width: 0.58, height: 0.52, depth: 0.34 }, scene), parent);
  box.position.y = 0.32;
  box.material = matFriesBox;

  for (let i = 0; i < 6; i += 1) {
    const fry = attachMesh(meshes, MeshBuilder.CreateBox(`fry-${i}`, { width: 0.07, height: 0.58 + (i % 2) * 0.18, depth: 0.07 }, scene), parent);
    fry.position.set(-0.22 + i * 0.09, 0.72 + (i % 2) * 0.06, 0.02 - (i % 3) * 0.05);
    fry.rotation.z = -0.18 + i * 0.07;
    fry.material = matFries;
  }
}

function buildCake(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 0.88, 0.58);
  const cake = attachMesh(meshes, MeshBuilder.CreateBox("cake-body", { width: 0.82, height: 0.42, depth: 0.7 }, scene), parent);
  cake.position.y = 0.35;
  cake.material = matCake;

  const cream = attachMesh(meshes, MeshBuilder.CreateBox("cake-cream", { width: 0.86, height: 0.08, depth: 0.74 }, scene), parent);
  cream.position.y = 0.61;
  cream.material = matCream;

  const cherry = attachMesh(meshes, MeshBuilder.CreateSphere("cake-cherry", { diameter: 0.18, segments: 10 }, scene), parent);
  cherry.position.y = 0.72;
  cherry.material = matCherry;
}

function buildShoes(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 1.05, 0.62);
  [-0.24, 0.24].forEach((x, index) => {
    const yaw = x < 0 ? -0.2 : 0.2;

    const sole = attachMesh(meshes, MeshBuilder.CreateBox(`sneaker-sole-${index}`, { width: 0.46, height: 0.08, depth: 0.78 }, scene), parent);
    sole.position.set(x, 0.2, 0.02);
    sole.rotation.y = yaw;
    sole.material = matShoeSole;

    const upper = attachMesh(meshes, MeshBuilder.CreateSphere(`sneaker-upper-${index}`, { diameter: 0.46, segments: 18 }, scene), parent);
    upper.position.set(x, 0.34, -0.02);
    upper.rotation.y = yaw;
    upper.scaling.set(1.05, 0.38, 1.35);
    upper.material = matShoeUpper;

    const toe = attachMesh(meshes, MeshBuilder.CreateSphere(`sneaker-toe-${index}`, { diameter: 0.36, segments: 14 }, scene), parent);
    toe.position.set(x, 0.3, -0.34);
    toe.rotation.y = yaw;
    toe.scaling.set(1.05, 0.34, 0.75);
    toe.material = matShoeSole;

    const heel = attachMesh(meshes, MeshBuilder.CreateBox(`sneaker-heel-${index}`, { width: 0.42, height: 0.22, depth: 0.14 }, scene), parent);
    heel.position.set(x, 0.36, 0.34);
    heel.rotation.y = yaw;
    heel.material = matShoeHeel;

    for (let lace = 0; lace < 3; lace += 1) {
      const laceMesh = attachMesh(meshes, MeshBuilder.CreateBox(`sneaker-lace-${index}-${lace}`, { width: 0.38, height: 0.028, depth: 0.035 }, scene), parent);
      laceMesh.position.set(x, 0.5, -0.18 + lace * 0.1);
      laceMesh.rotation.y = yaw + (lace % 2 === 0 ? 0.18 : -0.18);
      laceMesh.material = matShoeLace;
    }

    const glow = attachMesh(meshes, MeshBuilder.CreateSphere(`sneaker-speed-glow-${index}`, { diameter: 0.18, segments: 8 }, scene), parent);
    glow.position.set(x, 0.48, 0.44);
    glow.material = matGold;
  });
}

function buildClock(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 0.72, 0.5);
  const face = attachMesh(meshes, MeshBuilder.CreateCylinder("power-clock-face", { height: 0.1, diameter: 0.72, tessellation: 32 }, scene), parent);
  face.position.y = 0.52;
  face.rotation.x = Math.PI / 2;
  face.material = matPowerPurple;

  const handA = attachMesh(meshes, MeshBuilder.CreateBox("power-clock-hand-a", { width: 0.06, height: 0.04, depth: 0.28 }, scene), parent);
  handA.position.set(0, 0.56, 0.06);
  handA.material = matConeWhite;
  const handB = attachMesh(meshes, MeshBuilder.CreateBox("power-clock-hand-b", { width: 0.24, height: 0.04, depth: 0.06 }, scene), parent);
  handB.position.set(0.08, 0.57, 0);
  handB.material = matConeWhite;
}

function buildScaleItem(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 0.82, 0.58);
  const body = attachMesh(meshes, MeshBuilder.CreateBox("power-scale-body", { width: 0.78, height: 0.18, depth: 0.62 }, scene), parent);
  body.position.y = 0.18;
  body.material = matScaleBody;
  const dial = attachMesh(meshes, MeshBuilder.CreateCylinder("power-scale-dial", { height: 0.045, diameter: 0.28, tessellation: 20 }, scene), parent);
  dial.position.set(0, 0.31, -0.12);
  dial.material = matPowerBlue;
}

function buildGreens(meshes: Mesh[], parent: TransformNode): void {
  buildSalad(meshes, parent);
  const sparkle = attachMesh(meshes, MeshBuilder.CreateSphere("greens-sparkle", { diameter: 0.18, segments: 8 }, scene), parent);
  sparkle.position.set(0.34, 0.74, 0.08);
  sparkle.material = matGymLine;
}

function buildGoldenBurger(meshes: Mesh[], parent: TransformNode): void {
  createSoftShadow(meshes, parent, 1.14, 0.72);
  const bottom = attachMesh(meshes, MeshBuilder.CreateCylinder("gold-burger-bottom", { height: 0.18, diameter: 0.9, tessellation: 24 }, scene), parent);
  bottom.position.y = 0.22;
  bottom.material = matGold;
  const middle = attachMesh(meshes, MeshBuilder.CreateCylinder("gold-burger-middle", { height: 0.18, diameter: 0.96, tessellation: 24 }, scene), parent);
  middle.position.y = 0.43;
  middle.material = matCheese;
  const top = attachMesh(meshes, MeshBuilder.CreateSphere("gold-burger-top", { diameter: 0.94, segments: 18 }, scene), parent);
  top.position.y = 0.76;
  top.scaling.set(1, 0.42, 1);
  top.material = matGold;
}

function buildFoodVisual(item: FoodItem, data: FoodData): void {
  item.visualVersion += 1;
  const version = item.visualVersion;
  clearVisualMeshes(item.visualMeshes);
  item.visualRoot.position.y = 0;
  item.visualRoot.rotation.set(0, 0, 0);
  item.visualRoot.scaling.setAll(data.kind === "power" ? 0.98 : data.kind === "junk" ? 0.92 : 0.88);

  const usedRealAsset = applyRealFoodAssetVisual(item, data, version);

  if (!usedRealAsset && (data.visual === "apple" || data.visual === "tomato" || data.visual === "banana" || data.visual === "avocado" || data.visual === "carrot")) buildApple(item.visualMeshes, item.visualRoot);
  if (!usedRealAsset && data.visual === "salad") buildSalad(item.visualMeshes, item.visualRoot);
  if (!usedRealAsset && data.visual === "water") buildWater(item.visualMeshes, item.visualRoot);
  if (!usedRealAsset && (data.visual === "burger" || data.visual === "cheeseburger" || data.visual === "pizza" || data.visual === "pizzaSlice" || data.visual === "donut" || data.visual === "hotdog" || data.visual === "waffle" || data.visual === "iceCream")) buildBurger(item.visualMeshes, item.visualRoot);
  if (!usedRealAsset && data.visual === "fries") buildFries(item.visualMeshes, item.visualRoot);
  if (!usedRealAsset && data.visual === "cake") buildCake(item.visualMeshes, item.visualRoot);
  if (data.visual === "shoes") buildShoes(item.visualMeshes, item.visualRoot);
  if (data.visual === "clock") buildClock(item.visualMeshes, item.visualRoot);
  if (data.visual === "scale") buildScaleItem(item.visualMeshes, item.visualRoot);
  if (!usedRealAsset && data.visual === "greens") buildGreens(item.visualMeshes, item.visualRoot);
  if (!usedRealAsset && data.visual === "goldenBurger") buildGoldenBurger(item.visualMeshes, item.visualRoot);
  if (data.kind === "power") {
    const halo = attachMesh(item.visualMeshes, MeshBuilder.CreateTorus("power-item-halo", { diameter: data.effect === "goldenFastFood" ? 1.05 : 0.88, thickness: 0.026, tessellation: 32 }, scene), item.visualRoot);
    halo.position.y = 0.16;
    halo.rotation.x = Math.PI / 2;
    halo.material = data.effect === "goldenFastFood" ? matEffectGold : data.effect === "clock" ? matEffectBlue : matEffectGood;
    item.visualRoot.scaling.setAll(data.effect === "goldenFastFood" ? 0.92 : 0.88);
  }
}

function buildObstacleVisual(item: ObstacleItem): void {
  clearVisualMeshes(item.visualMeshes);
  item.visualRoot.position.y = 0;
  item.visualRoot.rotation.set(0, 0, 0);
  item.visualRoot.scaling.setAll(item.kind === "cone" ? 0.86 : 0.82);
  createSoftShadow(item.visualMeshes, item.visualRoot, item.kind === "cone" ? 0.72 : 1.24, item.kind === "cone" ? 0.54 : 0.64);

  if (item.kind === "cone") {
    const cone = attachMesh(item.visualMeshes, MeshBuilder.CreateCylinder("cone-main", { height: 1.05, diameterTop: 0.08, diameterBottom: 0.58, tessellation: 24 }, scene), item.visualRoot);
    cone.position.y = 0.55;
    cone.material = matConeOrange;

    const stripe = attachMesh(item.visualMeshes, MeshBuilder.CreateCylinder("cone-stripe", { height: 0.1, diameterTop: 0.2, diameterBottom: 0.36, tessellation: 24 }, scene), item.visualRoot);
    stripe.position.y = 0.68;
    stripe.material = matConeWhite;

    const base = attachMesh(item.visualMeshes, MeshBuilder.CreateBox("cone-base", { width: 0.74, height: 0.08, depth: 0.74 }, scene), item.visualRoot);
    base.position.y = 0.04;
    base.material = matBarrierDark;
  } else {
    const leftPost = attachMesh(item.visualMeshes, MeshBuilder.CreateBox("barrier-post-left", { width: 0.12, height: 0.86, depth: 0.16 }, scene), item.visualRoot);
    leftPost.position.set(-0.52, 0.43, 0);
    leftPost.material = matBarrierDark;

    const rightPost = attachMesh(item.visualMeshes, MeshBuilder.CreateBox("barrier-post-right", { width: 0.12, height: 0.86, depth: 0.16 }, scene), item.visualRoot);
    rightPost.position.set(0.52, 0.43, 0);
    rightPost.material = matBarrierDark;

    const plank = attachMesh(item.visualMeshes, MeshBuilder.CreateBox("barrier-plank", { width: 1.24, height: 0.26, depth: 0.14 }, scene), item.visualRoot);
    plank.position.y = 0.56;
    plank.material = matBarrierYellow;

    [-0.35, 0, 0.35].forEach((x, index) => {
      const slash = attachMesh(item.visualMeshes, MeshBuilder.CreateBox(`barrier-slash-${index}`, { width: 0.08, height: 0.36, depth: 0.16 }, scene), item.visualRoot);
      slash.position.set(x, 0.56, 0.02);
      slash.rotation.z = 0.75;
      slash.material = matBarrierDark;
    });
  }
}

function assignFood(item: FoodItem, data: FoodData | null, z: number): void {
  const laneX = randomLane();
  const selectedData = data ?? randomFoodForLane(laneX);
  item.data = selectedData;
  item.root.position.set(laneX, 0.05, z);
  item.mesh.scaling.set(selectedData.radius, selectedData.radius, selectedData.radius);
  item.mesh.material = materialForFood(selectedData);
  item.mesh.isVisible = false;
  item.hitCooldown = 0;
  buildFoodVisual(item, selectedData);
}

function createFoodItem(index: number): FoodItem {
  const root = new TransformNode(`food-root-${index}`, scene);
  const visualRoot = new TransformNode(`food-visual-${index}`, scene);
  visualRoot.parent = root;
  const mesh = MeshBuilder.CreateSphere(`food-collision-${index}`, { diameter: 1, segments: 10 }, scene);
  mesh.parent = root;
  mesh.isVisible = false;

  const item: FoodItem = {
    root,
    visualRoot,
    mesh,
    data: foodsCatalog[0],
    hitCooldown: 0,
    visualMeshes: [],
    visualVersion: 0,
    bobOffset: Math.random() * Math.PI * 2,
    dodgeEligible: false
  };

  assignFood(item, null, 24 + index * 9 + Math.random() * 12);
  return item;
}

function assignObstacle(item: ObstacleItem, z: number): void {
  item.kind = Math.random() > 0.5 ? "cone" : "barrier";
  item.root.position.set(randomLane(), 0.02, z);
  item.hitCooldown = 0;
  item.mesh.isVisible = false;

  if (item.kind === "cone") {
    item.mesh.scaling.set(0.75, 1.05, 0.75);
  } else {
    item.mesh.scaling.set(1.2, 0.85, 0.65);
  }

  buildObstacleVisual(item);
}

function createObstacleItem(index: number): ObstacleItem {
  const root = new TransformNode(`obstacle-root-${index}`, scene);
  const visualRoot = new TransformNode(`obstacle-visual-${index}`, scene);
  visualRoot.parent = root;
  const mesh = MeshBuilder.CreateBox(`obstacle-collision-${index}`, { width: 1, height: 1, depth: 1 }, scene);
  mesh.parent = root;
  mesh.isVisible = false;

  const item: ObstacleItem = {
    root,
    visualRoot,
    mesh,
    kind: "barrier",
    hitCooldown: 0,
    visualMeshes: [],
    visualVersion: 0,
    bobOffset: Math.random() * Math.PI * 2,
    dodgeEligible: false
  };

  assignObstacle(item, 38 + index * 24 + Math.random() * 12);
  return item;
}

function createGymZone(): GymZone {
  const root = new TransformNode("gym-zone-root", scene);
  root.position.set(0, 0.025, FAR_Z + 58);

  const mesh = MeshBuilder.CreateBox("gym-zone-floor", { width: 4.35, height: 0.05, depth: GYM_ZONE_LENGTH }, scene);
  mesh.position.y = 0.015;
  mesh.material = matGym;
  mesh.parent = root;

  const lineA = MeshBuilder.CreateBox("gym-zone-line-a", { width: 3.2, height: 0.035, depth: 0.08 }, scene);
  lineA.position.set(0, 0.065, -1.55);
  lineA.material = matGymLine;
  lineA.parent = root;

  const lineB = MeshBuilder.CreateBox("gym-zone-line-b", { width: 3.2, height: 0.035, depth: 0.08 }, scene);
  lineB.position.set(0, 0.065, 1.55);
  lineB.material = matGymLine;
  lineB.parent = root;

  [-0.72, 0.72].forEach((x, index) => {
    const bar = MeshBuilder.CreateCylinder(`gym-dumbbell-bar-${index}`, { height: 0.78, diameter: 0.055, tessellation: 8 }, scene);
    bar.position.set(x, 0.22, 0);
    bar.rotation.z = Math.PI / 2;
    bar.material = matBarrierDark;
    bar.parent = root;
    [-0.42, 0.42].forEach((endX, sub) => {
      const plate = MeshBuilder.CreateCylinder(`gym-dumbbell-plate-${index}-${sub}`, { height: 0.08, diameter: 0.26, tessellation: 12 }, scene);
      plate.position.set(x + endX, 0.22, 0);
      plate.rotation.z = Math.PI / 2;
      plate.material = matPowerBlue;
      plate.parent = root;
    });
  });

  return { root, mesh, pulse: 0, textCooldown: 0 };
}

function resetGymZone(zone: GymZone, minZ = FAR_Z + 90): void {
  zone.root.position.z = minZ + Math.random() * 90;
  zone.textCooldown = 0;
}

function chooseRouteSplit(showMessage = false): void {
  routeHealthyLaneIndex = Math.random() < 0.5 ? 0 : 2;
  routeTemptLaneIndex = routeHealthyLaneIndex === 0 ? 2 : 0;
  if (showMessage) {
    const healthySide = routeHealthyLaneIndex === 0 ? "چپ" : "راست";
    const temptSide = routeTemptLaneIndex === 0 ? "چپ" : "راست";
    showFloatText(`مسیر سالم: ${healthySide} | وسوسه‌انگیز: ${temptSide}`, "neutral");
  }
}

bootLog("creating road segments");
const roadSegments = createRoad();
bootLog("road segments created", { count: roadSegments.length });
const player = createPlayer();
const foodItems = Array.from({ length: 13 }, (_, index) => createFoodItem(index));
const obstacleItems = Array.from({ length: 4 }, (_, index) => createObstacleItem(index));
const gymZone = createGymZone();
const visualEffects: VisualEffect[] = [];

void loadPlayerModel(player).then(() => {
  // Start screen uses Walk/Idle preview. Gameplay forces Run the moment the hand starts.
  window.setTimeout(() => {
    if (hasStarted) forceRunAnimation(player);
    else playStartPreviewAnimation(player);
  }, 80);
});

let targetLaneIndex = 1;
let calories = START_CALORIES;
let energy = START_ENERGY;
let score = 0;
let distance = 0;
let speed = BASE_SPEED;
let balanceTime = 0;
let comboMultiplier = 1;
let dangerTime = 0;
let speedBoostTime = 0;
let slowTime = 0;
let scaleScanTime = 0;
let routeChoiceTime = 16;
let dailyChallengeTime = 0;
let dailyChallengeComplete = false;
  comboCelebrateMark = 1;
let eatPulse = 0;
let hurtPulse = 0;
let jumpTime = 0;
let jumpCooldown = 0;
let hasStarted = false;
let isPaused = false;
let isGameOver = false;
let touchStartX: number | null = null;
let touchStartY: number | null = null;
let gameOverReason = "کالری از حد مجاز رد شد.";
type GameOverMode = "calorie" | "starvation" | "obstacle";

function startCameraShake(strength = 0.08, duration = 0.28): void {
  cameraShakeStrength = Math.max(cameraShakeStrength, strength);
  cameraShakeTime = Math.max(cameraShakeTime, duration);
}

function startCameraImpulse(mode: "speed" | "slow" | "hit" | "jump", duration = 0.55): void {
  cameraImpulseMode = mode;
  cameraImpulseDuration = Math.max(0.01, duration);
  cameraImpulseTime = Math.max(cameraImpulseTime, duration);
}

function updateDynamicCamera(delta: number, worldSpeed: number): void {
  const speedFeeling = clamp((speed - MIN_SPEED) / Math.max(0.01, MAX_SPEED - MIN_SPEED), 0, 1);
  const boosted = speedBoostTime > 0 ? 1 : 0;
  const slowed = slowTime > 0 ? 1 : 0;
  const tired = clamp((100 - energy) / 100, 0, 1) * 0.55 + weightFactor() * 0.45;

  cameraShakeTime = Math.max(0, cameraShakeTime - delta);
  if (cameraShakeTime <= 0) cameraShakeStrength = Math.max(0, cameraShakeStrength - delta * 0.7);

  cameraImpulseTime = Math.max(0, cameraImpulseTime - delta);
  const impulseT = cameraImpulseTime > 0 ? Math.sin((cameraImpulseTime / cameraImpulseDuration) * Math.PI) : 0;

  const laneLook = player.root.position.x * 0.18;
  const fovTarget = baseCameraFov
    + speedFeeling * 0.045
    + boosted * 0.055
    - slowed * 0.035
    + (cameraImpulseMode === "speed" ? impulseT * 0.035 : 0)
    - (cameraImpulseMode === "slow" ? impulseT * 0.025 : 0);

  const forwardPush = speedFeeling * 0.32 + boosted * 0.22 - slowed * 0.16;
  const lowerOnSpeed = speedFeeling * 0.12 + boosted * 0.08;
  const tiredDrop = tired * 0.12;

  const shake = cameraShakeTime > 0 ? cameraShakeStrength * (cameraShakeTime / Math.max(0.01, cameraImpulseDuration)) : 0;
  const shakeX = (Math.random() - 0.5) * shake;
  const shakeY = (Math.random() - 0.5) * shake * 0.65;

  const targetPosition = new Vector3(
    baseCameraPosition.x + laneLook * 0.08 + shakeX,
    baseCameraPosition.y - lowerOnSpeed - tiredDrop + shakeY + (cameraImpulseMode === "jump" ? impulseT * 0.08 : 0),
    baseCameraPosition.z + forwardPush + (cameraImpulseMode === "hit" ? impulseT * -0.22 : 0)
  );
  const targetLook = new Vector3(
    baseCameraTarget.x + laneLook,
    baseCameraTarget.y - tiredDrop * 0.35 + (cameraImpulseMode === "jump" ? impulseT * 0.22 : 0),
    baseCameraTarget.z + worldSpeed * 0.018 + boosted * 0.28 - slowed * 0.18
  );

  camera.position = Vector3.Lerp(camera.position, targetPosition, clamp(delta * 7.5, 0, 1));
  camera.setTarget(Vector3.Lerp(baseCameraTarget, targetLook, clamp(delta * 12, 0, 1)));
  camera.fov += (fovTarget - camera.fov) * clamp(delta * 5.6, 0, 1);

  if (cameraImpulseTime <= 0) cameraImpulseMode = "none";
}

function moveLeft(): void {
  if (isGameOver || !hasStarted || isPaused) return;
  targetLaneIndex = Math.max(0, targetLaneIndex - 1);
}

function moveRight(): void {
  if (isGameOver || !hasStarted || isPaused) return;
  targetLaneIndex = Math.min(LANES.length - 1, targetLaneIndex + 1);
}

function jump(): void {
  if (isGameOver || !hasStarted || isPaused || jumpCooldown > 0 || jumpTime > 0 || energy < 6) return;
  jumpTime = JUMP_DURATION;
  jumpCooldown = 0.2;
  energy = clamp(energy - 4.5 - weightFactor() * 2.5, 0, ENERGY_LIMIT);
  createJumpDust(player.root.position.clone());
  mobilePulse("soft");
  startCameraImpulse("jump", 0.5);

  // Important: do NOT use Roll as a jump substitute.
  // This model's Roll animation flips the character upside down, so if there is no real Jump/Leap,
  // we keep Run playing and only move the player root vertically.
  if (player.jumpAnimation && /jump|leap/i.test(player.jumpAnimation.name)) {
    playShortOneShotAnimation(player, player.jumpAnimation, Math.round(JUMP_DURATION * 1000));
  } else {
    playRunAnimation(player);
  }
}

function resetFood(item: FoodItem, minZ = FAR_Z): void {
  item.dodgeEligible = false;
  assignFood(item, null, minZ + Math.random() * 55);
}

function resetObstacle(item: ObstacleItem, minZ = FAR_Z + 12): void {
  item.dodgeEligible = false;
  assignObstacle(item, minZ + Math.random() * 75);
}

function weightFactor(): number {
  return clamp((calories - IDEAL_MIN) / (CALORIE_LIMIT - IDEAL_MIN), 0, 1);
}

function weightLabel(): WeightLabel {
  const factor = weightFactor();
  if (calories < IDEAL_MIN) return "لاغر";
  if (factor < 0.45) return "نرمال";
  if (factor < 0.78) return "سنگین";
  return "خطرناک";
}

function isInIdealCalorieRange(): boolean {
  return calories >= IDEAL_MIN && calories <= IDEAL_MAX;
}

function effectiveJumpHeight(): number {
  const energyRatio = clamp(energy / ENERGY_LIMIT, 0, 1);
  const heavyPenalty = weightFactor() * 0.24;
  const tiredPenalty = (1 - energyRatio) * 0.2;
  return JUMP_HEIGHT * clamp(1 - heavyPenalty - tiredPenalty, 0.58, 1.08);
}

function updateEnergyAndCombo(delta: number): void {
  const ideal = isInIdealCalorieRange();
  const tooLow = calories < IDEAL_MIN;
  const tooHigh = calories > IDEAL_MAX;
  const lowCaloriePenalty = tooLow ? clamp((IDEAL_MIN - calories) / IDEAL_MIN, 0, 1) * 11 : 0;
  const heavyPenalty = tooHigh ? weightFactor() * 5.5 : 0;
  const baseDrain = ideal ? 0.55 : 2.3;

  energy = clamp(energy - (baseDrain + lowCaloriePenalty + heavyPenalty) * delta, 0, ENERGY_LIMIT);

  if (ideal && energy > 28) {
    balanceTime += delta;
  } else {
    balanceTime = Math.max(0, balanceTime - delta * 2.2);
  }

  comboMultiplier = clamp(1 + Math.floor(balanceTime / 5) * 0.18, 1, 3.4);

  if (calories > IDEAL_MAX || calories < IDEAL_MIN || energy < 25 || calories < STARVATION_CALORIE_WARNING || energy < LOW_ENERGY_WARNING) {
    dangerTime += delta * (energy < LOW_ENERGY_WARNING ? 1.45 : 1);
  } else {
    dangerTime = Math.max(0, dangerTime - delta * 3);
  }
}

function updatePlayerShape(): void {
  const factor = weightFactor();
  const xScale = 1 + factor * 0.72 + eatPulse * 0.11;
  const zScale = 1 + factor * 0.64 + eatPulse * 0.09;
  const yScale = 1 - factor * 0.09 + hurtPulse * 0.02;

  // v6.1: Apply body-shape changes directly to the loaded GLB root as well.
  // Some imported character hierarchies keep their own root transform, so scaling
  // only player.visualRoot can look unchanged after eating.
  player.visualRoot.scaling.set(1, 1, 1);
  if (player.loadedRoot) {
    player.loadedRoot.scaling.set(modelScale * xScale, modelScale * yScale, modelScale * zScale);
  } else {
    player.fallbackRoot.scaling.set(xScale, yScale, zScale);
  }
}

function addScore(amount: number, useCombo = false): void {
  const multiplier = useCombo ? comboMultiplier : 1;
  score = Math.max(0, score + amount * multiplier);
}

function showFloatText(text: string, mood: "good" | "bad" | "gold" | "blue" | "neutral" = "neutral"): void {
  const bubble = document.createElement("div");
  bubble.className = `float-text ${mood}`;
  bubble.textContent = text;
  bubble.style.left = `${42 + Math.random() * 16}%`;
  bubble.style.top = `${38 + Math.random() * 10}%`;
  floatLayer.appendChild(bubble);
  window.setTimeout(() => bubble.remove(), mood === "gold" ? 1150 : 920);
}

function triggerScreenFx(kind: "good" | "bad" | "gold" | "blue" | "danger"): void {
  screenFx.className = "";
  // Force reflow so repeated effects restart cleanly on mobile WebViews.
  void screenFx.offsetWidth;
  screenFx.classList.add(`screen-fx-${kind}`);
  window.setTimeout(() => {
    if (screenFx.classList.contains(`screen-fx-${kind}`)) screenFx.className = "";
  }, kind === "danger" ? 520 : 360);
}

function mobilePulse(kind: "soft" | "good" | "bad" | "power" = "soft"): void {
  const navigatorWithVibrate = window.navigator as Navigator & { vibrate?: (pattern: number | number[]) => boolean };
  if (!navigatorWithVibrate.vibrate) return;
  if (kind === "bad") navigatorWithVibrate.vibrate([28, 32, 42]);
  else if (kind === "power") navigatorWithVibrate.vibrate([18, 24, 18]);
  else if (kind === "good") navigatorWithVibrate.vibrate(18);
  else navigatorWithVibrate.vibrate(10);
}

function createJumpDust(origin: Vector3): void {
  const now = window.performance.now();
  if (now - lastJumpDustAt < 140) return;
  lastJumpDustAt = now;
  const root = new TransformNode("jump-dust-root", scene);
  root.position.set(origin.x, 0.04, origin.z - 0.18);
  const meshes: Mesh[] = [];
  for (let i = 0; i < 8; i += 1) {
    const puff = MeshBuilder.CreateSphere(`jump-dust-${i}`, { diameter: 0.12 + Math.random() * 0.08, segments: 6 }, scene);
    const side = (Math.random() - 0.5) * 0.7;
    puff.position.set(side, 0.04 + Math.random() * 0.05, (Math.random() - 0.5) * 0.36);
    puff.scaling.y = 0.38;
    puff.material = matSidewalkAlt;
    puff.parent = root;
    meshes.push(puff);
  }
  visualEffects.push({ root, meshes, velocity: new Vector3(0, 0.12, -1.2), age: 0, life: 0.36, spin: 0.15 });
}

function createBalanceAura(): void {
  if (!hasStarted || isPaused || isGameOver || !isInIdealCalorieRange() || comboMultiplier < 1.36) return;
  if (Math.random() > 0.055) return;
  const root = new TransformNode("balance-aura-root", scene);
  root.position.set(player.root.position.x, 0.08, PLAYER_Z + 0.08);
  const ring = MeshBuilder.CreateTorus("balance-aura-ring", { diameter: 1.05 + Math.random() * 0.28, thickness: 0.02, tessellation: 26 }, scene);
  ring.rotation.x = Math.PI / 2;
  ring.material = matEffectGood;
  ring.parent = root;
  visualEffects.push({ root, meshes: [ring], velocity: new Vector3(0, 0.04, -0.28), age: 0, life: 0.52, spin: 0.55 });
}

function effectMaterialForMood(mood: "good" | "bad" | "gold" | "blue" | "neutral"): StandardMaterial {
  if (mood === "good") return matEffectGood;
  if (mood === "bad") return matEffectBad;
  if (mood === "gold") return matEffectGold;
  if (mood === "blue") return matEffectBlue;
  return matEffectGold;
}

function createBurstEffect(origin: Vector3, mood: "good" | "bad" | "gold" | "blue" | "neutral" = "neutral", count = 8): void {
  const root = new TransformNode("collect-burst-root", scene);
  root.position.copyFrom(origin);
  const material = effectMaterialForMood(mood);
  const meshes: Mesh[] = [];

  for (let i = 0; i < count; i += 1) {
    const spark = MeshBuilder.CreateSphere(`collect-spark-${i}`, { diameter: 0.09 + Math.random() * 0.08, segments: 6 }, scene);
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.38;
    const radius = 0.12 + Math.random() * 0.18;
    spark.position.set(Math.cos(angle) * radius, 0.62 + Math.random() * 0.28, Math.sin(angle) * radius);
    spark.material = material;
    spark.parent = root;
    meshes.push(spark);
  }

  const ring = MeshBuilder.CreateTorus("collect-ring", { diameter: 0.82, thickness: 0.035, tessellation: 28 }, scene);
  ring.position.y = 0.18;
  ring.rotation.x = Math.PI / 2;
  ring.material = material;
  ring.parent = root;
  meshes.push(ring);

  visualEffects.push({
    root,
    meshes,
    velocity: new Vector3((Math.random() - 0.5) * 0.12, 0.52 + Math.random() * 0.18, -0.4),
    age: 0,
    life: 0.62 + Math.random() * 0.16,
    spin: Math.random() > 0.5 ? 1 : -1
  });
}

function createSpeedTrail(): void {
  if (!hasStarted || isPaused || isGameOver || speedBoostTime <= 0) return;
  if (Math.random() > 0.38) return;

  const root = new TransformNode("speed-trail-root", scene);
  root.position.set(player.root.position.x + (Math.random() - 0.5) * 0.35, 0.55 + Math.random() * 0.55, PLAYER_Z - 0.85);
  const streak = MeshBuilder.CreateBox("speed-trail-streak", { width: 0.055, height: 0.055, depth: 0.95 + Math.random() * 0.45 }, scene);
  streak.material = matSpeedTrail;
  streak.parent = root;
  visualEffects.push({ root, meshes: [streak], velocity: new Vector3(0, 0.12, -5.2), age: 0, life: 0.34, spin: 0 });
}

function createSlowTimeAura(): void {
  if (!hasStarted || isPaused || isGameOver || slowTime <= 0) return;
  if (Math.random() > 0.14) return;

  const root = new TransformNode("slow-time-aura-root", scene);
  root.position.set(player.root.position.x, 0.12, PLAYER_Z + 0.06);
  const ring = MeshBuilder.CreateTorus("slow-time-aura-ring", { diameter: 1.25 + Math.random() * 0.25, thickness: 0.028, tessellation: 30 }, scene);
  ring.rotation.x = Math.PI / 2;
  ring.material = matSlowAura;
  ring.parent = root;
  visualEffects.push({ root, meshes: [ring], velocity: new Vector3(0, 0.02, -0.12), age: 0, life: 0.58, spin: 0.8 });
}

function updateVisualEffects(delta: number, worldSpeed: number): void {
  for (let i = visualEffects.length - 1; i >= 0; i -= 1) {
    const effect = visualEffects[i];
    effect.age += delta;
    const t = clamp(effect.age / effect.life, 0, 1);
    effect.root.position.x += effect.velocity.x * delta;
    effect.root.position.y += effect.velocity.y * delta;
    effect.root.position.z += (effect.velocity.z - worldSpeed * 0.14) * delta;
    effect.root.rotation.y += effect.spin * delta * 2.3;
    effect.root.scaling.setAll(1 + t * 0.65);
    effect.meshes.forEach((mesh) => {
      mesh.scaling.setAll(Math.max(0.05, 1 - t * 0.72));
    });
    if (effect.age >= effect.life) {
      effect.meshes.forEach((mesh) => mesh.dispose());
      effect.root.dispose();
      visualEffects.splice(i, 1);
    }
  }
}

function clearVisualEffects(): void {
  visualEffects.splice(0).forEach((effect) => {
    effect.meshes.forEach((mesh) => mesh.dispose());
    effect.root.dispose();
  });
}

function applyPowerEffect(data: FoodData): void {
  const targetCalories = (IDEAL_MIN + IDEAL_MAX) / 2;

  if (data.effect === "waterBalance") {
    calories += (targetCalories - calories) * 0.34;
    energy = clamp(energy + 16, 0, ENERGY_LIMIT);
    addScore(110, true);
    showFloatText("آب تعادل! کالری تنظیم شد", "blue");
    triggerScreenFx("blue");
    mobilePulse("power");
  } else if (data.effect === "shoes") {
    speedBoostTime = Math.max(speedBoostTime, 7.5);
    startCameraImpulse("speed", 1.15);
    energy = clamp(energy - 3, 0, ENERGY_LIMIT);
    addScore(120, true);
    showFloatText("کفش ورزشی! سرعت موقت", "blue");
    triggerScreenFx("blue");
    mobilePulse("power");
  } else if (data.effect === "clock") {
    slowTime = Math.max(slowTime, 5.5);
    startCameraImpulse("slow", 1.05);
    addScore(95, true);
    showFloatText("ساعت! زمان کند شد", "blue");
    triggerScreenFx("blue");
    mobilePulse("power");
  } else if (data.effect === "scale") {
    scaleScanTime = Math.max(scaleScanTime, 6);
    addScore(isInIdealCalorieRange() ? 180 : 70, true);
    showFloatText(`ترازو: ${weightLabel()} | انرژی ${Math.round(energy)}`, isInIdealCalorieRange() ? "good" : "neutral");
    triggerScreenFx(isInIdealCalorieRange() ? "good" : "blue");
    mobilePulse("soft");
  } else if (data.effect === "greens") {
    calories = clamp(calories - 92, 80, CALORIE_LIMIT + 160);
    energy = clamp(energy + 12, 0, ENERGY_LIMIT);
    addScore(135, true);
    showFloatText("سبزیجات! کالری سوخت", "good");
    triggerScreenFx("good");
    mobilePulse("good");
  } else if (data.effect === "goldenFastFood") {
    calories = clamp(calories + 165, 80, CALORIE_LIMIT + 190);
    energy = clamp(energy + 34, 0, ENERGY_LIMIT);
    addScore(420, true);
    showFloatText("طلایی! امتیاز زیاد، کالری خطرناک", calories > IDEAL_MAX ? "bad" : "gold");
    triggerScreenFx("gold");
    mobilePulse("power");
  }

  eatPulse = 1;
  if (player.eatAnimation && data.effect !== "goldenFastFood") {
    playShortOneShotAnimation(player, player.eatAnimation, 320);
  } else {
    playRunAnimation(player);
  }
}

function eatFood(item: FoodItem): void {
  const data = item.data;
  if (data.kind === "power") {
    const mood = data.effect === "goldenFastFood" ? "gold" : data.effect === "clock" ? "blue" : "good";
    createBurstEffect(item.root.position.clone(), mood, data.effect === "goldenFastFood" ? 14 : 10);
    applyPowerEffect(data);
    resetFood(item);
    return;
  }
  const wasTooLow = calories < IDEAL_MIN;
  calories = clamp(calories + data.calories, 80, CALORIE_LIMIT + 160);
  energy = clamp(energy + data.energy, 0, ENERGY_LIMIT);
  eatPulse = 1;

  if (data.kind === "healthy") {
    createBurstEffect(item.root.position.clone(), "good", 9);
    addScore(data.bonus + 28, true);
    showFloatText(`${data.name} ${data.calories} | انرژی +${data.energy}`, "good");
    triggerScreenFx("good");
    mobilePulse("good");
  } else {
    // Risk/reward: junk food can rescue very low energy/calories, but becomes dangerous near the upper range.
    const rescueBonus = wasTooLow ? 48 : 0;
    createBurstEffect(item.root.position.clone(), wasTooLow ? "gold" : "bad", wasTooLow ? 9 : 11);
    addScore(data.bonus + rescueBonus, wasTooLow);
    showFloatText(`${data.name} +${data.calories} | انرژی +${data.energy}`, wasTooLow ? "neutral" : "bad");
    triggerScreenFx(wasTooLow ? "gold" : "bad");
    mobilePulse(wasTooLow ? "power" : "bad");
  }

  // در بازی runner نباید خوردن، لوپ دویدن را متوقف کند.
  // فعلاً خوردن را با pulse ظاهری نشان می‌دهیم و Run همیشه فعال می‌ماند.
  playRunAnimation(player);
  resetFood(item);
}

function avoidFood(item: FoodItem): void {
  const meaningfulDodge = item.dodgeEligible;

  if (item.data.kind === "junk") {
    if (meaningfulDodge) {
      addScore(54, true);
      showFloatText("جاخالی به موقع +54", "good");
    }
  } else if (item.data.kind === "power") {
    if (meaningfulDodge) showFloatText("آیتم ویژه را از دست دادی", "neutral");
  } else if (meaningfulDodge) {
    // Missing healthy food only matters when it was actually on the player's path.
    addScore(4);
    if (calories < IDEAL_MIN || energy < 30) {
      energy = clamp(energy - 3.5, 0, ENERGY_LIMIT);
      showFloatText("فرصت انرژی از دست رفت", "bad");
    }
  }

  resetFood(item);
}

function hitObstacle(item: ObstacleItem): void {
  calories = clamp(calories + 70, 80, CALORIE_LIMIT + 180);
  energy = clamp(energy - 18, 0, ENERGY_LIMIT);
  balanceTime = Math.max(0, balanceTime - 4);
  speed = Math.max(MIN_SPEED, speed - 1.1);
  hurtPulse = 1;
  createBurstEffect(item.root.position.clone(), "bad", 12);
  addScore(-55);
  showFloatText("برخورد! انرژی -18", "bad");
  triggerScreenFx("bad");
  mobilePulse("bad");
  startCameraShake(0.16, 0.36);
  startCameraImpulse("hit", 0.42);
  const hitReaction = findAnimation(player.animationGroups, ["recievehit", "receivehit", "recieve", "receive", "hurt", "hit", "damage"]) ?? player.tiredAnimation;
  playShortOneShotAnimation(player, hitReaction, 460);
  resetObstacle(item);
}

function updateHud(): void {
  scoreValue.textContent = String(Math.floor(score));
  bestValue.textContent = String(Math.floor(bestScore));
  calorieValue.textContent = String(Math.round(calories));
  weightValue.textContent = weightLabel();
  energyValue.textContent = `انرژی: ${Math.round(energy)}`;
  comboValue.textContent = `ضریب: ${comboMultiplier.toFixed(1)}x`;
  speedValue.textContent = `سرعت: ${(speed / BASE_SPEED).toFixed(1)}x`;

  const activePowers: string[] = [];
  if (speedBoostTime > 0) activePowers.push(`کفش ${Math.ceil(speedBoostTime)}ث`);
  if (slowTime > 0) activePowers.push(`ساعت ${Math.ceil(slowTime)}ث`);
  if (scaleScanTime > 0) activePowers.push(`ترازو ${weightLabel()}`);
  powerValue.textContent = activePowers.length > 0 ? `آیتم: ${activePowers.join(" | ")}` : "آیتم: -";
  challengeValue.textContent = dailyChallengeComplete
    ? "چالش: کامل شد"
    : `چالش: ${Math.floor(dailyChallengeTime)}/${DAILY_CHALLENGE_TARGET}`;

  document.body.classList.toggle("power-speed", speedBoostTime > 0);
  document.body.classList.toggle("power-slow", slowTime > 0);
  document.body.classList.toggle("scale-scan", scaleScanTime > 0);

  const fillWidth = clamp((calories / CALORIE_LIMIT) * 100, 0, 115);
  calorieFill.style.width = `${fillWidth}%`;

  const energyWidth = clamp((energy / ENERGY_LIMIT) * 100, 0, 100);
  energyFill.style.width = `${energyWidth}%`;

  const isLowEnergy = hasStarted && !isGameOver && energy < LOW_ENERGY_WARNING;
  const isStarving = hasStarted && !isGameOver && (isLowEnergy || calories < STARVATION_CALORIE_WARNING);
  document.body.classList.toggle("low-energy-warning", isLowEnergy);
  document.body.classList.toggle("starving-warning", isStarving);
  if (isStarving) {
    energyValue.textContent = `ضعف: ${Math.round(energy)}`;
  }
}

function updateBestScore(): void {
  const roundedScore = Math.floor(score);
  if (roundedScore > bestScore) {
    bestScore = roundedScore;
    window.localStorage.setItem(BEST_SCORE_KEY, String(bestScore));
  }
}

function playGameOverAnimation(mode: GameOverMode): number {
  oneShotToken++;
  isRunLocked = false;
  resetAllAnimationGroups(player);
  if (player.loadedRoot) {
    player.loadedRoot.rotation.x = 0;
    player.loadedRoot.rotation.y = modelRotationY;
    player.loadedRoot.rotation.z = 0;
  }

  const chosenAnimation = mode === "starvation"
    ? (findAnimation(player.animationGroups, ["death"]) ?? findAnimation(player.animationGroups, ["faint", "collapse", "fall"]) ?? player.deathAnimation ?? player.tiredAnimation)
    : (player.tiredAnimation ?? findAnimation(player.animationGroups, ["receive", "recieve", "hit", "hurt"]) ?? player.deathAnimation);

  if (chosenAnimation) {
    chosenAnimation.enableBlending = true;
    chosenAnimation.blendingSpeed = 0.06;
    chosenAnimation.speedRatio = mode === "starvation" ? 1.08 : 1.22;
    chosenAnimation.reset();
    chosenAnimation.start(false);
    animationStatus.textContent = mode === "starvation"
      ? `انیمیشن: بیهوشی (${chosenAnimation.name})`
      : `انیمیشن: پایان (${chosenAnimation.name})`;
    return mode === "starvation" ? FAINT_REVEAL_DELAY_MS : 520;
  }

  // Fallback for non-animated placeholder models: lay the visual down by code.
  player.visualRoot.rotation.x = Math.PI / 2;
  player.visualRoot.position.y = 0.16;
  animationStatus.textContent = mode === "starvation" ? "انیمیشن: بیهوشی شبیه سازی شد" : "انیمیشن: پایان شبیه سازی شد";
  return mode === "starvation" ? 700 : 420;
}

function revealGameOverPanel(reason: string): void {
  if (!isGameOver || gameOverReason !== reason) return;
  finalScore.textContent = `امتیاز: ${Math.floor(score)}`;
  finalBest.textContent = `رکورد: ${Math.floor(bestScore)}`;
  finalReason.textContent = reason;
  gameOverPanel.classList.remove("hidden");
}

function endGame(reason: string, mode: GameOverMode = "calorie"): void {
  if (isGameOver) return;
  isGameOver = true;
  isPaused = false;
  updateBestScore();
  isRunLocked = false;
  gameOverReason = reason;
  pauseButton.classList.add("hidden");
  pauseScreen.classList.add("hidden");
  document.body.classList.remove("starving-warning");
  document.body.classList.remove("low-energy-warning");
  triggerScreenFx(mode === "starvation" ? "danger" : "bad");
  mobilePulse("bad");
  startCameraShake(mode === "starvation" ? 0.1 : 0.18, 0.55);

  const revealDelay = playGameOverAnimation(mode);
  submitTelegramScore(Math.floor(score), Math.round(calories), gameOverReason);
  updateHud();
  window.setTimeout(() => revealGameOverPanel(reason), revealDelay);
}

function enterGameplayUi(): void {
  hasStarted = true;
  isPaused = false;
  isGameOver = false;
  startScreen.classList.add("hidden");
  pauseScreen.classList.add("hidden");
  gameOverPanel.classList.add("hidden");
  pauseButton.classList.remove("hidden");
}

function restartGame(): void {
  bootLog("restartGame called");
  enterGameplayUi();
  calories = START_CALORIES;
  energy = START_ENERGY;
  score = 0;
  distance = 0;
  speed = BASE_SPEED;
  balanceTime = 0;
  comboMultiplier = 1;
  dangerTime = 0;
  speedBoostTime = 0;
  slowTime = 0;
  scaleScanTime = 0;
  routeChoiceTime = 3;
  dailyChallengeTime = 0;
  dailyChallengeComplete = false;
  comboCelebrateMark = 1;
  chooseRouteSplit(false);
  clearVisualEffects();
  resetGymZone(gymZone, FAR_Z + 60);
  jumpTime = 0;
  jumpCooldown = 0;
  modelRotationY = DEFAULT_MODEL_ROTATION_Y;
  applyModelTransform(player);
  resetVisualPose(player);
  document.body.classList.remove("starving-warning");
  document.body.classList.remove("low-energy-warning");
  targetLaneIndex = 1;
  player.root.position.x = LANES[targetLaneIndex];
  player.root.position.z = PLAYER_Z;
  player.visualRoot.scaling.setAll(1);
  foodItems.forEach((item, index) => resetFood(item, 26 + index * 10));
  obstacleItems.forEach((item, index) => resetObstacle(item, 45 + index * 30));
  isGameOver = false;
  isRunLocked = true;
  forceRunAnimation(player);
  // v5.0.2: startup watchdog for mobile/Telegram WebView.
  // Some webviews delay GLB animation state changes for a few frames; keep the UI/game state unlocked
  // and force Run more than once so the game visibly starts after tapping شروع.
  window.setTimeout(() => { if (hasStarted && !isGameOver) { enterGameplayUi(); forceRunAnimation(player); } }, 60);
  window.setTimeout(() => { if (hasStarted && !isGameOver) { enterGameplayUi(); forceRunAnimation(player); } }, 220);
  window.setTimeout(() => { if (hasStarted && !isGameOver) { enterGameplayUi(); forceRunAnimation(player); } }, 520);
  updateHud();
}

function pauseGame(): void {
  if (!hasStarted || isGameOver || isPaused) return;
  isPaused = true;
  playIdleAnimation(player);
  pauseScreen.classList.remove("hidden");
}

function resumeGame(): void {
  if (!hasStarted || isGameOver || !isPaused) return;
  isPaused = false;
  pauseScreen.classList.add("hidden");
  forceRunAnimation(player);
}

function togglePause(): void {
  if (!hasStarted || isGameOver) return;
  if (isPaused) resumeGame();
  else pauseGame();
}

scene.onKeyboardObservable.add((keyboardInfo) => {
  if (keyboardInfo.type !== KeyboardEventTypes.KEYDOWN) return;

  const key = keyboardInfo.event.key.toLowerCase();
  if (key === "escape") togglePause();
  if (key === "arrowleft" || key === "a") moveLeft();
  if (key === "arrowright" || key === "d") moveRight();
  if (key === "arrowup" || key === "w" || key === " ") jump();
  if (key === "enter" || key === "s" || key === " ") startGameFromUi();
  if (key === "r") restartGame();
  if (key === "f") toggleModelFacing(player);
  if (key === "m") cycleDebugAnimation(player);
  if (key === "p") playRunAnimation(player);
  if (key === "-") adjustRunAnimationSpeed(player, -0.15);
  if (key === "=" || key === "+") adjustRunAnimationSpeed(player, 0.15);
  if (key === "0") resetRunAnimationSpeed(player);
  if (key === "[") adjustModelScale(player, -0.08);
  if (key === "]") adjustModelScale(player, 0.08);
});

canvas.addEventListener("touchstart", (event) => {
  touchStartX = event.touches[0]?.clientX ?? null;
  touchStartY = event.touches[0]?.clientY ?? null;
});

canvas.addEventListener("touchend", (event) => {
  if (touchStartX === null || touchStartY === null) return;
  const touchEndX = event.changedTouches[0]?.clientX ?? touchStartX;
  const touchEndY = event.changedTouches[0]?.clientY ?? touchStartY;
  const diffX = touchEndX - touchStartX;
  const diffY = touchEndY - touchStartY;

  if (Math.abs(diffY) > Math.abs(diffX) && diffY < -34) {
    jump();
  } else if (Math.abs(diffX) > 34) {
    if (diffX > 0) moveRight();
    if (diffX < 0) moveLeft();
  }

  touchStartX = null;
  touchStartY = null;
});

let startButtonLockAt = 0;

function startGameFromUi(event?: Event): void {
  event?.preventDefault();
  event?.stopPropagation();

  const now = window.performance.now();
  if (now - startButtonLockAt < 180) return;
  startButtonLockAt = now;

  // v6.5.2: make the button feel instant. Hide the overlay first, then reset the game.
  startButton.textContent = "شروع بازی";
  startButton.classList.remove("loading");
  enterGameplayUi();
  window.setTimeout(() => {
    try {
      restartGame();
    } catch (error) {
      console.error("Start failed, applying fallback start", error);
      enterGameplayUi();
      hasStarted = true;
      isPaused = false;
      isGameOver = false;
      isRunLocked = true;
      forceRunAnimation(player);
      updateHud();
    }
  }, 0);
}

function bindStartControl(element: HTMLElement): void {
  const handler = (event: Event) => startGameFromUi(event);
  element.addEventListener("pointerdown", handler, { passive: false });
  element.addEventListener("pointerup", handler, { passive: false });
  element.addEventListener("mousedown", handler);
  element.addEventListener("touchstart", handler, { passive: false });
  element.addEventListener("touchend", handler, { passive: false });
  element.addEventListener("click", handler);
  element.onclick = handler;
}

// v5.0.2: very defensive start binding for Telegram/iOS/Android webviews.
// If a normal click is swallowed, pointer/touch/mouse/delegated events still start the game.
bindStartControl(startButton);
bindStartControl(pauseRestartButton);
bindStartControl(restartButton);
startScreen.addEventListener("pointerdown", (event) => {
  const target = event.target as Element | null;
  if (target?.closest?.("#start-button, .main-action")) startGameFromUi(event);
}, { passive: false, capture: true });
startScreen.addEventListener("touchstart", (event) => {
  const target = event.target as Element | null;
  if (target?.closest?.("#start-button, .main-action")) startGameFromUi(event);
}, { passive: false, capture: true });

pauseButton.addEventListener("click", togglePause);
resumeButton.addEventListener("click", resumeGame);

type HardStartWindow = Window & {
  __calorieRunnerStart?: () => void;
  __calorieRunnerHardStart?: (event?: Event) => false | void;
  __calorieRunnerHardStartRequested?: boolean;
  __calorieRunnerHardStartLog?: string[];
};

const hardStartWindow = window as HardStartWindow;

function hardStartLog(message: string): void {
  hardStartWindow.__calorieRunnerHardStartLog ??= [];
  hardStartWindow.__calorieRunnerHardStartLog.push(`${Date.now()}: ${message}`);
}

function consumeHardStartRequest(): void {
  if (!hardStartWindow.__calorieRunnerHardStartRequested || hasStarted) return;
  hardStartWindow.__calorieRunnerHardStartRequested = false;
  hardStartLog("module consumed hard start request");
  startGameFromUi();
}

hardStartWindow.__calorieRunnerStart = () => { bootLog("external start called"); startGameFromUi(); };
hardStartWindow.__calorieRunnerHardStart = (event?: Event) => {
  event?.preventDefault();
  hardStartWindow.__calorieRunnerHardStartRequested = true;
  const start = document.getElementById("start-screen");
  const pause = document.getElementById("pause-button");
  if (start) start.classList.add("hidden");
  if (pause) pause.classList.remove("hidden");
  hardStartLog("module hard start requested");
  consumeHardStartRequest();
  return false;
};

window.setInterval(consumeHardStartRequest, 120);

if (earlyStartRequested || hardStartWindow.__calorieRunnerHardStartRequested) {
  window.setTimeout(() => startGameFromUi(), 0);
}

leftButton.addEventListener("pointerdown", (event) => { event.preventDefault(); moveLeft(); });
rightButton.addEventListener("pointerdown", (event) => { event.preventDefault(); moveRight(); });
jumpButton.addEventListener("pointerdown", (event) => { event.preventDefault(); jump(); });

scene.onBeforeRenderObservable.add(() => {
  const delta = Math.min(engine.getDeltaTime() / 1000, 0.033);

  if (isGameOver || !hasStarted || isPaused) {
    return;
  }

  updateEnergyAndCombo(delta);
  const comboLevel = Math.floor(comboMultiplier * 10) / 10;
  if (comboLevel >= comboCelebrateMark + 0.5) {
    comboCelebrateMark = comboLevel;
    showFloatText(`ضریب ${comboMultiplier.toFixed(1)}x!`, "gold");
    triggerScreenFx("gold");
    createBurstEffect(new Vector3(player.root.position.x, 0.8, PLAYER_Z + 0.2), "gold", 10);
  }
  speedBoostTime = Math.max(0, speedBoostTime - delta);
  slowTime = Math.max(0, slowTime - delta);
  scaleScanTime = Math.max(0, scaleScanTime - delta);
  routeChoiceTime -= delta;
  if (routeChoiceTime <= 0) {
    routeChoiceTime = 20 + Math.random() * 9;
    chooseRouteSplit(true);
  }

  if (!dailyChallengeComplete) {
    if (isInIdealCalorieRange()) {
      dailyChallengeTime += delta;
    } else {
      dailyChallengeTime = Math.max(0, dailyChallengeTime - delta * 0.45);
    }
    if (dailyChallengeTime >= DAILY_CHALLENGE_TARGET) {
      dailyChallengeComplete = true;
      addScore(1200, true);
      showFloatText("چالش روزانه کامل شد +1200", "gold");
      triggerScreenFx("gold");
      mobilePulse("power");
    }
  }

  const healthyRangeBonus = isInIdealCalorieRange() ? 18 : 6;
  score += healthyRangeBonus * comboMultiplier * delta;
  distance += speed * delta;
  const energyRatio = clamp(energy / ENERGY_LIMIT, 0, 1);
  const heavyPenalty = weightFactor() * 6.1;
  const leanBoost = clamp((IDEAL_MAX - calories) / (IDEAL_MAX - 80), 0, 1) * 3.2;
  const fatiguePenalty = (1 - energyRatio) * 4.6;
  const balanceBoost = isInIdealCalorieRange() && energy > 35 ? Math.min(1.6, (comboMultiplier - 1) * 0.75) : 0;
  const shoeBoost = speedBoostTime > 0 ? 4.6 : 0;
  speed = clamp(BASE_SPEED + distance * 0.006 + leanBoost + balanceBoost + shoeBoost - heavyPenalty - fatiguePenalty, MIN_SPEED, MAX_SPEED);
  const worldSpeed = speed * (slowTime > 0 ? 0.55 : 1);
  createSpeedTrail();
  createSlowTimeAura();
  createBalanceAura();
  updateVisualEffects(delta, worldSpeed);
  updateDynamicCamera(delta, worldSpeed);

  const targetX = LANES[targetLaneIndex];
  player.root.position.x += (targetX - player.root.position.x) * clamp(delta * 12, 0, 1);

  jumpCooldown = Math.max(0, jumpCooldown - delta);
  if (jumpTime > 0) {
    jumpTime = Math.max(0, jumpTime - delta);
    const progress = 1 - jumpTime / JUMP_DURATION;
    player.root.position.y = Math.sin(progress * Math.PI) * effectiveJumpHeight();
  } else {
    player.root.position.y += (0 - player.root.position.y) * clamp(delta * 18, 0, 1);
  }

  // The GLB already has a real running cycle. The old artificial vertical bob
  // made the character look like it was doing tiny jumps, so it is disabled.
  player.visualRoot.position.y = 0;
  const fatigue = fatigueLevel();
  player.visualRoot.rotation.x = fatigue * 0.035;
  player.visualRoot.rotation.z = (targetX - player.root.position.x) * -0.032 + Math.sin(distance * 0.2) * fatigue * 0.018;

  eatPulse = Math.max(0, eatPulse - delta * 4.2);
  hurtPulse = Math.max(0, hurtPulse - delta * 3.4);
  updatePlayerShape();
  keepRunAlive(player);

  roadSegments.forEach((segment) => {
    segment.position.z -= worldSpeed * delta;
    if (segment.position.z < -ROAD_SEGMENT_LENGTH) {
      segment.position.z += ROAD_SEGMENT_LENGTH * ROAD_SEGMENT_COUNT;
    }
  });

  foodItems.forEach((item) => {
    item.root.position.z -= worldSpeed * delta;
    item.root.rotation.y += delta * (item.data.kind === "healthy" ? 1.7 : 2.25);
    item.visualRoot.position.y = Math.sin(distance * 0.5 + item.bobOffset) * 0.05;
    item.hitCooldown = Math.max(0, item.hitCooldown - delta);

    let itemLaneIndex = 0;
    let itemLaneDistance = Number.POSITIVE_INFINITY;
    LANES.forEach((laneX, laneIndex) => {
      const laneDistance = Math.abs(item.root.position.x - laneX);
      if (laneDistance < itemLaneDistance) {
        itemLaneDistance = laneDistance;
        itemLaneIndex = laneIndex;
      }
    });
    const isSameIntendedLane = itemLaneIndex === targetLaneIndex;
    const isOnApproach = item.root.position.z > PLAYER_Z + 1.15 && item.root.position.z < PLAYER_Z + 8.5;
    if (isOnApproach && isSameIntendedLane) {
      item.dodgeEligible = true;
    }

    if (item.root.position.z < -5.2) {
      avoidFood(item);
      return;
    }

    const dx = Math.abs(player.root.position.x - item.root.position.x);
    const dz = Math.abs(player.root.position.z - item.root.position.z);
    const isLowEnoughToEat = jumpTime <= 0 && player.root.position.y <= FOOD_EAT_MAX_PLAYER_Y;

    // Tight lane-aware collision: adjacent-lane objects must not be collected just because
    // their visual model is large. The player must be in the same intended lane and close
    // to the item's center in both X and Z.
    if (isLowEnoughToEat && isSameIntendedLane && dx < FOOD_COLLECT_X && dz < FOOD_COLLECT_Z && item.hitCooldown <= 0) {
      item.hitCooldown = 0.4;
      eatFood(item);
    }
  });

  obstacleItems.forEach((item) => {
    item.root.position.z -= worldSpeed * delta;
    if (item.kind === "cone") item.root.rotation.y += delta * 0.55;
    item.visualRoot.position.y = Math.sin(distance * 0.34 + item.bobOffset) * 0.015;
    item.hitCooldown = Math.max(0, item.hitCooldown - delta);

    let obstacleLaneIndex = 0;
    let obstacleLaneDistance = Number.POSITIVE_INFINITY;
    LANES.forEach((laneX, laneIndex) => {
      const laneDistance = Math.abs(item.root.position.x - laneX);
      if (laneDistance < obstacleLaneDistance) {
        obstacleLaneDistance = laneDistance;
        obstacleLaneIndex = laneIndex;
      }
    });
    const obstacleSameIntendedLane = obstacleLaneIndex === targetLaneIndex;
    const obstacleOnApproach = item.root.position.z > PLAYER_Z + 1.0 && item.root.position.z < PLAYER_Z + 8.0;
    if (obstacleOnApproach && obstacleSameIntendedLane) {
      item.dodgeEligible = true;
    }

    if (item.root.position.z < -7) {
      if (item.dodgeEligible) {
        addScore(34, true);
        showFloatText("جاخالی واقعی +34", "good");
      }
      resetObstacle(item);
      return;
    }

    const dx = Math.abs(player.root.position.x - item.root.position.x);
    const dz = Math.abs(player.root.position.z - item.root.position.z);
    const isHighEnoughToClear = player.root.position.y >= OBSTACLE_CLEAR_MIN_PLAYER_Y;
    if (dx < OBSTACLE_HIT_X && dz < OBSTACLE_HIT_Z && item.hitCooldown <= 0) {
      item.hitCooldown = 0.6;
      if (isHighEnoughToClear) {
        // Jumping clears the obstacle; it should not be treated as a hit or eaten/collected.
        addScore(85, true);
        energy = clamp(energy - 2, 0, ENERGY_LIMIT);
        showFloatText("پرش موفق +85", "good");
        resetObstacle(item);
      } else {
        hitObstacle(item);
      }
    }
  });

  gymZone.root.position.z -= worldSpeed * delta;
  gymZone.textCooldown = Math.max(0, gymZone.textCooldown - delta);
  if (gymZone.root.position.z < -9) {
    resetGymZone(gymZone);
  }
  const inGymZone = Math.abs(player.root.position.z - gymZone.root.position.z) < GYM_ZONE_LENGTH * 0.5 && player.root.position.y < 0.45;
  if (inGymZone) {
    calories = clamp(calories - GYM_BURN_PER_SECOND * delta, 80, CALORIE_LIMIT + 160);
    energy = clamp(energy - 1.8 * delta, 0, ENERGY_LIMIT);
    addScore(40 * delta, true);
    if (gymZone.textCooldown <= 0) {
      showFloatText("منطقه باشگاه: کالری می‌سوزد", "good");
      gymZone.textCooldown = 1.1;
    }
  }

  if (calories > CALORIE_LIMIT) {
    endGame("کالری از حد مجاز رد شد. خوراکی های پرکالری را بیشتر جاخالی بده.", "calorie");
  }

  if (energy <= 0) {
    endGame("از شدت گرسنگی بیهوش شدی. فقط نخوردن کافی نیست؛ باید انرژی و کالری را در رنج سالم نگه داری.", "starvation");
  }

  updateHud();
});

engine.runRenderLoop(() => {
  scene.render();
});

window.addEventListener("resize", () => {
  updateAppHeight();
  configureCameraForViewport();
  engine.resize();
});

window.addEventListener("orientationchange", () => {
  window.setTimeout(() => {
    updateAppHeight();
    configureCameraForViewport();
    engine.resize();
  }, 180);
});

window.visualViewport?.addEventListener("resize", () => {
  updateAppHeight();
  configureCameraForViewport();
  engine.resize();
});

bootLog("main.ts setup completed");
updateModelStatus();
updateHud();
