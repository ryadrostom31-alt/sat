/**
 * Construction d'une cage quadrangulaire fermée à partir d'un maillage triangulaire
 * orienté et manifold par division « 1 triangle → 3 quads » (première étape Catmull–Clark).
 *
 * Garanties :
 * - 100 % des faces sont quadrangulaires.
 * - La caractéristique d'Euler (V - E + F) et le genre sont strictement préservés.
 * - L'orientation CCW sortante et la variété fermée sont préservées.
 *
 * Aucune dépendance React / DOM / Node.
 */

import type { TriangleMesh, Vec3 } from '../mesh/types.ts';

export interface QuadCage {
  /** Positions des sommets de la cage (Double précision). */
  readonly positions: Vec3[];
  /** Quads orientés CCW vu de l'extérieur : [v0, v1, v2, v3]. */
  readonly quads: ReadonlyArray<readonly [number, number, number, number]>;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/**
 * Convertit un maillage triangulaire fermé manifold en cage 100 % quadrangulaire
 * (chaque triangle `(a, b, c)` devient 3 quads partageant son centroïde et les
 * milieux d'arêtes partagés avec les triangles voisins).
 */
export function buildQuadCageFromTriangles(mesh: TriangleMesh): QuadCage {
  const positions: Vec3[] = [];
  for (let i = 0; i < mesh.vertexCount; i++) {
    positions.push({
      x: mesh.positions[i * 3],
      y: mesh.positions[i * 3 + 1],
      z: mesh.positions[i * 3 + 2],
    });
  }

  const edgeMidIndex = new Map<string, number>();
  const getMidpoint = (a: number, b: number): number => {
    const key = edgeKey(a, b);
    const existing = edgeMidIndex.get(key);
    if (existing !== undefined) return existing;
    const pa = positions[a];
    const pb = positions[b];
    const idx = positions.length;
    positions.push({
      x: 0.5 * (pa.x + pb.x),
      y: 0.5 * (pa.y + pb.y),
      z: 0.5 * (pa.z + pb.z),
    });
    edgeMidIndex.set(key, idx);
    return idx;
  };

  const quads: Array<readonly [number, number, number, number]> = [];
  for (let t = 0; t < mesh.triangleCount; t++) {
    const a = mesh.indices[t * 3];
    const b = mesh.indices[t * 3 + 1];
    const c = mesh.indices[t * 3 + 2];
    const pa = positions[a];
    const pb = positions[b];
    const pc = positions[c];

    const mab = getMidpoint(a, b);
    const mbc = getMidpoint(b, c);
    const mca = getMidpoint(c, a);

    const fIdx = positions.length;
    positions.push({
      x: (pa.x + pb.x + pc.x) / 3,
      y: (pa.y + pb.y + pc.y) / 3,
      z: (pa.z + pb.z + pc.z) / 3,
    });

    quads.push([a, mab, fIdx, mca]);
    quads.push([b, mbc, fIdx, mab]);
    quads.push([c, mca, fIdx, mbc]);
  }

  return { positions, quads };
}

/**
 * Applique une étape optionnelle de lissage Catmull–Clark sur la position des sommets
 * (sans augmenter le nombre de faces — utile pour pré-lisser la cage).
 */
export function computeCatmullClarkLimitPositions(cage: QuadCage): Vec3[] {
  const nV = cage.positions.length;
  const sumW: Vec3[] = Array.from({ length: nV }, () => ({ x: 0, y: 0, z: 0 }));
  const sumQ: Vec3[] = Array.from({ length: nV }, () => ({ x: 0, y: 0, z: 0 }));
  const valence = new Int32Array(nV);

  for (const q of cage.quads) {
    for (let k = 0; k < 4; k++) {
      const v = q[k];
      const w = q[(k + 1) % 4];
      const opp = q[(k + 2) % 4];
      const pw = cage.positions[w];
      const pq = cage.positions[opp];
      sumW[v].x += pw.x;
      sumW[v].y += pw.y;
      sumW[v].z += pw.z;
      sumQ[v].x += pq.x;
      sumQ[v].y += pq.y;
      sumQ[v].z += pq.z;
      valence[v]++;
    }
  }

  const limits: Vec3[] = new Array<Vec3>(nV);
  for (let v = 0; v < nV; v++) {
    const n = valence[v];
    if (n === 0) {
      limits[v] = cage.positions[v];
      continue;
    }
    const pv = cage.positions[v];
    const denom = n * (n + 5);
    const n2 = n * n;
    limits[v] = {
      x: (n2 * pv.x + 4 * sumW[v].x + sumQ[v].x) / denom,
      y: (n2 * pv.y + 4 * sumW[v].y + sumQ[v].y) / denom,
      z: (n2 * pv.z + 4 * sumW[v].z + sumQ[v].z) / denom,
    };
  }
  return limits;
}

/**
 * Générateur utilitaire d'icosphère fermée orientée vers l'extérieur (pour tests & démo).
 */
export function createIcosphereMesh(radius: number, subdivisions = 2): TriangleMesh {
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawVerts: Vec3[] = [
    { x: -1, y: phi, z: 0 }, { x: 1, y: phi, z: 0 },
    { x: -1, y: -phi, z: 0 }, { x: 1, y: -phi, z: 0 },
    { x: 0, y: -1, z: phi }, { x: 0, y: 1, z: phi },
    { x: 0, y: -1, z: -phi }, { x: 0, y: 1, z: -phi },
    { x: phi, y: 0, z: -1 }, { x: phi, y: 0, z: 1 },
    { x: -phi, y: 0, z: -1 }, { x: -phi, y: 0, z: 1 },
  ].map((v) => {
    const l = Math.hypot(v.x, v.y, v.z);
    return { x: (v.x / l) * radius, y: (v.y / l) * radius, z: (v.z / l) * radius };
  });

  let faces: Array<[number, number, number]> = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  for (let s = 0; s < subdivisions; s++) {
    const cache = new Map<string, number>();
    const mid = (a: number, b: number): number => {
      const k = edgeKey(a, b);
      const ex = cache.get(k);
      if (ex !== undefined) return ex;
      const pa = rawVerts[a];
      const pb = rawVerts[b];
      const mx = 0.5 * (pa.x + pb.x);
      const my = 0.5 * (pa.y + pb.y);
      const mz = 0.5 * (pa.z + pb.z);
      const l = Math.hypot(mx, my, mz);
      const idx = rawVerts.length;
      rawVerts.push({ x: (mx / l) * radius, y: (my / l) * radius, z: (mz / l) * radius });
      cache.set(k, idx);
      return idx;
    };

    const next: Array<[number, number, number]> = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }

  const positions = new Float64Array(rawVerts.length * 3);
  for (let i = 0; i < rawVerts.length; i++) {
    positions[i * 3] = rawVerts[i].x;
    positions[i * 3 + 1] = rawVerts[i].y;
    positions[i * 3 + 2] = rawVerts[i].z;
  }
  const indices = new Uint32Array(faces.length * 3);
  for (let i = 0; i < faces.length; i++) {
    indices[i * 3] = faces[i][0];
    indices[i * 3 + 1] = faces[i][1];
    indices[i * 3 + 2] = faces[i][2];
  }

  return {
    positions,
    vertexCount: rawVerts.length,
    indices,
    triangleCount: faces.length,
    groupIds: new Uint32Array(faces.length),
    groupNames: ['icosphere'],
    hasVertexColors: false,
  };
}

/**
 * Générateur utilitaire de tore fermé manifold (genre 1, V - E + F = 0) pour tests & démo.
 */
export function createTorusMesh(
  majorRadius: number,
  minorRadius: number,
  uSegs = 12,
  vSegs = 8,
): TriangleMesh {
  const verts: number[] = [];
  for (let j = 0; j < vSegs; j++) {
    const v = (j / vSegs) * Math.PI * 2;
    const cosV = Math.cos(v);
    const sinV = Math.sin(v);
    for (let i = 0; i < uSegs; i++) {
      const u = (i / uSegs) * Math.PI * 2;
      const r = majorRadius + minorRadius * cosV;
      verts.push(r * Math.cos(u), r * Math.sin(u), minorRadius * sinV);
    }
  }

  const idx: number[] = [];
  const at = (i: number, j: number): number => ((j % vSegs) * uSegs) + (i % uSegs);
  for (let j = 0; j < vSegs; j++) {
    for (let i = 0; i < uSegs; i++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const c = at(i + 1, j + 1);
      const d = at(i, j + 1);
      idx.push(a, b, c, a, c, d);
    }
  }

  const triCount = idx.length / 3;
  return {
    positions: new Float64Array(verts),
    vertexCount: verts.length / 3,
    indices: new Uint32Array(idx),
    triangleCount: triCount,
    groupIds: new Uint32Array(triCount),
    groupNames: ['torus'],
    hasVertexColors: false,
  };
}
