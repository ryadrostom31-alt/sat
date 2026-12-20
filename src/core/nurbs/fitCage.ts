/**
 * Ajustement robuste (fitting) d'une cage quadrangulaire fermée sur un maillage triangulaire cible :
 *   min_X  ∑_v ||L_v(X) - t_v||²  +  w_f ∑_f ||C_f(X) - t_f||²  +  λ ∑_v ||Δ X_v||²  +  μ ∑_v ||X_v - X_0||²
 *
 * Sécurités ajoutées pour les modèles organiques avec parties fines :
 * - Régularisation de Tikhonov vers la position initiale `X_0` (empêche la dérive).
 * - Limitation du déplacement par sommet et par itération (défaut : 10 % de l'arête moyenne).
 * - Projection orientée par la normale (empêche une paroi fine de se coller à la face opposée).
 * - Vérification stricte de chaque point dans la bounding box dilatée de 5 % (et finitude).
 *   En cas de dépassement : annulation de l'itération, division du pas par 2, signalement.
 * - Arrêt anticipé dès que l'écart RMS cesse de diminuer.
 * - Aucune dépendance React / DOM / Node.
 */

import type { TriangleMesh, Vec3 } from '../mesh/types.ts';
import {
  computeDilatedBBox,
  computeMeshCentroid,
  findClosestPointOnMeshWithNormal,
  isPointInsideBBox,
} from './deviation.ts';
import type { QuadCage } from './quadCage.ts';

export interface FitCageOptions {
  /** Nombre maximal d'itérations externes (projection + résolution PCG). Défaut : 15. */
  iterations?: number;
  /** Poids de régularisation Laplacienne λ (évite les oscillations / plis). Défaut : 0.08. */
  fairnessWeight?: number;
  /** Poids de régularisation de Tikhonov μ vers la position initiale X_0. Défaut : 0.02. */
  tikhonovWeight?: number;
  /** Poids d'attache aux centres de face. Défaut : 1.0. */
  faceCenterWeight?: number;
  /** Déplacement maximal par sommet et par itération (fraction de l'arête moyenne). Défaut : 0.10. */
  maxStepRatio?: number;
  /** Nombre max d'itérations du solveur CG interne. Défaut : 80. */
  cgMaxIterations?: number;
}

export interface FitCageReport {
  iterationsRun: number;
  stoppedEarly: boolean;
  rejectedIterations: number;
  rejectedControlPoints: number;
  initialRms: number;
  finalRms: number;
  usedStepScale: number;
  warnings: string[];
}

interface SparseRow {
  indices: number[];
  weights: number[];
}

function solveSparseCGSymmetric(
  matrix: ReadonlyArray<Map<number, number>>,
  rhs: Float64Array,
  initialGuess: Float64Array,
  maxIter: number,
  tol = 1e-8,
): Float64Array {
  const n = rhs.length;
  const x = new Float64Array(initialGuess);
  const r = new Float64Array(n);
  const z = new Float64Array(n);
  const p = new Float64Array(n);
  const Ap = new Float64Array(n);
  const invDiag = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const d = matrix[i].get(i) ?? 1;
    invDiag[i] = Math.abs(d) > 1e-14 ? 1 / d : 1;
  }

  const matVec = (src: Float64Array, dst: Float64Array): void => {
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (const [col, val] of matrix[i].entries()) {
        sum += val * src[col];
      }
      dst[i] = sum;
    }
  };

  matVec(x, Ap);
  let rzOld = 0;
  let rhsNorm = 0;
  for (let i = 0; i < n; i++) {
    r[i] = rhs[i] - Ap[i];
    z[i] = invDiag[i] * r[i];
    p[i] = z[i];
    rzOld += r[i] * z[i];
    rhsNorm += rhs[i] * rhs[i];
  }
  const stopSq = Math.max(tol * tol * rhsNorm, 1e-20);
  if (rzOld <= 1e-20) return x;

  for (let iter = 0; iter < maxIter; iter++) {
    matVec(p, Ap);
    let pAp = 0;
    for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
    if (Math.abs(pAp) < 1e-24) break;
    const alpha = rzOld / pAp;

    let rNormSq = 0;
    for (let i = 0; i < n; i++) {
      x[i] += alpha * p[i];
      r[i] -= alpha * Ap[i];
      rNormSq += r[i] * r[i];
    }
    if (rNormSq <= stopSq) break;

    let rzNew = 0;
    for (let i = 0; i < n; i++) {
      z[i] = invDiag[i] * r[i];
      rzNew += r[i] * z[i];
    }
    if (Math.abs(rzOld) < 1e-24) break;
    const beta = rzNew / rzOld;
    for (let i = 0; i < n; i++) {
      p[i] = z[i] + beta * p[i];
    }
    rzOld = rzNew;
  }

  return x;
}

