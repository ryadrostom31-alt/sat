/**
 * Constructeur B-rep ACIS 700 (ASM) générique à partir de patchs Bézier bicubiques
 * connectés topologiquement en faces quadrangulaires.
 *
 * - Pour un maillage fermé (solid body) : faces `single`, arêtes partagées entre
 *   2 coedges réciproques (`forward` / `reversed`), `pcurve` en `[0, 1]` ou `[-1, 0]`.
 * - Pour un maillage ouvert (sheet body) : faces `double out`, `partner = -1` sur les bords.
 *
 * Aucune dépendance React / DOM / Node. Réutilisable en Phase 2 (cube-sphère) et Phase 3.
 */

import type { Vec3 } from '../mesh/types.ts';
import type { BicubicBezierPatch, SatNurbsEntity, SatNurbsModel, Vec2 } from './types.ts';

export interface QuadPatchInput {
  /** 4 indices de sommets globaux ordonnés en CCW vu de l'extérieur : [v00, v10, v11, v01]. */
  readonly vertexIds: readonly [number, number, number, number];
  /** Patch bicubique 4×4 (`controlPoints[j][i]`, `i` selon `u`, `j` selon `v`). */
  readonly patch: BicubicBezierPatch;
}

export interface BuildPatchBrepOptions {
  /** Forcer le mode solide (`single`) ou feuille (`double out`). Par défaut : auto (solide si aucun bord ouvert). */
  solid?: boolean;
  /** Tolérance de vérification G0 entre bords partagés (mm). Défaut : 1e-6. */
  g0Tolerance?: number;
  /** Seuil d'angle dièdre max (degrés) pour marquer une arête partagée `@7 tangent`. Défaut : 0.5°. */
  tangentToleranceDeg?: number;
}

export interface PatchBrepStats {
  faces: number;
  edges: number;
  coedges: number;
  vertices: number;
  openEdges: number;
  nonManifoldEdges: number;
  tangentEdges: number;
  isClosed: boolean;
  eulerCharacteristic: number;
  maxEdgeGap: number;
  maxCornerGap: number;
  maxEdgeAngleDeg: number;
}

export interface BuildPatchBrepResult {
  model: SatNurbsModel;
  stats: PatchBrepStats;
}

const UV_CORNERS: readonly [Vec2, Vec2, Vec2, Vec2] = [
  { u: 0, v: 0 },
  { u: 1, v: 0 },
  { u: 1, v: 1 },
  { u: 0, v: 1 },
];

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function evalUnitNormal(patch: BicubicBezierPatch, u: number, v: number): Vec3 {
  const omU = 1 - u;
  const omV = 1 - v;
  const bu = [omU * omU * omU, 3 * omU * omU * u, 3 * omU * u * u, u * u * u];
  const bv = [omV * omV * omV, 3 * omV * omV * v, 3 * omV * v * v, v * v * v];
  const dbu = [-3 * omU * omU, 3 * omU * omU - 6 * omU * u, 6 * omU * u - 3 * u * u, 3 * u * u];
  const dbv = [-3 * omV * omV, 3 * omV * omV - 6 * omV * v, 6 * omV * v - 3 * v * v, 3 * v * v];

  let sux = 0, suy = 0, suz = 0;
  let svx = 0, svy = 0, svz = 0;
  const cp = patch.controlPoints;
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
  if (len < 1e-18) return { x: 0, y: 0, z: 1 };
  return { x: nx / len, y: ny / len, z: nz / len };
}

function getPatchBorderCps(
  patch: BicubicBezierPatch,
  edgeLocalIndex: 0 | 1 | 2 | 3,
): readonly [Vec3, Vec3, Vec3, Vec3] {
  const cp = patch.controlPoints;
  switch (edgeLocalIndex) {
    case 0:
      return [cp[0][0], cp[0][1], cp[0][2], cp[0][3]];
    case 1:
      return [cp[0][3], cp[1][3], cp[2][3], cp[3][3]];
    case 2:
      return [cp[3][3], cp[3][2], cp[3][1], cp[3][0]];
    case 3:
      return [cp[3][0], cp[2][0], cp[1][0], cp[0][0]];
  }
}

