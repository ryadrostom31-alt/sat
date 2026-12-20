/**
 * Parser Wavefront .obj en streaming avec tableaux dynamiques Float64Array / Uint32Array.
 * Gère CRLF, continuations de ligne (\), indices 1-based et négatifs, toutes les formes f,
 * découpage par objet/groupe (o/g) et rapport d'erreurs précis avec numéro de ligne.
 */

import { triangulatePolygon } from '../mesh/triangulate.ts';
import type { DiagnosticLog, ParsedObjStats, TriangleMesh } from '../mesh/types.ts';

export interface ParseObjResult {
  mesh: TriangleMesh;
  stats: ParsedObjStats;
  logs: DiagnosticLog[];
}

export interface ParseObjCallbacks {
  onProgress?: (bytesRead: number, totalBytes: number) => void;
}

class DynamicFloat64 {
  data: Float64Array;
  length = 0;

  constructor(initialCapacity = 1024) {
    this.data = new Float64Array(initialCapacity);
  }

  push3(a: number, b: number, c: number): void {
    if (this.length + 3 > this.data.length) {
      const next = new Float64Array(this.data.length * 2);
      next.set(this.data.subarray(0, this.length));
      this.data = next;
    }
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    this.data[this.length + 2] = c;
    this.length += 3;
  }

  trim(): Float64Array {
    return this.data.subarray(0, this.length);
  }
}

class DynamicUint32 {
  data: Uint32Array;
  length = 0;

  constructor(initialCapacity = 1024) {
    this.data = new Uint32Array(initialCapacity);
  }

  push(v: number): void {
    if (this.length + 1 > this.data.length) {
      const next = new Uint32Array(this.data.length * 2);
      next.set(this.data.subarray(0, this.length));
      this.data = next;
    }
    this.data[this.length] = v;
    this.length += 1;
  }

  push3(a: number, b: number, c: number): void {
    if (this.length + 3 > this.data.length) {
      const next = new Uint32Array(Math.max(this.data.length * 2, this.length + 3));
      next.set(this.data.subarray(0, this.length));
      this.data = next;
    }
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    this.data[this.length + 2] = c;
    this.length += 3;
  }

  trim(): Uint32Array {
    return this.data.subarray(0, this.length);
  }
}

const MAX_LOGS_PER_CODE = 5;

class ObjLineProcessor {
  private positions = new DynamicFloat64(4096);
  private indices = new DynamicUint32(4096);
  private groupIds = new DynamicUint32(2048);
  private groupNames: string[] = ['default'];
  private groupNameToId = new Map<string, number>([['default', 0]]);
  private currentGroupId = 0;
  private hasSeenObjectDirective = false;

  private rawTexCoordCount = 0;
  private rawNormalCount = 0;
  private rawFaceCount = 0;
  private polygonCountNgon = 0;
  private degeneratePolygonCount = 0;
  private hasVertexColors = false;

  private logs: DiagnosticLog[] = [];
  private logCounts = new Map<string, number>();
  private warnedDirectives = new Set<string>();
  private pendingLine = '';
  private pendingLineStart = 1;
  private currentLineNumber = 0;
  private startTime: number;

  constructor(private readonly scale = 1) {
    this.startTime = performance.now();
  }

  private addLog(level: DiagnosticLog['level'], code: string, message: string, line?: number): void {
    const count = (this.logCounts.get(code) ?? 0) + 1;
    this.logCounts.set(code, count);
    if (count <= MAX_LOGS_PER_CODE) {
      this.logs.push({ level, code, message, line });
    } else if (count === MAX_LOGS_PER_CODE + 1) {
      this.logs.push({
        level,
        code,
        message: `Messages supplémentaires de type « ${code} » masqués pour lisibilité.`,
      });
    }
  }

  feedLine(rawLine: string): void {
    this.currentLineNumber++;
    let line = rawLine;
    // Supprime éventuel '\r' final
    if (line.length > 0 && line.charCodeAt(line.length - 1) === 13) {
      line = line.slice(0, -1);
    }

    // Gestion des lignes continuées par '\'
    const trimmedRight = line.trimEnd();
    if (trimmedRight.endsWith('\\')) {
      if (this.pendingLine.length === 0) {
        this.pendingLineStart = this.currentLineNumber;
      }
      this.pendingLine += trimmedRight.slice(0, -1) + ' ';
      return;
    }

    let logicalLine: string;
    let lineNum: number;
    if (this.pendingLine.length > 0) {
      logicalLine = this.pendingLine + line;
      lineNum = this.pendingLineStart;
      this.pendingLine = '';
    } else {
      logicalLine = line;
      lineNum = this.currentLineNumber;
    }

    this.processLogicalLine(logicalLine, lineNum);
  }

