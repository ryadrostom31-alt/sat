/**
 * Sérialiseur ACIS SAT 7.0 (ASM 232.8.1.65535) pour les entités spline :
 * - `spline-surface` (`exactsur full nubs 3 3 open open none none 2 2`)
 * - `intcurve-curve` (`exactcur full nubs 3 open 2`)
 * - `pcurve` (`exppc nubs 1 open 2`)
 *
 * Tous les champs sont strictement vérifiés depuis `public/assets/aistudio/forme02_399e6ede.txt`
 * (voir `docs/SAT_SPLINE_FORMAT.md`). Aucun champ deviné.
 *
 * Règle critique `{ ref <k> }` : `k` est l'index 0-based dans la liste combinée
 * des entités `{spline-surface, intcurve-curve, pcurve}` dans l'ordre du fichier.
 */

import { UNIT_TO_MM, type LineEnding, type SatUnit } from '../mesh/types.ts';
import { formatSatDate, formatSatNumber } from '../sat/writer.ts';
import type { BicubicBezierPatch, SatNurbsEntity, SatNurbsModel } from './types.ts';

export interface WriteSatNurbsOptions {
  unit?: SatUnit;
  lineEnding?: LineEnding;
  productName?: string;
  date?: Date;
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
  return `${ascii.length} ${ascii}`;
}

function serializeNurbsEntity(
  entity: SatNurbsEntity,
  splineRefById: ReadonlyMap<number, number>,
  nl: string,
): string {
  const hdr = `${ptr(entity.attrib)} -1 $-1`;
  switch (entity.kind) {
    case 'body':
      return `body ${hdr} ${ptr(entity.lump)} ${ptr(entity.wire)} ${ptr(entity.transform)} #`;
    case 'lump':
      return `lump ${hdr} ${ptr(entity.next)} ${ptr(entity.shell)} ${ptr(entity.body)} #`;
    case 'shell':
      return `shell ${hdr} ${ptr(entity.next)} ${ptr(entity.subshell)} ${ptr(entity.face)} ${ptr(entity.wire)} ${ptr(entity.lump)} #`;
    case 'face': {
      const sides =
        entity.sides === 'double' ? `double ${entity.containment ?? 'out'}` : 'single';
      return `face ${hdr} ${ptr(entity.next)} ${ptr(entity.loop)} ${ptr(entity.shell)} ${ptr(entity.subshell)} ${ptr(entity.surface)} ${entity.sense} ${sides} #`;
    }
    case 'loop':
      return `loop ${hdr} ${ptr(entity.next)} ${ptr(entity.coedge)} ${ptr(entity.face)} #`;
    case 'coedge':
      return `coedge ${hdr} ${ptr(entity.next)} ${ptr(entity.prev)} ${ptr(entity.partner)} ${ptr(entity.edge)} ${entity.sense} ${ptr(entity.loop)} ${ptr(entity.pcurve)} #`;
    case 'edge':
      return `edge ${hdr} ${ptr(entity.startVertex)} ${formatSatNumber(entity.startParam)} ${ptr(entity.endVertex)} ${formatSatNumber(entity.endParam)} ${ptr(entity.coedge)} ${ptr(entity.curve)} ${entity.sense} @7 ${entity.continuity} #`;
    case 'vertex':
      return `vertex ${hdr} ${ptr(entity.edge)} ${ptr(entity.point)} #`;
    case 'point':
      return `point ${hdr} ${formatSatNumber(entity.position.x)} ${formatSatNumber(entity.position.y)} ${formatSatNumber(entity.position.z)} #`;
    case 'spline-surface': {
      // Vérifié 9/9 sur forme02_399e6ede.txt : u varie le plus vite, 0 3 1 3,
      // fit_tol=0, six 0 internes, F 1 F 0 F 1 F 0, } I I I I #.
      const cpLines: string[] = [];
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 4; i++) {
          const p = entity.patch.controlPoints[j][i];
          cpLines.push(`\t${formatSatNumber(p.x)} ${formatSatNumber(p.y)} ${formatSatNumber(p.z)}`);
        }
      }
      return [
        `spline-surface ${hdr} forward { exactsur full nubs 3 3 open open none none 2 2`,
        '\t0 3 1 3',
        '\t0 3 1 3',
        ...cpLines,
        '\t0',
        '\t',
        '\t0',
        '\t0',
        '\t0',
        '\t0',
        '\t0',
        '\t0',
        '\tF 1 F 0 F 1 F 0 } I I I I #',
      ].join(nl);
    }
    case 'intcurve-curve': {
      // Vérifié 24/24 sur forme02_399e6ede.txt : exactcur full nubs 3 open 2.
      const { controlPoints, tStart, tEnd } = entity.curve;
      const cpLines = controlPoints.map(
        (p) => `\t${formatSatNumber(p.x)} ${formatSatNumber(p.y)} ${formatSatNumber(p.z)}`,
      );
      return [
        `intcurve-curve ${hdr} forward { exactcur full nubs 3 open 2`,
        `\t${formatSatNumber(tStart)} 3 ${formatSatNumber(tEnd)} 3`,
        ...cpLines,
        '\t0',
        '\t',
        '\tnull_surface',
        '\tnull_surface',
        '\tnullbs',
        '\tnullbs',
        '\tI I',
        '\t0',
        '\t0',
        '\t0',
        '\tF 1 F 0 } I I #',
      ].join(nl);
    }
    case 'pcurve': {
      // Vérifié 36/36 sur forme02_399e6ede.txt : exppc nubs 1 open 2.
      const refIdx = splineRefById.get(entity.pcurve.surfaceId);
      if (refIdx === undefined) {
        throw new Error(
          `pcurve #${entity.id} référence une spline-surface inconnue #${entity.pcurve.surfaceId}.`,
        );
      }
      const { start, end, tStart, tEnd } = entity.pcurve;
      return [
        `pcurve ${hdr} 0 forward { exppc nubs 1 open 2`,
        `\t${formatSatNumber(tStart)} 1 ${formatSatNumber(tEnd)} 1`,
        `\t${formatSatNumber(start.u)} ${formatSatNumber(start.v)}`,
        `\t${formatSatNumber(end.u)} ${formatSatNumber(end.v)}`,
        '\t0',
        `\tspline forward { ref ${refIdx} } I I I I`,
        '\t} 0 0 #',
      ].join(nl);
    }
  }
}

