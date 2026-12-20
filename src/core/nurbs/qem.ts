/**
 * Décimation QEM (Garland–Heckbert) préservant strictement la topologie
 * et les parties fines d'un maillage triangulaire fermé, orienté et manifold.
 *
 * Garanties :
 * - Condition de lien stricte : |N(u) ∩ N(v)| === 2.
 * - Garde-fous anti-retournement (`dot(n_old, n_new) >= minNormalDot`).
 * - Garde-fous anti-écrasement d'aire et anti-triangles dégénérés (ratio d'aspect).
 * - Pénalité de coût pour les arêtes fines / à forte courbure dièdre ou mauvaises proportions.
 * - Détection et signalement des zones d'épaisseur très faible.
 * - Aucune dépendance React / DOM / Node.
 */

import type { TriangleMesh } from '../mesh/types.ts';

export interface QemOptions {
  /** Cosinus minimal entre l'ancienne et la nouvelle normale d'une face survivante. Défaut : 0.35. */
  minNormalDot?: number;
  /** Ratio minimal d'aire nouvelle/ancienne toléré sur une face survivante. Défaut : 0.02. */
  minAreaRatio?: number;
  /** Ratio d'aspect maximal autorisé après contraction (si dégradé). Défaut : 30. */
  maxAspectRatio?: number;
  /** Facteur de pénalité appliqué au coût QEM pour les mauvais ratios d'aspect. Défaut : 1.0. */
  aspectPenaltyWeight?: number;
  /** Facteur de pénalité pour les contractions traversant une crête vive / paroi fine. Défaut : 1.0. */
  thinRidgePenaltyWeight?: number;
}

export interface QemReport {
  mesh: TriangleMesh;
  rejectedCollapses: number;
  thinFeatureDetected: boolean;
  minTriangleHeightRatio: number;
  longestEdgeLength: number;
}

interface MinHeapEntry {
  edgeKey: string;
  u: number;
  v: number;
  cost: number;
  tx: number;
  ty: number;
  tz: number;
  version: number;
}

class EdgeMinHeap {
  private readonly items: MinHeapEntry[] = [];

  get size(): number {
    return this.items.length;
  }

  push(entry: MinHeapEntry): void {
    this.items.push(entry);
    this.siftUp(this.items.length - 1);
  }

  pop(): MinHeapEntry | undefined {
    const n = this.items.length;
    if (n === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (n > 1) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(i: number): void {
    let idx = i;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[idx].cost >= this.items[parent].cost) break;
      const tmp = this.items[idx];
      this.items[idx] = this.items[parent];
      this.items[parent] = tmp;
      idx = parent;
    }
  }

  private siftDown(i: number): void {
    let idx = i;
    const n = this.items.length;
    while (true) {
      const l = idx * 2 + 1;
      const r = l + 1;
      let smallest = idx;
      if (l < n && this.items[l].cost < this.items[smallest].cost) smallest = l;
      if (r < n && this.items[r].cost < this.items[smallest].cost) smallest = r;
      if (smallest === idx) break;
      const tmp = this.items[idx];
      this.items[idx] = this.items[smallest];
      this.items[smallest] = tmp;
      idx = smallest;
    }
  }
}

function addPlaneQuadric(
  q: Float64Array,
  vOffset: number,
  nx: number,
  ny: number,
  nz: number,
  d: number,
  weight: number,
): void {
  q[vOffset + 0] += weight * nx * nx;
  q[vOffset + 1] += weight * nx * ny;
  q[vOffset + 2] += weight * nx * nz;
  q[vOffset + 3] += weight * nx * d;
  q[vOffset + 4] += weight * ny * ny;
  q[vOffset + 5] += weight * ny * nz;
  q[vOffset + 6] += weight * ny * d;
  q[vOffset + 7] += weight * nz * nz;
  q[vOffset + 8] += weight * nz * d;
  q[vOffset + 9] += weight * d * d;
}

function evalQuadric(q: Float64Array, x: number, y: number, z: number): number {
  return (
    q[0] * x * x +
    2 * q[1] * x * y +
    2 * q[2] * x * z +
    2 * q[3] * x +
    q[4] * y * y +
    2 * q[5] * y * z +
    2 * q[6] * y +
    q[7] * z * z +
    2 * q[8] * z +
    q[9]
  );
}

/**
 * Ratio d'aspect d'un triangle (plus grand côté / hauteur minimale).
 * Retourne Infinity pour un triangle dégénéré.
 */
