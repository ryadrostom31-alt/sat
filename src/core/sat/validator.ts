/**
 * Validateur et relecteur indépendant de fichiers ACIS SAT (ASCII).
 * Vérifie strictement :
 * - en-tête à 3 lignes, encodage des longueurs de chaînes, date ctime et terminaison End-of-ACIS-data
 * - nombre exact et ordre des champs pour chaque entité :
 *   - ACIS 7.0 ('700', layout Fusion/ASM) : préfixe '$attrib -1 $-1' sur chaque entité et '@7 unknown' sur edge
 *   - ACIS 4.0 ('400') : préfixe '$attrib' sans '-1 $-1' ni '@7 unknown'
 * - résolution et typage de tous les pointeurs $n
 * - réciprocité des partners de coedges (arêtes manifold) et fermeture circulaire next/prev des loops
 * - cohérence géométrique : extrémités d'arête sur straight-curve, sommets de face sur plane-surface,
 *   base orthonormée (n unitaire, u unitaire, n ⊥ u)
 * - absence d'entité orpheline
 * - caractéristique d'Euler V - E + F = 2 pour chaque shell solide fermé manifold
 * - recalcul indépendant du volume signé et de l'aire totale
 */

export interface ParsedSatRecord {
  index: number;
  type: string;
  tokens: string[];
  raw: string;
}

export interface SatValidationResult {
  valid: boolean;
  errors: string[];
  version: string;
  declaredRecordCount: number;
  declaredBodyCount: number;
  unitFactorMm: number;
  resAbs: number;
  resNor: number;
  counts: Record<string, number>;
  records: ParsedSatRecord[];
  eulerByShell: { shellId: number; V: number; E: number; F: number; chi: number; solid: boolean }[];
  recomputedVolume: number;
  recomputedArea: number;
  orphanCount: number;
  maxCurveEndpointError: number;
  maxFacePlaneError: number;
}

function parsePtr(tok: string): number {
  if (!tok || !tok.startsWith('$')) {
    throw new Error(`Pointeur SAT invalide : ${String(tok)}`);
  }
  const n = Number(tok.slice(1));
  if (!Number.isInteger(n) || n < -1) {
    throw new Error(`Indice de pointeur SAT invalide : ${tok}`);
  }
  return n;
}

function checkHeaderLine2(line: string, errors: string[]): void {
  // Parse 3 chaînes préfixées par longueur (<len> <str>, sans '@', conforme ASM/Fusion 700 et 400).
  let pos = 0;
  const parsed: string[] = [];
  for (let s = 0; s < 3; s++) {
    while (pos < line.length && line[pos] === ' ') pos++;
    const numStart = pos;
    while (pos < line.length && line[pos] >= '0' && line[pos] <= '9') pos++;
    const len = Number(line.slice(numStart, pos));
    if (!Number.isInteger(len) || len <= 0 || line[pos] !== ' ') {
      errors.push(`En-tête ligne 2 : longueur de chaîne invalide à la position ${numStart}.`);
      return;
    }
    pos++; // espace séparateur
    const str = line.slice(pos, pos + len);
    if (str.length !== len) {
      errors.push(`En-tête ligne 2 : chaîne tronquée (attendu ${len} car., lu ${str.length}).`);
      return;
    }
    parsed.push(str);
    pos += len;
  }
  // Vérifie le format POSIX ctime sur la date (ex: "Sun Dec 20 19:39:18 2026")
  const ctimeRe = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ 123]\d \d{2}:\d{2}:\d{2} \d{4}$/;
  if (!ctimeRe.test(parsed[2])) {
    errors.push(`En-tête ligne 2 : format de date non ctime « ${parsed[2]} ».`);
  }
}

