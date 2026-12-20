import { describe, expect, it } from 'vitest';
import type { TriangleMesh } from '../src/core/mesh/types.ts';
import { computeTriangleMeshVolume } from '../src/core/nurbs/deviation.ts';
import { convertMeshToNurbsBrep } from '../src/core/nurbs/pipeline.ts';

/**
 * Construit une icosphère fermée orientée vers l'extérieur (subdiv=3 -> 1280 triangles),
 * déformée en forme organique "haricot + aile fine" (corps volumineux + aileron mince).
 */
function buildBeanWingMesh(subdivisions = 3): TriangleMesh {
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawVerts: Array<[number, number, number]> = [
    [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
    [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
    [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l] as [number, number, number];
  });

  let tris: Array<[number, number, number]> = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  const midpointCache = new Map<string, number>();
  const getMidpoint = (a: number, b: number): number => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const cached = midpointCache.get(key);
    if (cached !== undefined) return cached;
    const va = rawVerts[a];
    const vb = rawVerts[b];
    const mx = va[0] + vb[0];
    const my = va[1] + vb[1];
    const mz = va[2] + vb[2];
    const l = Math.hypot(mx, my, mz);
    const idx = rawVerts.length;
    rawVerts.push([mx / l, my / l, mz / l]);
    midpointCache.set(key, idx);
    return idx;
  };

  for (let s = 0; s < subdivisions; s++) {
    const next: Array<[number, number, number]> = [];
    for (const [a, b, c] of tris) {
      const ab = getMidpoint(a, b);
      const bc = getMidpoint(b, c);
      const ca = getMidpoint(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    tris = next;
  }

  const smoothstep = (e0: number, e1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  const positions = new Float64Array(rawVerts.length * 3);
  for (let i = 0; i < rawVerts.length; i++) {
    const [ux, uy, uz] = rawVerts[i];
    // Corps en haricot (courbé légèrement selon X²)
    let x = ux * 18;
    let y = uy * 10;
    let z = uz * 10 + 3.2 * (ux * ux - 0.35);

    // Aile fine organique émergeant du côté +X, pincée en Z sans auto-intersection
    const wx = smoothstep(0.18, 0.92, ux);
    const wy = Math.exp(-((uy / 0.58) ** 2));
    const wing = wx * wy;
    x += 16 * wing;
    z = (z - 3.2 * (ux * ux - 0.35)) * (1 - 0.72 * wing) + 3.2 * (ux * ux - 0.35) * (1 - 0.5 * wing);
    // Légère cambrure verticale de l'aile
    y += 1.5 * wing * (ux - 0.2);

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
  }

  const indices = new Uint32Array(tris.length * 3);
  for (let t = 0; t < tris.length; t++) {
    indices[t * 3] = tris[t][0];
    indices[t * 3 + 1] = tris[t][1];
    indices[t * 3 + 2] = tris[t][2];
  }

  return {
    positions,
    vertexCount: rawVerts.length,
    indices,
    triangleCount: tris.length,
    groupIds: new Uint32Array(tris.length),
    groupNames: ['bean_wing'],
    hasVertexColors: false,
  };
}

describe('Non-régression haricot + aile fine (robustesse NURBS)', () => {
  it('reconstruit le haricot + aile fine sous 2 % d’écart max avec 400 triangles de cage', () => {
    const mesh = buildBeanWingMesh(3); // 1280 triangles fermés manifold
    expect(computeTriangleMeshVolume(mesh)).toBeGreaterThan(0);

    const res = convertMeshToNurbsBrep(mesh, {
      targetPatchCount: 1200, // ~400 triangles de cage (1 tri -> 3 quads)
      fitCage: true,
      preserveVolume: true,
      enforceQualityGate: true,
      maxAllowedDeviationPct: 3.0,
      deviationSamplesPerSide: 3,
      date: new Date('2026-01-01T00:00:00Z'),
    });

    const dev = res.deviation!;
    const maxDevPct = (100 * dev.maxDeviation) / Math.max(dev.boundingDiagonal, 1e-9);
    const meanDevPct = (100 * dev.meanDeviation) / Math.max(dev.boundingDiagonal, 1e-9);

    console.log(
      `[bean+wing] patches=${res.stats.faces} triDec=${res.decimatedTriangles} ` +
        `maxDev=${dev.maxDeviation.toFixed(3)} (${maxDevPct.toFixed(2)}%) ` +
        `meanDev=${meanDevPct.toFixed(2)}% flipped=${dev.flippedNormalPct.toFixed(2)}% ` +
        `inside=${dev.insideSurfacePct.toFixed(2)}% rejectedCP=${res.rejectedControlPoints} ` +
        `oob=${dev.outOfBoundsControlPoints} nan=${dev.nonFiniteControlPoints} ` +
        `longestEdge=${dev.longestEdges[0]?.length.toFixed(2)} (diag=${dev.boundingDiagonal.toFixed(2)}) ` +
        `refused=${res.refused}`,
    );

    expect(res.refused).toBe(false);
    expect(res.satText.length).toBeGreaterThan(1000);
    expect(res.stats.eulerCharacteristic).toBe(2);
    expect(res.stats.maxEdgeGap).toBe(0);
    expect(dev.nonFiniteControlPoints).toBe(0);
    expect(dev.outOfBoundsControlPoints).toBe(0);
    expect(maxDevPct).toBeLessThan(2.0);
    expect(dev.longestEdges[0].length).toBeLessThan(dev.boundingDiagonal * 0.45);
  }, 30000);

  it('refuse explicitement un export dépassant le seuil et renvoie la carte thermique', () => {
    const mesh = buildBeanWingMesh(2); // 320 triangles pour un test rapide
    const res = convertMeshToNurbsBrep(mesh, {
      targetPatchCount: 36, // cage très grossière (~12 triangles)
      fitCage: true,
      preserveVolume: true,
      enforceQualityGate: true,
      maxAllowedDeviationPct: 0.5,
      deviationSamplesPerSide: 3,
      date: new Date('2026-01-01T00:00:00Z'),
    });

    expect(res.refused).toBe(true);
    expect(res.satText).toBe('');
    expect(res.refusalReason).toBeTruthy();
    expect(res.patches.length).toBeGreaterThan(0);
    expect(res.deviation).toBeDefined();
    expect(res.deviation!.sampleDeviations.length).toBeGreaterThan(0);
  }, 15000);
});