  private processLogicalLine(raw: string, lineNum: number): void {
    // Retire commentaire '#'
    const hashIdx = raw.indexOf('#');
    const withoutComment = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
    const trimmed = withoutComment.trim();
    if (trimmed.length === 0) return;

    const parts = trimmed.split(/\s+/);
    const keyword = parts[0];

    switch (keyword) {
      case 'v': {
        if (parts.length < 4) {
          this.addLog(
            'error',
            'VERTEX_FEW_COORDS',
            `Ligne ${lineNum} : sommet invalide (moins de 3 coordonnées).`,
            lineNum,
          );
          return;
        }
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        const z = Number(parts[3]);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          this.addLog(
            'error',
            'VERTEX_INVALID_NUMBER',
            `Ligne ${lineNum} : coordonnées de sommet invalides (${parts[1]}, ${parts[2]}, ${parts[3]}).`,
            lineNum,
          );
          return;
        }
        // Support v x y z [w] et v x y z r g b (couleurs ignorées pour le B-rep SAT)
        if (parts.length >= 7) {
          this.hasVertexColors = true;
        }
        this.positions.push3(x * this.scale, y * this.scale, z * this.scale);
        return;
      }
      case 'vt': {
        this.rawTexCoordCount++;
        return;
      }
      case 'vn': {
        this.rawNormalCount++;
        return;
      }
      case 'o':
      case 'g': {
        const name = parts.slice(1).join(' ').trim() || `group_${this.groupNames.length}`;
        if (!this.hasSeenObjectDirective && this.indices.length === 0 && this.groupNames.length === 1) {
          // Remplace le groupe par défaut vide par le premier objet nommé
          this.groupNames[0] = name;
          this.groupNameToId.clear();
          this.groupNameToId.set(name, 0);
          this.currentGroupId = 0;
          this.hasSeenObjectDirective = true;
          return;
        }
        this.hasSeenObjectDirective = true;
        const existing = this.groupNameToId.get(name);
        if (existing !== undefined) {
          this.currentGroupId = existing;
        } else {
          const id = this.groupNames.length;
          this.groupNames.push(name);
          this.groupNameToId.set(name, id);
          this.currentGroupId = id;
        }
        return;
      }
      case 'f': {
        this.rawFaceCount++;
        const vertexTotal = this.positions.length / 3;
        const faceVerts: number[] = [];
        for (let i = 1; i < parts.length; i++) {
          const token = parts[i];
          const slashIdx = token.indexOf('/');
          const vStr = slashIdx >= 0 ? token.slice(0, slashIdx) : token;
          if (vStr.length === 0) {
            this.addLog(
              'error',
              'FACE_EMPTY_INDEX',
              `Ligne ${lineNum} : indice de sommet manquant dans la face.`,
              lineNum,
            );
            return;
          }
          const parsedIdx = Number(vStr);
          if (!Number.isInteger(parsedIdx) || parsedIdx === 0) {
            this.addLog(
              'error',
              'FACE_INVALID_INDEX',
              `Ligne ${lineNum} : indice de sommet invalide « ${vStr} ».`,
              lineNum,
            );
            return;
          }
          const zeroBased = parsedIdx > 0 ? parsedIdx - 1 : vertexTotal + parsedIdx;
          if (zeroBased < 0 || zeroBased >= vertexTotal) {
            this.addLog(
              'error',
              'FACE_INDEX_OUT_OF_RANGE',
              `Ligne ${lineNum} : indice ${parsedIdx} hors bornes (${vertexTotal} sommets définis).`,
              lineNum,
            );
            return;
          }
          faceVerts.push(zeroBased);
        }

        if (faceVerts.length < 3) {
          this.addLog(
            'error',
            'FACE_TOO_FEW_VERTICES',
            `Ligne ${lineNum} : face ignorée (${faceVerts.length} sommet(s), minimum 3).`,
            lineNum,
          );
          return;
        }

        if (faceVerts.length > 3) {
          this.polygonCountNgon++;
        }

        const tri = triangulatePolygon(this.positions.data, faceVerts);
        if (tri.degenerate) {
          this.degeneratePolygonCount++;
          this.addLog(
            'warning',
            'FACE_DEGENERATE',
            `Ligne ${lineNum} : polygone dégénéré ignoré.`,
            lineNum,
          );
          return;
        }

        for (let t = 0; t < tri.triangles.length; t += 3) {
          this.indices.push3(tri.triangles[t], tri.triangles[t + 1], tri.triangles[t + 2]);
          this.groupIds.push(this.currentGroupId);
        }
        return;
      }
      case 'usemtl':
      case 'mtllib':
      case 's':
      case 'l':
      case 'p': {
        if (!this.warnedDirectives.has(keyword)) {
          this.warnedDirectives.add(keyword);
          this.addLog(
            'warning',
            `IGNORED_${keyword.toUpperCase()}`,
            `Directive OBJ « ${keyword} » ignorée (ligne ${lineNum}) : non représentée en B-rep SAT facetté.`,
            lineNum,
          );
        }
        return;
      }
      default: {
        if (!this.warnedDirectives.has(`unknown:${keyword}`)) {
          this.warnedDirectives.add(`unknown:${keyword}`);
          this.addLog(
            'warning',
            'UNKNOWN_DIRECTIVE',
            `Directive OBJ non prise en charge « ${keyword} » ignorée (ligne ${lineNum}).`,
            lineNum,
          );
        }
      }
    }
  }

  finish(): ParseObjResult {
    if (this.pendingLine.length > 0) {
      this.processLogicalLine(this.pendingLine, this.pendingLineStart);
      this.pendingLine = '';
    }

    if (this.hasVertexColors) {
      this.addLog(
        'info',
        'VERTEX_COLORS_IGNORED',
        'Couleurs étendues de sommets (v x y z r g b) détectées mais non exportées dans le SAT.',
      );
    }

    const vertexCount = this.positions.length / 3;
    const triangleCount = this.indices.length / 3;

    return {
      mesh: {
        positions: this.positions.trim(),
        vertexCount,
        indices: this.indices.trim(),
        triangleCount,
        groupIds: this.groupIds.trim(),
        groupNames: this.groupNames,
        hasVertexColors: this.hasVertexColors,
      },
      stats: {
        rawVertexCount: vertexCount,
        rawTexCoordCount: this.rawTexCoordCount,
        rawNormalCount: this.rawNormalCount,
        rawFaceCount: this.rawFaceCount,
        triangulatedCount: triangleCount,
        groupCount: this.groupNames.length,
        polygonCountNgon: this.polygonCountNgon,
        degeneratePolygonCount: this.degeneratePolygonCount,
        parseTimeMs: performance.now() - this.startTime,
      },
      logs: this.logs,
    };
  }
}

