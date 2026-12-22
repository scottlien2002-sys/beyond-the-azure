/**
 * Stage 5.5 (B-008): brush that hides the player, the road ahead or an enemy shrinks out of the way.
 * Reported from an iPhone: "草叢太多擋住視線，看不到路跟怪物". The forest keeps its density; only the bushes that sit
 * between the lens and what the player has to see are made small, by a factor that is a continuous function of the
 * positions (nothing pops).
 */
export interface Sight {
  cam: [number, number];
  player: [number, number];
  /** enemies the player should be able to see (near or aware) */
  enemies: [number, number][];
}

export const SIGHT = {
  /** close to the lens: the bushes that fill the whole screen */
  camNear: 3.0, camFar: 7.0, camMin: 0.12,
  /** the line lens → player */
  lineNear: 1.1, lineFar: 2.8, lineMin: 0.12,
  /** around the player */
  playerNear: 1.6, playerFar: 3.6, playerMin: 0.3,
  /** around an enemy, and along the line lens → enemy */
  enemyNear: 1.4, enemyFar: 3.2, enemyMin: 0.3,
  enemyLineNear: 0.9, enemyLineFar: 2.2, enemyLineMin: 0.25,
} as const;

const smooth = (t: number): number => { const k = t <= 0 ? 0 : t >= 1 ? 1 : t; return k * k * (3 - 2 * k); };
const ramp = (d: number, near: number, far: number, min: number): number => min + (1 - min) * smooth((d - near) / (far - near));
/** distance from (x,z) to the segment a→b */
export function segDist(x: number, z: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
  const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

/** scale factor (SIGHT.*Min … 1) for a bush at (x,z) */
export function sightScale(x: number, z: number, s: Sight): number {
  let f = ramp(Math.hypot(x - s.cam[0], z - s.cam[1]), SIGHT.camNear, SIGHT.camFar, SIGHT.camMin);
  f = Math.min(f, ramp(segDist(x, z, s.cam, s.player), SIGHT.lineNear, SIGHT.lineFar, SIGHT.lineMin));
  f = Math.min(f, ramp(Math.hypot(x - s.player[0], z - s.player[1]), SIGHT.playerNear, SIGHT.playerFar, SIGHT.playerMin));
  for (const e of s.enemies) {
    f = Math.min(f, ramp(Math.hypot(x - e[0], z - e[1]), SIGHT.enemyNear, SIGHT.enemyFar, SIGHT.enemyMin));
    f = Math.min(f, ramp(segDist(x, z, s.cam, e), SIGHT.enemyLineNear, SIGHT.enemyLineFar, SIGHT.enemyLineMin));
  }
  return f;
}
