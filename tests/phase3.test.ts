import { describe, expect, it } from 'vitest';
import {
  buildAccPatchesFromQuadCage,
  buildRegularTorusQuadCage,
} from '../src/core/nurbs/accPatches.ts';
import { buildSatFromPatches } from '../src/core/nurbs/brepBuilder.ts';
import {
  computePatchesSignedVolume,
  convertMeshToNurbsBrep,
} from '../src/core/nurbs/pipeline.ts';
import { createIcosphereMesh, createTorusMesh } from '../src/core/nurbs/quadCage.ts';
import { writeSatNurbsModel } from '../src/core/nurbs/writer.ts';
import { dumpSat } from './satDump.ts';

function parsePtr(tok: string): number {
  if (!tok.startsWith('$')) throw new Error(`Pointeur attendu, reçu : ${tok}`);
  return Number(tok.slice(1));
}

describe('Phase 3 — cage quad (QEM + 1-tri→3-quads) + patchs ACC + B-rep solide', () => {
  it('convertit une icosphère 320 tris en solide B-rep fermé étanche (Euler = 2, G0 = 0)', () => {
    const sphereHi = createIcosphereMesh(50, 2);
    expect(sphereHi.triangleCount).toBe(320);

    const res = convertMeshToNurbsBrep(sphereHi, {
      targetPatchCount: 60,
      date: new Date('2026-12-20T22:40:00Z'),
    });

    expect(res.stats.isClosed).toBe(true);
    expect(res.stats.openEdges).toBe(0);
    expect(res.stats.nonManifoldEdges).toBe(0);
    expect(res.stats.eulerCharacteristic).toBe(2);
    expect(res.stats.maxEdgeGap).toBe(0);
    expect(res.stats.maxCornerGap).toBe(0);
    expect(res.stats.faces).toBe(60);
    expect(res.stats.edges).toBe(120);
    expect(res.stats.vertices).toBe(62);
    expect(res.stats.tangentEdges).toBeGreaterThanOrEqual(110);
    expect(res.stats.maxEdgeAngleDeg).toBeLessThan(1.5);
    expect(res.signedVolume).toBeGreaterThan(0);

    const report = dumpSat(res.satText);
    expect(report.warnings).toEqual([]);
    expect(report.hasEndMarker).toBe(true);
    expect(report.version).toBe('700');
    expect(report.counts.face).toBe(60);
    expect(report.counts['spline-surface']).toBe(60);
    expect(report.counts.edge).toBe(120);
    expect(report.counts['intcurve-curve']).toBe(120);
    expect(report.counts.coedge).toBe(240);
    expect(report.counts.pcurve).toBe(240);
    expect(report.counts.vertex).toBe(62);
    expect(report.counts.point).toBe(62);

    // Vérification que 100 % des 240 pcurves résolvent leur { ref <k> } vers la spline-surface de leur face
    const byIdx = new Map(report.records.map((r) => [r.index, r]));
    const splineLike = report.records.filter(
      (r) => r.type === 'spline-surface' || r.type === 'intcurve-curve' || r.type === 'pcurve',
    );
    const surfByLoop = new Map<number, number>();
    for (const f of report.records.filter((r) => r.type === 'face')) {
      expect(f.tokens.slice(-2)).toEqual(['forward', 'single']);
      surfByLoop.set(parsePtr(f.tokens[4]), parsePtr(f.tokens[7]));
    }
    for (const ce of report.records.filter((r) => r.type === 'coedge')) {
      const pc = byIdx.get(parsePtr(ce.tokens[9]))!;
      const refIdx = Number(pc.tokens[pc.tokens.indexOf('ref') + 1]);
      expect(splineLike[refIdx]?.index).toBe(surfByLoop.get(parsePtr(ce.tokens[8])));
    }
  });

  it('préserve le genre 1 (Euler = 0) sur un tore décimé QEM', () => {
    const torusHi = createTorusMesh(60, 20, 12, 8);
    expect(torusHi.triangleCount).toBe(192);

    const res = convertMeshToNurbsBrep(torusHi, {
      targetPatchCount: 144,
      date: new Date('2026-12-20T22:40:00Z'),
    });

    expect(res.stats.isClosed).toBe(true);
    expect(res.stats.openEdges).toBe(0);
    expect(res.stats.nonManifoldEdges).toBe(0);
    expect(res.stats.eulerCharacteristic).toBe(0); // genre 1 strictement préservé !
    expect(res.stats.maxEdgeGap).toBe(0);
    expect(res.stats.maxCornerGap).toBe(0);
    expect(res.signedVolume).toBeGreaterThan(0);
  });

  it('produit un tore régulier C2 exact (valence 4 partout, 96/96 arêtes @7 tangent, pli < 0.001°)', () => {
    const cage = buildRegularTorusQuadCage(60, 20, 8, 6);
    const acc = buildAccPatchesFromQuadCage(cage);
    expect(acc.regularVertexCount).toBe(48);
    expect(acc.extraordinaryVertexCount).toBe(0);

    const brep = buildSatFromPatches(acc.patches, acc.limitVertices, { solid: true });
    expect(brep.stats.isClosed).toBe(true);
    expect(brep.stats.eulerCharacteristic).toBe(0);
    expect(brep.stats.faces).toBe(48);
    expect(brep.stats.edges).toBe(96);
    expect(brep.stats.tangentEdges).toBe(96);
    expect(brep.stats.maxEdgeGap).toBe(0);
    expect(brep.stats.maxEdgeAngleDeg).toBeLessThan(0.001);

    const vol = computePatchesSignedVolume(acc.patches);
    expect(vol).toBeGreaterThan(0);

    const sat = writeSatNurbsModel(brep.model, { date: new Date('2026-12-20T22:40:00Z') });
    const report = dumpSat(sat);
    expect(report.warnings).toEqual([]);
    expect(report.counts.edge).toBe(96);
    for (const edge of report.records.filter((r) => r.type === 'edge')) {
      expect(edge.tokens.slice(-2)).toEqual(['@7', 'tangent']);
    }
  });
});