/**
 * Parse un fichier OBJ à partir d'une chaîne de caractères.
 */
export function parseObjString(text: string, scale = 1): ParseObjResult {
  const processor = new ObjLineProcessor(scale);
  let start = 0;
  const len = text.length;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      processor.feedLine(text.slice(start));
      break;
    }
    processor.feedLine(text.slice(start, nl));
    start = nl + 1;
  }
  return processor.finish();
}

/**
 * Parse un fichier OBJ en streaming par chunks (adapté aux fichiers de plusieurs centaines de Mo).
 */
export async function parseObjStream(
  stream: ReadableStream<Uint8Array>,
  totalBytes: number,
  scale = 1,
  callbacks?: ParseObjCallbacks,
): Promise<ParseObjResult> {
  const processor = new ObjLineProcessor(scale);
  const decoder = new TextDecoder('utf-8');
  const reader = stream.getReader();
  let remainder = '';
  let bytesRead = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    bytesRead += value.byteLength;
    const chunkText = remainder + decoder.decode(value, { stream: true });
    let start = 0;
    while (true) {
      const nl = chunkText.indexOf('\n', start);
      if (nl === -1) {
        remainder = chunkText.slice(start);
        break;
      }
      processor.feedLine(chunkText.slice(start, nl));
      start = nl + 1;
    }

    if (callbacks?.onProgress && totalBytes > 0) {
      callbacks.onProgress(bytesRead, totalBytes);
    }
  }

  remainder += decoder.decode();
  if (remainder.length > 0) {
    processor.feedLine(remainder);
  }

  if (callbacks?.onProgress && totalBytes > 0) {
    callbacks.onProgress(totalBytes, totalBytes);
  }

  return processor.finish();
}
