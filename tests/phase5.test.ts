import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertObjStringToSat } from '../src/core/convert.ts';
import { createIcosphereMesh } from '../src/core/nurbs/quadCage.ts';

function meshToObj(radius: number): string {
  const mesh = createIcosphereMesh(radius, 2);
  const lines: string[] = ['o ico'];
  for (let i = 0; i < mesh.vertexCount; i++) {
    const o = i * 3;
    lines.push(`v ${mesh.positions[o]} ${mesh.positions[o + 1]} ${mesh.positions[o + 2]}`);
  }
  for (let t = 0; t < mesh.triangleCount; t++) {
    const o = t * 3;
    lines.push(`f ${mesh.indices[o] + 1} ${mesh.indices[o + 1] + 1} ${mesh.indices[o + 2] + 1}`);
  }
  return lines.join('\n') + '\n';
}

describe('Phase 5 — intégration pipeline Lisse (NURBS) & prévisualisation', () => {
  it('convertit une icosphère OBJ en mode Lisse (NURBS) avec aperçu et métriques', () => {
    const obj = meshToObj(50);
    const res = convertObjStringToSat(obj, {
      mode: 'nurbs',
      nurbsTargetPatches: 60,
      nurbsFitCage: true,
      nurbsPreserveVolume: true,
    });

    expect(res.diagnostics.mode).toBe('nurbs');
    expect(res.diagnostics.bodyType).toBe('solid');
    expect(res.diagnostics.eulerCharacteristic).toBe(2);
    expect(res.diagnostics.nurbs).toBeDefined();
    expect(res.diagnostics.nurbs!.patchCount).toBe(60);
    expect(res.diagnostics.nurbs!.maxEdgeGap).toBe(0);
    expect(Math.abs(res.diagnostics.nurbs!.relativeVolumeErrorPct)).toBeLessThan(0.5);
    expect(res.diagnostics.nurbs!.rmsDeviation).toBeLessThan(1.0);

    expect(res.preview.nurbs).toBeDefined();
    expect(res.preview.nurbs!.positions.length).toBeGreaterThan(0);
    expect(res.preview.nurbs!.normals.length).toBe(res.preview.nurbs!.positions.length);
    expect(res.preview.nurbs!.deviations.length).toBe(res.preview.nurbs!.positions.length / 3);
    expect(res.preview.nurbs!.seamSegments.length).toBeGreaterThan(0);
    expect(res.satChunks.join('')).toContain('spline-surface');
    expect(res.satChunks.join('')).toContain('@7 tangent');
  });

  it('refuse proprement un maillage ouvert en mode Lisse (NURBS)', () => {
    const openObj = readFileSync(resolve('tests/fixtures/open-plane.obj'), 'utf8');
    expect(() =>
      convertObjStringToSat(openObj, { mode: 'nurbs' }),
    ).toThrow(/fermé/i);
  });

  it('conserve le mode Facetté par défaut sans régression', () => {
    const cubeObj = readFileSync(resolve('tests/fixtures/cube.obj'), 'utf8');
    const res = convertObjStringToSat(cubeObj);
    expect(res.diagnostics.mode).toBe('faceted');
    expect(res.diagnostics.satFaceCount).toBe(6);
    expect(res.diagnostics.nurbs).toBeUndefined();
    expect(res.preview.nurbs).toBeUndefined();
  });
});
