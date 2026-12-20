/**
 * Fixtures OBJ intégrées côté client via ?raw (zero appel réseau) pour essai immédiat.
 */

import type { TriangleMesh } from '../core/mesh/types.ts';
import { createIcosphereMesh, createTorusMesh } from '../core/nurbs/quadCage.ts';
import cubeObj from '../../tests/fixtures/cube.obj?raw';
import multiObjectObj from '../../tests/fixtures/multi-object.obj?raw';
import negativeIndicesObj from '../../tests/fixtures/negative-indices.obj?raw';
import nonmanifoldObj from '../../tests/fixtures/nonmanifold.obj?raw';
import openPlaneObj from '../../tests/fixtures/open-plane.obj?raw';
import quadsObj from '../../tests/fixtures/quads.obj?raw';
import sphereObj from '../../tests/fixtures/sphere.obj?raw';
import tetraObj from '../../tests/fixtures/tetra.obj?raw';

function meshToObjString(mesh: TriangleMesh, name: string): string {
  const lines: string[] = [`o ${name}`];
  for (let i = 0; i < mesh.vertexCount; i++) {
    const o = i * 3;
    lines.push(`v ${mesh.positions[o].toFixed(6)} ${mesh.positions[o + 1].toFixed(6)} ${mesh.positions[o + 2].toFixed(6)}`);
  }
  for (let t = 0; t < mesh.triangleCount; t++) {
    const o = t * 3;
    lines.push(`f ${mesh.indices[o] + 1} ${mesh.indices[o + 1] + 1} ${mesh.indices[o + 2] + 1}`);
  }
  return lines.join('\n') + '\n';
}

export interface SampleFixture {
  id: string;
  filename: string;
  labelFr: string;
  labelEn: string;
  content: string;
  /** Mode suggéré lorsqu'on clique cet exemple. */
  suggestedMode?: 'faceted' | 'nurbs';
}

export const SAMPLE_FIXTURES: SampleFixture[] = [
  {
    id: 'cube',
    filename: 'cube.obj',
    labelFr: 'Cube 10 mm',
    labelEn: 'Cube 10 mm',
    content: cubeObj,
  },
  {
    id: 'icosphere-50',
    filename: 'icosphere-50.obj',
    labelFr: 'Sphère r=50 (lisse)',
    labelEn: 'Sphere r=50 (smooth)',
    content: meshToObjString(createIcosphereMesh(50, 2), 'icosphere_50'),
    suggestedMode: 'nurbs',
  },
  {
    id: 'torus-60',
    filename: 'torus-60.obj',
    labelFr: 'Tore 60/20 (lisse)',
    labelEn: 'Torus 60/20 (smooth)',
    content: meshToObjString(createTorusMesh(60, 20, 16, 10), 'torus_60_20'),
    suggestedMode: 'nurbs',
  },
  {
    id: 'tetra',
    filename: 'tetra.obj',
    labelFr: 'Tétraèdre',
    labelEn: 'Tetrahedron',
    content: tetraObj,
  },
  {
    id: 'quads',
    filename: 'quads.obj',
    labelFr: 'Cube (quads)',
    labelEn: 'Cube (quads)',
    content: quadsObj,
  },
  {
    id: 'multi-object',
    filename: 'multi-object.obj',
    labelFr: 'Multi-objets',
    labelEn: 'Multi-object',
    content: multiObjectObj,
  },
  {
    id: 'open-plane',
    filename: 'open-plane.obj',
    labelFr: 'Plan ouvert',
    labelEn: 'Open plane',
    content: openPlaneObj,
  },
  {
    id: 'nonmanifold',
    filename: 'nonmanifold.obj',
    labelFr: 'Non-manifold',
    labelEn: 'Non-manifold',
    content: nonmanifoldObj,
  },
  {
    id: 'negative-indices',
    filename: 'negative-indices.obj',
    labelFr: 'Indices négatifs',
    labelEn: 'Negative indices',
    content: negativeIndicesObj,
  },
  {
    id: 'sphere',
    filename: 'sphere.obj',
    labelFr: 'Octaèdre r=10',
    labelEn: 'Octahedron r=10',
    content: sphereObj,
  },
];
