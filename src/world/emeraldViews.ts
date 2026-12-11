/**
 * Stage 2 — fixed art-review viewpoints of the Emerald Forest (engine-independent).
 * bearingDeg: 0 = north (+Z), 90 = east (+X). The camera orbits the target (ArcRotate), so the
 * target is placed at eye height above the terrain and the camera sits `r` metres behind it.
 */
import { LANDMARKS } from "./emeraldTerrain.ts";

export type ForestViewId = "fOverview" | "fSpawn" | "fRoad" | "fTrail" | "fDense" | "fOpen" | "fClearing" | "fHills" | "fRocks" | "fStream" | "wStream" | "wWater" | "wFall" | "wBridge" | "wBridgeSide" | "wBridgeDeck" | "wMill" | "wWheel" | "wCastle";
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
  { id: "fOverview", label: "地圖全景", x: 0, z: -5, eye: 0, bearingDeg: 20, r: 100, beta: 0.78 },
  { id: "fSpawn", label: "出生區（朝東北）", x: LANDMARKS.spawn.x + 3, z: LANDMARKS.spawn.z + 3, eye: 1.6, bearingDeg: 45, r: 6, beta: 1.42 },
  { id: "fRoad", label: "石板主道路（REF-001 視點）", x: LANDMARKS.refView.x, z: LANDMARKS.refView.z, eye: 1.6, bearingDeg: 30, r: 6, beta: 1.42 },
  { id: "fTrail", label: "泥土支線", x: -51, z: -30, eye: 1.6, bearingDeg: 10, r: 6, beta: 1.42 },
  { id: "fDense", label: "密林", x: -15, z: 40, eye: 1.6, bearingDeg: 200, r: 6, beta: 1.42 },
  { id: "fOpen", label: "疏林", x: 45, z: -40, eye: 1.6, bearingDeg: 300, r: 6, beta: 1.42 },
  { id: "fClearing", label: "巨樹丘空地", x: LANDMARKS.giantTree.x + 10, z: LANDMARKS.giantTree.z - 10, eye: 1.6, bearingDeg: 315, r: 8, beta: 1.38 },
  { id: "fHills", label: "北側丘陵與崖壁", x: 5, z: 35, eye: 2, bearingDeg: 10, r: 14, beta: 1.3 },
  { id: "fRocks", label: "岩石區", x: LANDMARKS.rocks.x + 9, z: LANDMARKS.rocks.z - 6, eye: 1.6, bearingDeg: 300, r: 7, beta: 1.38 },
  { id: "fStream", label: "溪流與石橋（下游望）", x: 22, z: -8, eye: 1.8, bearingDeg: 20, r: 7, beta: 1.36 },
  // Stage 3 viewpoints (water, bridge, mill, castle) — not part of the Stage 2 tree-clearance set
  { id: "wStream", label: "溪流近景（上游望）", x: 26.4, z: -24, eye: 1.4, bearingDeg: 15, r: 4.5, beta: 1.36 },
  { id: "wWater", label: "水面近景", x: 26.3, z: -15, eye: 1.2, bearingDeg: 75, r: 3, beta: 1.05 },
  { id: "wFall", label: "北側小瀑布", x: 31, z: 57, eye: 2, bearingDeg: 0, r: 6, beta: 1.42 },
  { id: "wBridge", label: "石橋正面（下游望）", x: 27.2, z: -7.5, eye: 1.6, bearingDeg: 10, r: 5, beta: 1.42 },
  { id: "wBridgeSide", label: "石橋側面", x: 36, z: 13, eye: 1.6, bearingDeg: 225, r: 6, beta: 1.4 },
  { id: "wBridgeDeck", label: "橋面", x: 30.6, z: 5.6, eye: 1.6, bearingDeg: 250, r: 4, beta: 1.45 },
  { id: "wMill", label: "水車屋全景", x: 22, z: -14.5, eye: 1.7, bearingDeg: 330, r: 9, beta: 1.38 },
  { id: "wWheel", label: "水車與水面", x: 23.2, z: -1.6, eye: 1.4, bearingDeg: 240, r: 3.5, beta: 1.32 },
  { id: "wCastle", label: "城堡與瀑布遠景（高處）", x: 38, z: 40, eye: 26, bearingDeg: 45, r: 10, beta: 1.52 },
];
/** the Stage 2 views whose sight lines were cleared of trees (frozen: changing it would move trees) */
export const STAGE2_VIEW_IDS: readonly ForestViewId[] = ["fOverview", "fSpawn", "fRoad", "fTrail", "fDense", "fOpen", "fClearing", "fHills", "fRocks", "fStream"];

/** ArcRotate alpha for a viewing bearing (camera placed behind the target). */
export function alphaForBearing(bearingDeg: number): number {
  const t = (bearingDeg * Math.PI) / 180;
  return Math.atan2(-Math.cos(t), -Math.sin(t));
}