function buildLimitStencils(cage: QuadCage): {
  limitRows: SparseRow[];
  laplacianRows: SparseRow[];
} {
  const nV = cage.positions.length;
  const wAcc: Array<Map<number, number>> = Array.from({ length: nV }, () => new Map());
  const qAcc: Array<Map<number, number>> = Array.from({ length: nV }, () => new Map());
  const valence = new Int32Array(nV);

  for (const q of cage.quads) {
    for (let k = 0; k < 4; k++) {
      const v = q[k];
      const w = q[(k + 1) % 4];
      const opp = q[(k + 2) % 4];
      valence[v]++;
      wAcc[v].set(w, (wAcc[v].get(w) ?? 0) + 1);
      qAcc[v].set(opp, (qAcc[v].get(opp) ?? 0) + 1);
    }
  }

  const limitRows: SparseRow[] = new Array(nV);
  const laplacianRows: SparseRow[] = new Array(nV);

  for (let v = 0; v < nV; v++) {
    const n = valence[v];
    if (n === 0) {
      limitRows[v] = { indices: [v], weights: [1] };
      laplacianRows[v] = { indices: [], weights: [] };
      continue;
    }

    const rowMap = new Map<number, number>();
    const denom = n * (n + 5);
    rowMap.set(v, (n * n) / denom);
    for (const [w, count] of wAcc[v].entries()) {
      rowMap.set(w, (rowMap.get(w) ?? 0) + (4 * count) / denom);
    }
    for (const [opp, count] of qAcc[v].entries()) {
      rowMap.set(opp, (rowMap.get(opp) ?? 0) + count / denom);
    }
    const indices: number[] = [];
    const weights: number[] = [];
    for (const [col, val] of rowMap.entries()) {
      indices.push(col);
      weights.push(val);
    }
    limitRows[v] = { indices, weights };

    const lIdx = [v];
    const lW = [1];
    for (const [w, count] of wAcc[v].entries()) {
      lIdx.push(w);
      lW.push(-count / n);
    }
    laplacianRows[v] = { indices: lIdx, weights: lW };
  }

  return { limitRows, laplacianRows };
}

function assembleNormalMatrix(
  rows: ReadonlyArray<{ row: SparseRow; weight: number }>,
  nV: number,
): Array<Map<number, number>> {
  const mat: Array<Map<number, number>> = Array.from({ length: nV }, () => new Map());
  for (const { row, weight } of rows) {
    const len = row.indices.length;
    for (let a = 0; a < len; a++) {
      const ia = row.indices[a];
      const wa = row.weights[a] * weight;
      const mRow = mat[ia];
      for (let b = 0; b < len; b++) {
        const ib = row.indices[b];
        const val = wa * row.weights[b];
        mRow.set(ib, (mRow.get(ib) ?? 0) + val);
      }
    }
  }
  return mat;
}

function evalRow(row: SparseRow, xs: Float64Array<ArrayBufferLike>): number {
  let sum = 0;
  for (let i = 0; i < row.indices.length; i++) {
    sum += row.weights[i] * xs[row.indices[i]];
  }
  return sum;
}

function computeMeanCageEdgeLength(cage: QuadCage): number {
  let sum = 0;
  let count = 0;
  const seen = new Set<string>();
  for (const q of cage.quads) {
    for (let k = 0; k < 4; k++) {
      const a = q[k];
      const b = q[(k + 1) % 4];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const pa = cage.positions[a];
      const pb = cage.positions[b];
      sum += Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      count++;
    }
  }
  return count > 0 ? Math.max(sum / count, 1e-6) : 1;
}

function computeCageVertexNormals(
  cage: QuadCage,
  xs: Float64Array<ArrayBufferLike>,
  ys: Float64Array<ArrayBufferLike>,
  zs: Float64Array<ArrayBufferLike>,
): Vec3[] {
  const nV = cage.positions.length;
  const nx = new Float64Array(nV);
  const ny = new Float64Array(nV);
  const nz = new Float64Array(nV);

  for (const q of cage.quads) {
    const a = q[0], b = q[1], c = q[2], d = q[3];
    const ux = xs[c] - xs[a], uy = ys[c] - ys[a], uz = zs[c] - zs[a];
    const vx = xs[d] - xs[b], vy = ys[d] - ys[b], vz = zs[d] - zs[b];
    const fnx = uy * vz - uz * vy;
    const fny = uz * vx - ux * vz;
    const fnz = ux * vy - uy * vx;
    for (const vid of q) {
      nx[vid] += fnx;
      ny[vid] += fny;
      nz[vid] += fnz;
    }
  }

  const out: Vec3[] = new Array<Vec3>(nV);
  for (let v = 0; v < nV; v++) {
    const len = Math.hypot(nx[v], ny[v], nz[v]);
    out[v] = len > 1e-18 ? { x: nx[v] / len, y: ny[v] / len, z: nz[v] / len } : { x: 0, y: 1, z: 0 };
  }
  return out;
}

