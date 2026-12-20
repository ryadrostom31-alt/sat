import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertObjStringToSat } from '../src/core/convert.ts';
import { parseObjString } from '../src/core/obj/parser.ts';
import { readAndValidateSat } from './satReader.ts';

function loadFixture(name: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures', name), 'utf-8');
}

describe('OBJ Parser', () => {
  it('supporte les indices négatifs et les formes v/vt/vn et v//vn', () => {
    const obj = loadFixture('negative-indices.obj');
    const parsed = parseObjString(obj);
    expect(parsed.stats.rawVertexCount).toBe(8);
    expect(parsed.stats.triangulatedCount).toBe(12);
    expect(parsed.logs.filter((l) => l.level === 'error')).toHaveLength(0);
  });

  it('gère les fins de ligne CRLF et les continuations par backslash', () => {
    const obj = [
      '# test CRLF',
      'v 0 0 0',
      'v 10 0 \\',
      '  0',
      'v 10 10 0',
      'v 0 10 0',
      'f 1 2 3 4',
    ].join('\r\n');
    const parsed = parseObjString(obj);
    expect(parsed.stats.rawVertexCount).toBe(4);
    expect(parsed.stats.triangulatedCount).toBe(2);
    expect(parsed.logs.filter((l) => l.level === 'error')).toHaveLength(0);
  });

  it('signale les erreurs avec numéro de ligne précis', () => {
    const obj = [
      'v 0 0 0',
      'v abc 1 2',
      'v 1 0 0',
      'v 0 1 0',
      'f 1 2',
      'f 1 2 99',
    ].join('\n');
    const parsed = parseObjString(obj);
    const errors = parsed.logs.filter((l) => l.level === 'error');
    expect(errors.length).toBeGreaterThanOrEqual(3);
    expect(errors.some((e) => e.line === 2)).toBe(true);
    expect(errors.some((e) => e.line === 5)).toBe(true);
    expect(errors.some((e) => e.line === 6)).toBe(true);
  });

  it('ignore usemtl/mtllib/s/l/p sans erreur', () => {
    const obj = [
      'mtllib test.mtl',
      'usemtl steel',
      's 1',
      'v 0 0 0',
      'v 1 0 0',
      'v 0 1 0',
      'f 1 2 3',
      'l 1 2',
      'p 1',
    ].join('\n');
    const parsed = parseObjString(obj);
    expect(parsed.logs.filter((l) => l.level === 'error')).toHaveLength(0);
    expect(parsed.stats.triangulatedCount).toBe(1);
  });
});

