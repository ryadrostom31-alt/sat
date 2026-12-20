/**
 * Conversion d'une cage quadrangulaire fermée manifold en patchs Bézier bicubiques
 * étanches (Approximate Catmull–Clark / ACC, Loop & Schaefer 2008).
 *
 * Garanties :
 * - Coins `P[0][0]` = position limite exacte de Catmull–Clark (identique sur tous les patchs incidents).
 * - Poignées d'arête `E(a -> b)` = position limite + tangente propre exacte (vecteur propre
 *   de subdivision Catmull–Clark à `k = 1`). Tous les bords issus d'un sommet extraordinaire
 *   (`n ≠ 4`) sont exactement coplanaires (G1 au sommet), et chaque arête partagée a un
 *   **écart G0 exactement égal à 0**.
 * - Sur tout sommet régulier de valence 4, le pochoir se réduit **exactement** à la
 *   conversion B-spline bicubique uniforme → Bézier (`C2`, pli = `0°`).
 * - Aucune dépendance React / DOM / Node.
 */

import type { Vec3 } from '../mesh/types.ts';
import type { QuadPatchInput } from './brepBuilder.ts';
import { enforceG1AcrossPatches } from './g1Solver.ts';
import { computeCatmullClarkLimitPositions, type QuadCage } from './quadCage.ts';
import type { BicubicBezierPatch } from './types.ts';

interface VertexHalfEdge {
  to: number;
  /** Sommet opposé diagonalement dans le quad à gauche de v -> to. */
  opp: number;
  /** Sommet voisin gauche de `v` dans ce même quad. */
  prev: number;
  /** Centroïde du quad à gauche de v -> to. */
  centroid: Vec3;
}

function directedKey(a: number, b: number): string {
  return `${a}->${b}`;
}

/**
 * Calcule le facteur `r_n` et le facteur d'échelle `scale_n` du vecteur propre tangent
 * Catmull–Clark (mode Fourier `k = 1`) pour une valence `n >= 3`.
 *
 * Pour `n = 4`, `r_4 = 2√2` et `scale_4 = 1/18`, ce qui reproduit **à l'identique**
 * la différence `P01 - P00` de la B-spline bicubique uniforme.
 */
function eigenTangentConstants(n: number): { r: number; scale: number } {
  const c = Math.cos(Math.PI / n);
  const c2 = Math.cos((2 * Math.PI) / n);
  const lam = (c2 + 5 + Math.sqrt((c2 + 9) * (c2 + 1))) / 16;
  const r = (lam - 0.25) / ((c / 2) * 0.25);

  // Normalisation analytique sur le polygone régulier unitaire pour un rayon d'arête = 1/3
  let rawNorm = 0;
  for (let j = 0; j < n; j++) {
    const th = (2 * Math.PI * j) / n;
    const thN = (2 * Math.PI * (j + 1)) / n;
    const wx = Math.cos(th);
    const qx = wx + Math.cos(thN);
    const cx = (wx + Math.cos(thN) + qx) / 4;
    rawNorm += Math.cos(th) * wx + r * Math.cos(th + Math.PI / n) * cx;
  }
  return { r, scale: rawNorm > 1e-12 ? 1 / (3 * rawNorm) : 0 };
}

/**
 * Reconstruit l'anneau ordonné CCW autour de chaque sommet d'une cage quad fermée manifold.
 */
