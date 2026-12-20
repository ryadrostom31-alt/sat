import { describe, expect, it } from 'vitest';
import { buildAccPatchesFromQuadCage, buildRegularTorusQuadCage } from '../src/core/nurbs/accPatches.ts';
import { buildSatFromPatches } from '../src/core/nurbs/brepBuilder.ts';
import { computeBrepDeviation, computeTriangleMeshVolume } from '../src/core/nurbs/deviation.ts';
import { fitQuadCageToMesh, scaleCageForVolumePreservation } from '../src/core/nurbs/fitCage.ts';
import {
  computePatchesSignedVolume,
  convertMeshToNurbsBrep,
} from '../src/core/nurbs/pipeline.ts';
import { buildQuadCageFromTriangles, createIcosphereMesh, createTorusMesh } from '../src/core/nurbs/quadCage.ts';

describe('Phase 4 — ajustement de cage (PCG creux + préservation volume + déviation)', () => {
  it('réduit fortement la déviation et préserve le volume sur une sphère 60 patchs', () => {
    const sphereHi = createIcosphereMesh(50, 2); // 320 tris
    const baseCage = buildQuadCageFromTriangles(createIcosphereMesh(50, 0)); // 60 quads réguliers

    // Avant fitting
    const rawAcc = buildAccPatchesFromQuadCage(baseCage);
    const rawVol = computePatchesSignedVolume(rawAcc.patches);
    const rawDev = computeBrepDeviation(rawAcc.patches, sphereHi, rawVol, 4);

    // Après fitting PCG + préservation du volume
    let fittedCage = fitQuadCageToMesh(baseCage, sphereHi, {
      iterations: 8,
      fairnessWeight: 0.05,
    });
    let fittedAcc = buildAccPatchesFromQuadCage(fittedCage);
    let fittedVol = computePatchesSignedVolume(fittedAcc.patches);
    fittedCage = scaleCageForVolumePreservation(
      fittedCage,
      sphereHi,
      fittedVol,
      computeTriangleMeshVolume(sphereHi),
    );
    fittedAcc = buildAccPatchesFromQuadCage(fittedCage);
    fittedVol = computePatchesSignedVolume(fittedAcc.patches);
    const fittedDev = computeBrepDeviation(fittedAcc.patches, sphereHi, fittedVol, 4);
    const brep = buildSatFromPatches(fittedAcc.patches, fittedAcc.limitVertices, { solid: true });

    // Gain spectaculaire en précision ET en volume
    expect(fittedDev.rmsDeviation).toBeLessThan(rawDev.rmsDeviation * 0.25);
    expect(fittedDev.maxDeviation).toBeLessThan(1.0); // < 1 mm sur rayon 50 mm (2 %)
    expect(Math.abs(fittedDev.relativeVolumeErrorPct)).toBeLessThan(0.5);

    // Invariants B-rep strictement préservés après fitting
    expect(brep.stats.isClosed).toBe(true);
    expect(brep.stats.eulerCharacteristic).toBe(2);
    expect(brep.stats.maxEdgeGap).toBe(0);
    expect(brep.stats.tangentEdges).toBe(120);
    expect(brep.stats.maxEdgeAngleDeg).toBeLessThan(0.2);
  });

  it('ajuste un tore régulier C2 à < 0.5 % d’erreur de volume tout en gardant 96/96 @7 tangent', () => {
    const torusHi = createTorusMesh(60, 20, 24, 16);
    const baseCage = buildRegularTorusQuadCage(60, 20, 8, 6);

    const rawAcc = buildAccPatchesFromQuadCage(baseCage);
    const rawDev = computeBrepDeviation(
      rawAcc.patches,
      torusHi,
      computePatchesSignedVolume(rawAcc.patches),
      4,
    );

    let fittedCage = fitQuadCageToMesh(baseCage, torusHi, {
      iterations: 8,
      fairnessWeight: 0.04,
    });
    let fittedAcc = buildAccPatchesFromQuadCage(fittedCage);
    let fittedVol = computePatchesSignedVolume(fittedAcc.patches);
    fittedCage = scaleCageForVolumePreservation(
      fittedCage,
      torusHi,
      fittedVol,
      computeTriangleMeshVolume(torusHi),
    );
    fittedAcc = buildAccPatchesFromQuadCage(fittedCage);
    fittedVol = computePatchesSignedVolume(fittedAcc.patches);
    const fittedDev = computeBrepDeviation(fittedAcc.patches, torusHi, fittedVol, 4);
    const brep = buildSatFromPatches(fittedAcc.patches, fittedAcc.limitVertices, { solid: true });

    // Avec régularisation de Tikhonov + clamp de pas 10 % + garde-fou bbox, l'écart RMS baisse de > 66 %
    expect(fittedDev.rmsDeviation).toBeLessThan(rawDev.rmsDeviation * 0.34);
    expect(Math.abs(fittedDev.relativeVolumeErrorPct)).toBeLessThan(0.5);
    expect(brep.stats.tangentEdges).toBe(96);
    expect(brep.stats.maxEdgeAngleDeg).toBeLessThan(0.001);
    expect(brep.stats.eulerCharacteristic).toBe(0);
  });

  it('le pipeline complet convertMeshToNurbsBrep intègre fitting, volume et métriques', () => {
    const sphereHi = createIcosphereMesh(50, 2);
    const res = convertMeshToNurbsBrep(sphereHi, {
      targetPatchCount: 60,
      fitCage: true,
      preserveVolume: true,
      computeDeviation: true,
    });

    expect(res.deviation).toBeDefined();
    expect(res.deviation!.sampleCount).toBe(60 * 16);
    expect(Math.abs(res.deviation!.relativeVolumeErrorPct)).toBeLessThan(0.5);
    expect(res.stats.isClosed).toBe(true);
    expect(res.stats.maxEdgeGap).toBe(0);
    expect(res.stats.eulerCharacteristic).toBe(2);
  });
});
