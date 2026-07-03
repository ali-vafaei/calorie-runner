export type LaneIndex = 0 | 1 | 2;
export type FoodKind = "healthy" | "junk" | "water" | "power";
export type GameOverReason = "calorie" | "energy" | "hit";

export interface FeatureFlags {
  debug: boolean;
  lite: boolean;
  noCity: boolean;
  noFoodModels: boolean;
  noPlayerModel: boolean;
}

export interface FoodConfig {
  id: string;
  label: string;
  kind: FoodKind;
  calories: number;
  energy: number;
  score: number;
  radius: number;
  collisionRadius: number;
  fallbackShape: "sphere" | "bottle" | "disc" | "box" | "banana" | "bowl" | "burger" | "capsule" | "bolt";
  modelFile?: string;
  modelScale?: number;
  modelYOffset?: number;
  modelRotation?: { x?: number; y?: number; z?: number };
}

export const VERSION = "v6.11.0 Vivid Food + Lightning Power";
export const LANES = [-1.7, 0, 1.7] as const;
export const PLAYER_Z = -1.55;
export const START_CALORIES = 220;
export const CALORIE_LIMIT = 650;
export const START_ENERGY = 72;
export const ENERGY_LIMIT = 100;
export const IDEAL_MIN = 150;
export const IDEAL_MAX = 470;
export const BASE_SPEED = 10.5;
export const MAX_SPEED = 20;
export const MIN_SPEED = 6.5;
export const ROAD_LENGTH = 34;
export const ROAD_COUNT = 7;
export const FOOD_COUNT = 15;
export const OBSTACLE_COUNT = 5;
export const JUMP_DURATION = 0.62;
export const JUMP_HEIGHT = 1.38;
export const ASSET_TIMEOUT_MS = 6500;

export function readFeatureFlags(search = window.location.search): FeatureFlags {
  const params = new URLSearchParams(search);
  const has = (key: string) => params.has(key) && params.get(key) !== "0";
  const lite = has("lite");
  return {
    debug: has("debug"),
    lite,
    noCity: lite || has("noCity"),
    noFoodModels: lite || has("noFoodModels"),
    noPlayerModel: lite || has("noPlayerModel")
  };
}

export const FOOD_CONFIGS: FoodConfig[] = [
  {
    id: "banana",
    label: "موز",
    kind: "healthy",
    calories: -25,
    energy: 9,
    score: 105,
    radius: 0.48,
    collisionRadius: 0.52,
    fallbackShape: "banana",
    modelFile: "banana.glb",
    modelScale: 0.52,
    modelYOffset: 0.16
  },
  {
    id: "salad",
    label: "سالاد",
    kind: "healthy",
    calories: -55,
    energy: 6,
    score: 125,
    radius: 0.56,
    collisionRadius: 0.58,
    fallbackShape: "bowl",
    modelFile: "salad.glb",
    modelScale: 0.5,
    modelYOffset: 0.15
  },
  {
    id: "carrot",
    label: "هویج",
    kind: "healthy",
    calories: -35,
    energy: 5,
    score: 110,
    radius: 0.46,
    collisionRadius: 0.48,
    fallbackShape: "capsule",
    modelFile: "carrot.glb",
    modelScale: 0.52,
    modelYOffset: 0.16
  },
  {
    id: "water",
    label: "آب",
    kind: "water",
    calories: -25,
    energy: 18,
    score: 150,
    radius: 0.46,
    collisionRadius: 0.48,
    fallbackShape: "bottle",
    modelFile: "soda-bottle.glb",
    modelScale: 0.72,
    modelYOffset: 0.1
  },
  {
    id: "burger",
    label: "برگر",
    kind: "junk",
    calories: 105,
    energy: 14,
    score: 45,
    radius: 0.58,
    collisionRadius: 0.62,
    fallbackShape: "burger",
    modelFile: "burger.glb",
    modelScale: 0.48,
    modelYOffset: 0.14
  },
  {
    id: "fries",
    label: "سیب زمینی",
    kind: "junk",
    calories: 80,
    energy: 9,
    score: 35,
    radius: 0.52,
    collisionRadius: 0.55,
    fallbackShape: "box",
    modelFile: "fries.glb",
    modelScale: 0.5,
    modelYOffset: 0.15
  },
  {
    id: "donut",
    label: "دونات",
    kind: "junk",
    calories: 92,
    energy: 11,
    score: 40,
    radius: 0.5,
    collisionRadius: 0.52,
    fallbackShape: "disc",
    modelFile: "donut-sprinkles.glb",
    modelScale: 0.54,
    modelYOffset: 0.17
  },
  {
    id: "pizza",
    label: "پیتزا",
    kind: "junk",
    calories: 115,
    energy: 10,
    score: 38,
    radius: 0.54,
    collisionRadius: 0.56,
    fallbackShape: "disc",
    modelFile: "pizza.glb",
    modelScale: 0.5,
    modelYOffset: 0.15
  },
  {
    id: "bolt",
    label: "صاعقه",
    kind: "power",
    calories: -10,
    energy: 8,
    score: 240,
    radius: 0.45,
    collisionRadius: 0.48,
    fallbackShape: "bolt"
  }
];