/**
 * Sérialise un modèle NURBS ACIS 700 (ASM) complet en texte ASCII.
 */
export function writeSatNurbsModel(
  model: SatNurbsModel,
  options: WriteSatNurbsOptions = {},
): string {
  const nl = options.lineEnding ?? '\n';
  const unit: SatUnit = options.unit ?? 'mm';
  const product = options.productName ?? 'Autodesk Translation Framework';
  const versionLabel = 'ASM 232.8.1.65535 NT';
  const dateStr = formatSatDate(options.date ?? new Date());
  const unitFactorMm = UNIT_TO_MM[unit];

  // Calcul exact des index `{ ref <k> }` : index 0-based dans la séquence combinée
  // {spline-surface, intcurve-curve, pcurve} telle qu'émise dans le fichier.
  const splineRefById = new Map<number, number>();
  let combinedIndex = 0;
  for (const entity of model.entities) {
    if (
      entity.kind === 'spline-surface' ||
      entity.kind === 'intcurve-curve' ||
      entity.kind === 'pcurve'
    ) {
      if (entity.kind === 'spline-surface') {
        splineRefById.set(entity.id, combinedIndex);
      }
      combinedIndex++;
    }
  }

  const lines: string[] = [
    `700 0 ${model.bodyIds.length} 0`,
    `${encodeSatString(product)} ${encodeSatString(versionLabel)} ${encodeSatString(dateStr)}`,
    `${formatSatNumber(unitFactorMm)} 9.999999999999999547e-07 1.000000000000000036e-10`,
  ];

  for (let i = 0; i < model.entities.length; i++) {
    const entity = model.entities[i];
    if (entity.id !== i) {
      throw new Error(
        `ID d'entité SAT désaligné : position ${i} contient '${entity.kind}' avec id=${entity.id}.`,
      );
    }
    lines.push(serializeNurbsEntity(entity, splineRefById, nl));
  }
  lines.push('End-of-ACIS-data');
  return lines.join(nl) + nl;
}

/**
 * Construit le patch bicubique bombé de référence de la Phase 1 :
 * carré 100 × 100 mm centré à l'origine, bords plats à z = 0 mm,
 * 4 points de contrôle intérieurs relevés à z = 25 mm (dôme lisse).
 */
export function createPhase1BulgingPatch(): BicubicBezierPatch {
  const xs = [-50, -50 / 3, 50 / 3, 50] as const;
  const ys = [-50, -50 / 3, 50 / 3, 50] as const;
  const zGrid = [
    [0, 0, 0, 0],
    [0, 25, 25, 0],
    [0, 25, 25, 0],
    [0, 0, 0, 0],
  ] as const;

  const p = (j: number, i: number) => ({ x: xs[i], y: ys[j], z: zGrid[j][i] });
  return {
    controlPoints: [
      [p(0, 0), p(0, 1), p(0, 2), p(0, 3)],
      [p(1, 0), p(1, 1), p(1, 2), p(1, 3)],
      [p(2, 0), p(2, 1), p(2, 2), p(2, 3)],
      [p(3, 0), p(3, 1), p(3, 2), p(3, 3)],
    ],
  };
}

/**
 * Construit un modèle `sheet body` à 1 seule face à partir d'un patch Bézier bicubique :
 * - 1 body, 1 lump, 1 shell, 1 face (`double out`), 1 loop
 * - 1 spline-surface (`exactsur`)
 * - 4 coedges `forward` en boucle CCW `(0,0) → (1,0) → (1,1) → (0,1) → (0,0)`
 * - 4 edges (`[0, 1]`, `@7 unknown`, `partner = $-1` car bord ouvert)
 * - 4 intcurve-curve (`exactcur`) partageant exactement les points de contrôle de bord du patch
 * - 4 pcurves (`exppc`) de degré 1 référençant la spline-surface
 * - 4 vertices partagés et 4 points aux coins exacts du patch
 */