function triangleAspectRatio(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): { aspect: number; doubleArea: number; minHeight: number; maxEdge: number } {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const bcx = cx - bx, bcy = cy - by, bcz = cz - bz;
  const lab = Math.hypot(abx, aby, abz);
  const lac = Math.hypot(acx, acy, acz);
  const lbc = Math.hypot(bcx, bcy, bcz);
  const maxEdge = Math.max(lab, lac, lbc);

  const nx = aby * acz - abz * acy;
  const ny = abz * acx - abx * acz;
  const nz = abx * acy - aby * acx;
  const doubleArea = Math.hypot(nx, ny, nz);
  if (doubleArea <= 1e-18 || maxEdge <= 1e-18) {
    return { aspect: Infinity, doubleArea, minHeight: 0, maxEdge };
  }
  const minHeight = doubleArea / maxEdge;
  return { aspect: maxEdge / minHeight, doubleArea, minHeight, maxEdge };
}

function solveOptimalPosition(
  qSum: Float64Array,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): { x: number; y: number; z: number; cost: number } {
  const a00 = qSum[0], a01 = qSum[1], a02 = qSum[2];
  const a11 = qSum[4], a12 = qSum[5];
  const a22 = qSum[7];
  const rhs0 = -qSum[3], rhs1 = -qSum[6], rhs2 = -qSum[8];

  const det =
    a00 * (a11 * a22 - a12 * a12) -
    a01 * (a01 * a22 - a12 * a02) +
    a02 * (a01 * a12 - a11 * a02);

  let bestX = 0.5 * (ax + bx);
  let bestY = 0.5 * (ay + by);
  let bestZ = 0.5 * (az + bz);
  let bestCost = evalQuadric(qSum, bestX, bestY, bestZ);

  const tryCandidate = (x: number, y: number, z: number): void => {
    const c = evalQuadric(qSum, x, y, z);
    if (Number.isFinite(c) && c < bestCost) {
      bestCost = c;
      bestX = x;
      bestY = y;
      bestZ = z;
    }
  };

  tryCandidate(ax, ay, az);
  tryCandidate(bx, by, bz);

  if (Math.abs(det) > 1e-12) {
    const inv = 1 / det;
    const x =
      inv *
      (rhs0 * (a11 * a22 - a12 * a12) -
        a01 * (rhs1 * a22 - a12 * rhs2) +
        a02 * (rhs1 * a12 - a11 * rhs2));
    const y =
      inv *
      (a00 * (rhs1 * a22 - a12 * rhs2) -
        rhs0 * (a01 * a22 - a12 * a02) +
        a02 * (a01 * rhs2 - rhs1 * a02));
    const z =
      inv *
      (a00 * (a11 * rhs2 - rhs1 * a12) -
        a01 * (a01 * rhs2 - rhs1 * a02) +
        rhs0 * (a01 * a12 - a11 * a02));
    // Rejette les solutions aberrantes loin de l'arête
    const edgeLen = Math.hypot(bx - ax, by - ay, bz - az);
    const mx = 0.5 * (ax + bx), my = 0.5 * (ay + by), mz = 0.5 * (az + bz);
    if (
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Number.isFinite(z) &&
      Math.hypot(x - mx, y - my, z - mz) <= Math.max(edgeLen * 1.2, 1e-6)
    ) {
      tryCandidate(x, y, z);
    }
  }

  return { x: bestX, y: bestY, z: bestZ, cost: Math.max(0, bestCost) };
}

function makeEdgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function computeMeshDiagonal(pos: Float64Array, nVerts: number): number {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < nVerts; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return Math.max(Math.hypot(maxX - minX, maxY - minY, maxZ - minZ), 1e-9);
}

/**
 * Décime un maillage triangulaire fermé et manifold vers `targetTriangles` faces
 * avec garde-fous pour les parties fines et rapport de qualité.
 */
