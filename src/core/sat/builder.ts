/**
 * Construction du graphe d'entités B-rep ACIS à partir des faces planaires et des sommets Float64.
 */

import { normalizeVec3, type PlanarFace, type TriangleMesh } from '../mesh/types.ts';
import type {
  BodyEntity,
  CoedgeEntity,
  EdgeEntity,
  FaceEntity,
  LoopEntity,
  LumpEntity,
  PlaneSurfaceEntity,
  PointEntity,
  SatEntity,
  SatEntityCounts,
  SatModel,
  ShellEntity,
  StraightCurveEntity,
  VertexEntity,
} from './entities.ts';

export interface BuildSatInput {
  mesh: TriangleMesh;
  faces: PlanarFace[];
  componentClosed: boolean[];
  componentManifold: boolean[];
  separateBodiesPerObject: boolean;
}

/**
 * Construit le graphe B-rep complet (body -> lump -> shell -> face -> loop -> coedge -> edge -> vertex -> point).
 */
export function buildSatModel(input: BuildSatInput): SatModel {
  const { mesh, faces, componentClosed, componentManifold, separateBodiesPerObject } = input;
  const { positions } = mesh;

  const entities: SatEntity[] = [];
  const bodyIds: number[] = [];
  const counts: SatEntityCounts = {
    bodies: 0,
    lumps: 0,
    shells: 0,
    faces: 0,
    loops: 0,
    coedges: 0,
    edges: 0,
    vertices: 0,
    points: 0,
    planeSurfaces: 0,
    straightCurves: 0,
  };

  let hasSolidShell = false;
  let hasSheetShell = false;

  const alloc = <T extends SatEntity>(factory: (id: number) => T): T => {
    const id = entities.length;
    const entity = factory(id);
    entities.push(entity);
    return entity;
  };

  // Partitionne les faces en bodies (par groupId si demandé, sinon un seul body)
  const bodyFaceBuckets = new Map<number, PlanarFace[]>();
  for (let i = 0; i < faces.length; i++) {
    const face = faces[i];
    const bodyKey = separateBodiesPerObject ? face.groupId : 0;
    let bucket = bodyFaceBuckets.get(bodyKey);
    if (!bucket) {
      bucket = [];
      bodyFaceBuckets.set(bodyKey, bucket);
    }
    bucket.push(face);
  }

  for (const [, bodyFaces] of bodyFaceBuckets) {
    const bodyEntity = alloc<BodyEntity>((id) => ({
      kind: 'body',
      id,
      attrib: -1,
      lump: -1,
      wire: -1,
      transform: -1,
    }));
    bodyIds.push(bodyEntity.id);
    counts.bodies++;

    // Partitionne les faces de ce body par composante connexe (chaque composante = 1 lump + 1 shell)
    const compBuckets = new Map<number, PlanarFace[]>();
    for (let i = 0; i < bodyFaces.length; i++) {
      const f = bodyFaces[i];
      let list = compBuckets.get(f.componentId);
      if (!list) {
        list = [];
        compBuckets.set(f.componentId, list);
      }
      list.push(f);
    }

    // Dédoublonnage des sommets/points et des arêtes au niveau du body pour éviter tout doublon géométrique
    const vertexEntityByMeshIdx = new Map<number, VertexEntity>();
    const edgeEntityByKey = new Map<string, { edge: EdgeEntity; startIdx: number; endIdx: number }>();
    const coedgesByEdgeId = new Map<number, CoedgeEntity[]>();

    const getOrCreateVertex = (meshVertIdx: number): VertexEntity => {
      const existing = vertexEntityByMeshIdx.get(meshVertIdx);
      if (existing) return existing;

      const o = meshVertIdx * 3;
      const pointEntity = alloc<PointEntity>((id) => ({
        kind: 'point',
        id,
        attrib: -1,
        position: {
          x: positions[o],
          y: positions[o + 1],
          z: positions[o + 2],
        },
      }));
      counts.points++;

      const vertexEntity = alloc<VertexEntity>((id) => ({
        kind: 'vertex',
        id,
        attrib: -1,
        edge: -1,
        point: pointEntity.id,
      }));
      counts.vertices++;
      vertexEntityByMeshIdx.set(meshVertIdx, vertexEntity);
      return vertexEntity;
    };

    const getOrCreateEdge = (
      u: number,
      v: number,
    ): { edge: EdgeEntity; isForward: boolean } => {
      const startIdx = u < v ? u : v;
      const endIdx = u < v ? v : u;
      const key = `${startIdx}:${endIdx}`;
      const existing = edgeEntityByKey.get(key);
      if (existing) {
        return { edge: existing.edge, isForward: u === existing.startIdx };
      }

      const startV = getOrCreateVertex(startIdx);
      const endV = getOrCreateVertex(endIdx);

      const os = startIdx * 3;
      const oe = endIdx * 3;
      const dx = positions[oe] - positions[os];
      const dy = positions[oe + 1] - positions[os + 1];
      const dz = positions[oe + 2] - positions[os + 2];
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const dir = normalizeVec3(dx, dy, dz) ?? { x: 1, y: 0, z: 0 };

      const curveEntity = alloc<StraightCurveEntity>((id) => ({
        kind: 'straight-curve',
        id,
        attrib: -1,
        origin: { x: positions[os], y: positions[os + 1], z: positions[os + 2] },
        direction: dir,
      }));
      counts.straightCurves++;

      const edgeEntity = alloc<EdgeEntity>((id) => ({
        kind: 'edge',
        id,
        attrib: -1,
        startVertex: startV.id,
        startParam: 0,
        endVertex: endV.id,
        endParam: length,
        coedge: -1,
        curve: curveEntity.id,
        sense: 'forward',
      }));
      counts.edges++;

      if (startV.edge === -1) startV.edge = edgeEntity.id;
      if (endV.edge === -1) endV.edge = edgeEntity.id;

      edgeEntityByKey.set(key, { edge: edgeEntity, startIdx, endIdx });
      return { edge: edgeEntity, isForward: u === startIdx };
    };

    let prevLump: LumpEntity | null = null;

    for (const [compId, compFaces] of compBuckets) {
      const isClosed = componentClosed[compId] ?? false;
      const isManifold = componentManifold[compId] ?? false;
      const isSolid = isClosed && isManifold;
      if (isSolid) {
        hasSolidShell = true;
      } else {
        hasSheetShell = true;
      }

      const lumpEntity = alloc<LumpEntity>((id) => ({
        kind: 'lump',
        id,
        attrib: -1,
        next: -1,
        shell: -1,
        body: bodyEntity.id,
      }));
      counts.lumps++;

      if (prevLump === null) {
        bodyEntity.lump = lumpEntity.id;
      } else {
        prevLump.next = lumpEntity.id;
      }
      prevLump = lumpEntity;

      const shellEntity = alloc<ShellEntity>((id) => ({
        kind: 'shell',
        id,
        attrib: -1,
        next: -1,
        subshell: -1,
        face: -1,
        wire: -1,
        lump: lumpEntity.id,
      }));
      counts.shells++;
      lumpEntity.shell = shellEntity.id;

      let prevFace: FaceEntity | null = null;

      for (let f = 0; f < compFaces.length; f++) {
        const pf = compFaces[f];

        const surfaceEntity = alloc<PlaneSurfaceEntity>((id) => ({
          kind: 'plane-surface',
          id,
          attrib: -1,
          origin: pf.origin,
          normal: pf.normal,
          uDir: pf.uDir,
        }));
        counts.planeSurfaces++;

        const faceEntity = alloc<FaceEntity>((id) => ({
          kind: 'face',
          id,
          attrib: -1,
          next: -1,
          loop: -1,
          shell: shellEntity.id,
          subshell: -1,
          surface: surfaceEntity.id,
          sense: 'forward',
          sides: isSolid ? 'single' : 'double',
          containment: isSolid ? undefined : 'out',
        }));
        counts.faces++;

        if (prevFace === null) {
          shellEntity.face = faceEntity.id;
        } else {
          prevFace.next = faceEntity.id;
        }
        prevFace = faceEntity;

        let prevLoop: LoopEntity | null = null;

        for (let l = 0; l < pf.loops.length; l++) {
          const verts = pf.loops[l];
          if (verts.length < 3) continue;

          const loopEntity = alloc<LoopEntity>((id) => ({
            kind: 'loop',
            id,
            attrib: -1,
            next: -1,
            coedge: -1,
            face: faceEntity.id,
          }));
          counts.loops++;

          if (prevLoop === null) {
            faceEntity.loop = loopEntity.id;
          } else {
            prevLoop.next = loopEntity.id;
          }
          prevLoop = loopEntity;

          const loopCoedges: CoedgeEntity[] = [];

          for (let i = 0; i < verts.length; i++) {
            const u = verts[i];
            const v = verts[(i + 1) % verts.length];
            const { edge, isForward } = getOrCreateEdge(u, v);

            const coedgeEntity = alloc<CoedgeEntity>((id) => ({
              kind: 'coedge',
              id,
              attrib: -1,
              next: -1,
              prev: -1,
              partner: -1,
              edge: edge.id,
              sense: isForward ? 'forward' : 'reversed',
              loop: loopEntity.id,
              pcurve: -1,
            }));
            counts.coedges++;

            if (edge.coedge === -1) {
              edge.coedge = coedgeEntity.id;
            }

            let list = coedgesByEdgeId.get(edge.id);
            if (!list) {
              list = [coedgeEntity];
              coedgesByEdgeId.set(edge.id, list);
            } else {
              list.push(coedgeEntity);
            }

            loopCoedges.push(coedgeEntity);
          }

          // Chaînage circulaire next/prev du loop
          const len = loopCoedges.length;
          for (let i = 0; i < len; i++) {
            loopCoedges[i].next = loopCoedges[(i + 1) % len].id;
            loopCoedges[i].prev = loopCoedges[(i + len - 1) % len].id;
          }
          loopEntity.coedge = loopCoedges[0].id;
        }
      }
    }

    // Liaison des pointeurs partner (réciproques pour manifold, cyclique pour non-manifold, -1 pour bord)
    for (const [, list] of coedgesByEdgeId) {
      if (list.length === 1) {
        list[0].partner = -1;
      } else if (list.length === 2) {
        list[0].partner = list[1].id;
        list[1].partner = list[0].id;
      } else {
        for (let i = 0; i < list.length; i++) {
          list[i].partner = list[(i + 1) % list.length].id;
        }
      }
    }
  }

  return {
    entities,
    bodyIds,
    counts,
    hasSolidShell,
    hasSheetShell,
  };
}
