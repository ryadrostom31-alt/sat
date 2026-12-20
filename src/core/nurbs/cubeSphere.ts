/**
 * Générateur de solide fermé « cube-sphère » de Phase 2 :
 * 6 patchs Bézier bicubiques 4×4 exacts en G0, 12 arêtes partagées (arcs de grand cercle
 * approximés en Bézier cubique), 8 sommets, solide fermé (`solid body`, faces `single`).
 *
 * Aucune dépendance React / DOM / Node.
 */

import type { Vec3 } from '../mesh/types.ts';
import { buildSatFromPatches, type BuildPatchBrepResult, type QuadPatchInput } from './brepBuilder.ts';
import type { BicubicBezierPatch } from './types.ts';

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function normalize(a: Vec3): Vec3 {
  const len = Math.hypot(a.x, a.y, a.z);
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

/**
 * Calcule les 4 points de contrôle d'un arc de grand cercle entre deux directions unitaires
 * `uA` et `uB` sur une sphère de rayon `radius`, avec la longueur de poignée Bézier cubique
 * optimale `h = (4/3) * R * tan(theta / 4)`.
 *
 * Symétrique en `(uA, uB)` : garantit une égalité G0 bit-à-bit sur les arêtes partagées.
 */
function greatCircleCubicEdge(
  uA: Vec3,
  uB: Vec3,
  radius: number,
): readonly [Vec3, Vec3, Vec3, Vec3] {
  const cosTheta = Math.max(-1, Math.min(1, dot(uA, uB)));
  const theta = Math.acos(cosTheta);
  const h = (4 / 3) * radius * Math.tan(theta / 4);

  // Tangente unitaire en uA vers uB (orthogonale à uA)
  const tA = normalize(sub(uB, scale(uA, cosTheta)));
  // Tangente unitaire en uB vers uA (orthogonale à uB)
  const tB = normalize(sub(uA, scale(uB, cosTheta)));

  const p0 = scale(uA, radius);
  const p3 = scale(uB, radius);
  const p1 = add(p0, scale(tA, h));
  const p2 = add(p3, scale(tB, h));
  return [p0, p1, p2, p3];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/**
 * Construit un patch bicubique 4×4 sphérique à partir de 4 sommets unitaires ordonnés
 * en CCW vu de l'extérieur : [v00, v10, v11, v01].
 *
 * Les 4 bords sont des arcs de grand cercle identiques entre faces voisines (G0 exact).
 * Les 4 points de contrôle intérieurs suivent la paramétrisation symétrique G1 optimale :
 *   P = (±a) e_u + (±a) e_v + b n
 * avec `a + b` imposé par la condition analytique G1 au milieu de l'arête
 * `(dS/du · n_sphere = 0)` et `a/R = 0.3278` minimisant le pli dièdre sur toute l'arête
 * (< 0.003°, au lieu de 5.84° pour un patch de Coons naïf).
 */
function buildCubeSpherePatch(
  u00: Vec3,
  u10: Vec3,
  u11: Vec3,
  u01: Vec3,
  radius: number,
): BicubicBezierPatch {
  const eBottom = greatCircleCubicEdge(u00, u10, radius); // v=0, u: 0->1
  const eTop = greatCircleCubicEdge(u01, u11, radius); // v=1, u: 0->1
  const eLeft = greatCircleCubicEdge(u00, u01, radius); // u=0, v: 0->1
  const eRight = greatCircleCubicEdge(u10, u11, radius); // u=1, v: 0->1

  // Repère orthonormé local de la face : (eU, eV, normal)
  const eU = normalize(sub(u10, u00));
  const eV = normalize(sub(u01, u00));
  const normal = normalize(cross(eU, eV));

  // Coordonnées locales des poignées d'arête (identiques sur les 6 faces par symétrie)
  const c = radius / Math.sqrt(3);
  const ex = dot(eBottom[1], eU);
  const ey = dot(eBottom[1], eV);
  const ez = dot(eBottom[1], normal);

  // Condition analytique G1 exacte en v = 0.5 : (dS/du)_u + (dS/du)_n = 0
  const sumAB = -ey + ez + (2 * c + ex - ez) / 3;
  // Rapport optimal minimisant le pli dièdre max sur [0, 1] (< 0.003° sur les 12 arêtes)
  const a = 0.3278 * radius;
  const b = sumAB - a;

  const interior = (su: -1 | 1, sv: -1 | 1): Vec3 =>
    add(add(scale(eU, su * a), scale(eV, sv * a)), scale(normal, b));

  return {
    controlPoints: [
      [eBottom[0], eBottom[1], eBottom[2], eBottom[3]],
      [eLeft[1], interior(-1, -1), interior(1, -1), eRight[1]],
      [eLeft[2], interior(-1, 1), interior(1, 1), eRight[2]],
      [eTop[0], eTop[1], eTop[2], eTop[3]],
    ],
  };
}

/**
 * Construit le solide fermé « cube-sphère » de Phase 2 (rayon par défaut : 50 mm).
 */
export function buildCubeSphereBrep(radius = 50): BuildPatchBrepResult {
  const s = 1 / Math.sqrt(3);
  // 8 sommets unitaires du cube inscrits sur la sphère unité
  const unitCorners: readonly Vec3[] = [
    { x: -s, y: -s, z: -s }, // 0
    { x: s, y: -s, z: -s }, // 1
    { x: s, y: s, z: -s }, // 2
    { x: -s, y: s, z: -s }, // 3
    { x: -s, y: -s, z: s }, // 4
    { x: s, y: -s, z: s }, // 5
    { x: s, y: s, z: s }, // 6
    { x: -s, y: s, z: s }, // 7
  ];

  const vertexPositions = new Map<number, Vec3>();
  unitCorners.forEach((u, idx) => {
    vertexPositions.set(idx, scale(u, radius));
  });

  // 6 faces CCW vues de l'extérieur : [v00, v10, v11, v01]
  // Vérification : (v10 - v00) × (v01 - v00) pointe vers l'extérieur.
  const faceDefs: ReadonlyArray<readonly [number, number, number, number]> = [
    [4, 5, 6, 7], // +Z
    [1, 0, 3, 2], // -Z
    [5, 1, 2, 6], // +X
    [0, 4, 7, 3], // -X
    [7, 6, 2, 3], // +Y
    [0, 1, 5, 4], // -Y
  ];

  const patches: QuadPatchInput[] = faceDefs.map((vertexIds) => ({
    vertexIds,
    patch: buildCubeSpherePatch(
      unitCorners[vertexIds[0]],
      unitCorners[vertexIds[1]],
      unitCorners[vertexIds[2]],
      unitCorners[vertexIds[3]],
      radius,
    ),
  }));

  return buildSatFromPatches(patches, vertexPositions, { solid: true, g0Tolerance: 1e-10 });
}
