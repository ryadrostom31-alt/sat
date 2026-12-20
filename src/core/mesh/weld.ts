/**
 * Soudure de sommets par grille spatiale 3D, suppression des triangles dégénérés
 * et suppression des faces dupliquées. Travaille en Float64 / Uint32.
 */

import { computeBoundingBox, type TriangleMesh } from './types.ts';

export interface WeldResult {
  mesh: TriangleMesh;
  verticesBeforeWeld: number;
  verticesAfterWeld: number;
  trianglesBeforeClean: number;
  trianglesAfterClean: number;
  removedDegenerateTriangles: number;
  removedDuplicateTriangles: number;
  toleranceUsed: number;
}

function hashCell(ix: number, iy: number, iz: number): string {
  return `${ix},${iy},${iz}`;
}

/**
 * Soude les sommets proches (distance euclidienne <= tolérance), puis compacte
 * les sommets inutilisés et supprime triangles dégénérés et doublons.
 */
export function weldAndCleanMesh(
  input: TriangleMesh,
  toleranceRelative = 1e-6,
): WeldResult {
  const verticesBeforeWeld = input.vertexCount;
  const trianglesBeforeClean = input.triangleCount;

  if (verticesBeforeWeld === 0 || trianglesBeforeClean === 0) {
    return {
      mesh: {
        positions: new Float64Array(0),
        vertexCount: 0,
        indices: new Uint32Array(0),
        triangleCount: 0,
        groupIds: new Uint32Array(0),
        groupNames: input.groupNames,
        hasVertexColors: input.hasVertexColors,
      },
      verticesBeforeWeld,
      verticesAfterWeld: 0,
      trianglesBeforeClean,
      trianglesAfterClean: 0,
      removedDegenerateTriangles: 0,
      removedDuplicateTriangles: 0,
      toleranceUsed: 0,
    };
  }

  const bbox = computeBoundingBox(input.positions, verticesBeforeWeld);
  const tol =
    toleranceRelative > 0 && bbox.diagonal > 0
      ? toleranceRelative * bbox.diagonal
      : 0;
  const tolSq = tol * tol;

  // Map de correspondance ancien indice -> nouvel indice soudé
  const remap = new Uint32Array(verticesBeforeWeld);
  let weldedPositions = new Float64Array(Math.min(verticesBeforeWeld * 3, 12288));
  let weldedCount = 0;

  if (tol > 0) {
    const invCell = 1 / tol;
    // Stockage de chaînes chaînées pour la grille spatiale
    const buckets = new Map<string, number[]>();

    for (let i = 0; i < verticesBeforeWeld; i++) {
      const o = i * 3;
      const x = input.positions[o];
      const y = input.positions[o + 1];
      const z = input.positions[o + 2];

      const cx = Math.floor(x * invCell);
      const cy = Math.floor(y * invCell);
      const cz = Math.floor(z * invCell);

      let found = -1;
      // Recherche dans les 27 cellules voisines pour éviter les coutures de grille
      outer: for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const list = buckets.get(hashCell(cx + dx, cy + dy, cz + dz));
            if (!list) continue;
            for (let k = 0; k < list.length; k++) {
              const cand = list[k];
              const co = cand * 3;
              const ddx = x - weldedPositions[co];
              const ddy = y - weldedPositions[co + 1];
              const ddz = z - weldedPositions[co + 2];
              if (ddx * ddx + ddy * ddy + ddz * ddz <= tolSq) {
                found = cand;
                break outer;
              }
            }
          }
        }
      }

      if (found >= 0) {
        remap[i] = found;
      } else {
        const idx = weldedCount++;
        const needed = weldedCount * 3;
        if (needed > weldedPositions.length) {
          const next = new Float64Array(Math.max(weldedPositions.length * 2, needed));
          next.set(weldedPositions.subarray(0, idx * 3));
          weldedPositions = next;
        }
        weldedPositions[idx * 3] = x;
        weldedPositions[idx * 3 + 1] = y;
        weldedPositions[idx * 3 + 2] = z;
        remap[i] = idx;

        const key = hashCell(cx, cy, cz);
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
        }
        list.push(idx);
      }
    }
  } else {
    // Aucune soudure géométrique : conserve tous les sommets
    weldedPositions = input.positions.slice(0, verticesBeforeWeld * 3);
    weldedCount = verticesBeforeWeld;
    for (let i = 0; i < verticesBeforeWeld; i++) {
      remap[i] = i;
    }
  }

  // Filtrage des triangles dégénérés et dupliqués
  const areaEps = Math.max(1e-22, tol * tol * 1e-4);
  const twoAreaEpsSq = 4 * areaEps * areaEps;
  const seenTri = new Set<string>();

  const cleanIndices = new Uint32Array(trianglesBeforeClean * 3);
  const cleanGroupIds = new Uint32Array(trianglesBeforeClean);
  let cleanTriCount = 0;
  let removedDegenerateTriangles = 0;
  let removedDuplicateTriangles = 0;

  for (let t = 0; t < trianglesBeforeClean; t++) {
    const o = t * 3;
    const a = remap[input.indices[o]];
    const b = remap[input.indices[o + 1]];
    const c = remap[input.indices[o + 2]];

    if (a === b || b === c || c === a) {
      removedDegenerateTriangles++;
      continue;
    }

    const oa = a * 3;
    const ob = b * 3;
    const oc = c * 3;
    const abx = weldedPositions[ob] - weldedPositions[oa];
    const aby = weldedPositions[ob + 1] - weldedPositions[oa + 1];
    const abz = weldedPositions[ob + 2] - weldedPositions[oa + 2];
    const acx = weldedPositions[oc] - weldedPositions[oa];
    const acy = weldedPositions[oc + 1] - weldedPositions[oa + 1];
    const acz = weldedPositions[oc + 2] - weldedPositions[oa + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const doubleAreaSq = nx * nx + ny * ny + nz * nz;

    if (!Number.isFinite(doubleAreaSq) || doubleAreaSq <= twoAreaEpsSq) {
      removedDegenerateTriangles++;
      continue;
    }

    // Clé canonique non orientée pour détecter les faces dupliquées
    let s0 = a;
    let s1 = b;
    let s2 = c;
    if (s0 > s1) {
      const tmp = s0;
      s0 = s1;
      s1 = tmp;
    }
    if (s1 > s2) {
      const tmp = s1;
      s1 = s2;
      s2 = tmp;
    }
    if (s0 > s1) {
      const tmp = s0;
      s0 = s1;
      s1 = tmp;
    }
    const key = `${s0}:${s1}:${s2}`;
    if (seenTri.has(key)) {
      removedDuplicateTriangles++;
      continue;
    }
    seenTri.add(key);

    const co = cleanTriCount * 3;
    cleanIndices[co] = a;
    cleanIndices[co + 1] = b;
    cleanIndices[co + 2] = c;
    cleanGroupIds[cleanTriCount] = input.groupIds[t];
    cleanTriCount++;
  }

  // Compactage des sommets effectivement référencés
  const used = new Int32Array(weldedCount);
  used.fill(-1);
  let finalVertexCount = 0;

  for (let i = 0; i < cleanTriCount * 3; i++) {
    const v = cleanIndices[i];
    if (used[v] === -1) {
      used[v] = finalVertexCount++;
    }
  }

  const finalPositions = new Float64Array(finalVertexCount * 3);
  for (let v = 0; v < weldedCount; v++) {
    const nv = used[v];
    if (nv === -1) continue;
    finalPositions[nv * 3] = weldedPositions[v * 3];
    finalPositions[nv * 3 + 1] = weldedPositions[v * 3 + 1];
    finalPositions[nv * 3 + 2] = weldedPositions[v * 3 + 2];
  }

  for (let i = 0; i < cleanTriCount * 3; i++) {
    cleanIndices[i] = used[cleanIndices[i]];
  }

  return {
    mesh: {
      positions: finalPositions,
      vertexCount: finalVertexCount,
      indices: cleanIndices.subarray(0, cleanTriCount * 3),
      triangleCount: cleanTriCount,
      groupIds: cleanGroupIds.subarray(0, cleanTriCount),
      groupNames: input.groupNames,
      hasVertexColors: input.hasVertexColors,
    },
    verticesBeforeWeld,
    verticesAfterWeld: finalVertexCount,
    trianglesBeforeClean,
    trianglesAfterClean: cleanTriCount,
    removedDegenerateTriangles,
    removedDuplicateTriangles,
    toleranceUsed: tol,
  };
}
