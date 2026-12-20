/**
 * Calcul exact des distances point→triangle (signées et non signées),
 * détection des auto-intersections / normales inversées, points de contrôle aberrants,
 * arêtes les plus longues et zones à fort écart.
 *
 * Aucune dépendance React / DOM / Node.
 */

import type { TriangleMesh, Vec3 } from '../mesh/types.ts';
import type { QuadPatchInput } from './brepBuilder.ts';

export interface DilatedBBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  diagonal: number;
}

export interface HighDeviationZone {
  center: Vec3;
  maxDeviation: number;
  sampleCount: number;
}

export interface LongestEdgeInfo {
  length: number;
  ratioToMedian: number;
  start: Vec3;
  end: Vec3;
}

export interface DeviationMetrics {
  sampleCount: number;
  maxDeviation: number;
  meanDeviation: number;
  rmsDeviation: number;
  p95Deviation: number;
  /** Diagonale de la boîte englobante du maillage source. */
  boundingDiagonal: number;
  /** Volume signé du maillage triangulaire source. */
  meshVolume: number;
  /** Volume signé des patchs bicubiques. */
  nurbsVolume: number;
  /** Écart relatif de volume en % : 100 * (V_nurbs - V_mesh) / |V_mesh|. */
  relativeVolumeErrorPct: number;
  /** Distances absolues par échantillon (pour heatmap). */
  sampleDeviations: Float32Array;
  /** Nombre et % d'échantillons dépassant la tolérance configurée. */
  outsideToleranceCount: number;
  outsideTolerancePct: number;
  /** Nombre et % d'échantillons dont la normale est inversée par rapport au maillage source. */
  flippedNormalCount: number;
  flippedNormalPct: number;
  /** Nombre et % d'échantillons strictement à l'intérieur du maillage (distance signée < -tol). */
  insideSurfaceCount: number;
  insideSurfacePct: number;
  /** Position 3D de l'écart maximal. */
  maxDeviationLocation: Vec3;
  /** Zones spatiales distinctes présentant les plus forts écarts. */
  highDeviationZones: HighDeviationZone[];
  /** Arêtes de bordure de patch les plus longues (pour repérer toute droite aberrante). */
  longestEdges: LongestEdgeInfo[];
  /** Points de contrôle hors de la boîte englobante dilatée. */
  outOfBoundsControlPoints: number;
  /** Points de contrôle contenant NaN ou Infinity. */
  nonFiniteControlPoints: number;
}

/**
 * Calcule la bounding box du maillage dilatée d'un ratio (défaut 5 % par axe).
 */
export function computeDilatedBBox(mesh: TriangleMesh, dilationRatio = 0.05): DilatedBBox {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const pos = mesh.positions;
  for (let i = 0; i < mesh.vertexCount; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0, diagonal: 0 };
  }
  const sx = maxX - minX;
  const sy = maxY - minY;
  const sz = maxZ - minZ;
  const diagonal = Math.hypot(sx, sy, sz);
  const mx = Math.max(sx * dilationRatio, diagonal * 0.01);
  const my = Math.max(sy * dilationRatio, diagonal * 0.01);
  const mz = Math.max(sz * dilationRatio, diagonal * 0.01);
  return {
    minX: minX - mx,
    minY: minY - my,
    minZ: minZ - mz,
    maxX: maxX + mx,
    maxY: maxY + my,
    maxZ: maxZ + mz,
    diagonal,
  };
}

export function isPointInsideBBox(p: Vec3, box: DilatedBBox): boolean {
  return (
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    Number.isFinite(p.z) &&
    p.x >= box.minX &&
    p.x <= box.maxX &&
    p.y >= box.minY &&
    p.y <= box.maxY &&
    p.z >= box.minZ &&
    p.z <= box.maxZ
  );
}

/**
 * Calcule le volume signé d'un maillage triangulaire fermé orienté.
 */
export function computeTriangleMeshVolume(mesh: TriangleMesh): number {
  let vol6 = 0;
  const pos = mesh.positions;
  const idx = mesh.indices;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const a = idx[t * 3] * 3;
    const b = idx[t * 3 + 1] * 3;
    const c = idx[t * 3 + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
    const cx = pos[c], cy = pos[c + 1], cz = pos[c + 2];
    vol6 +=
      ax * (by * cz - bz * cy) +
      ay * (bz * cx - bx * cz) +
      az * (bx * cy - by * cx);
  }
  return vol6 / 6;
}

