/**
 * Sérialiseur texte ASCII du format ACIS SAT.
 * Versions supportées :
 * - ACIS 7.0 ('700', défaut compatible Autodesk Revit 2021 / Fusion ASM :
 *   en-tête ASM sans '@', tolérances exactes, préfixe '$-1 -1' + attrib sur chaque entité,
 *   marqueur '@7 unknown' sur edge).
 * - ACIS 4.0 ('400' : format minimal historique sans préfixe '$-1 -1' ni '@7 unknown').
 *
 * Voir docs/SAT_FORMAT.md pour le détail exact des champs.
 */

import { UNIT_TO_MM, type AcisVersion, type LineEnding, type SatUnit } from '../mesh/types.ts';
import type { SatEntity, SatModel } from './entities.ts';

export interface WriteSatOptions {
  acisVersion: AcisVersion;
  unit: SatUnit;
  lineEnding: LineEnding;
  includeRecordIndices: boolean;
  productName?: string;
  date?: Date;
}

export interface WriteSatResult {
  chunks: string[];
  byteSize: number;
  preview: string;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/**
 * Formate un flottant IEEE-754 en notation scientifique locale-indépendante
 * avec 17 chiffres significatifs. Refuse NaN / Infinity et normalise -0 en 0.
 */
export function formatSatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(`Nombre flottant non fini lors de la sérialisation SAT : ${String(value)}`);
  }
  const clean = Object.is(value, -0) || Math.abs(value) === 0 ? 0 : value;
  if (clean === 0) return '0';
  const str = clean.toPrecision(17);
  if (str.includes('e')) {
    const [mantissa, exp] = str.split('e');
    const trimmed = mantissa.includes('.') ? mantissa.replace(/0+$/, '').replace(/\.$/, '') : mantissa;
    return `${trimmed}e${exp}`;
  }
  return str.includes('.') ? str.replace(/0+$/, '').replace(/\.$/, '') : str;
}

function ptr(id: number): string {
  return `$${id}`;
}

function encodeSatString(text: string): string {
  let ascii = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    ascii += code >= 32 && code <= 126 ? text[i] : '_';
  }
  // Format longueur-préfixée sans '@' (conforme à l'export Fusion ASM / ACIS 700 et 400).
  return `${ascii.length} ${ascii}`;
}

/**
 * Formate la date au format POSIX ctime exact (24 caractères ASCII) attendu par ACIS :
 * ex. "Sun Dec 20 19:39:18 2026" (jour < 10 paddé par espace).
 */
export function formatSatDate(date: Date): string {
  const wd = WEEKDAYS[date.getUTCDay()];
  const mon = MONTHS[date.getUTCMonth()];
  const day = String(date.getUTCDate()).padStart(2, ' ');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  const yr = date.getUTCFullYear();
  return `${wd} ${mon} ${day} ${hh}:${mm}:${ss} ${yr}`;
}

