/**
 * Lecteur et inspecteur générique de fichiers ACIS SAT (ASCII) — Phase 0 (Rosetta).
 *
 * Supporte :
 * - En-tête à 3 lignes (version, produit/ASM/date, unités/tolérances).
 * - Enregistrements mono-lignes OU multi-lignes jusqu'au terminateur '#'.
 * - Préfixes d'index optionnels (-0, -1, ...) et blocs imbriqués '{ ... }'.
 * - Comptage de tous les types d'entités rencontrés.
 * - Extraction brute des champs avec position exacte pour spline-surface,
 *   intcurve-curve, pcurve et toute autre entité non basique (sans interprétation devinée).
 *
 * Usage CLI :
 *   npx tsx tests/satDump.ts <chemin-du-fichier.sat> [--all]
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface GenericSatRecord {
  /** Index séquentiel 0-based (ou index explicite -n si présent). */
  index: number;
  /** Numéro de ligne de début (1-based) dans le fichier source. */
  startLine: number;
  /** Numéro de ligne de fin (1-based) dans le fichier source. */
  endLine: number;
  /** Type d'entité (ex. body, spline-surface, intcurve-curve, pcurve). */
  type: string;
  /** Texte brut normalisé (hors terminateur '#'). */
  raw: string;
  /** Tokens bruts après le nom du type (espaces normalisés, accolades conservées). */
  tokens: string[];
  /** Profondeur d'accolades pour chaque token (0 = niveau racine de l'enregistrement). */
  depths: number[];
}

export interface SatDumpReport {
  header: [string, string, string];
  version: string;
  bodyCount: number;
  hasEndMarker: boolean;
  totalRecords: number;
  counts: Record<string, number>;
  splineRelatedTypes: string[];
  records: GenericSatRecord[];
  warnings: string[];
}

const KNOWN_BASIC_TYPES = new Set([
  'body',
  'lump',
  'shell',
  'face',
  'loop',
  'coedge',
  'edge',
  'vertex',
  'point',
  'plane-surface',
  'straight-curve',
]);

const SPLINE_INTEREST_TYPES = new Set([
  'spline-surface',
  'intcurve-curve',
  'pcurve',
  'exactcur',
  'surfintcur',
  'surfs',
  'exactsur',
  'nurbs',
  'nubs',
  'bspline',
  'bs3_surface',
  'bs3_curve',
  'transform',
  'attrib',
]);

/**
 * Découpe une chaîne brute d'enregistrement SAT en tokens tout en préservant les chaînes
 * préfixées par @<len> ou <len> dans les sous-blocs et en suivant la profondeur '{' / '}'.
 * Pour éviter toute perte ou devinette, les accolades '{' et '}' deviennent des tokens séparés.
 */
function tokenizeRecordBody(body: string): { tokens: string[]; depths: number[] } {
  const tokens: string[] = [];
  const depths: number[] = [];
  let depth = 0;
  let i = 0;
  const n = body.length;

  while (i < n) {
    while (i < n && /\s/.test(body[i])) i++;
    if (i >= n) break;

    const ch = body[i];
    if (ch === '{') {
      tokens.push('{');
      depths.push(depth);
      depth++;
      i++;
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      tokens.push('}');
      depths.push(depth);
      i++;
      continue;
    }

    // Token standard jusqu'au prochain blanc ou accolade
    const start = i;
    while (i < n && !/\s/.test(body[i]) && body[i] !== '{' && body[i] !== '}') {
      i++;
    }
    const tok = body.slice(start, i);
    tokens.push(tok);
    depths.push(depth);
  }

  return { tokens, depths };
}

/**
 * Parse de façon générique un fichier ACIS SAT ASCII sans présupposer la grammaire
 * des entités courbes/surfaces complexes.
 */