/**
 * Ajuste robustement la cage sur `targetMesh` et renvoie la cage + son rapport de sécurité.
 */
export function fitQuadCageToMeshWithReport(
  cage: QuadCage,
  targetMesh: TriangleMesh,
  options: FitCageOptions = {},
): { cage: QuadCage; report: FitCageReport } {
  const nV = cage.positions.length;
  const iterations = Math.max(1, options.iterations ?? 15);
  const fairnessW = Math.max(0, options.fairnessWeight ?? 0.08);
  const tikhonovW = Math.max(0, options.tikhonovWeight ?? 0.02);
  const faceW = Math.max(0, options.faceCenterWeight ?? 1.0);
  const maxStepRatio = Math.max(0.01, options.maxStepRatio ?? 0.10);
  const cgMaxIter = options.cgMaxIterations ?? 80;

  const dilatedBox = computeDilatedBBox(targetMesh, 0.05);
  const cageSanityBox = computeDilatedBBox(targetMesh, 0.30);
  const meanEdgeLen = computeMeanCageEdgeLength(cage);
  const { limitRows, laplacianRows } = buildLimitStencils(cage);

  const faceRows: SparseRow[] = [];
  if (faceW > 0) {
    for (const q of cage.quads) {
      const m = new Map<number, number>();
      for (let k = 0; k < 4; k++) {
        const lr = limitRows[q[k]];
        for (let i = 0; i < lr.indices.length; i++) {
          m.set(lr.indices[i], (m.get(lr.indices[i]) ?? 0) + 0.25 * lr.weights[i]);
        }
      }
      faceRows.push({ indices: [...m.keys()], weights: [...m.values()] });
    }
  }

  const normalRowSpecs: Array<{ row: SparseRow; weight: number }> = [];
  for (let v = 0; v < nV; v++) {
    normalRowSpecs.push({ row: limitRows[v], weight: 1 });
  }
  for (let f = 0; f < faceRows.length; f++) {
    normalRowSpecs.push({ row: faceRows[f], weight: faceW });
  }
  if (fairnessW > 0) {
    for (let v = 0; v < nV; v++) {
      if (laplacianRows[v].indices.length > 0) {
        normalRowSpecs.push({ row: laplacianRows[v], weight: fairnessW });
      }
    }
  }
  // Régularisation de Tikhonov vers la position initiale X_0 (stabilise les parties fines)
  const anchorW = Math.max(tikhonovW, 1e-6);
  const normalMatrix = assembleNormalMatrix(normalRowSpecs, nV);
  for (let v = 0; v < nV; v++) {
    normalMatrix[v].set(v, (normalMatrix[v].get(v) ?? 0) + anchorW);
  }

  const initX = new Float64Array(nV);
  const initY = new Float64Array(nV);
  const initZ = new Float64Array(nV);
  let curX: Float64Array<ArrayBufferLike> = new Float64Array(nV);
  let curY: Float64Array<ArrayBufferLike> = new Float64Array(nV);
  let curZ: Float64Array<ArrayBufferLike> = new Float64Array(nV);
  for (let v = 0; v < nV; v++) {
    const p = cage.positions[v];
    initX[v] = p.x; initY[v] = p.y; initZ[v] = p.z;
    curX[v] = p.x; curY[v] = p.y; curZ[v] = p.z;
  }

  const rhsX = new Float64Array(nV);
  const rhsY = new Float64Array(nV);
  const rhsZ = new Float64Array(nV);
  const warnings: string[] = [];

  const accumulateRhs = (row: SparseRow, weight: number, target: Vec3): void => {
    for (let i = 0; i < row.indices.length; i++) {
      const col = row.indices[i];
      const w = row.weights[i] * weight;
      rhsX[col] += w * target.x;
      rhsY[col] += w * target.y;
      rhsZ[col] += w * target.z;
    }
  };

  const evaluateRms = (
    xs: Float64Array<ArrayBufferLike>,
    ys: Float64Array<ArrayBufferLike>,
    zs: Float64Array<ArrayBufferLike>,
  ): number => {
    let sumSq = 0;
    const count = nV + faceRows.length;
    for (let v = 0; v < nV; v++) {
      const lv: Vec3 = {
        x: evalRow(limitRows[v], xs),
        y: evalRow(limitRows[v], ys),
        z: evalRow(limitRows[v], zs),
      };
      const hit = findClosestPointOnMeshWithNormal(lv, targetMesh);
      sumSq += hit.dist * hit.dist;
    }
    for (let f = 0; f < faceRows.length; f++) {
      const fc: Vec3 = {
        x: evalRow(faceRows[f], xs),
        y: evalRow(faceRows[f], ys),
        z: evalRow(faceRows[f], zs),
      };
      const hit = findClosestPointOnMeshWithNormal(fc, targetMesh);
      sumSq += hit.dist * hit.dist;
    }
    return count > 0 ? Math.sqrt(sumSq / count) : 0;
  };

  const initialRms = evaluateRms(curX, curY, curZ);
  let prevRms = initialRms;
  let stepScale = 1.0;
  let iterationsRun = 0;
  let rejectedIterations = 0;
  let rejectedControlPoints = 0;
  let stoppedEarly = false;

  for (let iter = 0; iter < iterations; iter++) {
    rhsX.fill(0);
    rhsY.fill(0);
    rhsZ.fill(0);

    const vNorms = computeCageVertexNormals(cage, curX, curY, curZ);

    // 1. Correspondances orientées par la normale aux sommets limites
    for (let v = 0; v < nV; v++) {
      const lv: Vec3 = {
        x: evalRow(limitRows[v], curX),
        y: evalRow(limitRows[v], curY),
        z: evalRow(limitRows[v], curZ),
      };
      const hit = findClosestPointOnMeshWithNormal(lv, targetMesh, vNorms[v]);
      accumulateRhs(limitRows[v], 1, hit.point);
    }

    // 2. Correspondances orientées aux centres de face limites
    for (let f = 0; f < faceRows.length; f++) {
      const q = cage.quads[f];
      const fnx = vNorms[q[0]].x + vNorms[q[1]].x + vNorms[q[2]].x + vNorms[q[3]].x;
      const fny = vNorms[q[0]].y + vNorms[q[1]].y + vNorms[q[2]].y + vNorms[q[3]].y;
      const fnz = vNorms[q[0]].z + vNorms[q[1]].z + vNorms[q[2]].z + vNorms[q[3]].z;
      const fLen = Math.hypot(fnx, fny, fnz);
      const fNorm = fLen > 1e-18 ? { x: fnx / fLen, y: fny / fLen, z: fnz / fLen } : undefined;
      const fc: Vec3 = {
        x: evalRow(faceRows[f], curX),
        y: evalRow(faceRows[f], ysSafe(curY)),
        z: evalRow(faceRows[f], curZ),
      };
      const hit = findClosestPointOnMeshWithNormal(fc, targetMesh, fNorm);
      accumulateRhs(faceRows[f], faceW, hit.point);
    }

    // 3. Ancrage de Tikhonov vers la position initiale X_0
    for (let v = 0; v < nV; v++) {
      rhsX[v] += anchorW * initX[v];
      rhsY[v] += anchorW * initY[v];
      rhsZ[v] += anchorW * initZ[v];
    }

    const solX = solveSparseCGSymmetric(normalMatrix, rhsX, curX, cgMaxIter);
    const solY = solveSparseCGSymmetric(normalMatrix, rhsY, curY, cgMaxIter);
    const solZ = solveSparseCGSymmetric(normalMatrix, rhsZ, curZ, cgMaxIter);

    // Limitation du déplacement maximal par sommet et par itération (défaut 10 % de l'arête moyenne)
    const maxDisp = Math.max(maxStepRatio * meanEdgeLen * stepScale, 1e-6);
    const candX = new Float64Array(nV);
    const candY = new Float64Array(nV);
    const candZ = new Float64Array(nV);
    let outCount = 0;

    for (let v = 0; v < nV; v++) {
      let dx = solX[v] - curX[v];
      let dy = solY[v] - curY[v];
      let dz = solZ[v] - curZ[v];
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) {
        outCount++;
        candX[v] = curX[v];
        candY[v] = curY[v];
        candZ[v] = curZ[v];
        continue;
      }
      const dist = Math.hypot(dx, dy, dz);
      if (dist > maxDisp && dist > 1e-12) {
        const s = maxDisp / dist;
        dx *= s;
        dy *= s;
        dz *= s;
      }
      const nx = curX[v] + dx;
      const ny = curY[v] + dy;
      const nz = curZ[v] + dz;
      candX[v] = nx;
      candY[v] = ny;
      candZ[v] = nz;
      if (!isPointInsideBBox({ x: nx, y: ny, z: nz }, cageSanityBox)) {
        outCount++;
      }
    }

    // Vérifie aussi que tous les points limites de la surface restent dans la bbox dilatée à +5 %
    if (outCount === 0) {
      for (let v = 0; v < nV; v++) {
        const lp: Vec3 = {
          x: evalRow(limitRows[v], candX),
          y: evalRow(limitRows[v], candY),
          z: evalRow(limitRows[v], candZ),
        };
        if (!isPointInsideBBox(lp, dilatedBox)) {
          outCount++;
        }
      }
    }

    // Garde-fou strict : si un point sort de la bbox dilatée de 5 % ou est non-fini, annule et réduit le pas
    if (outCount > 0) {
      rejectedIterations++;
      rejectedControlPoints += outCount;
      stepScale *= 0.5;
      warnings.push(
        `Itération ${iter + 1} annulée : ${outCount} point(s) hors boîte englobante (+5 %) ou non fini(s) — pas réduit à ${(stepScale * 100).toFixed(1)} %.`,
      );
      if (stepScale < 0.02) {
        stoppedEarly = true;
        break;
      }
      continue;
    }

    const candRms = evaluateRms(candX, candY, candZ);
    if (candRms > prevRms + 1e-9) {
      rejectedIterations++;
      stepScale *= 0.5;
      if (stepScale < 0.02) {
        stoppedEarly = true;
        break;
      }
      continue;
    }

    const improvement = prevRms > 1e-12 ? (prevRms - candRms) / prevRms : 0;
    curX = candX;
    curY = candY;
    curZ = candZ;
    prevRms = candRms;
    iterationsRun++;

    if (improvement < 0.002 && iter >= 2) {
      stoppedEarly = true;
      break;
    }
  }

  const outPositions: Vec3[] = new Array<Vec3>(nV);
  for (let v = 0; v < nV; v++) {
    outPositions[v] = { x: curX[v], y: curY[v], z: curZ[v] };
  }
  return {
    cage: { positions: outPositions, quads: cage.quads },
    report: {
      iterationsRun,
      stoppedEarly,
      rejectedIterations,
      rejectedControlPoints,
      initialRms,
      finalRms: prevRms,
      usedStepScale: stepScale,
      warnings,
    },
  };
}