/**
 * Calcule le centroïde des sommets d'un maillage triangulaire.
 */
export function computeMeshCentroid(mesh: TriangleMesh): Vec3 {
  if (mesh.vertexCount === 0) return { x: 0, y: 0, z: 0 };
  let sx = 0, sy = 0, sz = 0;
  const pos = mesh.positions;
  for (let i = 0; i < mesh.vertexCount; i++) {
    sx += pos[i * 3];
    sy += pos[i * 3 + 1];
    sz += pos[i * 3 + 2];
  }
  return {
    x: sx / mesh.vertexCount,
    y: sy / mesh.vertexCount,
    z: sz / mesh.vertexCount,
  };
}

/**
 * Projection exacte d'un point P sur le triangle ABC (Ericson, Real-Time Collision Detection).
 */
export function closestPointOnTriangle(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): Vec3 {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return { x: ax, y: ay, z: az };

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return { x: bx, y: by, z: bz };

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { x: ax + v * abx, y: ay + v * aby, z: az + v * abz };
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return { x: cx, y: cy, z: cz };

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { x: ax + w * acx, y: ay + w * acy, z: az + w * acz };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return { x: bx + w * (cx - bx), y: by + w * (cy - by), z: bz + w * (cz - bz) };
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return {
    x: ax + abx * v + acx * w,
    y: ay + aby * v + acy * w,
    z: az + abz * v + acz * w,
  };
}

export interface ClosestMeshHit {
  point: Vec3;
  dist: number;
  normal: Vec3;
  signedDist: number;
}

/**
 * Trouve le point le plus proche de `p` sur `mesh` avec la normale unitaire du triangle
 * et la distance signée `(p - q) · n`. Si `preferredNormal` est fourni, privilégie les
 * triangles orientés dans la même direction (empêche le collage à la face opposée d'une aile fine).
 */
export function findClosestPointOnMeshWithNormal(
  p: Vec3,
  mesh: TriangleMesh,
  preferredNormal?: Vec3,
): ClosestMeshHit {
  const pos = mesh.positions;
  const idx = mesh.indices;
  let bestDistSq = Infinity;
  let bestPt: Vec3 = { x: p.x, y: p.y, z: p.z };
  let bestN: Vec3 = { x: 0, y: 1, z: 0 };

  let bestPrefDistSq = Infinity;
  let bestPrefPt: Vec3 | null = null;
  let bestPrefN: Vec3 | null = null;

  for (let t = 0; t < mesh.triangleCount; t++) {
    const a = idx[t * 3] * 3;
    const b = idx[t * 3 + 1] * 3;
    const c = idx[t * 3 + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
    const cx = pos[c], cy = pos[c + 1], cz = pos[c + 2];

    const q = closestPointOnTriangle(p.x, p.y, p.z, ax, ay, az, bx, by, bz, cx, cy, cz);
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const dz = q.z - p.z;
    const d2 = dx * dx + dy * dy + dz * dz;

    if (d2 < bestDistSq || (preferredNormal && d2 < bestPrefDistSq)) {
      const abx = bx - ax, aby = by - ay, abz = bz - az;
      const acx = cx - ax, acy = cy - ay, acz = cz - az;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const nLen = Math.hypot(nx, ny, nz);
      const triN: Vec3 =
        nLen > 1e-18 ? { x: nx / nLen, y: ny / nLen, z: nz / nLen } : { x: 0, y: 1, z: 0 };

      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestPt = q;
        bestN = triN;
      }
      if (
        preferredNormal &&
        d2 < bestPrefDistSq &&
        triN.x * preferredNormal.x + triN.y * preferredNormal.y + triN.z * preferredNormal.z > 0.05
      ) {
        bestPrefDistSq = d2;
        bestPrefPt = q;
        bestPrefN = triN;
      }
    }
  }

  // Utilise le hit orienté s'il est dans un rayon raisonnable (≤ 2.5× le plus proche brut)
  if (bestPrefPt && bestPrefN && bestPrefDistSq <= Math.max(bestDistSq * 6.25, 1e-12)) {
    const dist = Math.sqrt(bestPrefDistSq);
    const signedDist =
      (p.x - bestPrefPt.x) * bestPrefN.x +
      (p.y - bestPrefPt.y) * bestPrefN.y +
      (p.z - bestPrefPt.z) * bestPrefN.z;
    return { point: bestPrefPt, dist, normal: bestPrefN, signedDist };
  }

  const dist = Math.sqrt(bestDistSq);
  const signedDist =
    (p.x - bestPt.x) * bestN.x +
    (p.y - bestPt.y) * bestN.y +
    (p.z - bestPt.z) * bestN.z;
  return { point: bestPt, dist, normal: bestN, signedDist };
}