export function dumpSat(satText: string): SatDumpReport {
  const warnings: string[] = [];
  const lines = satText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  // Extraction des 3 premières lignes non vides pour l'en-tête
  const headerLines: string[] = [];
  let lineCursor = 0;
  while (lineCursor < lines.length && headerLines.length < 3) {
    const trimmed = lines[lineCursor].trim();
    if (trimmed.length > 0) {
      headerLines.push(trimmed);
    }
    lineCursor++;
  }

  while (headerLines.length < 3) {
    headerLines.push('');
    warnings.push('En-tête SAT incomplet (< 3 lignes non vides).');
  }

  const line1Parts = headerLines[0].split(/\s+/);
  const version = line1Parts[0] ?? '';
  const bodyCount = Number(line1Parts[2] ?? '0');

  const records: GenericSatRecord[] = [];
  const counts: Record<string, number> = {};
  let hasEndMarker = false;

  // Accumulation multi-lignes jusqu'au caractère '#' en fin de ligne (hors espace)
  let acc: string[] = [];
  let startLine = 0;
  let seqIndex = 0;

  const flushRecord = (endLine: number): void => {
    const joined = acc.join('\n').trim();
    acc = [];
    if (joined.length === 0) return;

    if (!joined.endsWith('#')) {
      warnings.push(`Enregistrement lignes ${startLine}-${endLine} sans terminateur '#'.`);
    }
    const withoutHash = joined.endsWith('#') ? joined.slice(0, -1).trim() : joined;
    const { tokens: allTokens, depths: allDepths } = tokenizeRecordBody(withoutHash);
    if (allTokens.length === 0) return;

    let idx = seqIndex;
    let cursor = 0;
    if (/^-\d+$/.test(allTokens[0])) {
      idx = Number(allTokens[0].slice(1));
      cursor = 1;
    }

    const type = allTokens[cursor] ?? '<unknown>';
    const tokens = allTokens.slice(cursor + 1);
    const depths = allDepths.slice(cursor + 1);

    records.push({
      index: idx,
      startLine,
      endLine,
      type,
      raw: withoutHash,
      tokens,
      depths,
    });
    counts[type] = (counts[type] ?? 0) + 1;
    seqIndex++;
  };

  for (let i = lineCursor; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 && acc.length === 0) continue;

    if (acc.length === 0 && trimmed === 'End-of-ACIS-data') {
      hasEndMarker = true;
      break;
    }
    if (acc.length === 0 && trimmed === 'End-of-ASM-data') {
      hasEndMarker = true;
      break;
    }

    if (acc.length === 0) {
      startLine = i + 1;
    }
    acc.push(rawLine);

    if (trimmed.endsWith('#')) {
      flushRecord(i + 1);
    }
  }

  if (acc.length > 0) {
    flushRecord(lines.length);
  }

  if (!hasEndMarker) {
    warnings.push('Marqueur final End-of-ACIS-data / End-of-ASM-data introuvable.');
  }

  const splineRelatedTypes = Object.keys(counts)
    .filter((t) => SPLINE_INTEREST_TYPES.has(t) || !KNOWN_BASIC_TYPES.has(t))
    .sort();

  return {
    header: [headerLines[0], headerLines[1], headerLines[2]],
    version,
    bodyCount: Number.isFinite(bodyCount) ? bodyCount : 0,
    hasEndMarker,
    totalRecords: records.length,
    counts,
    splineRelatedTypes,
    records,
    warnings,
  };
}

/**
 * Formate un rapport lisible listant l'en-tête, les comptes par type et chaque champ
 * positionné pour les entités spline/courbes/inconnues (ou toutes avec includeAll=true).
 */
export function formatSatDump(report: SatDumpReport, includeAll = false): string {
  const out: string[] = [];
  out.push('=== EN-TÊTE ===');
  out.push(`L1: ${report.header[0]}`);
  out.push(`L2: ${report.header[1]}`);
  out.push(`L3: ${report.header[2]}`);
  out.push(
    `Version: ${report.version} | Bodies déclarés: ${report.bodyCount} | Enregistrements: ${report.totalRecords} | Fin: ${report.hasEndMarker ? 'OK' : 'MANQUANTE'}`,
  );

  if (report.warnings.length > 0) {
    out.push('');
    out.push('=== AVERTISSEMENTS ===');
    for (const w of report.warnings) out.push(`- ${w}`);
  }

  out.push('');
  out.push('=== COMPTE PAR TYPE D\'ENTITÉ ===');
  for (const [type, count] of Object.entries(report.counts).sort((a, b) => b[1] - a[1])) {
    const tag = KNOWN_BASIC_TYPES.has(type) ? '' : '  [non-basique / à analyser]';
    out.push(`  ${type.padEnd(22)} ${count}${tag}`);
  }

  const targetRecords = report.records.filter(
    (r) => includeAll || SPLINE_INTEREST_TYPES.has(r.type) || !KNOWN_BASIC_TYPES.has(r.type),
  );

  out.push('');
  out.push(
    includeAll
      ? `=== DÉTAIL DE TOUS LES ENREGISTREMENTS (${targetRecords.length}) ===`
      : `=== DÉTAIL DES ENTITÉS SPLINE / NON-BASIQUES (${targetRecords.length}) ===`,
  );

  if (targetRecords.length === 0) {
    out.push('  (Aucune spline-surface, intcurve-curve, pcurve ou entité non-basique trouvée.)');
  } else {
    for (const r of targetRecords) {
      out.push('');
      out.push(
        `--- #${r.index} ${r.type} (lignes ${r.startLine}-${r.endLine}, ${r.tokens.length} tokens) ---`,
      );
      for (let k = 0; k < r.tokens.length; k++) {
        const indent = '  '.repeat(r.depths[k]);
        out.push(`  [${String(k).padStart(3, '0')}] (d=${r.depths[k]}) ${indent}${r.tokens[k]}`);
      }
    }
  }

  return out.join('\n');
}

// Exécution directe en CLI : npx tsx tests/satDump.ts <fichier.sat> [--all]
const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('satDump.ts');

if (isDirectRun) {
  const args = process.argv.slice(2);
  const includeAll = args.includes('--all');
  const fileArg = args.find((a) => !a.startsWith('--'));
  if (!fileArg) {
    console.error('Usage: npx tsx tests/satDump.ts <fichier.sat> [--all]');
    process.exit(1);
  }
  const absPath = resolve(process.cwd(), fileArg);
  const content = readFileSync(absPath, 'utf-8');
  const report = dumpSat(content);
  console.log(formatSatDump(report, includeAll));
}
