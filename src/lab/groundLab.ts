/**
 * Stage 1.4 — formal ground materials test area (NOT the Stage 2 forest map).
 * Five Poly Haven CC0 materials (KTX2, real-world UV scale) and low-cost blending:
 * layered meshes whose opacity comes from procedural masks (DynamicTexture on uv2) or vertex
 * alpha (boulders). No custom shaders. The area is built on first entry and fully released on
 * exit (materials, cached GPU textures, masks, meshes) — the residency pattern Stage 1.5 uses.
 */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { LabAsset } from "../assets/labAssets.ts";
import { GroundKit, GROUND_Y as Y } from "./groundKit.ts";
import { GROUND_ZONES, GROUND_SLOT_IDS, type GroundSlot } from "./groundLayout.ts";

export interface GroundInfo {
  built: boolean;
  builds: number;
  releases: number;
  materials: string[];
  meshes: number;
  masks: number;
  variationEnabled: boolean;
  slots: { slot: GroundSlot; id: string; polyhavenId: string; realSizeM: [number, number]; ktx2: boolean }[];
  lastBuildMs: number | null;
}

export class GroundLab extends GroundKit {
  private variationMeshes: Mesh[] = [];
  variationEnabled = true;
  builds = 0;
  releases = 0;
  lastBuildMs: number | null = null;
  built = false;

  async build(): Promise<void> {
    if (this.built) return;
    const t0 = performance.now();
    if (!(await this.loadManifest())) throw new Error("ground-assets.json 無法載入");
    const add = (m: Mesh, cast = false) => this.add(m, cast);
    const R = (s: GroundSlot) => this.realSize(s);

    // G1 samples: five 4×4 m tiles, one per formal material
    const g1 = GROUND_ZONES[0]!;
    (["grass", "dirt", "rock", "moss", "path"] as GroundSlot[]).forEach((slot, i) => {
      const t = add(this.patch(`ground:sample:${slot}`, g1.x - 9.6 + i * 4.8, g1.z, 4, 4, R(slot)));
      t.material = this.mat(slot);
    });

    // G2 grass ↔ dirt: dirt base + grass overlay with a soft noisy boundary
    const g2 = GROUND_ZONES[1]!;
    add(this.patch("ground:blend:dirt", g2.x, g2.z, 14, 14, R("dirt"))).material = this.mat("dirt");
    add(this.patch("ground:blend:grass", g2.x, g2.z, 14, 14, R("grass"), { y: Y + 0.002 })).material = this.overlay("grass", "ground:grass:blend", this.mask("blend", 11));

    // G3 rock ↔ moss: boulders on grass/dirt; moss overlay with vertex alpha (top-facing + noise)
    const g3 = GROUND_ZONES[2]!;
    add(this.patch("ground:rock:dirt", g3.x, g3.z, 14, 12, R("dirt"))).material = this.mat("dirt");
    add(this.patch("ground:rock:grass", g3.x, g3.z, 14, 12, R("grass"), { y: Y + 0.002 })).material = this.overlay("grass", "ground:grass:rockfield", this.mask("patches", 13));
    const mossMat = this.overlay("moss", "ground:moss:overlay", null, true);
    [
      [-2.2, -0.5, 1.1, 3],
      [1.4, 0.8, 0.8, 7],
      [3.2, -1.6, 0.55, 9],
      [-0.4, 2.2, 0.45, 15],
    ].forEach(([dx, dz, r, seed], i) => {
      const rock = add(this.boulder(`ground:boulder${i}`, g3.x + dx!, g3.z + dz!, r!, seed!, R("rock")), true);
      rock.material = this.mat("rock");
      add(this.mossCover(rock, seed!, mossMat));
    });

    // G4 old stone path through grass, worn verges and dirt worn into its centre
    const g4 = GROUND_ZONES[3]!;
    add(this.patch("ground:path:dirt", g4.x, g4.z, 12, 24, R("dirt"))).material = this.mat("dirt");
    add(this.patch("ground:path:grass", g4.x, g4.z, 12, 24, R("grass"), { y: Y + 0.002 })).material = this.overlay("grass", "ground:grass:verge", this.mask("grassAroundPath", 17));
    add(this.patch("ground:path:stones", g4.x, g4.z, 12, 24, R("path"), { y: Y + 0.004 })).material = this.overlay("path", "ground:path:stones", this.mask("pathEdge", 17));
    add(this.patch("ground:path:wear", g4.x, g4.z, 12, 24, R("dirt"), { y: Y + 0.006, rot: 0.4 })).material = this.overlay("dirt", "ground:dirt:wear", this.mask("pathWear", 17));

    // G5 large field: base grass + rotated/rescaled grass variation layer + sparse dirt patches
    const g5 = GROUND_ZONES[4]!;
    add(this.patch("ground:field:grass", g5.x, g5.z, 36, 36, R("grass"))).material = this.mat("grass");
    const varLayer = add(this.patch("ground:field:variation", g5.x, g5.z, 36, 36, R("grass"), { y: Y + 0.002, rot: 0.61, scale: 1.73 }));
    varLayer.material = this.overlay("grass", "ground:grass:variation", this.mask("variation", 19));
    const patches = add(this.patch("ground:field:patches", g5.x, g5.z, 36, 36, R("dirt"), { y: Y + 0.004, rot: 1.1 }));
    patches.material = this.overlay("dirt", "ground:dirt:patches", this.mask("patches", 23));
    this.variationMeshes = [varLayer, patches];
    this.setVariation(this.variationEnabled);

    this.built = true;
    this.builds++;
    this.lastBuildMs = performance.now() - t0;
  }

  setVariation(on: boolean): void {
    this.variationEnabled = on;
    for (const m of this.variationMeshes) m.setEnabled(on);
  }

  /** Release everything this area created (GPU textures go back to the cache's refcount 0 → disposed). */
  release(): void {
    if (!this.built) return;
    this.releaseAll();
    this.variationMeshes = [];
    this.built = false;
    this.releases++;
  }

  info(): GroundInfo {
    const slots = (["grass", "dirt", "rock", "moss", "path"] as GroundSlot[]).flatMap((slot) => {
      const a = this.manifest?.assets.find((x) => x.labId === GROUND_SLOT_IDS[slot]) as (LabAsset & { realSizeM?: [number, number] }) | undefined;
      return a ? [{ slot, id: a.labId, polyhavenId: a.polyhavenId, realSizeM: a.realSizeM ?? [0, 0], ktx2: a.files.every((f) => !!f.ktx2) }] : [];
    });
    return { built: this.built, builds: this.builds, releases: this.releases, materials: [...this.matNames], meshes: this.meshes.length, masks: this.masks.length, variationEnabled: this.variationEnabled, slots, lastBuildMs: this.lastBuildMs };
  }
}