export function readAndValidateSat(satText: string): SatValidationResult {
  const errors: string[] = [];
  const rawLines = satText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length < 4) {
    return {
      valid: false,
      errors: ['Fichier SAT trop court (< 4 lignes).'],
      version: '',
      declaredRecordCount: 0,
      declaredBodyCount: 0,
      unitFactorMm: 0,
      resAbs: 0,
      resNor: 0,
      counts: {},
      records: [],
      eulerByShell: [],
      recomputedVolume: 0,
      recomputedArea: 0,
      orphanCount: 0,
      maxCurveEndpointError: 0,
      maxFacePlaneError: 0,
    };
  }

  // Ligne 1
  const line1 = rawLines[0].split(/\s+/);
  if (line1.length !== 4) {
    errors.push(`En-tête ligne 1 : 4 entiers attendus, reçu ${line1.length}.`);
  }
  const version = line1[0];
  const declaredRecordCount = Number(line1[1]);
  const declaredBodyCount = Number(line1[2]);
  if (version !== '400' && version !== '700') {
    errors.push(`Version ACIS non reconnue : ${version}.`);
  }

  // Ligne 2
  checkHeaderLine2(rawLines[1], errors);

  // Ligne 3
  const line3 = rawLines[2].split(/\s+/);
  if (line3.length !== 3) {
    errors.push(`En-tête ligne 3 : 3 nombres attendus (unités, resabs, resnor), reçu ${line3.length}.`);
  }
  const unitFactorMm = Number(line3[0]);
  const resAbs = Number(line3[1]);
  const resNor = Number(line3[2]);
  if (!Number.isFinite(unitFactorMm) || unitFactorMm <= 0) {
    errors.push(`Facteur d'unité invalide : ${line3[0]}`);
  }
  if (!Number.isFinite(resAbs) || resAbs <= 0 || !Number.isFinite(resNor) || resNor <= 0) {
    errors.push(`Tolérances invalides : ${line3[1]} / ${line3[2]}`);
  }

  // ASCII pur
  for (let i = 0; i < satText.length; i++) {
    const c = satText.charCodeAt(i);
    if (c > 127) {
      errors.push(`Caractère non ASCII détecté à l'offset ${i} (code ${c}).`);
      break;
    }
  }

  const endIdx = rawLines.indexOf('End-of-ACIS-data');
  if (endIdx === -1) {
    errors.push('Marqueur final End-of-ACIS-data manquant.');
  }

  const entityLines = rawLines.slice(3, endIdx === -1 ? rawLines.length : endIdx);
  const records: ParsedSatRecord[] = [];
  const counts: Record<string, number> = {};

  for (let i = 0; i < entityLines.length; i++) {
    const line = entityLines[i];
    if (!line.endsWith('#')) {
      errors.push(`Enregistrement ${i} ne se termine pas par '#' : ${line}`);
    }
    const body = line.endsWith('#') ? line.slice(0, -1).trim() : line;
    const parts = body.split(/\s+/);
    let idx = i;
    let cursor = 0;
    if (/^-\d+$/.test(parts[0])) {
      idx = Number(parts[0].slice(1));
      cursor = 1;
    }
    const type = parts[cursor];
    const tokens = parts.slice(cursor + 1);
    records.push({ index: idx, type, tokens, raw: line });
    counts[type] = (counts[type] ?? 0) + 1;
  }

  const byId = new Map<number, ParsedSatRecord>();
  for (const r of records) {
    byId.set(r.index, r);
  }

  if (declaredRecordCount !== 0 && declaredRecordCount !== records.length) {
    errors.push(
      `Nombre d'enregistrements incohérent : déclaré=${declaredRecordCount}, lu=${records.length}.`,
    );
  }
  if ((counts['body'] ?? 0) !== declaredBodyCount) {
    errors.push(
      `Nombre de bodies incohérent : déclaré=${declaredBodyCount}, lu=${counts['body'] ?? 0}.`,
    );
  }

  // En ACIS 700 (ASM/Fusion), chaque entité insère "-1 $-1" juste après le pointeur d'attribut.
  const is700 = version === '700';
  const hdrOffset = is700 ? 2 : 0;

  // Renvoie la vue des champs logiques à partir du pointeur d'attribut (index 0)
  // tout en vérifiant "-1 $-1" aux indices 1 et 2 pour ACIS 700.
  const getLogicalTokens = (r: ParsedSatRecord): string[] => {
    if (!is700) return r.tokens;
    if (r.tokens[1] !== '-1' || r.tokens[2] !== '$-1') {
      errors.push(
        `${r.type} #${r.index} (ACIS 700) : '-1 $-1' attendu après le pointeur d'attribut, reçu '${String(r.tokens[1])} ${String(r.tokens[2])}'.`,
      );
    }
    return [r.tokens[0], ...r.tokens.slice(3)];
  };

  const checkPtr = (
    owner: ParsedSatRecord,
    token: string,
    expectedType?: string | string[],
  ): ParsedSatRecord | null => {
    let id: number;
    try {
      id = parsePtr(token);
    } catch (e) {
      errors.push(`${owner.type} #${owner.index} : ${(e as Error).message}`);
      return null;
    }
    if (id === -1) return null;
    const target = byId.get(id);
    if (!target) {
      errors.push(`${owner.type} #${owner.index} référence une entité inexistante $${id}.`);
      return null;
    }
    if (expectedType) {
      const allowed = Array.isArray(expectedType) ? expectedType : [expectedType];
      if (!allowed.includes(target.type)) {
        errors.push(
          `${owner.type} #${owner.index} attendait ${allowed.join('|')} pour $${id}, reçu ${target.type}.`,
        );
      }
    }
    return target;
  };

  const assertFieldCount = (r: ParsedSatRecord, expectedLogical: number): void => {
    const expectedTotal = expectedLogical + hdrOffset;
    if (r.tokens.length !== expectedTotal) {
      errors.push(
        `${r.type} #${r.index} : ${expectedTotal} champs attendus, reçu ${r.tokens.length} (${r.raw}).`,
      );
    }
  };

  const logicalById = new Map<number, string[]>();
  for (const r of records) {
    logicalById.set(r.index, getLogicalTokens(r));
  }

  const reachable = new Set<number>();
  const mark = (id: number): void => {
    if (id >= 0) reachable.add(id);
  };

  let maxCurveEndpointError = 0;
  let maxFacePlaneError = 0;

  const getPointCoords = (vertexId: number): [number, number, number] => {
    const vToks = logicalById.get(vertexId)!;
    const pToks = logicalById.get(parsePtr(vToks[2]))!;
    return [Number(pToks[1]), Number(pToks[2]), Number(pToks[3])];
  };

  for (const r of records) {
    const t = logicalById.get(r.index)!;
    switch (r.type) {
      case 'body': {
        assertFieldCount(r, 4);
        checkPtr(r, t[0]);
        const lump = checkPtr(r, t[1], 'lump');
        checkPtr(r, t[2]);
        checkPtr(r, t[3]);
        mark(r.index);
        if (lump) mark(lump.index);
        break;
      }
      case 'lump': {
        assertFieldCount(r, 4);
        checkPtr(r, t[0]);
        const next = checkPtr(r, t[1], 'lump');
        const shell = checkPtr(r, t[2], 'shell');
        checkPtr(r, t[3], 'body');
        if (next) mark(next.index);
        if (shell) mark(shell.index);
        break;
      }
      case 'shell': {
        assertFieldCount(r, 6);
        checkPtr(r, t[0]);
        const next = checkPtr(r, t[1], 'shell');
        checkPtr(r, t[2]);
        const face = checkPtr(r, t[3], 'face');
        checkPtr(r, t[4]);
        checkPtr(r, t[5], 'lump');
        if (next) mark(next.index);
        if (face) mark(face.index);
        break;
      }
      case 'face': {
        const sides = t[7];
        assertFieldCount(r, sides === 'double' ? 9 : 8);
        checkPtr(r, t[0]);
        const next = checkPtr(r, t[1], 'face');
        const loop = checkPtr(r, t[2], 'loop');
        checkPtr(r, t[3], 'shell');
        checkPtr(r, t[4]);
        const surface = checkPtr(r, t[5], 'plane-surface');
        if (t[6] !== 'forward' && t[6] !== 'reversed') {
          errors.push(`face #${r.index} : sense invalide (${t[6]}).`);
        }
        if (sides !== 'single' && sides !== 'double') {
          errors.push(`face #${r.index} : sides invalide (${sides}).`);
        }
        if (sides === 'double' && t[8] !== 'in' && t[8] !== 'out') {
          errors.push(`face #${r.index} : containment invalide pour double (${t[8]}).`);
        }
        if (next) mark(next.index);
        if (loop) mark(loop.index);
        if (surface) mark(surface.index);
        break;
      }
      case 'loop': {
        assertFieldCount(r, 4);
        checkPtr(r, t[0]);
        const next = checkPtr(r, t[1], 'loop');
        const firstCoedge = checkPtr(r, t[2], 'coedge');
        checkPtr(r, t[3], 'face');
        if (next) mark(next.index);
        if (firstCoedge) {
          let curr: ParsedSatRecord | null = firstCoedge;
          let steps = 0;
          const seen = new Set<number>();
          while (curr && steps < records.length + 2) {
            seen.add(curr.index);
            mark(curr.index);
            const currToks = logicalById.get(curr.index)!;
            const nextCe = checkPtr(curr, currToks[1], 'coedge');
            if (!nextCe) {
              errors.push(`loop #${r.index} : coedge #${curr.index} a un pointeur next null.`);
              break;
            }
            const nextToks = logicalById.get(nextCe.index)!;
            const nextPrev = parsePtr(nextToks[2]);
            if (nextPrev !== curr.index) {
              errors.push(
                `loop #${r.index} : incohérence prev/next entre coedge #${curr.index} et #${nextCe.index}.`,
              );
            }
            if (nextCe.index === firstCoedge.index) break;
            if (seen.has(nextCe.index)) {
              errors.push(`loop #${r.index} : cycle ne revient pas au coedge initial.`);
              break;
            }
            curr = nextCe;
            steps++;
          }
        }
        break;
      }
      case 'coedge': {
        assertFieldCount(r, 8);
        checkPtr(r, t[0]);
        checkPtr(r, t[1], 'coedge');
        checkPtr(r, t[2], 'coedge');
        const partner = checkPtr(r, t[3], 'coedge');
        const edge = checkPtr(r, t[4], 'edge');
        if (t[5] !== 'forward' && t[5] !== 'reversed') {
          errors.push(`coedge #${r.index} : sense invalide (${t[5]}).`);
        }
        checkPtr(r, t[6], 'loop');
        checkPtr(r, t[7]);
        if (edge) mark(edge.index);
        if (partner) {
          let p: ParsedSatRecord | null = partner;
          let foundBack = false;
          for (let step = 0; step < 32 && p; step++) {
            const pToks = logicalById.get(p.index)!;
            const pNextId = parsePtr(pToks[3]);
            if (pNextId === r.index) {
              foundBack = true;
              break;
            }
            p = pNextId >= 0 ? (byId.get(pNextId) ?? null) : null;
          }
          if (!foundBack) {
            errors.push(`coedge #${r.index} : partner $${partner.index} ne boucle pas vers #${r.index}.`);
          }
        }
        break;
      }
      case 'edge': {
        assertFieldCount(r, is700 ? 10 : 8);
        if (is700 && (t[8] !== '@7' || t[9] !== 'unknown')) {
          errors.push(
            `edge #${r.index} (ACIS 700) : suffixe '@7 unknown' attendu, reçu '${String(t[8])} ${String(t[9])}'.`,
          );
        }
        checkPtr(r, t[0]);
        const sv = checkPtr(r, t[1], 'vertex');
        const ev = checkPtr(r, t[3], 'vertex');
        checkPtr(r, t[5], 'coedge');
        const curve = checkPtr(r, t[6], 'straight-curve');
        if (t[7] !== 'forward' && t[7] !== 'reversed') {
          errors.push(`edge #${r.index} : sense invalide (${t[7]}).`);
        }
        if (sv) mark(sv.index);
        if (ev) mark(ev.index);
        if (curve) mark(curve.index);
        const startParam = Number(t[2]);
        const endParam = Number(t[4]);
        if (!Number.isFinite(startParam) || !Number.isFinite(endParam) || endParam < startParam) {
          errors.push(`edge #${r.index} : paramètres invalides (${t[2]}, ${t[4]}).`);
        } else if (sv && ev && curve) {
          const sp = getPointCoords(sv.index);
          const ep = getPointCoords(ev.index);
          const cToks = logicalById.get(curve.index)!;
          const cx = Number(cToks[1]);
          const cy = Number(cToks[2]);
          const cz = Number(cToks[3]);
          const dx = Number(cToks[4]);
          const dy = Number(cToks[5]);
          const dz = Number(cToks[6]);
          const errS = Math.hypot(
            cx + startParam * dx - sp[0],
            cy + startParam * dy - sp[1],
            cz + startParam * dz - sp[2],
          );
          const errE = Math.hypot(
            cx + endParam * dx - ep[0],
            cy + endParam * dy - ep[1],
            cz + endParam * dz - ep[2],
          );
          maxCurveEndpointError = Math.max(maxCurveEndpointError, errS, errE);
          if (errS > 1e-6 || errE > 1e-6) {
            errors.push(
              `edge #${r.index} : écart géométrique avec straight-curve (start=${errS}, end=${errE}).`,
            );
          }
        }
        break;
      }
      case 'vertex': {
        assertFieldCount(r, 3);
        checkPtr(r, t[0]);
        checkPtr(r, t[1], 'edge');
        const pt = checkPtr(r, t[2], 'point');
        if (pt) mark(pt.index);
        break;
      }
      case 'point': {
        assertFieldCount(r, 4);
        checkPtr(r, t[0]);
        const x = Number(t[1]);
        const y = Number(t[2]);
        const z = Number(t[3]);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          errors.push(`point #${r.index} : coordonnées non finies.`);
        }
        break;
      }
      case 'plane-surface': {
        assertFieldCount(r, 15);
        checkPtr(r, t[0]);
        for (let k = 1; k <= 9; k++) {
          if (!Number.isFinite(Number(t[k]))) {
            errors.push(`plane-surface #${r.index} : nombre invalide ${t[k]}.`);
          }
        }
        const nx = Number(t[4]);
        const ny = Number(t[5]);
        const nz = Number(t[6]);
        const ux = Number(t[7]);
        const uy = Number(t[8]);
        const uz = Number(t[9]);
        const nLen = Math.hypot(nx, ny, nz);
        const uLen = Math.hypot(ux, uy, uz);
        const dot = nx * ux + ny * uy + nz * uz;
        if (Math.abs(nLen - 1) > 1e-6 || Math.abs(uLen - 1) > 1e-6 || Math.abs(dot) > 1e-6) {
          errors.push(
            `plane-surface #${r.index} : repère non orthonormé (|n|=${nLen}, |u|=${uLen}, n·u=${dot}).`,
          );
        }
        if (
          t[10] !== 'forward_v' ||
          t[11] !== 'I' ||
          t[12] !== 'I' ||
          t[13] !== 'I' ||
          t[14] !== 'I'
        ) {
          errors.push(`plane-surface #${r.index} : suffixe 'forward_v I I I I' attendu.`);
        }
        break;
      }
      case 'straight-curve': {
        assertFieldCount(r, 9);
        checkPtr(r, t[0]);
        for (let k = 1; k <= 6; k++) {
          if (!Number.isFinite(Number(t[k]))) {
            errors.push(`straight-curve #${r.index} : nombre invalide ${t[k]}.`);
          }
        }
        const dLen = Math.hypot(Number(t[4]), Number(t[5]), Number(t[6]));
        if (Math.abs(dLen - 1) > 1e-6) {
          errors.push(`straight-curve #${r.index} : vecteur directeur non unitaire (|d|=${dLen}).`);
        }
        if (t[7] !== 'I' || t[8] !== 'I') {
          errors.push(`straight-curve #${r.index} : suffixe 'I I' attendu.`);
        }
        break;
      }
      default:
        errors.push(`Type d'entité inattendu : ${r.type}`);
    }
  }

  let orphanCount = 0;
  for (const r of records) {
    if (!reachable.has(r.index)) {
      orphanCount++;
      errors.push(`Entité orpheline non référencée : ${r.type} #${r.index}.`);
    }
  }

  // Vérification Euler V - E + F par shell + coplanarité face/plane-surface + volume/aire
  const eulerByShell: SatValidationResult['eulerByShell'] = [];
  let recomputedVolume = 0;
  let recomputedArea = 0;

  for (const shell of records) {
    if (shell.type !== 'shell') continue;
    const shellToks = logicalById.get(shell.index)!;
    const shellVertices = new Set<number>();
    const shellEdges = new Set<number>();
    let shellFaces = 0;
    let isSolidShell = true;

    let fId = parsePtr(shellToks[3]);
    let fGuard = records.length + 2;
    while (fId !== -1 && fGuard-- > 0) {
      const face = byId.get(fId);
      if (!face) break;
      const faceToks = logicalById.get(face.index)!;
      shellFaces++;
      if (faceToks[7] !== 'single') isSolidShell = false;

      const surfId = parsePtr(faceToks[5]);
      const surfToks = surfId >= 0 ? logicalById.get(surfId) : undefined;
      const px = surfToks ? Number(surfToks[1]) : 0;
      const py = surfToks ? Number(surfToks[2]) : 0;
      const pz = surfToks ? Number(surfToks[3]) : 0;
      const nx = surfToks ? Number(surfToks[4]) : 0;
      const ny = surfToks ? Number(surfToks[5]) : 0;
      const nz = surfToks ? Number(surfToks[6]) : 0;

      const loopId = parsePtr(faceToks[2]);
      if (loopId !== -1) {
        const loopToks = logicalById.get(loopId)!;
        const startCeId = parsePtr(loopToks[2]);
        if (startCeId !== -1) {
          const ring: [number, number, number][] = [];
          let ceId = startCeId;
          for (let step = 0; step < records.length; step++) {
            const ceToks = logicalById.get(ceId)!;
            const edgeId = parsePtr(ceToks[4]);
            const edgeToks = logicalById.get(edgeId)!;
            shellEdges.add(edgeId);
            const svId = parsePtr(edgeToks[1]);
            const evId = parsePtr(edgeToks[3]);
            shellVertices.add(svId);
            shellVertices.add(evId);
            const vId = ceToks[5] === 'forward' ? svId : evId;
            const pt = getPointCoords(vId);
            ring.push(pt);
            if (surfToks) {
              const dist = Math.abs(
                (pt[0] - px) * nx + (pt[1] - py) * ny + (pt[2] - pz) * nz,
              );
              maxFacePlaneError = Math.max(maxFacePlaneError, dist);
              if (dist > 1e-5) {
                errors.push(`face #${face.index} : sommet hors du plan (écart=${dist}).`);
              }
            }
            ceId = parsePtr(ceToks[1]);
            if (ceId === startCeId) break;
          }

          if (ring.length >= 3) {
            const v0 = ring[0];
            for (let i = 1; i < ring.length - 1; i++) {
              const v1 = ring[i];
              const v2 = ring[i + 1];
              const cx = v1[1] * v2[2] - v1[2] * v2[1];
              const cy = v1[2] * v2[0] - v1[0] * v2[2];
              const cz = v1[0] * v2[1] - v1[1] * v2[0];
              recomputedVolume += (v0[0] * cx + v0[1] * cy + v0[2] * cz) / 6;

              const abx = v1[0] - v0[0];
              const aby = v1[1] - v0[1];
              const abz = v1[2] - v0[2];
              const acx = v2[0] - v0[0];
              const acy = v2[1] - v0[1];
              const acz = v2[2] - v0[2];
              const ax = aby * acz - abz * acy;
              const ay = abz * acx - abx * acz;
              const az = abx * acy - aby * acx;
              recomputedArea += 0.5 * Math.sqrt(ax * ax + ay * ay + az * az);
            }
          }
        }
      }

      fId = parsePtr(faceToks[1]);
    }

    const V = shellVertices.size;
    const E = shellEdges.size;
    const F = shellFaces;
    const chi = V - E + F;
    eulerByShell.push({ shellId: shell.index, V, E, F, chi, solid: isSolidShell });
    if (isSolidShell && chi !== 2) {
      errors.push(`shell #${shell.index} solide : caractéristique d'Euler invalide (V=${V}, E=${E}, F=${F}, V-E+F=${chi} ≠ 2).`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    version,
    declaredRecordCount,
    declaredBodyCount,
    unitFactorMm,
    resAbs,
    resNor,
    counts,
    records,
    eulerByShell,
    recomputedVolume,
    recomputedArea,
    orphanCount,
    maxCurveEndpointError,
    maxFacePlaneError,
  };
}