function reverseCurveCps(
  cps: readonly [Vec3, Vec3, Vec3, Vec3],
): readonly [Vec3, Vec3, Vec3, Vec3] {
  return [cps[3], cps[2], cps[1], cps[0]];
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

interface SharedEdgeRecord {
  edgeIndex: number;
  vStart: number;
  vEnd: number;
  curveCps: readonly [Vec3, Vec3, Vec3, Vec3];
  continuity: 'unknown' | 'tangent';
  maxAngleDeg: number;
  coedges: Array<{
    faceIdx: number;
    localEdge: 0 | 1 | 2 | 3;
    sense: 'forward' | 'reversed';
    coedgeId: number;
  }>;
}

/**
 * Construit un modèle ACIS 700 (`SatNurbsModel`) à partir de patchs Bézier bicubiques
 * et de leurs identifiants de sommets topologiques.
 */
export function buildSatFromPatches(
  patches: readonly QuadPatchInput[],
  vertexPositions: ReadonlyMap<number, Vec3>,
  options: BuildPatchBrepOptions = {},
): BuildPatchBrepResult {
  if (patches.length === 0) {
    throw new Error('Aucun patch fourni pour la construction B-rep.');
  }

  const g0Tol = options.g0Tolerance ?? 1e-6;
  const edgeMap = new Map<string, SharedEdgeRecord>();
  const edges: SharedEdgeRecord[] = [];
  const usedVertices = new Set<number>();

  let maxEdgeGap = 0;
  let maxCornerGap = 0;

  // 1. Indexation des arêtes partagées et contrôle G0 exact sur les 4 points de contrôle de bord
  const faceEdgeRefs: Array<
    Array<{ shared: SharedEdgeRecord; sense: 'forward' | 'reversed' }>
  > = [];

  for (let f = 0; f < patches.length; f++) {
    const q = patches[f];
    const refs: Array<{ shared: SharedEdgeRecord; sense: 'forward' | 'reversed' }> = [];

    for (let e = 0; e < 4; e++) {
      const localEdge = e as 0 | 1 | 2 | 3;
      const a = q.vertexIds[e];
      const b = q.vertexIds[(e + 1) % 4];
      if (a === b) {
        throw new Error(`Patch #${f} arête #${e} dégénérée (sommet ${a} == ${b}).`);
      }
      const vPosA = vertexPositions.get(a);
      const vPosB = vertexPositions.get(b);
      if (!vPosA || !vPosB) {
        throw new Error(`Position manquante pour un sommet de l'arête (${a}, ${b}).`);
      }
      usedVertices.add(a);
      usedVertices.add(b);

      const borderCps = getPatchBorderCps(q.patch, localEdge);
      maxCornerGap = Math.max(maxCornerGap, dist3(borderCps[0], vPosA), dist3(borderCps[3], vPosB));

      const key = edgeKey(a, b);
      let shared = edgeMap.get(key);
      if (!shared) {
        shared = {
          edgeIndex: edges.length,
          vStart: a,
          vEnd: b,
          curveCps: borderCps,
          continuity: 'unknown',
          maxAngleDeg: 0,
          coedges: [],
        };
        edgeMap.set(key, shared);
        edges.push(shared);
        refs.push({ shared, sense: 'forward' });
      } else {
        const isForward = shared.vStart === a && shared.vEnd === b;
        const sense: 'forward' | 'reversed' = isForward ? 'forward' : 'reversed';
        const aligned = isForward ? borderCps : reverseCurveCps(borderCps);
        for (let k = 0; k < 4; k++) {
          maxEdgeGap = Math.max(maxEdgeGap, dist3(shared.curveCps[k], aligned[k]));
        }
        refs.push({ shared, sense });
      }
    }
    faceEdgeRefs.push(refs);
  }

  // Vérification variété / bords ouverts
  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (let f = 0; f < patches.length; f++) {
    for (let e = 0; e < 4; e++) {
      const ref = faceEdgeRefs[f][e];
      ref.shared.coedges.push({
        faceIdx: f,
        localEdge: e as 0 | 1 | 2 | 3,
        sense: ref.sense,
        coedgeId: -1,
      });
    }
  }

  const tangentTolDeg = options.tangentToleranceDeg ?? 0.5;
  let tangentEdges = 0;
  let maxEdgeAngleDeg = 0;

  for (const edge of edges) {
    if (edge.coedges.length === 1) {
      openEdges++;
      edge.continuity = 'unknown';
    } else if (edge.coedges.length === 2) {
      const [c0, c1] = edge.coedges;
      if (c0.sense === c1.sense) {
        throw new Error(
          `Orientation incohérente sur l'arête (${edge.vStart}, ${edge.vEnd}) : deux coedges '${c0.sense}'.`,
        );
      }
      // Évaluation de l'angle dièdre max entre les 2 patchs le long de l'arête partagée
      const p0 = patches[c0.faceIdx].patch;
      const p1 = patches[c1.faceIdx].patch;
      const uv0Start = UV_CORNERS[c0.localEdge];
      const uv0End = UV_CORNERS[(c0.localEdge + 1) % 4];
      const uv1Start = UV_CORNERS[c1.localEdge];
      const uv1End = UV_CORNERS[(c1.localEdge + 1) % 4];
      let edgeMaxAngle = 0;
      for (const s of [0, 0.25, 0.5, 0.75, 1]) {
        const a0 = c0.sense === 'forward' ? s : 1 - s;
        const a1 = c1.sense === 'forward' ? s : 1 - s;
        const n0 = evalUnitNormal(
          p0,
          uv0Start.u + (uv0End.u - uv0Start.u) * a0,
          uv0Start.v + (uv0End.v - uv0Start.v) * a0,
        );
        const n1 = evalUnitNormal(
          p1,
          uv1Start.u + (uv1End.u - uv1Start.u) * a1,
          uv1Start.v + (uv1End.v - uv1Start.v) * a1,
        );
        const cosA = Math.max(-1, Math.min(1, n0.x * n1.x + n0.y * n1.y + n0.z * n1.z));
        const deg = (Math.acos(cosA) * 180) / Math.PI;
        if (deg > edgeMaxAngle) edgeMaxAngle = deg;
      }
      edge.maxAngleDeg = edgeMaxAngle;
      if (edgeMaxAngle > maxEdgeAngleDeg) maxEdgeAngleDeg = edgeMaxAngle;
      if (edgeMaxAngle <= tangentTolDeg) {
        edge.continuity = 'tangent';
        tangentEdges++;
      } else {
        edge.continuity = 'unknown';
      }
    } else {
      nonManifoldEdges++;
      throw new Error(
        `Arête non-manifold (${edge.vStart}, ${edge.vEnd}) : ${edge.coedges.length} coedges incidents.`,
      );
    }
  }

  if (maxEdgeGap > g0Tol) {
    throw new Error(
      `Écart G0 trop grand entre patchs adjacents : ${maxEdgeGap.toExponential(3)} mm > ${g0Tol}.`,
    );
  }

  const isClosed = openEdges === 0 && nonManifoldEdges === 0;
  const solid = options.solid ?? isClosed;
  if (solid && !isClosed) {
    throw new Error(`Impossible de créer un solid body : ${openEdges} arête(s) ouverte(s).`);
  }

  // 2. Attribution séquentielle des IDs d'entités ACIS 700
  let nextId = 0;
  const alloc = (): number => nextId++;

  const bodyId = alloc();
  const lumpId = alloc();
  const shellId = alloc();

  const faceIds = patches.map(() => alloc());
  const loopIds = patches.map(() => alloc());
  const surfIds = patches.map(() => alloc());

  const coedgeIds: Array<[number, number, number, number]> = patches.map(() => [
    alloc(),
    alloc(),
    alloc(),
    alloc(),
  ]);

  const edgeIds = edges.map(() => alloc());
  const curveIds = edges.map(() => alloc());
  const pcurveIds: Array<[number, number, number, number]> = patches.map(() => [
    alloc(),
    alloc(),
    alloc(),
    alloc(),
  ]);

  const sortedVertexKeys = [...usedVertices].sort((a, b) => a - b);
  const vertexIdByKey = new Map<number, number>();
  const pointIdByKey = new Map<number, number>();
  for (const vk of sortedVertexKeys) {
    vertexIdByKey.set(vk, alloc());
  }
  for (const vk of sortedVertexKeys) {
    pointIdByKey.set(vk, alloc());
  }

  // Renseignement des coedgeId sur chaque SharedEdgeRecord pour résoudre les partners réciproques
  for (const edge of edges) {
    for (const incident of edge.coedges) {
      incident.coedgeId = coedgeIds[incident.faceIdx][incident.localEdge];
    }
  }

  // 3. Construction des entités dans un ordre clair (spline-surface avant pcurve)
  const entities: SatNurbsEntity[] = [
    { kind: 'body', id: bodyId, attrib: -1, lump: lumpId, wire: -1, transform: -1 },
    { kind: 'lump', id: lumpId, attrib: -1, next: -1, shell: shellId, body: bodyId },
    {
      kind: 'shell',
      id: shellId,
      attrib: -1,
      next: -1,
      subshell: -1,
      face: faceIds[0],
      wire: -1,
      lump: lumpId,
    },
  ];

  for (let f = 0; f < patches.length; f++) {
    entities.push({
      kind: 'face',
      id: faceIds[f],
      attrib: -1,
      next: f + 1 < patches.length ? faceIds[f + 1] : -1,
      loop: loopIds[f],
      shell: shellId,
      subshell: -1,
      surface: surfIds[f],
      sense: 'forward',
      sides: solid ? 'single' : 'double',
      containment: solid ? undefined : 'out',
    });
  }

  for (let f = 0; f < patches.length; f++) {
    entities.push({
      kind: 'loop',
      id: loopIds[f],
      attrib: -1,
      next: -1,
      coedge: coedgeIds[f][0],
      face: faceIds[f],
    });
  }

  for (let f = 0; f < patches.length; f++) {
    entities.push({
      kind: 'spline-surface',
      id: surfIds[f],
      attrib: -1,
      patch: patches[f].patch,
    });
  }

  for (let f = 0; f < patches.length; f++) {
    const refs = faceEdgeRefs[f];
    for (let e = 0; e < 4; e++) {
      const ref = refs[e];
      const selfId = coedgeIds[f][e];
      const partnerEntry = ref.shared.coedges.find((c) => c.coedgeId !== selfId);
      entities.push({
        kind: 'coedge',
        id: selfId,
        attrib: -1,
        next: coedgeIds[f][(e + 1) % 4],
        prev: coedgeIds[f][(e + 3) % 4],
        partner: partnerEntry ? partnerEntry.coedgeId : -1,
        edge: edgeIds[ref.shared.edgeIndex],
        sense: ref.sense,
        loop: loopIds[f],
        pcurve: pcurveIds[f][e],
      });
    }
  }

  // Enregistrement d'une arête incidente par sommet pour `vertex.edge`
  const vertexFirstEdge = new Map<number, number>();
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    const eid = edgeIds[i];
    if (!vertexFirstEdge.has(edge.vStart)) vertexFirstEdge.set(edge.vStart, eid);
    if (!vertexFirstEdge.has(edge.vEnd)) vertexFirstEdge.set(edge.vEnd, eid);

    const forwardIncident = edge.coedges.find((c) => c.sense === 'forward') ?? edge.coedges[0];
    entities.push({
      kind: 'edge',
      id: eid,
      attrib: -1,
      startVertex: vertexIdByKey.get(edge.vStart)!,
      startParam: 0,
      endVertex: vertexIdByKey.get(edge.vEnd)!,
      endParam: 1,
      coedge: forwardIncident.coedgeId,
      curve: curveIds[i],
      sense: 'forward',
      continuity: edge.continuity,
    });
  }

  for (let i = 0; i < edges.length; i++) {
    entities.push({
      kind: 'intcurve-curve',
      id: curveIds[i],
      attrib: -1,
      curve: {
        controlPoints: edges[i].curveCps,
        tStart: 0,
        tEnd: 1,
      },
    });
  }

  // pcurve exppc : règle vérifiée sur forme02_399e6ede.txt :
  // - forward  : domaine [0, 1], UV start -> end
  // - reversed : domaine [-1, 0], UV start (à t=-1) -> end (à t=0)
  for (let f = 0; f < patches.length; f++) {
    const refs = faceEdgeRefs[f];
    for (let e = 0; e < 4; e++) {
      const isRev = refs[e].sense === 'reversed';
      entities.push({
        kind: 'pcurve',
        id: pcurveIds[f][e],
        attrib: -1,
        pcurve: {
          start: UV_CORNERS[e],
          end: UV_CORNERS[(e + 1) % 4],
          tStart: isRev ? -1 : 0,
          tEnd: isRev ? 0 : 1,
          surfaceId: surfIds[f],
        },
      });
    }
  }

  for (const vk of sortedVertexKeys) {
    entities.push({
      kind: 'vertex',
      id: vertexIdByKey.get(vk)!,
      attrib: -1,
      edge: vertexFirstEdge.get(vk)!,
      point: pointIdByKey.get(vk)!,
    });
  }

  for (const vk of sortedVertexKeys) {
    entities.push({
      kind: 'point',
      id: pointIdByKey.get(vk)!,
      attrib: -1,
      position: vertexPositions.get(vk)!,
    });
  }

  return {
    model: { entities, bodyIds: [bodyId] },
    stats: {
      faces: patches.length,
      edges: edges.length,
      coedges: patches.length * 4,
      vertices: sortedVertexKeys.length,
      openEdges,
      nonManifoldEdges,
      tangentEdges,
      isClosed,
      eulerCharacteristic: sortedVertexKeys.length - edges.length + patches.length,
      maxEdgeGap,
      maxCornerGap,
      maxEdgeAngleDeg,
    },
  };
}