function serializeEntity(entity: SatEntity, version: AcisVersion, includeIndex: boolean): string {
  const prefix = includeIndex ? `-${entity.id} ` : '';
  // En ACIS 7.0 (layout ASM/Fusion), chaque entité porte "$attrib -1 $-1" en tête
  // (pointeur d'attribut, id de sous-type -1, pointeur d'historique $-1).
  const hdr = version === '700' ? `${ptr(entity.attrib)} -1 $-1` : ptr(entity.attrib);
  switch (entity.kind) {
    case 'body':
      // body <hdr> $lump $wire $transform #
      return `${prefix}body ${hdr} ${ptr(entity.lump)} ${ptr(entity.wire)} ${ptr(entity.transform)} #`;
    case 'lump':
      // lump <hdr> $next $shell $body #
      return `${prefix}lump ${hdr} ${ptr(entity.next)} ${ptr(entity.shell)} ${ptr(entity.body)} #`;
    case 'shell':
      // shell <hdr> $next $subshell $face $wire $lump #
      return `${prefix}shell ${hdr} ${ptr(entity.next)} ${ptr(entity.subshell)} ${ptr(entity.face)} ${ptr(entity.wire)} ${ptr(entity.lump)} #`;
    case 'face': {
      // face <hdr> $next $loop $shell $subshell $surface <sense> <sides> [in|out] #
      const sidesPart =
        entity.sides === 'double'
          ? `double ${entity.containment ?? 'out'}`
          : 'single';
      return `${prefix}face ${hdr} ${ptr(entity.next)} ${ptr(entity.loop)} ${ptr(entity.shell)} ${ptr(entity.subshell)} ${ptr(entity.surface)} ${entity.sense} ${sidesPart} #`;
    }
    case 'loop':
      // loop <hdr> $next $coedge $face #
      return `${prefix}loop ${hdr} ${ptr(entity.next)} ${ptr(entity.coedge)} ${ptr(entity.face)} #`;
    case 'coedge':
      // coedge <hdr> $next $prev $partner $edge <sense> $loop $pcurve #
      return `${prefix}coedge ${hdr} ${ptr(entity.next)} ${ptr(entity.prev)} ${ptr(entity.partner)} ${ptr(entity.edge)} ${entity.sense} ${ptr(entity.loop)} ${ptr(entity.pcurve)} #`;
    case 'edge': {
      // ACIS 7.0 : edge <hdr> $startV <t0> $endV <t1> $coedge $curve <sense> @7 unknown #
      // ACIS 4.0 : edge $attrib $startV <t0> $endV <t1> $coedge $curve <sense> #
      const trailing = version === '700' ? ' @7 unknown' : '';
      return `${prefix}edge ${hdr} ${ptr(entity.startVertex)} ${formatSatNumber(entity.startParam)} ${ptr(entity.endVertex)} ${formatSatNumber(entity.endParam)} ${ptr(entity.coedge)} ${ptr(entity.curve)} ${entity.sense}${trailing} #`;
    }
    case 'vertex':
      // vertex <hdr> $edge $point #
      return `${prefix}vertex ${hdr} ${ptr(entity.edge)} ${ptr(entity.point)} #`;
    case 'point':
      // point <hdr> <x> <y> <z> #
      return `${prefix}point ${hdr} ${formatSatNumber(entity.position.x)} ${formatSatNumber(entity.position.y)} ${formatSatNumber(entity.position.z)} #`;
    case 'plane-surface':
      // plane-surface <hdr> <rx ry rz> <nx ny nz> <ux uy uz> forward_v I I I I #
      return `${prefix}plane-surface ${hdr} ${formatSatNumber(entity.origin.x)} ${formatSatNumber(entity.origin.y)} ${formatSatNumber(entity.origin.z)} ${formatSatNumber(entity.normal.x)} ${formatSatNumber(entity.normal.y)} ${formatSatNumber(entity.normal.z)} ${formatSatNumber(entity.uDir.x)} ${formatSatNumber(entity.uDir.y)} ${formatSatNumber(entity.uDir.z)} forward_v I I I I #`;
    case 'straight-curve':
      // straight-curve <hdr> <rx ry rz> <dx dy dz> I I #
      return `${prefix}straight-curve ${hdr} ${formatSatNumber(entity.origin.x)} ${formatSatNumber(entity.origin.y)} ${formatSatNumber(entity.origin.z)} ${formatSatNumber(entity.direction.x)} ${formatSatNumber(entity.direction.y)} ${formatSatNumber(entity.direction.z)} I I #`;
  }
}

/**
 * Sérialise le modèle ACIS SAT en chunks de texte ASCII (env. 2000 lignes / chunk).
 */
export function writeSatModel(model: SatModel, options: WriteSatOptions): WriteSatResult {
  const nl = options.lineEnding;
  const version = options.acisVersion;
  const product =
    options.productName ??
    (version === '700' ? 'Autodesk Translation Framework' : 'FacetSAT');
  const versionLabel = version === '700' ? 'ASM 232.8.1.65535 NT' : 'ACIS 4.0';
  const dateStr = formatSatDate(options.date ?? new Date());
  const unitFactorMm = UNIT_TO_MM[options.unit];

  // En-tête standard ACIS :
  // Ligne 1 : <version> 0 <nb_bodies> 0  (0 = nombre d'enregistrements lu jusqu'à End-of-ACIS-data)
  // Ligne 2 : produit, version ASM/ACIS, date POSIX ctime (24 car.)
  // Ligne 3 : facteur unité->mm, SPAresabs, SPAresnor
  const tolerances =
    version === '700'
      ? '9.999999999999999547e-07 1.000000000000000036e-10'
      : '9.9999999999999995e-07 1e-10';
  const headerLines = [
    `${version} 0 ${model.bodyIds.length} 0`,
    `${encodeSatString(product)} ${encodeSatString(versionLabel)} ${encodeSatString(dateStr)}`,
    `${formatSatNumber(unitFactorMm)} ${tolerances}`,
  ];

  const CHUNK_LINES = 2000;
  const chunks: string[] = [];
  let buffer: string[] = [...headerLines];
  let byteSize = 0;

  const flush = (): void => {
    if (buffer.length === 0) return;
    const text = buffer.join(nl) + nl;
    chunks.push(text);
    byteSize += text.length;
    buffer = [];
  };

  for (let i = 0; i < model.entities.length; i++) {
    buffer.push(serializeEntity(model.entities[i], version, options.includeRecordIndices));
    if (buffer.length >= CHUNK_LINES) {
      flush();
    }
  }

  buffer.push('End-of-ACIS-data');
  flush();

  const previewLines: string[] = [...headerLines];
  const maxPreview = Math.min(model.entities.length, 76);
  for (let i = 0; i < maxPreview; i++) {
    previewLines.push(serializeEntity(model.entities[i], version, options.includeRecordIndices));
  }
  if (model.entities.length > maxPreview) {
    previewLines.push(`... (${model.entities.length - maxPreview} enregistrements supplémentaires)`);
  }
  previewLines.push('End-of-ACIS-data');

  return {
    chunks,
    byteSize,
    preview: previewLines.join('\n'),
  };
}
