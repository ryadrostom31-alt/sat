import { describe, expect, it } from 'vitest';
import { buildCubeSphereBrep } from '../src/core/nurbs/cubeSphere.ts';
import { writeSatNurbsModel } from '../src/core/nurbs/writer.ts';
import { dumpSat } from './satDump.ts';

function parsePtr(tok: string): number {
  if (!tok.startsWith('$')) {
    throw new Error(`Pointeur SAT attendu, reçu : ${tok}`);
  }
  return Number(tok.slice(1));
}

function evalSurface(
  cps: ReadonlyArray< readonly [number, number, number] >,
  u: number,
  v: number,
): [number, number, number] {
  const bu = [(1 - u) ** 3, 3 * (1 - u) ** 2 * u, 3 * (1 - u) * u ** 2, u ** 3];
  const bv = [(1 - v) ** 3, 3 * (1 - v) ** 2 * v, 3 * (1 - v) * v ** 2, v ** 3];
  let x = 0;
  let y = 0;
  let z = 0;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const w = bu[i] * bv[j];
      const p = cps[j * 4 + i];
      x += w * p[0];
      y += w * p[1];
      z += w * p[2];
    }
  }
  return [x, y, z];
}

function evalCurve(
  cps: ReadonlyArray< readonly [number, number, number] >,
  t: number,
): [number, number, number] {
  const b = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3];
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < 4; i++) {
    x += b[i] * cps[i][0];
    y += b[i] * cps[i][1];
    z += b[i] * cps[i][2];
  }
  return [x, y, z];
}

function evalSurfaceNormal(
  cps: ReadonlyArray< readonly [number, number, number] >,
  u: number,
  v: number,
): [number, number, number] {
  const bu = [(1 - u) ** 3, 3 * (1 - u) ** 2 * u, 3 * (1 - u) * u ** 2, u ** 3];
  const bv = [(1 - v) ** 3, 3 * (1 - v) ** 2 * v, 3 * (1 - v) * v ** 2, v ** 3];
  const dbu = [-3 * (1 - u) ** 2, 3 * (1 - u) ** 2 - 6 * (1 - u) * u, 6 * (1 - u) * u - 3 * u ** 2, 3 * u ** 2];
  const dbv = [-3 * (1 - v) ** 2, 3 * (1 - v) ** 2 - 6 * (1 - v) * v, 6 * (1 - v) * v - 3 * v ** 2, 3 * v ** 2];

  let sux = 0, suy = 0, suz = 0;
  let svx = 0, svy = 0, svz = 0;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const p = cps[j * 4 + i];
      const wu = dbu[i] * bv[j];
      const wv = bu[i] * dbv[j];
      sux += wu * p[0]; suy += wu * p[1]; suz += wu * p[2];
      svx += wv * p[0]; svy += wv * p[1]; svz += wv * p[2];
    }
  }
  return [
    suy * svz - suz * svy,
    suz * svx - sux * svz,
    sux * svy - suy * svx,
  ];
}