function buildOrderedRings(cage: QuadCage): Map<number, VertexHalfEdge[]> {
  const nV = cage.positions.length;
  const outgoingByVert: Array<Map<number, VertexHalfEdge>> = Array.from(
    { length: nV },
    () => new Map<number, VertexHalfEdge>(),
  );
  // Pour tourner CCW autour de `a` : du quad à gauche de `a -> b`, on passe à l'arête `a -> prev`
  // (car dans un quad CCW [a, b, opp, prev], le quad suivant partageant l'arête (prev, a) est
  // celui qui contient l'arête orientée `a -> prev` !).
  for (const q of cage.quads) {
    const [v0, v1, v2, v3] = q;
    const p0 = cage.positions[v0];
    const p1 = cage.positions[v1];
    const p2 = cage.positions[v2];
    const p3 = cage.positions[v3];
    const centroid: Vec3 = {
      x: 0.25 * (p0.x + p1.x + p2.x + p3.x),
      y: 0.25 * (p0.y + p1.y + p2.y + p3.y),
      z: 0.25 * (p0.z + p1.z + p2.z + p3.z),
    };
    for (let k = 0; k < 4; k++) {
      const a = q[k];
      const b = q[(k + 1) % 4];
      const opp = q[(k + 2) % 4];
      const prev = q[(k + 3) % 4];
      if (outgoingByVert[a].has(b)) {
        throw new Error(`Arête orientée dupliquée (${a} -> ${b}) : cage non orientée ou non-manifold.`);
      }
      outgoingByVert[a].set(b, { to: b, opp, prev, centroid });
    }
  }

  const rings = new Map<number, VertexHalfEdge[]>();
  for (let v = 0; v < nV; v++) {
    const out = outgoingByVert[v];
    if (out.size === 0) continue;
    const first = out.values().next().value!;
    const ring: VertexHalfEdge[] = [];
    let cur: VertexHalfEdge | undefined = first;
    for (let step = 0; step < out.size; step++) {
      if (!cur) {
        throw new Error(`Anneau ouvert autour du sommet ${v} : la cage doit être fermée.`);
      }
      ring.push(cur);
      cur = out.get(cur.prev);
    }
    if (ring.length !== out.size) {
      throw new Error(`Sommet non-manifold détecté (pinch vertex #${v}).`);
    }
    rings.set(v, ring);
  }
  return rings;
}

/**
 * Calcule un point de contrôle intérieur `P_inner` associé au coin `v0` du quad
 * `[v0, v1, v2, v3]` avec valence `n0`.
 * Pour `n0 = 4`, se réduit exactement à `(4 v0 + 2 v1 + 2 v3 + v2) / 9` (B-spline bicubique uniforme).
 */
function computeInteriorPoint(
  positions: readonly Vec3[],
  valence0: number,
  v0: number,
  v1: number,
  v2: number,
  v3: number,
): Vec3 {
  const p0 = positions[v0];
  const p1 = positions[v1];
  const p2 = positions[v2];
  const p3 = positions[v3];
  const denom = valence0 + 5;
  return {
    x: (valence0 * p0.x + 2 * p1.x + p2.x + 2 * p3.x) / denom,
    y: (valence0 * p0.y + 2 * p1.y + p2.y + 2 * p3.y) / denom,
    z: (valence0 * p0.z + 2 * p1.z + p2.z + 2 * p3.z) / denom,
  };
}

/**
 * Construit tous les patchs Bézier bicubiques ACC à partir d'une cage quadrangulaire
 * fermée orientée, ainsi que la table des positions exactes des sommets limites.
 */
