/**
 * Fusion optionnelle des triangles coplanaires adjacents en faces polygonales.
 * Indispensable pour qu'un cube de 12 triangles ressorte avec 6 faces B-rep.
 * Les arêtes internes à une face fusionnée disparaissent par annulation de demi-arêtes opposées.
 */

import type { MeshTopology } from './topology.ts';
import {
  computeBoundingBox,
  computeOrthonormalU,
  normalizeVec3,
  type PlanarFace,
  type TriangleMesh,
  type Vec3,
} from './types.ts';

function computeTriangleNormalAndArea(
  positions: Float64Array,
  a: number,
  b: number,
  c: number,
): { normal: Vec3; area: number } | null {
  const oa = a * 3;
  const ob = b * 3;
  const oc = c * 3;
  const abx = positions[ob] - positions[oa];
  const aby = positions[ob + 1] - positions[oa + 1];
  const abz = positions[ob + 2] - positions[oa + 2];
  const acx = positions[oc] - positions[oa];
  const acy = positions[oc + 1] - positions[oa + 1];
  const acz = positions[oc + 2] - positions[oa + 2];
  const nx = aby * acz - abz * acy;
  const ny = abz * acx - abx * acz;
  const nz = abx * acy - aby * acx;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (!Number.isFinite(len) || len <= 1e-18) return null;
  return {
    normal: { x: nx / len, y: ny / len, z: nz / len },
    area: 0.5 * len,
  };
}

function pointPlaneDistance(positions: Float64Array, idx: number, origin: Vec3, normal: Vec3): number {
  const o = idx * 3;
  const dx = positions[o] - origin.x;
  const dy = positions[o + 1] - origin.y;
  const dz = positions[o + 2] - origin.z;
  return Math.abs(dx * normal.x + dy * normal.y + dz * normal.z);
}

/**
 * Construit les boucles fermées à partir d'un ensemble de demi-arêtes dirigées survivantes.
 */
function traceBoundaryLoops(directedEdges: Map<string, [number, number]>): number[][] {
  const outgoing = new Map<number, number[]>();
  for (const [u, v] of directedEdges.values()) {
    let list = outgoing.get(u);
    if (!list) {
      list = [v];
      outgoing.set(u, list);
    } else {
      list.push(v);
    }
  }

  const used = new Set<string>();
  const loops: number[][] = [];

  for (const [u, v] of directedEdges.values()) {
    const startKey = `${u}->${v}`;
    if (used.has(startKey)) continue;

    const loop: number[] = [u];
    used.add(startKey);
    let curr = v;
    let safety = directedEdges.size + 4;

    while (safety-- > 0) {
      if (curr === u) {
        if (loop.length >= 3) {
          loops.push(loop);
        }
        break;
      }
      loop.push(curr);
      const candidates = outgoing.get(curr);
      if (!candidates || candidates.length === 0) break;
      let next = -1;
      for (let i = 0; i < candidates.length; i++) {
        const key = `${curr}->${candidates[i]}`;
        if (!used.has(key)) {
          next = candidates[i];
          used.add(key);
          break;
        }
      }
      if (next === -1) break;
      curr = next;
    }
  }

  return loops;
}

/**
 * Calcule l'aire signée d'une boucle projetée sur la normale du plan (positif = boucle externe CCW).
 */
function loopSignedAreaOnPlane(positions: Float64Array, loop: number[], normal: Vec3): number {
  let ax = 0;
  let ay = 0;
  let az = 0;
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const o1 = loop[i] * 3;
    const o2 = loop[(i + 1) % n] * 3;
    const x1 = positions[o1];
    const y1 = positions[o1 + 1];
    const z1 = positions[o1 + 2];
    const x2 = positions[o2];
    const y2 = positions[o2 + 1];
    const z2 = positions[o2 + 2];
    ax += (y1 - y2) * (z1 + z2);
    ay += (z1 - z2) * (x1 + x2);
    az += (x1 - x2) * (y1 + y2);
  }
  return 0.5 * (ax * normal.x + ay * normal.y + az * normal.z);
}

/**
 * Simplifie les sommets colinéaires internes d'une boucle uniquement s'ils ne sont pas
 * partagés comme coin par d'autres faces.
 */
