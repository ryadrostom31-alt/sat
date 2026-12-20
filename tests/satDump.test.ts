import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertObjStringToSat } from '../src/core/convert.ts';
import { dumpSat, formatSatDump } from './satDump.ts';

describe('satDump (Phase 0 — Rosetta)', () => {
  it('analyse un cube ACIS 700 sans aucune spline-surface et signale 0 entité non-basique', () => {
    const cubeObj = readFileSync(resolve(process.cwd(), 'tests/fixtures/cube.obj'), 'utf-8');
    const sat = convertObjStringToSat(cubeObj).satChunks.join('');
    const report = dumpSat(sat);
    expect(report.version).toBe('700');
    expect(report.hasEndMarker).toBe(true);
    expect(report.totalRecords).toBe(85);
    expect(report.splineRelatedTypes).toEqual([]);
    expect(report.counts['face']).toBe(6);
    expect(report.counts['edge']).toBe(12);
    expect(formatSatDump(report)).toContain('Aucune spline-surface');
  });

  it('gère les enregistrements multi-lignes, préfixes -n et blocs imbriqués { ... }', () => {
    const synthetic = [
      '700 0 1 0',
      '8 TestProd 8 ASM Test 24 Sun Dec 20 12:00:00 2026',
      '1 1e-6 1e-10',
      '-0 body $-1 -1 $-1 $-1 $-1 $-1 #',
      '-1 custom-spline $-1 -1 $-1 {',
      '  foo bar {',
      '    1 2 3',
      '  }',
      '  baz',
      '} #',
      'End-of-ACIS-data',
    ].join('\n');
    const report = dumpSat(synthetic);
    expect(report.hasEndMarker).toBe(true);
    expect(report.totalRecords).toBe(2);
    expect(report.splineRelatedTypes).toEqual(['custom-spline']);
    const rec = report.records[1];
    expect(rec.index).toBe(1);
    expect(rec.startLine).toBe(5);
    expect(rec.endLine).toBe(10);
    expect(rec.tokens).toEqual(['$-1', '-1', '$-1', '{', 'foo', 'bar', '{', '1', '2', '3', '}', 'baz', '}']);
    expect(rec.depths).toEqual([0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 1, 1, 0]);
  });
});
