/**
 * Harmonisation d'orientation par BFS, inversion des composantes fermées à volume négatif,
 * comblement optionnel de trous simples et calcul des métriques de diagnostic.
 */

import { buildTopology, type MeshTopology } from './topology.ts';
import type { TriangleMesh } from './types.ts';

export interface OrientationAndRepairResult {
  mesh: TriangleMesh;
  topology: MeshTopology;
  flippedComponents: number;
  filledHoleTriangles: number;
  signedVolume: number;
  surfaceArea: number;
  componentClosed: boolean[];
  componentManifold: boolean[];
  componentVolumes: number[];
}

function triangleSignedVolumeContribution(
  positions: Float64Array,
  a: number,
  b: number,
  c: number,
): number {
  const oa = a * 3;
  const ob = b * 3;
  const oc = c * 3;
  const x0 = positions[oa];
  const y0 = positions[oa + 1];
  const z0 = positions[oa + 2];
  const x1 = positions[ob];
  const y1 = positions[ob + 1];
  const z1 = positions[ob + 2];
  const x2 = positions[oc];
  const y2 = positions[oc + 1];
  const z2 = positions[oc + 2];
  // (v0 · (v1 × v2)) / 6
  const cx = y1 * z2 - z1 * y2;
  const cy = z1 * x2 - x1 * z2;
  const cz = x1 * y2 - y1 * x2;
  return (x0 * cx + y0 * cy + z0 * cz) / 6;
}

function triangleArea(positions: Float64Array, a: number, b: number, c: number): number {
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
  return 0.5 * Math.sqrt(nx * nx + ny * ny + nz * nz);
}

/**
 * Retourne la direction de l'arête (min->max: +1, max->min: -1) dans le triangle t.
 */
function edgeDirectionInTriangle(indices: Uint32Array, t: number, a: number, b: number): number {
  const o = t * 3;
  const v0 = indices[o];
  const v1 = indices[o + 1];
  const v2 = indices[o + 2];
  if (v0 === a && v1 === b) return 1;
  if (v1 === a && v2 === b) return 1;
  if (v2 === a && v0 === b) return 1;
  return -1;
}

function flipTriangle(indices: Uint32Array, t: number): void {
  const o = t * 3;
  const tmp = indices[o + 1];
  indices[o + 1] = indices[o + 2];
  indices[o + 2] = tmp;
}

/**
 * Harmonise l'orientation de chaque composante connexe et inverse les coques fermées
 * dont le volume signé est négatif.
 */