/**
 * Trouve le point le plus proche de `p` sur le maillage triangulaire `mesh`.
 */
export function findClosestPointOnMesh(p: Vec3, mesh: TriangleMesh): { point: Vec3; dist: number } {
  const hit = findClosestPointOnMeshWithNormal(p, mesh);
  return { point: hit.point, dist: hit.dist };
}

function evalPatchPointAndNormal(
  patch: QuadPatchInput['patch'],
  u: number,
  v: number,
): { point: Vec3; normal: Vec3 } {
  const omU = 1 - u;
  const omV = 1 - v;
  const bu = [omU * omU * omU, 3 * omU * omU * u, 3 * omU * u * u, u * u * u];
  const bv = [omV * omV * omV, 3 * omV * omV * v, 3 * omV * v * v, v * v * v];
  const dbu = [-3 * omU * omU, 3 * omU * omU - 6 * omU * u, 6 * omU * u - 3 * u * u, 3 * u * u];
  const dbv = [-3 * omV * omV, 3 * omV * omV - 6 * omV * v, 6 * omV * v - 3 * v * v, 3 * v * v];
  const cp = patch.controlPoints;

  let x = 0, y = 0, z = 0;
  let sux = 0, suy = 0, suz = 0;
  let svx = 0, svy = 0, svz = 0;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const q = cp[j][i];
      const w = bu[i] * bv[j];
      const wu = dbu[i] * bv[j];
      const wv = bu[i] * dbv[j];
      x += w * q.x; y += w * q.y; z += w * q.z;
      sux += wu * q.x; suy += wu * q.y; suz += wu * q.z;
      svx += wv * q.x; svy += wv * q.y; svz += wv * q.z;
    }
  }
  const nx = suy * svz - suz * svy;
  const ny = suz * svx - sux * svz;
  const nz = sux * svy - suy * svx;
  const nLen = Math.hypot(nx, ny, nz);
  return {
    point: { x, y, z },
    normal: nLen > 1e-18 ? { x: nx / nLen, y: ny / nLen, z: nz / nLen } : { x: 0, y: 1, z: 0 },
  };
}

/**
 * Échantillonne chaque patch bicubique sur une grille `samplesPerSide × samplesPerSide`
 * et calcule les métriques complètes de déviation, d'auto-intersection / normale inversée,
 * les arêtes les plus longues, les zones à fort écart et les points de contrôle hors limites.
 */
