/**
 * Types purs pour la géométrie NURBS / Bézier bicubique et la topologie ACIS 700.
 * Aucune dépendance React / DOM / Node.
 */

import type { Vec3 } from '../mesh/types.ts';

export interface Vec2 {
  readonly u: number;
  readonly v: number;
}

/**
 * Patch Bézier bicubique 4×4 non rationnel (`exactsur full nubs 3 3 open open none none 2 2`).
 * Indexation : `controlPoints[j][i]` où `i ∈ [0..3]` suit `u` et `j ∈ [0..3]` suit `v`.
 * Lors de la sérialisation ACIS, `u` varie le plus vite (`for j=0..3 { for i=0..3 }`).
 */
export interface BicubicBezierPatch {
  readonly controlPoints: readonly [
    readonly [Vec3, Vec3, Vec3, Vec3],
    readonly [Vec3, Vec3, Vec3, Vec3],
    readonly [Vec3, Vec3, Vec3, Vec3],
    readonly [Vec3, Vec3, Vec3, Vec3],
  ];
}

/**
 * Courbe Bézier cubique 3D non rationnelle (`exactcur full nubs 3 open 2`).
 */
export interface CubicBezierCurve {
  readonly controlPoints: readonly [Vec3, Vec3, Vec3, Vec3];
  readonly tStart: number;
  readonly tEnd: number;
}

/**
 * Segment linéaire UV (`exppc nubs 1 open 2`) attaché à un coedge sur une surface spline.
 */
export interface LinearPCurve {
  readonly start: Vec2;
  readonly end: Vec2;
  readonly tStart: number;
  readonly tEnd: number;
  /** ID de l'entité `spline-surface` référencée (converti en `{ ref <k> }` lors de l'écriture). */
  readonly surfaceId: number;
}

export type SatNurbsEntity =
  | { kind: 'body'; id: number; attrib: number; lump: number; wire: number; transform: number }
  | { kind: 'lump'; id: number; attrib: number; next: number; shell: number; body: number }
  | {
      kind: 'shell';
      id: number;
      attrib: number;
      next: number;
      subshell: number;
      face: number;
      wire: number;
      lump: number;
    }
  | {
      kind: 'face';
      id: number;
      attrib: number;
      next: number;
      loop: number;
      shell: number;
      subshell: number;
      surface: number;
      sense: 'forward' | 'reversed';
      sides: 'single' | 'double';
      containment?: 'in' | 'out';
    }
  | { kind: 'loop'; id: number; attrib: number; next: number; coedge: number; face: number }
  | {
      kind: 'coedge';
      id: number;
      attrib: number;
      next: number;
      prev: number;
      partner: number;
      edge: number;
      sense: 'forward' | 'reversed';
      loop: number;
      pcurve: number;
    }
  | {
      kind: 'edge';
      id: number;
      attrib: number;
      startVertex: number;
      startParam: number;
      endVertex: number;
      endParam: number;
      coedge: number;
      curve: number;
      sense: 'forward' | 'reversed';
      continuity: 'unknown' | 'tangent';
    }
  | { kind: 'vertex'; id: number; attrib: number; edge: number; point: number }
  | { kind: 'point'; id: number; attrib: number; position: Vec3 }
  | { kind: 'spline-surface'; id: number; attrib: number; patch: BicubicBezierPatch }
  | { kind: 'intcurve-curve'; id: number; attrib: number; curve: CubicBezierCurve }
  | { kind: 'pcurve'; id: number; attrib: number; pcurve: LinearPCurve };

export interface SatNurbsModel {
  readonly entities: SatNurbsEntity[];
  readonly bodyIds: number[];
}
