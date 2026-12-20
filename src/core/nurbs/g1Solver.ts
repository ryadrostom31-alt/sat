/**
 * Solveur G1 exact par patch (système linéaire symétrique 12×12 par face) :
 * ajuste uniquement les 4 points de contrôle intérieurs `[P11, P12, P22, P21]` de chaque
 * patch bicubique afin que la dérivée transverse soit orthogonale à un ruban normal
 * unitaire partagé `N_e(s)` le long des 4 arêtes (`d_e(s) · N_e(s) = 0`).
 *
 * Garanties :
 * - Les 12 points de contrôle de bord et les 4 coins ne sont JAMAIS modifiés :
 *   l'écart G0 reste strictement égal à `0`.
 * - Les arêtes déjà tangentes (ex. zone régulière C2 de valence 4) ne sont pas dégradées.
 * - Aucune dépendance React / DOM / Node.
 */

import type { Vec3 } from '../mesh/types.ts';
import type { QuadPatchInput } from './brepBuilder.ts';
import type { BicubicBezierPatch } from './types.ts';

function solveLinearSystem(A: Float64Array[], b: Float64Array): Float64Array {
  const n = b.length;
  const M: Float64Array[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const row = new Float64Array(n + 1);
    row.set(A[i], 0);
    row[n] = b[i];
    M[i] = row;
  }

  for (let col = 0; col < n; col++) {
    let piv = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        piv = r;
      }
    }
    if (piv !== col) {
      const tmp = M[col];
      M[col] = M[piv];
      M[piv] = tmp;
    }
    const diag = M[col][col];
    if (Math.abs(diag) < 1e-18) continue;
    const inv = 1 / diag;
    for (let j = col; j <= n; j++) M[col][j] *= inv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = M[i][n];
  return x;
}

function evalSurfaceNormal(patch: BicubicBezierPatch, u: number, v: number): Vec3 {
  const omU = 1 - u;
  const omV = 1 - v;
  const bu = [omU * omU * omU, 3 * omU * omU * u, 3 * omU * u * u, u * u * u];
  const bv = [omV * omV * omV, 3 * omV * omV * v, 3 * omV * v * v, v * v * v];
  const dbu = [-3 * omU * omU, 3 * omU * omU - 6 * omU * u, 6 * omU * u - 3 * u * u, 3 * u * u];
  const dbv = [-3 * omV * omV, 3 * omV * omV - 6 * omV * v, 6 * omV * v - 3 * v * v, 3 * v * v];

  const cp = patch.controlPoints;
  let sux = 0, suy = 0, suz = 0;
  let svx = 0, svy = 0, svz = 0;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const p = cp[j][i];
      const wu = dbu[i] * bv[j];
      const wv = bu[i] * dbv[j];
      sux += wu * p.x; suy += wu * p.y; suz += wu * p.z;
      svx += wv * p.x; svy += wv * p.y; svz += wv * p.z;
    }
  }
  const nx = suy * svz - suz * svy;
  const ny = suz * svx - sux * svz;
  const nz = sux * svy - suy * svx;
  const len = Math.hypot(nx, ny, nz);
  return len > 1e-18 ? { x: nx / len, y: ny / len, z: nz / len } : { x: 0, y: 0, z: 1 };
}

interface EdgeCrossLinear {
  tan: Vec3;
  knownCross: Vec3;
  b1: number;
  b2: number;
  var1: number;
  var2: number;
}

function evalEdgeCrossLinear(patch: BicubicBezierPatch, e: number, t: number): EdgeCrossLinear {
  const cp = patch.controlPoints;
  const border: readonly [Vec3, Vec3, Vec3, Vec3] =
    e === 0
      ? [cp[0][0], cp[0][1], cp[0][2], cp[0][3]]
      : e === 1
        ? [cp[0][3], cp[1][3], cp[2][3], cp[3][3]]
        : e === 2
          ? [cp[3][3], cp[3][2], cp[3][1], cp[3][0]]
          : [cp[3][0], cp[2][0], cp[1][0], cp[0][0]];

  const inner: readonly [Vec3, Vec3, Vec3, Vec3] =
    e === 0
      ? [cp[1][0], cp[1][1], cp[1][2], cp[1][3]]
      : e === 1
        ? [cp[0][2], cp[1][2], cp[2][2], cp[3][2]]
        : e === 2
          ? [cp[2][3], cp[2][2], cp[2][1], cp[2][0]]
          : [cp[3][1], cp[2][1], cp[1][1], cp[0][1]];

  // Indices dans [P11, P12, P22, P21]
  const varPair: readonly [number, number] =
    e === 0 ? [0, 1] : e === 1 ? [1, 2] : e === 2 ? [2, 3] : [3, 0];

  const om = 1 - t;
  const B = [om * om * om, 3 * om * om * t, 3 * om * t * t, t * t * t];
  const dB = [-3 * om * om, 3 * om * om - 6 * om * t, 6 * om * t - 3 * t * t, 3 * t * t];

  let tx = 0, ty = 0, tz = 0;
  let kx = 0, ky = 0, kz = 0;
  for (let k = 0; k < 4; k++) {
    tx += dB[k] * border[k].x;
    ty += dB[k] * border[k].y;
    tz += dB[k] * border[k].z;
    if (k === 0 || k === 3) {
      kx += B[k] * (inner[k].x - border[k].x);
      ky += B[k] * (inner[k].y - border[k].y);
      kz += B[k] * (inner[k].z - border[k].z);
    } else {
      kx -= B[k] * border[k].x;
      ky -= B[k] * border[k].y;
      kz -= B[k] * border[k].z;
    }
  }

  return {
    tan: { x: tx, y: ty, z: tz },
    knownCross: { x: kx, y: ky, z: kz },
    b1: B[1],
    b2: B[2],
    var1: varPair[0],
    var2: varPair[1],
  };
}