function simplifyCollinearLoopVertices(
  faces: PlanarFace[],
  positions: Float64Array,
  angleTolRad: number,
): void {
  // Compte le nombre de faces utilisant chaque sommet dans leurs boucles
  const vertexFaceCount = new Map<number, number>();
  for (let f = 0; f < faces.length; f++) {
    const seen = new Set<number>();
    for (const loop of faces[f].loops) {
      for (let i = 0; i < loop.length; i++) {
        seen.add(loop[i]);
      }
    }
    for (const v of seen) {
      vertexFaceCount.set(v, (vertexFaceCount.get(v) ?? 0) + 1);
    }
  }

  const sinTol = Math.max(1e-7, Math.sin(angleTolRad));

  for (let f = 0; f < faces.length; f++) {
    const face = faces[f];
    for (let l = 0; l < face.loops.length; l++) {
      const loop = face.loops[l];
      if (loop.length <= 3) continue;

      let changed = true;
      while (changed && loop.length > 3) {
        changed = false;
        for (let i = 0; i < loop.length; i++) {
          const curr = loop[i];
          // Conserve tout sommet partagé par >= 3 faces (coin géométrique réel)
          if ((vertexFaceCount.get(curr) ?? 0) > 2) continue;

          const prev = loop[(i + loop.length - 1) % loop.length];
          const next = loop[(i + 1) % loop.length];

          const op = prev * 3;
          const oc = curr * 3;
          const on = next * 3;
          const v1x = positions[oc] - positions[op];
          const v1y = positions[oc + 1] - positions[op + 1];
          const v1z = positions[oc + 2] - positions[op + 2];
          const v2x = positions[on] - positions[oc];
          const v2y = positions[on + 1] - positions[oc + 1];
          const v2z = positions[on + 2] - positions[oc + 2];

          const len1 = Math.sqrt(v1x * v1x + v1y * v1y + v1z * v1z);
          const len2 = Math.sqrt(v2x * v2x + v2y * v2y + v2z * v2z);
          if (len1 <= 1e-15 || len2 <= 1e-15) continue;

          const dot = (v1x * v2x + v1y * v2y + v1z * v2z) / (len1 * len2);
          const cx = v1y * v2z - v1z * v2y;
          const cy = v1z * v2x - v1x * v2z;
          const cz = v1x * v2y - v1y * v2x;
          const sinAngle = Math.sqrt(cx * cx + cy * cy + cz * cz) / (len1 * len2);

          // Colinéaire dans la même direction (dot > 0) et uniquement si le sommet est partagé par <= 2 faces coplanaires
          if (dot > 0 && sinAngle <= sinTol && (vertexFaceCount.get(curr) ?? 0) === 1) {
            loop.splice(i, 1);
            changed = true;
            break;
          }
        }
      }
    }
  }
}

/**
 * Construit les faces planaires (avec ou sans fusion coplanaire).
 */