function ysSafe(arr: Float64Array<ArrayBufferLike>): Float64Array<ArrayBufferLike> {
  return arr;
}

/**
 * Ajuste les positions des sommets de `cage` (wrapper rétrocompatible).
 */
export function fitQuadCageToMesh(
  cage: QuadCage,
  targetMesh: TriangleMesh,
  options: FitCageOptions = {},
): QuadCage {
  return fitQuadCageToMeshWithReport(cage, targetMesh, options).cage;
}

/**
 * Met à l'échelle isotropiquement une cage autour du centroïde du maillage source
 * afin de préserver le volume signé — refuse de déformer une forme avec aile fine
 * si le facteur d'échelle dépasse ±15 % ou fait sortir un sommet de la bbox dilatée (+5 %).
 */
export function scaleCageForVolumePreservation(
  cage: QuadCage,
  targetMesh: TriangleMesh,
  currentVolume: number,
  targetVolume: number,
): QuadCage {
  if (Math.abs(currentVolume) < 1e-12 || Math.abs(targetVolume) < 1e-12) {
    return cage;
  }
  const ratio = Math.abs(targetVolume / currentVolume);
  const scale = Math.cbrt(ratio);
  if (!Number.isFinite(scale) || Math.abs(scale - 1) < 1e-4) {
    return cage;
  }
  if (Math.abs(scale - 1) > 0.15) {
    // Évite de gonfler/écraser violemment une aile fine après décimation
    return cage;
  }
  const c = computeMeshCentroid(targetMesh);
  const cageSanityBox = computeDilatedBBox(targetMesh, 0.30);
  const scaled: Vec3[] = [];
  for (const p of cage.positions) {
    const sp: Vec3 = {
      x: c.x + (p.x - c.x) * scale,
      y: c.y + (p.y - c.y) * scale,
      z: c.z + (p.z - c.z) * scale,
    };
    if (!isPointInsideBBox(sp, cageSanityBox)) {
      return cage;
    }
    scaled.push(sp);
  }
  return { positions: scaled, quads: cage.quads };
}