export function buildAccPatchesFromQuadCage(cage: QuadCage): {
  patches: QuadPatchInput[];
  limitVertices: Map<number, Vec3>;
  regularVertexCount: number;
  extraordinaryVertexCount: number;
  rejectedControlPoints: number;
} {
  const rings = buildOrderedRings(cage);
  const limitArray = computeCatmullClarkLimitPositions(cage);
  const limitVertices = new Map<number, Vec3>();
  const constCache = new Map<number, { r: number; scale: number }>();
  const getConst = (n: number) => {
    let c = constCache.get(n);
    if (!c) {
      c = eigenTangentConstants(n);
      constCache.set(n, c);
    }
    return c;
  };

  let regularVertexCount = 0;
  let extraordinaryVertexCount = 0;
  let rejectedControlPoints = 0;
  const valence = new Int32Array(cage.positions.length);

  // Calcul des poignées d'arête `E(a -> b)` en utilisant la tangente propre exacte de Catmull–Clark
  const edgeHandles = new Map<string, Vec3>();

  for (const [v, ring] of rings.entries()) {
    const n = ring.length;
    valence[v] = n;
    limitVertices.set(v, limitArray[v]);
    if (n === 4) regularVertexCount++;
    else extraordinaryVertexCount++;

    const { r, scale } = getConst(n);
    const Lv = limitArray[v];

    // Attention : `ring` est ordonné selon `cur.prev` (sens horaire ou CCW autour de `v`).
    for (let k = 0; k < n; k++) {
      const nbId = ring[k].to;
      let tx = 0;
      let ty = 0;
      let tz = 0;
      for (let j = 0; j < n; j++) {
        const wPos = cage.positions[ring[j].to];
        const cw = Math.cos((2 * Math.PI * (j - k)) / n);
        const cc = r * Math.cos((2 * Math.PI * (j - k) + Math.PI) / n);
        const cPos = ring[j].centroid;
        tx += cw * wPos.x + cc * cPos.x;
        ty += cw * wPos.y + cc * cPos.y;
        tz += cw * wPos.z + cc * cPos.z;
      }

      let hx = scale * tx;
      let hy = scale * ty;
      let hz = scale * tz;

      // Garde-fou : sur une aile fine / quad très étiré, limite l'amplitude de la poignée
      // pour empêcher toute courbe rectiligne de dépasser largement l'arête limite.
      const Lnb = limitArray[nbId];
      const edgeLen = Math.hypot(Lnb.x - Lv.x, Lnb.y - Lv.y, Lnb.z - Lv.z);
      const handleLen = Math.hypot(hx, hy, hz);
      const maxHandleLen = Math.max(0.75 * edgeLen, 1e-6);

      if (!Number.isFinite(hx) || !Number.isFinite(hy) || !Number.isFinite(hz)) {
        rejectedControlPoints++;
        hx = (Lnb.x - Lv.x) / 3;
        hy = (Lnb.y - Lv.y) / 3;
        hz = (Lnb.z - Lv.z) / 3;
      } else if (handleLen > maxHandleLen && handleLen > 1e-12) {
        rejectedControlPoints++;
        const sClamp = maxHandleLen / handleLen;
        hx *= sClamp;
        hy *= sClamp;
        hz *= sClamp;
      }

      edgeHandles.set(directedKey(v, nbId), {
        x: Lv.x + hx,
        y: Lv.y + hy,
        z: Lv.z + hz,
      });
    }
  }

  const getHandle = (a: number, b: number): Vec3 => {
    const h = edgeHandles.get(directedKey(a, b));
    if (!h) {
      throw new Error(`Poignée d'arête manquante (${a} -> ${b}) : cage ouverte ou invalide.`);
    }
    return h;
  };

  const patches: QuadPatchInput[] = [];
  for (const q of cage.quads) {
    const [v0, v1, v2, v3] = q;

    const p00 = limitArray[v0];
    const p03 = limitArray[v1];
    const p33 = limitArray[v2];
    const p30 = limitArray[v3];

    const p01 = getHandle(v0, v1);
    const p02 = getHandle(v1, v0);
    const p13 = getHandle(v1, v2);
    const p23 = getHandle(v2, v1);
    const p32 = getHandle(v2, v3);
    const p31 = getHandle(v3, v2);
    const p20 = getHandle(v3, v0);
    const p10 = getHandle(v0, v3);

    const p11 = computeInteriorPoint(cage.positions, valence[v0], v0, v1, v2, v3);
    const p12 = computeInteriorPoint(cage.positions, valence[v1], v1, v2, v3, v0);
    const p22 = computeInteriorPoint(cage.positions, valence[v2], v2, v3, v0, v1);
    const p21 = computeInteriorPoint(cage.positions, valence[v3], v3, v0, v1, v2);

    const patch: BicubicBezierPatch = {
      controlPoints: [
        [p00, p01, p02, p03],
        [p10, p11, p12, p13],
        [p20, p21, p22, p23],
        [p30, p31, p32, p33],
      ],
    };

    patches.push({ vertexIds: q, patch });
  }

  // Solveur G1 exact (12×12 par patch) sur les 4 points de contrôle intérieurs uniquement :
  // l'écart G0 reste strictement égal à 0 et les zones régulières C2 ne sont pas modifiées.
  rejectedControlPoints += enforceG1AcrossPatches(patches);

  return {
    patches,
    limitVertices,
    regularVertexCount,
    extraordinaryVertexCount,
    rejectedControlPoints,
  };
}

/**
 * Construit une cage quad pure (100 % valence 4) pour un tore fermé manifold.
 */
export function buildRegularTorusQuadCage(
  majorRadius: number,
  minorRadius: number,
  uSegs = 8,
  vSegs = 6,
): QuadCage {
  const positions: Vec3[] = [];
  for (let j = 0; j < vSegs; j++) {
    const v = (j / vSegs) * Math.PI * 2;
    const cosV = Math.cos(v);
    const sinV = Math.sin(v);
    for (let i = 0; i < uSegs; i++) {
      const u = (i / uSegs) * Math.PI * 2;
      const r = majorRadius + minorRadius * cosV;
      positions.push({
        x: r * Math.cos(u),
        y: r * Math.sin(u),
        z: minorRadius * sinV,
      });
    }
  }

  const at = (i: number, j: number): number => ((j % vSegs) * uSegs) + (i % uSegs);
  const quads: Array<readonly [number, number, number, number]> = [];
  for (let j = 0; j < vSegs; j++) {
    for (let i = 0; i < uSegs; i++) {
      quads.push([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]);
    }
  }
  return { positions, quads };
}