export function decimateMeshQemWithReport(
  mesh: TriangleMesh,
  targetTriangles: number,
  options: QemOptions = {},
): QemReport {
  const nVerts = mesh.vertexCount;
  const nTris = mesh.triangleCount;
  const diag = computeMeshDiagonal(mesh.positions, nVerts);

  const analyzeStats = (
    positions: Float64Array,
    indices: Uint32Array,
    triCount: number,
  ): { minHeightRatio: number; longestEdge: number; thinDetected: boolean } => {
    let minHR = Infinity;
    let longest = 0;
    let thinCount = 0;
    for (let t = 0; t < triCount; t++) {
      const a = indices[t * 3] * 3;
      const b = indices[t * 3 + 1] * 3;
      const c = indices[t * 3 + 2] * 3;
      const st = triangleAspectRatio(
        positions[a], positions[a + 1], positions[a + 2],
        positions[b], positions[b + 1], positions[b + 2],
        positions[c], positions[c + 1], positions[c + 2],
      );
      const hr = st.minHeight / diag;
      if (hr < minHR) minHR = hr;
      if (st.maxEdge > longest) longest = st.maxEdge;
      if (st.aspect > 12 || hr < 0.008) thinCount++;
    }
    return {
      minHeightRatio: Number.isFinite(minHR) ? minHR : 0,
      longestEdge: longest,
      thinDetected: thinCount > Math.max(2, triCount * 0.02),
    };
  };

  if (targetTriangles >= nTris || nTris <= 4) {
    const s = analyzeStats(mesh.positions, mesh.indices, nTris);
    return {
      mesh,
      rejectedCollapses: 0,
      thinFeatureDetected: s.thinDetected,
      minTriangleHeightRatio: s.minHeightRatio,
      longestEdgeLength: s.longestEdge,
    };
  }

  const minNormalDot = options.minNormalDot ?? 0.35;
  const minAreaRatio = options.minAreaRatio ?? 0.02;
  const maxAspectRatio = options.maxAspectRatio ?? 30;
  const aspectPenaltyW = options.aspectPenaltyWeight ?? 1.0;
  const thinRidgePenaltyW = options.thinRidgePenaltyWeight ?? 1.0;

  const pos = new Float64Array(mesh.positions.subarray(0, nVerts * 3));
  const tris = new Uint32Array(mesh.indices.subarray(0, nTris * 3));
  const triAlive = new Uint8Array(nTris);
  triAlive.fill(1);
  const vertAlive = new Uint8Array(nVerts);
  vertAlive.fill(1);

  const vertTris: Set<number>[] = Array.from({ length: nVerts }, () => new Set<number>());
  const quadrics = new Float64Array(nVerts * 10);

  for (let t = 0; t < nTris; t++) {
    const a = tris[t * 3];
    const b = tris[t * 3 + 1];
    const c = tris[t * 3 + 2];
    vertTris[a].add(t);
    vertTris[b].add(t);
    vertTris[c].add(t);

    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const ux = pos[b * 3] - ax, uy = pos[b * 3 + 1] - ay, uz = pos[b * 3 + 2] - az;
    const vx = pos[c * 3] - ax, vy = pos[c * 3 + 1] - ay, vz = pos[c * 3 + 2] - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-18) {
      const inv = 1 / len;
      const unx = nx * inv, uny = ny * inv, unz = nz * inv;
      const d = -(unx * ax + uny * ay + unz * az);
      // Pondération légère par l'aire pour stabiliser les zones finement maillées
      const areaW = Math.max(len * 0.5, 1e-9);
      addPlaneQuadric(quadrics, a * 10, unx, uny, unz, d, areaW);
      addPlaneQuadric(quadrics, b * 10, unx, uny, unz, d, areaW);
      addPlaneQuadric(quadrics, c * 10, unx, uny, unz, d, areaW);
    }
  }

  // Détection initiale de zones fines (paires de faces presque anti-parallèles sur un même sommet ou très petits ratios)
  const initialStats = analyzeStats(pos, tris, nTris);
  let thinFeatureDetected = initialStats.thinDetected;

  const getFaceNormal = (t: number): [number, number, number, number] => {
    const i0 = tris[t * 3] * 3, i1 = tris[t * 3 + 1] * 3, i2 = tris[t * 3 + 2] * 3;
    const ux = pos[i1] - pos[i0], uy = pos[i1 + 1] - pos[i0 + 1], uz = pos[i1 + 2] - pos[i0 + 2];
    const vx = pos[i2] - pos[i0], vy = pos[i2 + 1] - pos[i0 + 1], vz = pos[i2 + 2] - pos[i0 + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len <= 1e-18) return [0, 0, 0, 0];
    return [nx / len, ny / len, nz / len, len];
  };

  if (!thinFeatureDetected) {
    // Vérifie si un sommet possède deux faces adjacentes presque opposées (crête d'aile fine)
    for (let v = 0; v < nVerts; v++) {
      const nList: Array<[number, number, number]> = [];
      for (const t of vertTris[v]) {
        const [nx, ny, nz, len] = getFaceNormal(t);
        if (len > 0) nList.push([nx, ny, nz]);
      }
      for (let i = 0; i < nList.length && !thinFeatureDetected; i++) {
        for (let j = i + 1; j < nList.length; j++) {
          const d = nList[i][0] * nList[j][0] + nList[i][1] * nList[j][1] + nList[i][2] * nList[j][2];
          if (d < -0.5) {
            thinFeatureDetected = true;
            break;
          }
        }
      }
      if (thinFeatureDetected) break;
    }
  }

  const heap = new EdgeMinHeap();
  const edgeVersion = new Map<string, number>();
  const qSum = new Float64Array(10);
  const costScale = diag * diag;

  const computeEdgePenalty = (u: number, v: number, tx: number, ty: number, tz: number): number => {
    let penalty = 0;
    const shared: number[] = [];
    for (const t of vertTris[u]) {
      if (triAlive[t] && vertTris[v].has(t)) shared.push(t);
    }

    // Pénalité de crête vive / aile fine si les 2 faces partagées forment un angle aigu
    if (thinRidgePenaltyW > 0 && shared.length === 2) {
      const n0 = getFaceNormal(shared[0]);
      const n1 = getFaceNormal(shared[1]);
      if (n0[3] > 0 && n1[3] > 0) {
        const dotN = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2];
        if (dotN < 0.25) {
          // Fort malus pour éviter d'effacer la tranche d'une aile fine
          const sharpness = (0.25 - dotN) / 1.25;
          penalty += thinRidgePenaltyW * sharpness * sharpness * costScale * 0.01;
        }
      }
    }

    // Pénalité si les faces survivantes autour de u/v deviennent trop effilées
    if (aspectPenaltyW > 0) {
      const sharedSet = new Set(shared);
      let worstNewAspect = 1;
      for (const t of vertTris[u]) {
        if (!triAlive[t] || sharedSet.has(t)) continue;
        const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
        const x0 = i0 === u || i0 === v ? tx : pos[i0 * 3];
        const y0 = i0 === u || i0 === v ? ty : pos[i0 * 3 + 1];
        const z0 = i0 === u || i0 === v ? tz : pos[i0 * 3 + 2];
        const x1 = i1 === u || i1 === v ? tx : pos[i1 * 3];
        const y1 = i1 === u || i1 === v ? ty : pos[i1 * 3 + 1];
        const z1 = i1 === u || i1 === v ? tz : pos[i1 * 3 + 2];
        const x2 = i2 === u || i2 === v ? tx : pos[i2 * 3];
        const y2 = i2 === u || i2 === v ? ty : pos[i2 * 3 + 1];
        const z2 = i2 === u || i2 === v ? tz : pos[i2 * 3 + 2];
        const st = triangleAspectRatio(x0, y0, z0, x1, y1, z1, x2, y2, z2);
        if (st.aspect > worstNewAspect) worstNewAspect = st.aspect;
      }
      for (const t of vertTris[v]) {
        if (!triAlive[t] || sharedSet.has(t)) continue;
        const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
        const x0 = i0 === u || i0 === v ? tx : pos[i0 * 3];
        const y0 = i0 === u || i0 === v ? ty : pos[i0 * 3 + 1];
        const z0 = i0 === u || i0 === v ? tz : pos[i0 * 3 + 2];
        const x1 = i1 === u || i1 === v ? tx : pos[i1 * 3];
        const y1 = i1 === u || i1 === v ? ty : pos[i1 * 3 + 1];
        const z1 = i1 === u || i1 === v ? tz : pos[i1 * 3 + 2];
        const x2 = i2 === u || i2 === v ? tx : pos[i2 * 3];
        const y2 = i2 === u || i2 === v ? ty : pos[i2 * 3 + 1];
        const z2 = i2 === u || i2 === v ? tz : pos[i2 * 3 + 2];
        const st = triangleAspectRatio(x0, y0, z0, x1, y1, z1, x2, y2, z2);
        if (st.aspect > worstNewAspect) worstNewAspect = st.aspect;
      }
      if (worstNewAspect > 6) {
        penalty += aspectPenaltyW * ((worstNewAspect - 6) / 20) * costScale * 0.002;
      }
    }

    return penalty;
  };

  const pushEdge = (rawA: number, rawB: number): void => {
    const u = rawA < rawB ? rawA : rawB;
    const v = rawA < rawB ? rawB : rawA;
    if (u === v || !vertAlive[u] || !vertAlive[v]) return;
    const key = makeEdgeKey(u, v);
    const ver = (edgeVersion.get(key) ?? 0) + 1;
    edgeVersion.set(key, ver);
    for (let k = 0; k < 10; k++) {
      qSum[k] = quadrics[u * 10 + k] + quadrics[v * 10 + k];
    }
    const opt = solveOptimalPosition(
      qSum,
      pos[u * 3],
      pos[u * 3 + 1],
      pos[u * 3 + 2],
      pos[v * 3],
      pos[v * 3 + 1],
      pos[v * 3 + 2],
    );
    const penalty = computeEdgePenalty(u, v, opt.x, opt.y, opt.z);
    heap.push({
      edgeKey: key,
      u,
      v,
      cost: opt.cost + penalty,
      tx: opt.x,
      ty: opt.y,
      tz: opt.z,
      version: ver,
    });
  };

  for (let t = 0; t < nTris; t++) {
    const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
    if (a < b) pushEdge(a, b);
    if (b < c) pushEdge(b, c);
    if (c < a) pushEdge(c, a);
  }

  const collectNeighbors = (v: number): Set<number> => {
    const nb = new Set<number>();
    for (const t of vertTris[v]) {
      if (!triAlive[t]) continue;
      for (let k = 0; k < 3; k++) {
        const idx = tris[t * 3 + k];
        if (idx !== v) nb.add(idx);
      }
    }
    return nb;
  };

  let aliveTriangles = nTris;
  let rejectedCollapses = 0;

  while (aliveTriangles > targetTriangles && heap.size > 0) {
    const top = heap.pop()!;
    if (edgeVersion.get(top.edgeKey) !== top.version) continue;
    const { u, v, tx, ty, tz } = top;
    if (!vertAlive[u] || !vertAlive[v]) continue;

    // Recherche des triangles communs à u et v (doit être exactement 2 sur un maillage fermé manifold)
    const sharedTris: number[] = [];
    for (const t of vertTris[u]) {
      if (triAlive[t] && vertTris[v].has(t)) sharedTris.push(t);
    }
    if (sharedTris.length !== 2) {
      rejectedCollapses++;
      continue;
    }

    // Condition de lien topologique : |N(u) ∩ N(v)| === 2
    const nbU = collectNeighbors(u);
    const nbV = collectNeighbors(v);
    let commonCount = 0;
    for (const n of nbU) {
      if (nbV.has(n)) commonCount++;
    }
    if (commonCount !== 2) {
      rejectedCollapses++;
      continue;
    }

    // Vérifications géométriques : anti-retournement, anti-écrasement d'aire et ratio d'aspect
    let valid = true;
    const sharedSet = new Set(sharedTris);
    const checkSet = new Set<number>();
    for (const t of vertTris[u]) if (triAlive[t] && !sharedSet.has(t)) checkSet.add(t);
    for (const t of vertTris[v]) if (triAlive[t] && !sharedSet.has(t)) checkSet.add(t);

    for (const t of checkSet) {
      const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
      const ox0 = pos[i0 * 3], oy0 = pos[i0 * 3 + 1], oz0 = pos[i0 * 3 + 2];
      const ox1 = pos[i1 * 3], oy1 = pos[i1 * 3 + 1], oz1 = pos[i1 * 3 + 2];
      const ox2 = pos[i2 * 3], oy2 = pos[i2 * 3 + 1], oz2 = pos[i2 * 3 + 2];

      const oux = ox1 - ox0, ouy = oy1 - oy0, ouz = oz1 - oz0;
      const ovx = ox2 - ox0, ovy = oy2 - oy0, ovz = oz2 - oz0;
      const onx = ouy * ovz - ouz * ovy;
      const ony = ouz * ovx - oux * ovz;
      const onz = oux * ovy - ouy * ovx;
      const oLen = Math.hypot(onx, ony, onz);
      if (oLen < 1e-18) {
        valid = false;
        break;
      }

      const oldStats = triangleAspectRatio(ox0, oy0, oz0, ox1, oy1, oz1, ox2, oy2, oz2);

      const nx0 = i0 === u || i0 === v ? tx : ox0;
      const ny0 = i0 === u || i0 === v ? ty : oy0;
      const nz0 = i0 === u || i0 === v ? tz : oz0;
      const nx1 = i1 === u || i1 === v ? tx : ox1;
      const ny1 = i1 === u || i1 === v ? ty : oy1;
      const nz1 = i1 === u || i1 === v ? tz : oz1;
      const nx2 = i2 === u || i2 === v ? tx : ox2;
      const ny2 = i2 === u || i2 === v ? ty : oy2;
      const nz2 = i2 === u || i2 === v ? tz : oz2;

      const nux = nx1 - nx0, nuy = ny1 - ny0, nuz = nz1 - nz0;
      const nvx = nx2 - nx0, nvy = ny2 - ny0, nvz = nz2 - nz0;
      const nnx = nuy * nvz - nuz * nvy;
      const nny = nuz * nvx - nux * nvz;
      const nnz = nux * nvy - nuy * nvx;
      const nLen = Math.hypot(nnx, nny, nnz);
      if (nLen < 1e-15 || nLen < oLen * minAreaRatio) {
        valid = false;
        break;
      }
      const dotN = (onx * nnx + ony * nny + onz * nnz) / (oLen * nLen);
      if (dotN < minNormalDot) {
        valid = false;
        break;
      }
      const newStats = triangleAspectRatio(nx0, ny0, nz0, nx1, ny1, nz1, nx2, ny2, nz2);
      if (newStats.aspect > maxAspectRatio && newStats.aspect > oldStats.aspect * 1.25) {
        valid = false;
        break;
      }
    }
    if (!valid) {
      rejectedCollapses++;
      continue;
    }

    // Exécution de la contraction v -> u
    pos[u * 3] = tx;
    pos[u * 3 + 1] = ty;
    pos[u * 3 + 2] = tz;
    for (let k = 0; k < 10; k++) {
      quadrics[u * 10 + k] += quadrics[v * 10 + k];
    }

    for (const st of sharedTris) {
      triAlive[st] = 0;
      aliveTriangles--;
      for (let k = 0; k < 3; k++) {
        vertTris[tris[st * 3 + k]].delete(st);
      }
    }

    for (const t of [...vertTris[v]]) {
      if (!triAlive[t]) continue;
      for (let k = 0; k < 3; k++) {
        if (tris[t * 3 + k] === v) tris[t * 3 + k] = u;
      }
      vertTris[v].delete(t);
      vertTris[u].add(t);
    }
    vertAlive[v] = 0;

    // Mise à jour des arêtes incidentes à u
    const updatedNeighbors = collectNeighbors(u);
    for (const nb of updatedNeighbors) {
      pushEdge(u, nb);
    }
  }

  // Compactage des sommets et triangles survivants
  const remap = new Int32Array(nVerts);
  remap.fill(-1);
  const outPos: number[] = [];
  const outIdx: number[] = [];

  for (let t = 0; t < nTris; t++) {
    if (!triAlive[t]) continue;
    for (let k = 0; k < 3; k++) {
      const ov = tris[t * 3 + k];
      let nv = remap[ov];
      if (nv < 0) {
        nv = outPos.length / 3;
        remap[ov] = nv;
        outPos.push(pos[ov * 3], pos[ov * 3 + 1], pos[ov * 3 + 2]);
      }
      outIdx.push(nv);
    }
  }

  const outTriCount = outIdx.length / 3;
  const outPositions = new Float64Array(outPos);
  const outIndices = new Uint32Array(outIdx);
  const finalStats = analyzeStats(outPositions, outIndices, outTriCount);

  return {
    mesh: {
      positions: outPositions,
      vertexCount: outPos.length / 3,
      indices: outIndices,
      triangleCount: outTriCount,
      groupIds: new Uint32Array(outTriCount),
      groupNames: [...mesh.groupNames],
      hasVertexColors: false,
    },
    rejectedCollapses,
    thinFeatureDetected: thinFeatureDetected || finalStats.thinDetected,
    minTriangleHeightRatio: finalStats.minHeightRatio,
    longestEdgeLength: finalStats.longestEdge,
  };
}

/**
 * Décime un maillage triangulaire fermé et manifold vers `targetTriangles` faces.
 */
export function decimateMeshQem(mesh: TriangleMesh, targetTriangles: number): TriangleMesh {
  return decimateMeshQemWithReport(mesh, targetTriangles).mesh;
}