describe('Conversion OBJ -> ACIS SAT', () => {
  it('convertit cube.obj (10 mm) en solide valide : 1 body, 6 faces, 12 edges, 8 vertices, 24 coedges, volume 1000 mm3', () => {
    const obj = loadFixture('cube.obj');
    const res = convertObjStringToSat(obj, { mergeCoplanar: true, unit: 'mm' });

    expect(res.diagnostics.watertight).toBe(true);
    expect(res.diagnostics.isManifold).toBe(true);
    expect(res.diagnostics.bodyType).toBe('solid');
    expect(res.diagnostics.satBodyCount).toBe(1);
    expect(res.diagnostics.satLumpCount).toBe(1);
    expect(res.diagnostics.satShellCount).toBe(1);
    expect(res.diagnostics.satFaceCount).toBe(6);
    expect(res.diagnostics.satEdgeCount).toBe(12);
    expect(res.diagnostics.satVertexCount).toBe(8);
    expect(res.diagnostics.satCoedgeCount).toBe(24);
    expect(res.diagnostics.eulerCharacteristic).toBe(2);
    expect(res.diagnostics.signedVolume).toBeCloseTo(1000, 6);
    expect(res.diagnostics.surfaceArea).toBeCloseTo(600, 6);

    const sat = res.satChunks.join('');
    const lines = sat.trimEnd().split('\n');
    expect(lines[0]).toBe('700 0 1 0');
    expect(lines[1]).toMatch(/^30 Autodesk Translation Framework 20 ASM 232\.8\.1\.65535 NT 24 /);
    expect(lines[2]).toBe('1 9.999999999999999547e-07 1.000000000000000036e-10');

    const check = readAndValidateSat(sat);
    expect(check.errors).toEqual([]);
    expect(check.valid).toBe(true);
    expect(check.version).toBe('700');
    expect(check.declaredRecordCount).toBe(0);
    expect(check.declaredBodyCount).toBe(1);
    expect(check.counts['body']).toBe(1);
    expect(check.counts['lump']).toBe(1);
    expect(check.counts['shell']).toBe(1);
    expect(check.counts['face']).toBe(6);
    expect(check.counts['edge']).toBe(12);
    expect(check.counts['vertex']).toBe(8);
    expect(check.counts['coedge']).toBe(24);
    expect(check.orphanCount).toBe(0);
    expect(check.eulerByShell).toHaveLength(1);
    expect(check.eulerByShell[0]).toMatchObject({ V: 8, E: 12, F: 6, chi: 2, solid: true });
    expect(check.maxCurveEndpointError).toBeLessThan(1e-12);
    expect(check.maxFacePlaneError).toBeLessThan(1e-12);
    expect(Math.abs(check.recomputedVolume - 1000) / 1000).toBeLessThan(1e-9);
    expect(Math.abs(check.recomputedArea - 600) / 600).toBeLessThan(1e-9);

    // Chaque entité porte '$-1 -1 $-1' juste après son type
    for (const r of check.records) {
      expect(r.tokens.slice(0, 3)).toEqual(['$-1', '-1', '$-1']);
    }
    // Chaque edge se termine par '@7 unknown'
    const edges = check.records.filter((r) => r.type === 'edge');
    expect(edges).toHaveLength(12);
    for (const e of edges) {
      expect(e.tokens.slice(-2)).toEqual(['@7', 'unknown']);
    }
  });

  it('génère aussi un fichier ACIS 4.0 (400) minimal valide sur demande', () => {
    const obj = loadFixture('cube.obj');
    const res = convertObjStringToSat(obj, {
      mergeCoplanar: true,
      unit: 'mm',
      acisVersion: '400',
    });
    const sat = res.satChunks.join('');
    const check = readAndValidateSat(sat);
    expect(check.errors).toEqual([]);
    expect(check.valid).toBe(true);
    expect(check.version).toBe('400');
    expect(check.declaredRecordCount).toBe(0);
    expect(sat.split('\n')[1]).toMatch(/^8 FacetSAT 8 ACIS 4\.0 24 /);
    expect(check.eulerByShell[0]).toMatchObject({ V: 8, E: 12, F: 6, chi: 2, solid: true });
  });

  it('supporte aussi includeRecordIndices: true avec validation complète', () => {
    const obj = loadFixture('cube.obj');
    const res = convertObjStringToSat(obj, {
      mergeCoplanar: true,
      includeRecordIndices: true,
      acisVersion: '700',
    });
    const sat = res.satChunks.join('');
    expect(sat).toContain('\n-0 body $-1 -1 $-1 ');
    const check = readAndValidateSat(sat);
    expect(check.errors).toEqual([]);
    expect(check.valid).toBe(true);
    expect(check.eulerByShell[0].chi).toBe(2);
  });

  it('rejette un SAT 700 corrompu (date non-ctime, -1 $-1 manquant, @7 unknown absent ou pointeur cassé)', () => {
    const obj = loadFixture('cube.obj');
    const sat = convertObjStringToSat(obj, { mergeCoplanar: true, acisVersion: '700' }).satChunks.join('');
    const badDate = sat.replace(
      /24 [A-Z][a-z]{2} [A-Z][a-z]{2} [ 123]\d \d{2}:\d{2}:\d{2} \d{4}/,
      '24 Sun 20 Dec 2026 19:39:18',
    );
    expect(readAndValidateSat(badDate).valid).toBe(false);

    const missingSub = sat.replace('body $-1 -1 $-1 ', 'body $-1 ');
    expect(readAndValidateSat(missingSub).valid).toBe(false);

    const missingEdgeTag = sat.replace(' @7 unknown #', ' #');
    expect(readAndValidateSat(missingEdgeTag).valid).toBe(false);

    const badPtr = sat.replace('$1 ', '$9999 ');
    expect(readAndValidateSat(badPtr).valid).toBe(false);

    const missingMarker = sat.replace('End-of-ACIS-data', '');
    expect(readAndValidateSat(missingMarker).valid).toBe(false);
  });

  it('conserve 12 faces sur le cube quand la fusion coplanaire est désactivée', () => {
    const obj = loadFixture('cube.obj');
    const res = convertObjStringToSat(obj, { mergeCoplanar: false });
    expect(res.diagnostics.satFaceCount).toBe(12);
    expect(res.diagnostics.eulerCharacteristic).toBe(2);
    const check = readAndValidateSat(res.satChunks.join(''));
    expect(check.valid).toBe(true);
  });

  it('convertit quads.obj en solide à 6 faces identique', () => {
    const obj = loadFixture('quads.obj');
    const res = convertObjStringToSat(obj, { mergeCoplanar: true });
    expect(res.diagnostics.satFaceCount).toBe(6);
    expect(res.diagnostics.satEdgeCount).toBe(12);
    expect(res.diagnostics.satVertexCount).toBe(8);
    expect(res.diagnostics.signedVolume).toBeCloseTo(1000, 6);
    const check = readAndValidateSat(res.satChunks.join(''));
    expect(check.valid).toBe(true);
  });

  it('convertit tetra.obj en solide à 4 faces, 6 arêtes, 4 sommets', () => {
    const obj = loadFixture('tetra.obj');
    const res = convertObjStringToSat(obj, { mergeCoplanar: true });
    expect(res.diagnostics.satFaceCount).toBe(4);
    expect(res.diagnostics.satEdgeCount).toBe(6);
    expect(res.diagnostics.satVertexCount).toBe(4);
    expect(res.diagnostics.eulerCharacteristic).toBe(2);
    const check = readAndValidateSat(res.satChunks.join(''));
    expect(check.valid).toBe(true);
    expect(Math.abs(check.recomputedVolume - res.diagnostics.signedVolume)).toBeLessThan(1e-8);
  });

  it('exporte un maillage ouvert en sheet body avec avertissement', () => {
    const obj = loadFixture('open-plane.obj');
    const res = convertObjStringToSat(obj, { mergeCoplanar: true });
    expect(res.diagnostics.watertight).toBe(false);
    expect(res.diagnostics.bodyType).toBe('sheet');
    expect(res.logs.some((l) => l.code === 'OPEN_MESH')).toBe(true);
    const sat = res.satChunks.join('');
    expect(sat).toContain('double out #');
    const check = readAndValidateSat(sat);
    expect(check.valid).toBe(true);
  });

  it('détecte et signale les arêtes non-manifold', () => {
    const obj = loadFixture('nonmanifold.obj');
    const res = convertObjStringToSat(obj);
    expect(res.diagnostics.isManifold).toBe(false);
    expect(res.diagnostics.nonManifoldEdges).toBe(1);
    expect(res.logs.some((l) => l.code === 'NON_MANIFOLD' && l.level === 'error')).toBe(true);
  });

  it('corrige automatiquement un cube aux normales inversées', () => {
    // Inverse l'enroulement de toutes les faces du cube
    const invertedCube = `
      v 0 0 0
      v 10 0 0
      v 10 10 0
      v 0 10 0
      v 0 0 10
      v 10 0 10
      v 10 10 10
      v 0 10 10
      f 1 2 3 4
      f 5 8 7 6
      f 1 5 6 2
      f 3 7 8 4
      f 4 8 5 1
      f 2 6 7 3
    `;
    const res = convertObjStringToSat(invertedCube, { mergeCoplanar: true });
    expect(res.diagnostics.flippedComponents).toBe(1);
    expect(res.diagnostics.signedVolume).toBeCloseTo(1000, 6);
    const check = readAndValidateSat(res.satChunks.join(''));
    expect(check.valid).toBe(true);
    expect(check.recomputedVolume).toBeCloseTo(1000, 6);
  });

  it('gère multi-object.obj en 2 bodies séparés ou 1 body unique', () => {
    const obj = loadFixture('multi-object.obj');
    const separate = convertObjStringToSat(obj, { separateBodiesPerObject: true });
    expect(separate.diagnostics.satBodyCount).toBe(2);
    expect(separate.diagnostics.satLumpCount).toBe(2);
    expect(readAndValidateSat(separate.satChunks.join('')).valid).toBe(true);

    const merged = convertObjStringToSat(obj, { separateBodiesPerObject: false });
    expect(merged.diagnostics.satBodyCount).toBe(1);
    expect(merged.diagnostics.satLumpCount).toBe(2);
    expect(readAndValidateSat(merged.satChunks.join('')).valid).toBe(true);
  });

  it('valide sphere.obj et negative-indices.obj', () => {
    const sphereCheck = readAndValidateSat(
      convertObjStringToSat(loadFixture('sphere.obj')).satChunks.join(''),
    );
    expect(sphereCheck.valid).toBe(true);
    expect(sphereCheck.counts['face']).toBe(8);

    const negRes = convertObjStringToSat(loadFixture('negative-indices.obj'));
    expect(negRes.diagnostics.watertight).toBe(true);
    expect(negRes.diagnostics.satFaceCount).toBe(6);
    expect(negRes.diagnostics.signedVolume).toBeCloseTo(125, 6);
    expect(readAndValidateSat(negRes.satChunks.join('')).valid).toBe(true);
  });

  it('triangule correctement un n-gone concave (forme en L) par ear clipping', () => {
    const lShape = [
      'v 0 0 0',
      'v 10 0 0',
      'v 10 4 0',
      'v 4 4 0',
      'v 4 10 0',
      'v 0 10 0',
      'f 1 2 3 4 5 6',
    ].join('\n');
    const res = convertObjStringToSat(lShape, { mergeCoplanar: true });
    // Aire exacte d'un L : 10*4 + 4*6 = 64
    expect(res.diagnostics.surfaceArea).toBeCloseTo(64, 6);
    expect(res.diagnostics.satFaceCount).toBe(1);
    expect(readAndValidateSat(res.satChunks.join('')).valid).toBe(true);
  });

  it('comble un trou simple quand repairHoles est activé', () => {
    // Boîte ouverte sur le dessus (5 faces sur 6)
    const openBox = [
      'v 0 0 0',
      'v 10 0 0',
      'v 10 10 0',
      'v 0 10 0',
      'v 0 0 10',
      'v 10 0 10',
      'v 10 10 10',
      'v 0 10 10',
      'f 1 4 3 2',
      'f 1 2 6 5',
      'f 3 4 8 7',
      'f 4 1 5 8',
      'f 2 3 7 6',
    ].join('\n');
    const withoutRepair = convertObjStringToSat(openBox, { repairHoles: false });
    expect(withoutRepair.diagnostics.watertight).toBe(false);
    expect(withoutRepair.diagnostics.boundaryLoopCount).toBe(1);

    const withRepair = convertObjStringToSat(openBox, { repairHoles: true, mergeCoplanar: true });
    expect(withRepair.diagnostics.watertight).toBe(true);
    expect(withRepair.diagnostics.filledHoleTriangles).toBe(4);
    expect(withRepair.diagnostics.signedVolume).toBeCloseTo(1000, 6);
    expect(readAndValidateSat(withRepair.satChunks.join('')).valid).toBe(true);
  });
});