export function buildSinglePatchModel(patch: BicubicBezierPatch): SatNurbsModel {
  const cp = patch.controlPoints;

  // Attribution explicite des IDs séquentiels 0..29 (30 entités au total)
  const BODY = 0;
  const LUMP = 1;
  const SHELL = 2;
  const FACE = 3;
  const LOOP = 4;
  const SURF = 5;

  const COEDGE = [6, 7, 8, 9] as const;
  const EDGE = [10, 11, 12, 13] as const;
  const CURVE = [14, 15, 16, 17] as const;
  const PCURVE = [18, 19, 20, 21] as const;
  const VERTEX = [22, 23, 24, 25] as const;
  const POINT = [26, 27, 28, 29] as const;

  const corners = [cp[0][0], cp[0][3], cp[3][3], cp[3][0]] as const;
  const borderCurves = [
    // E0: v=0, u: 0->1 (V0 -> V1)
    [cp[0][0], cp[0][1], cp[0][2], cp[0][3]] as const,
    // E1: u=1, v: 0->1 (V1 -> V2)
    [cp[0][3], cp[1][3], cp[2][3], cp[3][3]] as const,
    // E2: v=1, u: 1->0 (V2 -> V3)
    [cp[3][3], cp[3][2], cp[3][1], cp[3][0]] as const,
    // E3: u=0, v: 1->0 (V3 -> V0)
    [cp[3][0], cp[2][0], cp[1][0], cp[0][0]] as const,
  ] as const;

  const uvBorders = [
    { start: { u: 0, v: 0 }, end: { u: 1, v: 0 } },
    { start: { u: 1, v: 0 }, end: { u: 1, v: 1 } },
    { start: { u: 1, v: 1 }, end: { u: 0, v: 1 } },
    { start: { u: 0, v: 1 }, end: { u: 0, v: 0 } },
  ] as const;

  const entities: SatNurbsEntity[] = [
    { kind: 'body', id: BODY, attrib: -1, lump: LUMP, wire: -1, transform: -1 },
    { kind: 'lump', id: LUMP, attrib: -1, next: -1, shell: SHELL, body: BODY },
    {
      kind: 'shell',
      id: SHELL,
      attrib: -1,
      next: -1,
      subshell: -1,
      face: FACE,
      wire: -1,
      lump: LUMP,
    },
    {
      kind: 'face',
      id: FACE,
      attrib: -1,
      next: -1,
      loop: LOOP,
      shell: SHELL,
      subshell: -1,
      surface: SURF,
      sense: 'forward',
      sides: 'double',
      containment: 'out',
    },
    { kind: 'loop', id: LOOP, attrib: -1, next: -1, coedge: COEDGE[0], face: FACE },
    { kind: 'spline-surface', id: SURF, attrib: -1, patch },
  ];

  for (let i = 0; i < 4; i++) {
    entities.push({
      kind: 'coedge',
      id: COEDGE[i],
      attrib: -1,
      next: COEDGE[(i + 1) % 4],
      prev: COEDGE[(i + 3) % 4],
      partner: -1,
      edge: EDGE[i],
      sense: 'forward',
      loop: LOOP,
      pcurve: PCURVE[i],
    });
  }

  for (let i = 0; i < 4; i++) {
    entities.push({
      kind: 'edge',
      id: EDGE[i],
      attrib: -1,
      startVertex: VERTEX[i],
      startParam: 0,
      endVertex: VERTEX[(i + 1) % 4],
      endParam: 1,
      coedge: COEDGE[i],
      curve: CURVE[i],
      sense: 'forward',
      continuity: 'unknown',
    });
  }

  for (let i = 0; i < 4; i++) {
    entities.push({
      kind: 'intcurve-curve',
      id: CURVE[i],
      attrib: -1,
      curve: {
        controlPoints: borderCurves[i],
        tStart: 0,
        tEnd: 1,
      },
    });
  }

  for (let i = 0; i < 4; i++) {
    entities.push({
      kind: 'pcurve',
      id: PCURVE[i],
      attrib: -1,
      pcurve: {
        start: uvBorders[i].start,
        end: uvBorders[i].end,
        tStart: 0,
        tEnd: 1,
        surfaceId: SURF,
      },
    });
  }

  for (let i = 0; i < 4; i++) {
    entities.push({
      kind: 'vertex',
      id: VERTEX[i],
      attrib: -1,
      edge: EDGE[i],
      point: POINT[i],
    });
  }

  for (let i = 0; i < 4; i++) {
    entities.push({
      kind: 'point',
      id: POINT[i],
      attrib: -1,
      position: corners[i],
    });
  }

  return { entities, bodyIds: [BODY] };
}