/**
 * Calcule un champ normal partagé `N_e(s)` orthogonal à la tangente d'arête `C_e'(s)`,
 * puis résout indépendamment sur chaque patch le système linéaire 12×12 pour ses
 * 4 points de contrôle intérieurs afin d'assurer la tangence G1 le long de toutes les arêtes.
 */
export function enforceG1AcrossPatches(
  patches: QuadPatchInput[],
  regularization = 1e-4,
): number {
  let rejectedControlPoints = 0;
  const cornerUV: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];

  // 1. Normale unitaire partagée à chaque sommet
  const vNormSum = new Map<number, Vec3>();
  for (const q of patches) {
    for (let k = 0; k < 4; k++) {
      const vid = q.vertexIds[k];
      const n = evalSurfaceNormal(q.patch, cornerUV[k][0], cornerUV[k][1]);
      const cur = vNormSum.get(vid);
      if (cur) {
        cur.x += n.x;
        cur.y += n.y;
        cur.z += n.z;
      } else {
        vNormSum.set(vid, { x: n.x, y: n.y, z: n.z });
      }
    }
  }
  const vNorm = new Map<number, Vec3>();
  for (const [vid, s] of vNormSum.entries()) {
    const l = Math.hypot(s.x, s.y, s.z);
    vNorm.set(vid, l > 1e-18 ? { x: s.x / l, y: s.y / l, z: s.z / l } : { x: 0, y: 0, z: 1 });
  }

  // 2. Ruban normal partagé N_e(s) orthogonalisé à C_e'(s) (identique depuis les 2 patchs)
  const sampleRibbonNormal = (va: number, vb: number, tan: Vec3, s: number): Vec3 => {
    const na = vNorm.get(va)!;
    const nb = vNorm.get(vb)!;
    let nx = na.x * (1 - s) + nb.x * s;
    let ny = na.y * (1 - s) + nb.y * s;
    let nz = na.z * (1 - s) + nb.z * s;
    const t2 = tan.x * tan.x + tan.y * tan.y + tan.z * tan.z;
    if (t2 > 1e-18) {
      const proj = (nx * tan.x + ny * tan.y + nz * tan.z) / t2;
      nx -= proj * tan.x;
      ny -= proj * tan.y;
      nz -= proj * tan.z;
    }
    const l = Math.hypot(nx, ny, nz);
    return l > 1e-18 ? { x: nx / l, y: ny / l, z: nz / l } : { x: 0, y: 0, z: 1 };
  };

  // 2b. Détection rapide des arêtes déjà tangentes (ex. zone régulière C2 à 0.000002°)
  const edgePairMap = new Map<string, Array<{ f: number; e: number; fwd: boolean }>>();
  for (let f = 0; f < patches.length; f++) {
    const v = patches[f].vertexIds;
    for (let e = 0; e < 4; e++) {
      const a = v[e];
      const b = v[(e + 1) % 4];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      let list = edgePairMap.get(key);
      if (!list) {
        list = [];
        edgePairMap.set(key, list);
      }
      list.push({ f, e, fwd: a < b });
    }
  }
  const uv0: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const needsG1 = new Uint8Array(patches.length);
  for (const pair of edgePairMap.values()) {
    if (pair.length !== 2) continue;
    const [a0, a1] = pair;
    for (const s of [0.25, 0.5, 0.75]) {
      const t0 = a0.fwd ? s : 1 - s;
      const t1 = a1.fwd ? s : 1 - s;
      const u0 = uv0[a0.e][0] + (uv0[(a0.e + 1) % 4][0] - uv0[a0.e][0]) * t0;
      const v0 = uv0[a0.e][1] + (uv0[(a0.e + 1) % 4][1] - uv0[a0.e][1]) * t0;
      const u1 = uv0[a1.e][0] + (uv0[(a1.e + 1) % 4][0] - uv0[a1.e][0]) * t1;
      const v1 = uv0[a1.e][1] + (uv0[(a1.e + 1) % 4][1] - uv0[a1.e][1]) * t1;
      const n0 = evalSurfaceNormal(patches[a0.f].patch, u0, v0);
      const n1 = evalSurfaceNormal(patches[a1.f].patch, u1, v1);
      const dotN = Math.max(-1, Math.min(1, n0.x * n1.x + n0.y * n1.y + n0.z * n1.z));
      if ((Math.acos(dotN) * 180) / Math.PI > 0.01) {
        needsG1[a0.f] = 1;
        needsG1[a1.f] = 1;
        break;
      }
    }
  }

  // 3. Résolution 12×12 sur chaque patch nécessitant un raccord G1
  const SAMPLES = [0.2, 0.35, 0.5, 0.65, 0.8] as const;

  for (let f = 0; f < patches.length; f++) {
    if (!needsG1[f]) continue;
    const q = patches[f];
    const cp = q.patch.controlPoints;
    const pInit: readonly [Vec3, Vec3, Vec3, Vec3] = [cp[1][1], cp[1][2], cp[2][2], cp[2][1]];

    // Taille locale du patch pour borner tout dépassement numérique
    const c00 = cp[0][0], c03 = cp[0][3], c33 = cp[3][3], c30 = cp[3][0];
    const d1 = Math.hypot(c33.x - c00.x, c33.y - c00.y, c33.z - c00.z);
    const d2 = Math.hypot(c30.x - c03.x, c30.y - c03.y, c30.z - c03.z);
    const maxShift = Math.max(0.45 * Math.max(d1, d2), 1e-6);

    const A: Float64Array[] = Array.from({ length: 12 }, () => new Float64Array(12));
    const bVec = new Float64Array(12);

    for (let v = 0; v < 4; v++) {
      A[v * 3 + 0][v * 3 + 0] = regularization;
      bVec[v * 3 + 0] = regularization * pInit[v].x;
      A[v * 3 + 1][v * 3 + 1] = regularization;
      bVec[v * 3 + 1] = regularization * pInit[v].y;
      A[v * 3 + 2][v * 3 + 2] = regularization;
      bVec[v * 3 + 2] = regularization * pInit[v].z;
    }

    const row = new Float64Array(12);
    for (let e = 0; e < 4; e++) {
      const va = q.vertexIds[e];
      const vb = q.vertexIds[(e + 1) % 4];
      const fwd = va < vb;
      const ea = fwd ? va : vb;
      const eb = fwd ? vb : va;

      for (const t of SAMPLES) {
        const lin = evalEdgeCrossLinear(q.patch, e, t);
        const s = fwd ? t : 1 - t;
        const tan = fwd ? lin.tan : { x: -lin.tan.x, y: -lin.tan.y, z: -lin.tan.z };
        const N = sampleRibbonNormal(ea, eb, tan, s);

        const rhs = -(
          lin.knownCross.x * N.x +
          lin.knownCross.y * N.y +
          lin.knownCross.z * N.z
        );
        row.fill(0);
        row[lin.var1 * 3 + 0] = lin.b1 * N.x;
        row[lin.var1 * 3 + 1] = lin.b1 * N.y;
        row[lin.var1 * 3 + 2] = lin.b1 * N.z;
        row[lin.var2 * 3 + 0] = lin.b2 * N.x;
        row[lin.var2 * 3 + 1] = lin.b2 * N.y;
        row[lin.var2 * 3 + 2] = lin.b2 * N.z;

        for (let r = 0; r < 12; r++) {
          const rr = row[r];
          if (rr === 0) continue;
          bVec[r] += rr * rhs;
          for (let c = 0; c < 12; c++) {
            const rc = row[c];
            if (rc !== 0) A[r][c] += rr * rc;
          }
        }
      }
    }

    const x = solveLinearSystem(A, bVec);

    // Garde-fou : rejette toute solution NaN/Infinity ou hors rayon local du patch
    const clampInterior = (idx: number, init: Vec3): Vec3 => {
      const cx = x[idx * 3 + 0];
      const cy = x[idx * 3 + 1];
      const cz = x[idx * 3 + 2];
      if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) {
        rejectedControlPoints++;
        return init;
      }
      const dx = cx - init.x;
      const dy = cy - init.y;
      const dz = cz - init.z;
      const shift = Math.hypot(dx, dy, dz);
      if (shift > maxShift) {
        rejectedControlPoints++;
        // Annule le déplacement aberrant pour préserver la géométrie du patch
        return init;
      }
      return { x: cx, y: cy, z: cz };
    };

    const p11 = clampInterior(0, pInit[0]);
    const p12 = clampInterior(1, pInit[1]);
    const p22 = clampInterior(2, pInit[2]);
    const p21 = clampInterior(3, pInit[3]);

    patches[f] = {
      vertexIds: q.vertexIds,
      patch: {
        controlPoints: [
          [cp[0][0], cp[0][1], cp[0][2], cp[0][3]],
          [cp[1][0], p11, p12, cp[1][3]],
          [cp[2][0], p21, p22, cp[2][3]],
          [cp[3][0], cp[3][1], cp[3][2], cp[3][3]],
        ],
      },
    };
  }

  return rejectedControlPoints;
}
