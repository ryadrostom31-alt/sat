/**
 * Tessellation des patchs Bézier bicubiques en Float32Array transférables
 * pour l'aperçu 3D Three.js (surface lisse à normales analytiques,
 * coutures iso-paramétriques et carte thermique d'écarts).
 *
 * Aucune dépendance React / DOM / Node / Three.js.
 */

import type { NurbsPreviewData } from '../mesh/types.ts';
import type { QuadPatchInput } from './brepBuilder.ts';
import type { DeviationMetrics } from './deviation.ts';

function evalPatchPosAndNormal(
  cp: QuadPatchInput['patch']['controlPoints'],
  u: number,
  v: number,
): { px: number; py: number; pz: number; nx: number; ny: number; nz: number } {
  const omU = 1 - u;
  const omV = 1 - v;
  const bu = [omU * omU * omU, 3 * omU * omU * u, 3 * omU * u * u, u * u * u];
  const bv = [omV * omV * omV, 3 * omV * omV * v, 3 * omV * v * v, v * v * v];
  const dbu = [-3 * omU * omU, 3 * omU * omU - 6 * omU * u, 6 * omU * u - 3 * u * u, 3 * u * u];
  const dbv = [-3 * omV * omV, 3 * omV * omV - 6 * omV * v, 6 * omV * v - 3 * v * v, 3 * v * v];

  let px = 0;
  let py = 0;
  let pz = 0;
  let sux = 0;
  let suy = 0;
  let suz = 0;
  let svx = 0;
  let svy = 0;
  let svz = 0;

  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const p = cp[j][i];
      const w = bu[i] * bv[j];
      const wu = dbu[i] * bv[j];
      const wv = bu[i] * dbv[j];
      px += w * p.x;
      py += w * p.y;
      pz += w * p.z;
      sux += wu * p.x;
      suy += wu * p.y;
      suz += wu * p.z;
      svx += wv * p.x;
      svy += wv * p.y;
      svz += wv * p.z;
    }
  }

  const nxRaw = suy * svz - suz * svy;
  const nyRaw = suz * svx - sux * svz;
  const nzRaw = sux * svy - suy * svx;
  const nLen = Math.hypot(nxRaw, nyRaw, nzRaw);
  if (nLen > 1e-12) {
    return {
      px,
      py,
      pz,
      nx: nxRaw / nLen,
      ny: nyRaw / nLen,
      nz: nzRaw / nLen,
    };
  }
  return { px, py, pz, nx: 0, ny: 1, nz: 0 };
}

function sampleDeviationBilinear(
  sampleDevs: Float32Array,
  patchIdx: number,
  samplesPerSide: number,
  u: number,
  v: number,
): number {
  if (samplesPerSide <= 0) return 0;
  const base = patchIdx * samplesPerSide * samplesPerSide;
  const fx = u * samplesPerSide - 0.5;
  const fy = v * samplesPerSide - 0.5;
  const x0 = Math.max(0, Math.min(samplesPerSide - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(samplesPerSide - 1, Math.floor(fy)));
  const x1 = Math.max(0, Math.min(samplesPerSide - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(samplesPerSide - 1, y0 + 1));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));

  const d00 = sampleDevs[base + y0 * samplesPerSide + x0] ?? 0;
  const d10 = sampleDevs[base + y0 * samplesPerSide + x1] ?? 0;
  const d01 = sampleDevs[base + y1 * samplesPerSide + x0] ?? 0;
  const d11 = sampleDevs[base + y1 * samplesPerSide + x1] ?? 0;

  const d0 = d00 + (d10 - d00) * tx;
  const d1 = d01 + (d11 - d01) * tx;
  return d0 + (d1 - d0) * ty;
}

/**
 * Construit les tableaux GPU transférables pour l'affichage 3D lisse et la heatmap d'écarts.
 */
export function buildNurbsPreviewData(
  patches: readonly QuadPatchInput[],
  deviation?: DeviationMetrics,
  samplesPerSide = 4,
): NurbsPreviewData {
  const patchCount = patches.length;
  // Adapte finement la tessellation au nombre de patchs pour garder une grande fluidité
  const segs = patchCount > 240 ? 5 : patchCount > 120 ? 6 : 8;
  const stride = segs + 1;

  const vertsPerPatch = stride * stride;
  const trisPerPatch = segs * segs * 2;
  const totalVerts = patchCount * vertsPerPatch;
  const totalTris = patchCount * trisPerPatch;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const deviations = new Float32Array(totalVerts);
  const indices = new Uint32Array(totalTris * 3);

  // 4 bords par patch × segs segments × 2 sommets × 3 coordonnées
  const seamSegments = new Float32Array(patchCount * 4 * segs * 6);
  let seamCursor = 0;

  let vOffset = 0;
  let iOffset = 0;
  const hasDev = deviation !== undefined && deviation.sampleDeviations.length > 0;

  for (let p = 0; p < patchCount; p++) {
    const cp = patches[p].patch.controlPoints;
    const baseVertex = vOffset;

    for (let j = 0; j < stride; j++) {
      const v = j / segs;
      for (let i = 0; i < stride; i++) {
        const u = i / segs;
        const { px, py, pz, nx, ny, nz } = evalPatchPosAndNormal(cp, u, v);
        const vo = vOffset * 3;
        positions[vo] = px;
        positions[vo + 1] = py;
        positions[vo + 2] = pz;
        normals[vo] = nx;
        normals[vo + 1] = ny;
        normals[vo + 2] = nz;
        if (hasDev) {
          deviations[vOffset] = sampleDeviationBilinear(
            deviation.sampleDeviations,
            p,
            samplesPerSide,
            u,
            v,
          );
        }
        vOffset++;
      }
    }

    for (let j = 0; j < segs; j++) {
      for (let i = 0; i < segs; i++) {
        const a = baseVertex + j * stride + i;
        const b = a + 1;
        const c = a + stride + 1;
        const d = a + stride;
        indices[iOffset++] = a;
        indices[iOffset++] = b;
        indices[iOffset++] = c;
        indices[iOffset++] = a;
        indices[iOffset++] = c;
        indices[iOffset++] = d;
      }
    }

    // Extraction des 4 courbes de couture iso-paramétriques du patch
    const pushEdge = (u0: number, v0: number, u1: number, v1: number): void => {
      for (let k = 0; k < segs; k++) {
        const t0 = k / segs;
        const t1 = (k + 1) / segs;
        const i0 = Math.round((u0 + (u1 - u0) * t0) * segs);
        const j0 = Math.round((v0 + (v1 - v0) * t0) * segs);
        const i1 = Math.round((u0 + (u1 - u0) * t1) * segs);
        const j1 = Math.round((v0 + (v1 - v0) * t1) * segs);
        const o0 = (baseVertex + j0 * stride + i0) * 3;
        const o1 = (baseVertex + j1 * stride + i1) * 3;
        seamSegments[seamCursor++] = positions[o0];
        seamSegments[seamCursor++] = positions[o0 + 1];
        seamSegments[seamCursor++] = positions[o0 + 2];
        seamSegments[seamCursor++] = positions[o1];
        seamSegments[seamCursor++] = positions[o1 + 1];
        seamSegments[seamCursor++] = positions[o1 + 2];
      }
    };

    pushEdge(0, 0, 1, 0);
    pushEdge(1, 0, 1, 1);
    pushEdge(1, 1, 0, 1);
    pushEdge(0, 1, 0, 0);
  }

  return {
    positions,
    normals,
    indices,
    seamSegments,
    deviations,
    maxDeviation: deviation?.maxDeviation ?? 0,
    patchCount,
  };
}