export function fixOrientationAndOptionallyRepair(
  input: TriangleMesh,
  repairHoles = false,
): OrientationAndRepairResult {
  let mesh: TriangleMesh = {
    positions: input.positions.slice(0, input.vertexCount * 3),
    vertexCount: input.vertexCount,
    indices: input.indices.slice(0, input.triangleCount * 3),
    triangleCount: input.triangleCount,
    groupIds: input.groupIds.slice(0, input.triangleCount),
    groupNames: input.groupNames,
    hasVertexColors: input.hasVertexColors,
  };

  let filledHoleTriangles = 0;
  let topology = buildTopology(mesh);

  // Comblement optionnel des trous simples par triangulation en éventail
  if (repairHoles && topology.report.boundaryLoops.length > 0) {
    const newVerts: number[] = [];
    const newTris: number[] = [];
    const newGroups: number[] = [];

    for (const loop of topology.report.boundaryLoops) {
      if (loop.length < 3) continue;
      // Vérifie que la boucle est simple (sommets distincts)
      const unique = new Set(loop);
      if (unique.size !== loop.length) continue;

      // Calcule le centroïde du trou
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let i = 0; i < loop.length; i++) {
        const o = loop[i] * 3;
        cx += mesh.positions[o];
        cy += mesh.positions[o + 1];
        cz += mesh.positions[o + 2];
      }
      cx /= loop.length;
      cy /= loop.length;
      cz /= loop.length;

      const centerIdx = mesh.vertexCount + newVerts.length / 3;
      newVerts.push(cx, cy, cz);

      // Inverse le sens de la boucle de bord pour fermer de façon cohérente avec les faces voisines
      for (let i = 0; i < loop.length; i++) {
        const u = loop[i];
        const v = loop[(i + 1) % loop.length];
        // La boucle est orientée dans le sens de la face existante : on émet (v, u, center)
        newTris.push(v, u, centerIdx);
        newGroups.push(0);
        filledHoleTriangles++;
      }
    }

    if (filledHoleTriangles > 0) {
      const mergedPos = new Float64Array(mesh.vertexCount * 3 + newVerts.length);
      mergedPos.set(mesh.positions.subarray(0, mesh.vertexCount * 3));
      mergedPos.set(newVerts, mesh.vertexCount * 3);

      const mergedIdx = new Uint32Array(mesh.triangleCount * 3 + newTris.length);
      mergedIdx.set(mesh.indices.subarray(0, mesh.triangleCount * 3));
      mergedIdx.set(newTris, mesh.triangleCount * 3);

      const mergedGroups = new Uint32Array(mesh.triangleCount + newGroups.length);
      mergedGroups.set(mesh.groupIds.subarray(0, mesh.triangleCount));
      mergedGroups.set(newGroups, mesh.triangleCount);

      mesh = {
        ...mesh,
        positions: mergedPos,
        vertexCount: mesh.vertexCount + newVerts.length / 3,
        indices: mergedIdx,
        triangleCount: mesh.triangleCount + filledHoleTriangles,
        groupIds: mergedGroups,
      };
      topology = buildTopology(mesh);
    }
  }

  // Propagation BFS d'orientation cohérente sur les arêtes manifold
  const visited = new Uint8Array(mesh.triangleCount);
  const queue: number[] = [];

  for (let start = 0; start < mesh.triangleCount; start++) {
    if (visited[start]) continue;
    visited[start] = 1;
    queue.length = 0;
    queue.push(start);
    let head = 0;

    while (head < queue.length) {
      const t = queue[head++];
      const to = t * 3;
      const v0 = mesh.indices[to];
      const v1 = mesh.indices[to + 1];
      const v2 = mesh.indices[to + 2];

      const edges: [number, number, number][] = [
        [v0, v1, 0],
        [v1, v2, 1],
        [v2, v0, 2],
      ];

      for (let e = 0; e < 3; e++) {
        const nb = topology.oppositeTriangle[t * 3 + edges[e][2]];
        if (nb === -1 || visited[nb]) continue;
        const u = edges[e][0];
        const v = edges[e][1];
        const a = u < v ? u : v;
        const b = u < v ? v : u;
        const dirT = edgeDirectionInTriangle(mesh.indices, t, a, b);
        const dirNb = edgeDirectionInTriangle(mesh.indices, nb, a, b);
        // Deux triangles adjacents bien orientés parcourent l'arête partagée en sens opposés
        if (dirT === dirNb) {
          flipTriangle(mesh.indices, nb);
        }
        visited[nb] = 1;
        queue.push(nb);
      }
    }
  }

  // Analyse par composante : fermée / manifold / volume signé
  const { components } = topology.report;
  const componentClosed: boolean[] = [];
  const componentManifold: boolean[] = [];
  const componentVolumes: number[] = [];
  let flippedComponents = 0;
  let totalVolume = 0;
  let totalArea = 0;

  // Précalcule les états d'arêtes par composante
  const compHasBoundary = new Uint8Array(components.length);
  const compHasNonManifold = new Uint8Array(components.length);

  for (const [, incidents] of topology.edgeMap) {
    if (incidents.length === 1) {
      const c = topology.triangleComponent[incidents[0].triangle];
      if (c >= 0) compHasBoundary[c] = 1;
    } else if (incidents.length > 2) {
      for (let k = 0; k < incidents.length; k++) {
        const c = topology.triangleComponent[incidents[k].triangle];
        if (c >= 0) compHasNonManifold[c] = 1;
      }
    }
  }

  for (let c = 0; c < components.length; c++) {
    const compTris = components[c];
    const isClosed = compHasBoundary[c] === 0;
    const isManifold = compHasNonManifold[c] === 0;
    componentClosed.push(isClosed);
    componentManifold.push(isManifold);

    let compVol = 0;
    for (let k = 0; k < compTris.length; k++) {
      const t = compTris[k];
      const o = t * 3;
      const a = mesh.indices[o];
      const b = mesh.indices[o + 1];
      const d = mesh.indices[o + 2];
      compVol += triangleSignedVolumeContribution(mesh.positions, a, b, d);
      totalArea += triangleArea(mesh.positions, a, b, d);
    }

    if (isClosed && isManifold && compVol < 0) {
      for (let k = 0; k < compTris.length; k++) {
        flipTriangle(mesh.indices, compTris[k]);
      }
      compVol = -compVol;
      flippedComponents++;
    }

    componentVolumes.push(compVol);
    if (isClosed && isManifold) {
      totalVolume += compVol;
    }
  }

  // Reconstruire la topologie si des triangles ont été retournés (pour directions cohérentes)
  if (flippedComponents > 0) {
    topology = buildTopology(mesh);
  }

  return {
    mesh,
    topology,
    flippedComponents,
    filledHoleTriangles,
    signedVolume: totalVolume,
    surfaceArea: totalArea,
    componentClosed,
    componentManifold,
    componentVolumes,
  };
}