export function computeBrepDeviation(
  patches: readonly QuadPatchInput[],
  mesh: TriangleMesh,
  nurbsVolume: number,
  samplesPerSide = 4,
  toleranceRatio = 0.01,
): DeviationMetrics {
  const dilatedBox = computeDilatedBBox(mesh, 0.05);
  const diag = Math.max(dilatedBox.diagonal, 1e-9);
  const tolAbs = Math.max(toleranceRatio * diag, 1e-6);

  // 1. Audit des points de contrôle (NaN/Infinity & bbox dilatée 5 %)
  let outOfBoundsControlPoints = 0;
  let nonFiniteControlPoints = 0;
  const edgeRecords: Array<{ length: number; start: Vec3; end: Vec3 }> = [];
  const seenEdges = new Set<string>();

  for (const { patch, vertexIds } of patches) {
    const cp = patch.controlPoints;
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const p = cp[j][i];
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
          nonFiniteControlPoints++;
        } else if (!isPointInsideBBox(p, dilatedBox)) {
          outOfBoundsControlPoints++;
        }
      }
    }
    // Arêtes de bordure uniques
    const corners: readonly [Vec3, Vec3, Vec3, Vec3] = [cp[0][0], cp[0][3], cp[3][3], cp[3][0]];
    for (let e = 0; e < 4; e++) {
      const a = vertexIds[e];
      const b = vertexIds[(e + 1) % 4];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      const pa = corners[e];
      const pb = corners[(e + 1) % 4];
      const length = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      edgeRecords.push({ length, start: pa, end: pb });
    }
  }

  edgeRecords.sort((a, b) => b.length - a.length);
  const medianEdge =
    edgeRecords.length > 0
      ? edgeRecords[Math.floor(edgeRecords.length / 2)].length
      : 1;
  const longestEdges: LongestEdgeInfo[] = edgeRecords.slice(0, 5).map((e) => ({
    length: e.length,
    ratioToMedian: medianEdge > 1e-12 ? e.length / medianEdge : 1,
    start: e.start,
    end: e.end,
  }));

  // 2. Échantillonnage des patchs
  const totalSamples = patches.length * samplesPerSide * samplesPerSide;
  const devs = new Float32Array(totalSamples);
  const hotSamples: Array<{ point: Vec3; dist: number }> = [];
  let cursor = 0;
  let sum = 0;
  let sumSq = 0;
  let maxDev = 0;
  let maxDevLoc: Vec3 = { x: 0, y: 0, z: 0 };
  let outsideToleranceCount = 0;
  let flippedNormalCount = 0;
  let insideSurfaceCount = 0;

  for (const { patch } of patches) {
    for (let j = 0; j < samplesPerSide; j++) {
      const v = (j + 0.5) / samplesPerSide;
      for (let i = 0; i < samplesPerSide; i++) {
        const u = (i + 0.5) / samplesPerSide;
        const { point: p, normal: pNorm } = evalPatchPointAndNormal(patch, u, v);
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
          devs[cursor++] = diag;
          outsideToleranceCount++;
          continue;
        }
        const hit = findClosestPointOnMeshWithNormal(p, mesh);
        const dist = hit.dist;
        devs[cursor++] = dist;
        sum += dist;
        sumSq += dist * dist;
        if (dist > maxDev) {
          maxDev = dist;
          maxDevLoc = p;
        }
        if (dist > tolAbs) {
          outsideToleranceCount++;
          hotSamples.push({ point: p, dist });
        }
        if (hit.signedDist < -tolAbs) {
          insideSurfaceCount++;
        }
        const dotN =
          pNorm.x * hit.normal.x +
          pNorm.y * hit.normal.y +
          pNorm.z * hit.normal.z;
        if (dotN < -0.1) {
          flippedNormalCount++;
        }
      }
    }
  }

  // 3. Regroupement des zones à fort écart (clustering glouton simple par rayon 0.12 * diag)
  hotSamples.sort((a, b) => b.dist - a.dist);
  const clusterRadiusSq = Math.pow(0.12 * diag, 2);
  const highDeviationZones: HighDeviationZone[] = [];
  for (const s of hotSamples) {
    let matched = false;
    for (const z of highDeviationZones) {
      const dx = s.point.x - z.center.x;
      const dy = s.point.y - z.center.y;
      const dz = s.point.z - z.center.z;
      if (dx * dx + dy * dy + dz * dz <= clusterRadiusSq) {
        z.sampleCount++;
        if (s.dist > z.maxDeviation) z.maxDeviation = s.dist;
        matched = true;
        break;
      }
    }
    if (!matched && highDeviationZones.length < 5) {
      highDeviationZones.push({
        center: s.point,
        maxDeviation: s.dist,
        sampleCount: 1,
      });
    }
  }

  const sorted = Float32Array.from(devs).sort();
  const p95Idx = Math.min(Math.max(totalSamples - 1, 0), Math.floor(0.95 * totalSamples));
  const meshVolume = computeTriangleMeshVolume(mesh);
  const relVolErr =
    Math.abs(meshVolume) > 1e-12
      ? (100 * (nurbsVolume - meshVolume)) / Math.abs(meshVolume)
      : 0;
  const invTotal = totalSamples > 0 ? 100 / totalSamples : 0;

  return {
    sampleCount: totalSamples,
    maxDeviation: maxDev,
    meanDeviation: totalSamples > 0 ? sum / totalSamples : 0,
    rmsDeviation: totalSamples > 0 ? Math.sqrt(sumSq / totalSamples) : 0,
    p95Deviation: totalSamples > 0 ? sorted[p95Idx] : 0,
    boundingDiagonal: diag,
    meshVolume,
    nurbsVolume,
    relativeVolumeErrorPct: relVolErr,
    sampleDeviations: devs,
    outsideToleranceCount,
    outsideTolerancePct: outsideToleranceCount * invTotal,
    flippedNormalCount,
    flippedNormalPct: flippedNormalCount * invTotal,
    insideSurfaceCount,
    insideSurfacePct: insideSurfaceCount * invTotal,
    maxDeviationLocation: maxDevLoc,
    highDeviationZones,
    longestEdges,
    outOfBoundsControlPoints,
    nonFiniteControlPoints,
  };
}
