import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSinglePatchModel,
  createPhase1BulgingPatch,
  writeSatNurbsModel,
} from '../src/core/nurbs/writer.ts';
import { dumpSat } from './satDump.ts';

function parsePtr(tok: string): number {
  if (!tok.startsWith('$')) {
    throw new Error(`Pointeur SAT attendu, reçu : ${tok}`);
  }
  return Number(tok.slice(1));
}

function evalCubicBezier1D(c0: number, c1: number, c2: number, c3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * c0 + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * c3;
}

describe('Phase 1 — patch bicubique unique ACIS 700 ASM', () => {
  it('valide la règle { ref <k> } sur la référence Fusion forme02_399e6ede.txt (36/36)', () => {
    const raw = readFileSync(
      resolve(process.cwd(), 'public/assets/aistudio/forme02_399e6ede.txt'),
      'utf-8',
    );
    const report = dumpSat(raw);
    const splineLike = report.records.filter(
      (r) => r.type === 'spline-surface' || r.type === 'intcurve-curve' || r.type === 'pcurve',
    );

    const pcurves = report.records.filter((r) => r.type === 'pcurve');
    expect(pcurves).toHaveLength(36);

    for (const pc of pcurves) {
      const refPos = pc.tokens.indexOf('ref');
      expect(refPos).toBeGreaterThan(-1);
      const refIdx = Number(pc.tokens[refPos + 1]);
      expect(splineLike[refIdx]?.type).toBe('spline-surface');
    }
  });

  it('génère un patch bombé ACIS 700 ASM complet, cohérent et sans champ deviné', () => {
    const patch = createPhase1BulgingPatch();
    const model = buildSinglePatchModel(patch);
    const sat = writeSatNurbsModel(model, {
      date: new Date('2026-12-20T22:15:00Z'),
    });

    const report = dumpSat(sat);
    expect(report.warnings).toEqual([]);
    expect(report.hasEndMarker).toBe(true);
    expect(report.version).toBe('700');
    expect(report.bodyCount).toBe(1);
    expect(report.header[1]).toMatch(/^30 Autodesk Translation Framework 20 ASM 232\.8\.1\.65535 NT 24 /);
    expect(report.header[2]).toBe('1 9.999999999999999547e-07 1.000000000000000036e-10');

    // Comptes exacts d'un sheet body à 1 patch
    expect(report.counts).toEqual({
      body: 1,
      lump: 1,
      shell: 1,
      face: 1,
      loop: 1,
      'spline-surface': 1,
      coedge: 4,
      edge: 4,
      'intcurve-curve': 4,
      pcurve: 4,
      vertex: 4,
      point: 4,
    });

    // Préfixe ACIS 700 ($-1 -1 $-1) sur chaque entité
    for (const rec of report.records) {
      expect(rec.tokens.slice(0, 3)).toEqual(['$-1', '-1', '$-1']);
    }

    const byIdx = new Map(report.records.map((r) => [r.index, r]));
    const face = report.records.find((r) => r.type === 'face')!;
    expect(face.tokens.slice(-3)).toEqual(['forward', 'double', 'out']);

    // Vérification exacte de la spline-surface exactsur
    const surf = report.records.find((r) => r.type === 'spline-surface')!;
    expect(surf.tokens.slice(3, 15)).toEqual([
      'forward',
      '{',
      'exactsur',
      'full',
      'nubs',
      '3',
      '3',
      'open',
      'open',
      'none',
      'none',
      '2',
    ]);
    expect(surf.tokens[15]).toBe('2');
    expect(surf.tokens.slice(16, 24)).toEqual(['0', '3', '1', '3', '0', '3', '1', '3']);
    // 16 CPs * 3 = 48 nombres : tokens[24..71]
    const surfCps: Array<[number, number, number]> = [];
    for (let k = 0; k < 16; k++) {
      const base = 24 + k * 3;
      surfCps.push([
        Number(surf.tokens[base]),
        Number(surf.tokens[base + 1]),
        Number(surf.tokens[base + 2]),
      ]);
    }
    expect(surf.tokens.slice(72)).toEqual([
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      'F',
      '1',
      'F',
      '0',
      'F',
      '1',
      'F',
      '0',
      '}',
      'I',
      'I',
      'I',
      'I',
    ]);

    // Vérification de la boucle fermée et des 4 coedges/edges/intcurves/pcurves
    const splineLike = report.records.filter(
      (r) => r.type === 'spline-surface' || r.type === 'intcurve-curve' || r.type === 'pcurve',
    );
    const loop = byIdx.get(parsePtr(face.tokens[4]))!;
    const startCeId = parsePtr(loop.tokens[4]);
    let curId = startCeId;
    const visited: number[] = [];

    for (let step = 0; step < 4; step++) {
      visited.push(curId);
      const ce = byIdx.get(curId)!;
      expect(ce.type).toBe('coedge');
      expect(ce.tokens[5]).toBe('$-1'); // bord ouvert
      expect(ce.tokens[7]).toBe('forward');
      const nextId = parsePtr(ce.tokens[3]);
      const prevId = parsePtr(ce.tokens[4]);
      expect(byIdx.get(nextId)!.tokens[4]).toBe(`$${curId}`);
      expect(byIdx.get(prevId)!.tokens[3]).toBe(`$${curId}`);

      const edge = byIdx.get(parsePtr(ce.tokens[6]))!;
      expect(edge.type).toBe('edge');
      expect(edge.tokens[4]).toBe('0');
      expect(edge.tokens[6]).toBe('1');
      expect(edge.tokens.slice(-2)).toEqual(['@7', 'unknown']);

      const v0 = byIdx.get(parsePtr(edge.tokens[3]))!;
      const v1 = byIdx.get(parsePtr(edge.tokens[5]))!;
      const p0 = byIdx.get(parsePtr(v0.tokens[4]))!;
      const p1 = byIdx.get(parsePtr(v1.tokens[4]))!;
      const p0Coords = p0.tokens.slice(3, 6).map(Number);
      const p1Coords = p1.tokens.slice(3, 6).map(Number);

      // Courbe exactcur : 4 CPs égaux aux extrémités des points vertex et à la bordure de la surface
      const curve = byIdx.get(parsePtr(edge.tokens[8]))!;
      expect(curve.type).toBe('intcurve-curve');
      expect(curve.tokens.slice(3, 14)).toEqual([
        'forward',
        '{',
        'exactcur',
        'full',
        'nubs',
        '3',
        'open',
        '2',
        '0',
        '3',
        '1',
      ]);
      expect(curve.tokens[14]).toBe('3');
      const cCps: Array<[number, number, number]> = [];
      for (let m = 0; m < 4; m++) {
        const b = 15 + m * 3;
        cCps.push([
          Number(curve.tokens[b]),
          Number(curve.tokens[b + 1]),
          Number(curve.tokens[b + 2]),
        ]);
      }
      expect(cCps[0]).toEqual(p0Coords);
      expect(cCps[3]).toEqual(p1Coords);
      expect(curve.tokens.slice(27)).toEqual([
        '0',
        'null_surface',
        'null_surface',
        'nullbs',
        'nullbs',
        'I',
        'I',
        '0',
        '0',
        '0',
        'F',
        '1',
        'F',
        '0',
        '}',
        'I',
        'I',
      ]);

      // pcurve exppc : ref résolu vers spline-surface + coïncidence géométrique C(t) == S(u(t), v(t))
      const pc = byIdx.get(parsePtr(ce.tokens[9]))!;
      expect(pc.type).toBe('pcurve');
      const refPos = pc.tokens.indexOf('ref');
      expect(refPos).toBeGreaterThan(-1);
      const refIdx = Number(pc.tokens[refPos + 1]);
      expect(refIdx).toBe(0);
      expect(splineLike[refIdx]?.index).toBe(surf.index);

      const u0 = Number(pc.tokens[15]);
      const v0uv = Number(pc.tokens[16]);
      const u1 = Number(pc.tokens[17]);
      const v1uv = Number(pc.tokens[18]);

      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const u = u0 + (u1 - u0) * t;
        const v = v0uv + (v1uv - v0uv) * t;
        // Évaluation directe de la surface bicubique (u varie le plus vite)
        let sx = 0;
        let sy = 0;
        let sz = 0;
        const bu = [
          (1 - u) ** 3,
          3 * (1 - u) ** 2 * u,
          3 * (1 - u) * u ** 2,
          u ** 3,
        ];
        const bv = [
          (1 - v) ** 3,
          3 * (1 - v) ** 2 * v,
          3 * (1 - v) * v ** 2,
          v ** 3,
        ];
        for (let j = 0; j < 4; j++) {
          for (let i = 0; i < 4; i++) {
            const w = bu[i] * bv[j];
            const cp = surfCps[j * 4 + i];
            sx += w * cp[0];
            sy += w * cp[1];
            sz += w * cp[2];
          }
        }
        const cx = evalCubicBezier1D(cCps[0][0], cCps[1][0], cCps[2][0], cCps[3][0], t);
        const cy = evalCubicBezier1D(cCps[0][1], cCps[1][1], cCps[2][1], cCps[3][1], t);
        const cz = evalCubicBezier1D(cCps[0][2], cCps[1][2], cCps[2][2], cCps[3][2], t);
        expect(Math.hypot(sx - cx, sy - cy, sz - cz)).toBeLessThan(1e-12);
      }

      curId = nextId;
    }

    expect(curId).toBe(startCeId);
    expect(new Set(visited).size).toBe(4);
  });
});