export function buildPlanarFaces(
  mesh: TriangleMesh,
  topology: MeshTopology,
  mergeCoplanar: boolean,
  angleTolRad = 1e-6,
): PlanarFace[] {
  const { positions, indices, triangleCount, groupIds } = mesh;
  const faces: PlanarFace[] = [];

  if (triangleCount === 0) return faces;

  const triNormals: (Vec3 | null)[] = new Array(triangleCount);
  const triAreas = new Float64Array(triangleCount);
  for (let t = 0; t < triangleCount; t++) {
    const o = t * 3;
    const res = computeTriangleNormalAndArea(positions, indices[o], indices[o + 1], indices[o + 2]);
    if (res) {
      triNormals[t] = res.normal;
      triAreas[t] = res.area;
    } else {
      triNormals[t] = null;
      triAreas[t] = 0;
    }
  }

  if (!mergeCoplanar) {
    for (let t = 0; t < triangleCount; t++) {
      const normal = triNormals[t];
      if (!normal) continue;
      const o = t * 3;
      const a = indices[o];
      const b = indices[o + 1];
      const c = indices[o + 2];
      const oa = a * 3;
      const origin: Vec3 = {
        x: positions[oa],
        y: positions[oa + 1],
        z: positions[oa + 2],
      };
      faces.push({
        groupId: groupIds[t],
        componentId: topology.triangleComponent[t],
        origin,
        normal,
        uDir: computeOrthonormalU(normal),
        loops: [[a, b, c]],
        area: triAreas[t],
        sourceTriangles: [t],
      });
    }
    return faces;
  }

  const bbox = computeBoundingBox(positions, mesh.vertexCount);
  const cosTol = Math.cos(Math.max(0, angleTolRad));
  const distTol = Math.max(1e-7, bbox.diagonal * 1e-6);

  const visited = new Uint8Array(triangleCount);
  const queue: number[] = [];

  for (let seed = 0; seed < triangleCount; seed++) {
    if (visited[seed]) continue;
    const seedNormal = triNormals[seed];
    if (!seedNormal) {
      visited[seed] = 1;
      continue;
    }

    const seedGroup = groupIds[seed];
    const seedComp = topology.triangleComponent[seed];
    const so = indices[seed * 3] * 3;
    const seedOrigin: Vec3 = {
      x: positions[so],
      y: positions[so + 1],
      z: positions[so + 2],
    };

    visited[seed] = 1;
    queue.length = 0;
    queue.push(seed);
    let head = 0;
    let totalArea = 0;

    while (head < queue.length) {
      const t = queue[head++];
      totalArea += triAreas[t];

      for (let e = 0; e < 3; e++) {
        const nb = topology.oppositeTriangle[t * 3 + e];
        if (nb === -1 || visited[nb]) continue;
        if (groupIds[nb] !== seedGroup || topology.triangleComponent[nb] !== seedComp) continue;
        const nbNormal = triNormals[nb];
        if (!nbNormal) continue;
        const dot =
          nbNormal.x * seedNormal.x + nbNormal.y * seedNormal.y + nbNormal.z * seedNormal.z;
        if (dot < cosTol) continue;

        const nbo = nb * 3;
        if (
          pointPlaneDistance(positions, indices[nbo], seedOrigin, seedNormal) > distTol ||
          pointPlaneDistance(positions, indices[nbo + 1], seedOrigin, seedNormal) > distTol ||
          pointPlaneDistance(positions, indices[nbo + 2], seedOrigin, seedNormal) > distTol
        ) {
          continue;
        }

        visited[nb] = 1;
        queue.push(nb);
      }
    }

    const regionTris = queue.slice();

    // Annulation des demi-arêtes internes opposées
    const boundaryEdges = new Map<string, [number, number]>();
    for (let k = 0; k < regionTris.length; k++) {
      const t = regionTris[k];
      const o = t * 3;
      const v0 = indices[o];
      const v1 = indices[o + 1];
      const v2 = indices[o + 2];
      const edges: [number, number][] = [
        [v0, v1],
        [v1, v2],
        [v2, v0],
      ];
      for (let e = 0; e < 3; e++) {
        const u = edges[e][0];
        const v = edges[e][1];
        const revKey = `${v}->${u}`;
        if (boundaryEdges.has(revKey)) {
          boundaryEdges.delete(revKey);
        } else {
          boundaryEdges.set(`${u}->${v}`, [u, v]);
        }
      }
    }

    const loops = traceBoundaryLoops(boundaryEdges);
    if (loops.length === 0) {
      // Fallback sécurisé : émet chaque triangle séparément
      for (let k = 0; k < regionTris.length; k++) {
        const t = regionTris[k];
        const n = triNormals[t] ?? seedNormal;
        const o = t * 3;
        const a = indices[o];
        const b = indices[o + 1];
        const c = indices[o + 2];
        const oa = a * 3;
        faces.push({
          groupId: seedGroup,
          componentId: seedComp,
          origin: { x: positions[oa], y: positions[oa + 1], z: positions[oa + 2] },
          normal: n,
          uDir: computeOrthonormalU(n),
          loops: [[a, b, c]],
          area: triAreas[t],
          sourceTriangles: [t],
        });
      }
      continue;
    }

    // Place la boucle externe (aire signée positive la plus grande) en position 0
    loops.sort(
      (la, lb) =>
        loopSignedAreaOnPlane(positions, lb, seedNormal) -
        loopSignedAreaOnPlane(positions, la, seedNormal),
    );

    // Normalisation propre de la normale pondérée par l'aire
    let avgNx = 0;
    let avgNy = 0;
    let avgNz = 0;
    for (let k = 0; k < regionTris.length; k++) {
      const t = regionTris[k];
      const n = triNormals[t];
      if (!n) continue;
      avgNx += n.x * triAreas[t];
      avgNy += n.y * triAreas[t];
      avgNz += n.z * triAreas[t];
    }
    const finalNormal = normalizeVec3(avgNx, avgNy, avgNz) ?? seedNormal;

    faces.push({
      groupId: seedGroup,
      componentId: seedComp,
      origin: seedOrigin,
      normal: finalNormal,
      uDir: computeOrthonormalU(finalNormal),
      loops,
      area: totalArea,
      sourceTriangles: regionTris,
    });
  }

  simplifyCollinearLoopVertices(faces, positions, angleTolRad);
  return faces;
}
