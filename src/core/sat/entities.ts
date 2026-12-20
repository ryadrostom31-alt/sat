/**
 * Définitions typées des entités B-rep ACIS prises en charge pour la sérialisation SAT.
 * Hiérarchie : body -> lump -> shell -> face -> loop -> coedge -> edge -> vertex -> point
 * Géométries : plane-surface, straight-curve
 */

import type { Vec3 } from '../mesh/types.ts';

export type EntitySense = 'forward' | 'reversed';
export type FaceSides = 'single' | 'double';
export type FaceContainment = 'in' | 'out';

export interface BodyEntity {
  kind: 'body';
  id: number;
  attrib: number;
  lump: number;
  wire: number;
  transform: number;
}

export interface LumpEntity {
  kind: 'lump';
  id: number;
  attrib: number;
  next: number;
  shell: number;
  body: number;
}

export interface ShellEntity {
  kind: 'shell';
  id: number;
  attrib: number;
  next: number;
  subshell: number;
  face: number;
  wire: number;
  lump: number;
}

export interface FaceEntity {
  kind: 'face';
  id: number;
  attrib: number;
  next: number;
  loop: number;
  shell: number;
  subshell: number;
  surface: number;
  sense: EntitySense;
  sides: FaceSides;
  containment?: FaceContainment;
}

export interface LoopEntity {
  kind: 'loop';
  id: number;
  attrib: number;
  next: number;
  coedge: number;
  face: number;
}

export interface CoedgeEntity {
  kind: 'coedge';
  id: number;
  attrib: number;
  next: number;
  prev: number;
  partner: number;
  edge: number;
  sense: EntitySense;
  loop: number;
  pcurve: number;
}

export interface EdgeEntity {
  kind: 'edge';
  id: number;
  attrib: number;
  startVertex: number;
  startParam: number;
  endVertex: number;
  endParam: number;
  coedge: number;
  curve: number;
  sense: EntitySense;
}

export interface VertexEntity {
  kind: 'vertex';
  id: number;
  attrib: number;
  edge: number;
  point: number;
}

export interface PointEntity {
  kind: 'point';
  id: number;
  attrib: number;
  position: Vec3;
}

export interface PlaneSurfaceEntity {
  kind: 'plane-surface';
  id: number;
  attrib: number;
  origin: Vec3;
  normal: Vec3;
  uDir: Vec3;
}

export interface StraightCurveEntity {
  kind: 'straight-curve';
  id: number;
  attrib: number;
  origin: Vec3;
  direction: Vec3;
}

export type SatEntity =
  | BodyEntity
  | LumpEntity
  | ShellEntity
  | FaceEntity
  | LoopEntity
  | CoedgeEntity
  | EdgeEntity
  | VertexEntity
  | PointEntity
  | PlaneSurfaceEntity
  | StraightCurveEntity;

export interface SatEntityCounts {
  bodies: number;
  lumps: number;
  shells: number;
  faces: number;
  loops: number;
  coedges: number;
  edges: number;
  vertices: number;
  points: number;
  planeSurfaces: number;
  straightCurves: number;
}

export interface SatModel {
  entities: SatEntity[];
  bodyIds: number[];
  counts: SatEntityCounts;
  hasSolidShell: boolean;
  hasSheetShell: boolean;
}
