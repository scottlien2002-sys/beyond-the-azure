/**
 * Stage 2 — fixed art-review viewpoints of the Emerald Forest (engine-independent).
 * bearingDeg: 0 = north (+Z), 90 = east (+X). The camera orbits the target (ArcRotate), so the
 * target is placed at eye height above the terrain and the camera sits `r` metres behind it.
 */
import { LANDMARKS } from "./emeraldTerrain.ts";

export type ForestViewId = "fOverview" | "fSpawn" | "fRoad" | "fTrail" | "fDense" | "fOpen" | "fClearing" | "fHills" | "fRocks" | "fStream";
export interface ForestView {
  id: ForestViewId;
  label: string;
  x: number;
  z: number;
  /** target height above the ground */
  eye: number;
  bearingDeg: number;
  r: number;
  beta: number;
}

export const FOREST_VIEWS: readonly ForestView[] = [
  { id: "fOverview", label: "地圖全景", x: 0, z: -5, eye: 0, bearingDeg: 20, r: 125, beta: 0.95 },
  { id: "fSpawn", label: "出生區（朝東北）", x: LANDMARKS.spawn.x + 3, z: LANDMARKS.spawn.z + 3, eye: 1.6, bearingDeg: 45, r: 6, beta: 1.42 },
  { id: "fRoad", label: "石板主道路（REF-001 視點）", x: LANDMARKS.refView.x, z: LANDMARKS.refView.z, eye: 1.6, bearingDeg: 30, r: 6, beta: 1.42 },
  { id: "fTrail", label: "泥土支線", x: -51, z: -30, eye: 1.6, bearingDeg: 10, r: 6, beta: 1.42 },
  { id: "fDense", label: "密林", x: -15, z: 40, eye: 1.6, bearingDeg: 200, r: 6, beta: 1.42 },
  { id: "fOpen", label: "疏林", x: 45, z: -40, eye: 1.6, bearingDeg: 300, r: 6, beta: 1.42 },
  { id: "fClearing", label: "巨樹丘空地", x: LANDMARKS.giantTree.x + 10, z: LANDMARKS.giantTree.z - 10, eye: 1.6, bearingDeg: 315, r: 8, beta: 1.38 },
  { id: "fHills", label: "北側丘陵與崖壁", x: 5, z: 35, eye: 2, bearingDeg: 10, r: 14, beta: 1.3 },
  { id: "fRocks", label: "岩石區", x: LANDMARKS.rocks.x + 9, z: LANDMARKS.rocks.z - 6, eye: 1.6, bearingDeg: 300, r: 7, beta: 1.38 },
  { id: "fStream", label: "溪流河床預留（石橋位置）", x: 22, z: -8, eye: 1.8, bearingDeg: 20, r: 7, beta: 1.36 },
];

/** ArcRotate alpha for a viewing bearing (camera placed behind the target). */
export function alphaForBearing(bearingDeg: number): number {
  const t = (bearingDeg * Math.PI) / 180;
  return Math.atan2(-Math.cos(t), -Math.sin(t));
}