describe('Phase 2 — solide fermé cube-sphère (6 patchs bicubiques)', () => {
  it('génère un solid body ACIS 700 ASM étanche (V=8, E=12, F=6, Euler=2)', () => {
    const R = 50;
    const { model, stats } = buildCubeSphereBrep(R);
    expect(stats.isClosed).toBe(true);
    expect(stats.faces).toBe(6);
    expect(stats.edges).toBe(12);
    expect(stats.coedges).toBe(24);
    expect(stats.vertices).toBe(8);
    expect(stats.openEdges).toBe(0);
    expect(stats.nonManifoldEdges).toBe(0);
    expect(stats.tangentEdges).toBe(12);
    expect(stats.eulerCharacteristic).toBe(2);
    expect(stats.maxEdgeGap).toBeLessThan(1e-12);
    expect(stats.maxCornerGap).toBeLessThan(1e-12);
    expect(stats.maxEdgeAngleDeg).toBeLessThan(0.05);

    const sat = writeSatNurbsModel(model, {
      date: new Date('2026-12-20T22:25:00Z'),
    });
    const report = dumpSat(sat);

    expect(report.warnings).toEqual([]);
    expect(report.hasEndMarker).toBe(true);
    expect(report.version).toBe('700');
    expect(report.bodyCount).toBe(1);
    expect(report.counts).toEqual({
      body: 1,
      lump: 1,
      shell: 1,
      face: 6,
      loop: 6,
      'spline-surface': 6,
      coedge: 24,
      edge: 12,
      'intcurve-curve': 12,
      pcurve: 24,
      vertex: 8,
      point: 8,
    });

    const byIdx = new Map(report.records.map((r) => [r.index, r]));
    const splineLike = report.records.filter(
      (r) => r.type === 'spline-surface' || r.type === 'intcurve-curve' || r.type === 'pcurve',
    );

    const parseSurfCps = (surfIdx: number): Array<[number, number, number]> => {
      const surf = byIdx.get(surfIdx)!;
      const cps: Array<[number, number, number]> = [];
      for (let k = 0; k < 16; k++) {
        const b = 24 + k * 3;
        cps.push([Number(surf.tokens[b]), Number(surf.tokens[b + 1]), Number(surf.tokens[b + 2])]);
      }
      return cps;
    };

    const parseCurveCps = (curveIdx: number): Array<[number, number, number]> => {
      const c = byIdx.get(curveIdx)!;
      const cps: Array<[number, number, number]> = [];
      for (let k = 0; k < 4; k++) {
        const b = 15 + k * 3;
        cps.push([Number(c.tokens[b]), Number(c.tokens[b + 1]), Number(c.tokens[b + 2])]);
      }
      return cps;
    };

    // 1. Vérification des 6 faces solid (`forward single`), normales sortantes, rayon exact au centre
    const faces = report.records.filter((r) => r.type === 'face');
    const faceSurfByLoop = new Map<number, number>();
    let signedVolumeApprox = 0;
    const N = 10;

    for (const face of faces) {
      expect(face.tokens.slice(-2)).toEqual(['forward', 'single']);
      const loopId = parsePtr(face.tokens[4]);
      const surfId = parsePtr(face.tokens[7]);
      faceSurfByLoop.set(loopId, surfId);

      const surfCps = parseSurfCps(surfId);
      const center = evalSurface(surfCps, 0.5, 0.5);
      const centerR = Math.hypot(center[0], center[1], center[2]);
      expect(Math.abs(centerR - R)).toBeLessThan(0.6); // optimal G1 privilégie la tangence (<0.003°) à ±0.48 mm du rayon exact

      const normal = evalSurfaceNormal(surfCps, 0.5, 0.5);
      expect(center[0] * normal[0] + center[1] * normal[1] + center[2] * normal[2]).toBeGreaterThan(0);

      // Intégration du volume signé : (1/3) ∬ S · (S_u × S_v) du dv
      const du = 1 / N;
      const dv = 1 / N;
      for (let j = 0; j < N; j++) {
        const v = (j + 0.5) * dv;
        for (let i = 0; i < N; i++) {
          const u = (i + 0.5) * du;
          const p = evalSurface(surfCps, u, v);
          const n = evalSurfaceNormal(surfCps, u, v);
          signedVolumeApprox += (1 / 3) * (p[0] * n[0] + p[1] * n[1] + p[2] * n[2]) * du * dv;
        }
      }
    }

    const sphereVolume = (4 / 3) * Math.PI * R ** 3;
    const relVolErr = Math.abs(signedVolumeApprox - sphereVolume) / sphereVolume;
    expect(relVolErr).toBeLessThan(0.011); // ~0,95 % d'écart par rapport à la sphère parfaite (6 patchs G1)

    // 2. Vérification de tous les 24 coedges, partners réciproques, pcurve refs, et coïncidence G0 S(p(t)) == C(t)
    const coedges = report.records.filter((r) => r.type === 'coedge');
    const edgeCoedgeSenses = new Map<number, string[]>();

    for (const ce of coedges) {
      const nextId = parsePtr(ce.tokens[3]);
      const prevId = parsePtr(ce.tokens[4]);
      const partnerId = parsePtr(ce.tokens[5]);
      const edgeId = parsePtr(ce.tokens[6]);
      const sense = ce.tokens[7];
      const loopId = parsePtr(ce.tokens[8]);
      const pcurveId = parsePtr(ce.tokens[9]);

      expect(partnerId).toBeGreaterThanOrEqual(0);
      const partner = byIdx.get(partnerId)!;
      expect(parsePtr(partner.tokens[5])).toBe(ce.index);
      expect(parsePtr(partner.tokens[6])).toBe(edgeId);
      expect(partner.tokens[7]).not.toBe(sense);

      expect(parsePtr(byIdx.get(nextId)!.tokens[4])).toBe(ce.index);
      expect(parsePtr(byIdx.get(prevId)!.tokens[3])).toBe(ce.index);

      const list = edgeCoedgeSenses.get(edgeId) ?? [];
      list.push(sense);
      edgeCoedgeSenses.set(edgeId, list);

      // Résolution { ref <k> }
      const surfId = faceSurfByLoop.get(loopId)!;
      const pc = byIdx.get(pcurveId)!;
      const refPos = pc.tokens.indexOf('ref');
      const refIdx = Number(pc.tokens[refPos + 1]);
      expect(splineLike[refIdx]?.index).toBe(surfId);

      // Vérification du domaine de nœuds pcurve ([0, 1] forward, [-1, 0] reversed)
      const k0 = Number(pc.tokens[11]);
      const k1 = Number(pc.tokens[13]);
      if (sense === 'forward') {
        expect([k0, k1]).toEqual([0, 1]);
      } else {
        expect([k0, k1]).toEqual([-1, 0]);
      }

      // Vérification géométrique exacte S(p(t_p)) == C(t_e)
      const edge = byIdx.get(edgeId)!;
      expect(edge.tokens.slice(-2)).toEqual(['@7', 'tangent']);
      const curveCps = parseCurveCps(parsePtr(edge.tokens[8]));
      const surfCps = parseSurfCps(surfId);
      const uStart = Number(pc.tokens[15]);
      const vStart = Number(pc.tokens[16]);
      const uEnd = Number(pc.tokens[17]);
      const vEnd = Number(pc.tokens[18]);

      for (const te of [0, 0.25, 0.5, 0.75, 1]) {
        const tp = sense === 'forward' ? te : -te;
        const alpha = (tp - k0) / (k1 - k0);
        const u = uStart + (uEnd - uStart) * alpha;
        const v = vStart + (vEnd - vStart) * alpha;
        const ps = evalSurface(surfCps, u, v);
        const pc3 = evalCurve(curveCps, te);
        expect(Math.hypot(ps[0] - pc3[0], ps[1] - pc3[1], ps[2] - pc3[2])).toBeLessThan(1e-11);
      }
    }

    // Chaque arête a exactement 1 coedge forward et 1 reversed
    expect(edgeCoedgeSenses.size).toBe(12);
    for (const senses of edgeCoedgeSenses.values()) {
      expect(senses.sort()).toEqual(['forward', 'reversed']);
    }
  });
});
