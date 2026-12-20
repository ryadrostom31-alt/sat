/**
 * Triangulation robuste de polygones 3D (triangles, quads convexes à diagonale la plus courte,
 * n-gones concaves par ear clipping avec projection sur le plan dominant via normale de Newell).
 */

export interface TriangulationResult {
  /** Paires de triangles ajoutées à plat : [a0, b0, c0, a1, b1, c1, ...] */
  triangles: number[];
  /** Vrai si le polygone était dégénéré (aire nulle ou moins de 3 sommets valides). */
  degenerate: boolean;
}

/**
 * Calcule la normale non normalisée de Newell pour un polygone 3D.
 */
export function computeNewellNormal(
  positions: Float64Array,
  polygon: readonly number[],
): [number, number, number] {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const o1 = polygon[i] * 3;
    const o2 = polygon[(i + 1) % n] * 3;
    const x1 = positions[o1];
    const y1 = positions[o1 + 1];
    const z1 = positions[o1 + 2];
    const x2 = positions[o2];
    const y2 = positions[o2 + 1];
    const z2 = positions[o2 + 2];
    nx += (y1 - y2) * (z1 + z2);
    ny += (z1 - z2) * (x1 + x2);
    nz += (x1 - x2) * (y1 + y2);
  }
  return [nx, ny, nz];
}

function distSq3(positions: Float64Array, a: number, b: number): number {
  const oa = a * 3;
  const ob = b * 3;
  const dx = positions[oa] - positions[ob];
  const dy = positions[oa + 1] - positions[ob + 1];
  const dz = positions[oa + 2] - positions[ob + 2];
  return dx * dx + dy * dy + dz * dz;
}

function cross2D(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function pointInTriangle2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const c1 = cross2D(ax, ay, bx, by, px, py);
  const c2 = cross2D(bx, by, cx, cy, px, py);
  const c3 = cross2D(cx, cy, ax, ay, px, py);
  // Tolérance légère pour éviter d'échouer sur des points colinéaires
  const eps = -1e-12;
  return c1 >= eps && c2 >= eps && c3 >= eps;
}

/**
 * Triangule un polygone fermé donné par une liste ordonnée d'indices de sommets.
 */
export function triangulatePolygon(
  positions: Float64Array,
  polygon: readonly number[],
): TriangulationResult {
  const n = polygon.length;
  if (n < 3) {
    return { triangles: [], degenerate: true };
  }

  // Chemin rapide : triangle
  if (n === 3) {
    const a = polygon[0];
    const b = polygon[1];
    const c = polygon[2];
    if (a === b || b === c || c === a) {
      return { triangles: [], degenerate: true };
    }
    return { triangles: [a, b, c], degenerate: false };
  }

  // Calcul de la normale de Newell pour projection 2D
  const [nx, ny, nz] = computeNewellNormal(positions, polygon);
  const normLenSq = nx * nx + ny * ny + nz * nz;
  if (normLenSq <= 1e-28) {
    return { triangles: [], degenerate: true };
  }

  // Projection sur le plan dominant (abandonne l'axe où |n| est maximal)
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  let uAxis = 0;
  let vAxis = 1;
  let flipSign = 1;
  if (ax >= ay && ax >= az) {
    uAxis = 1; // y
    vAxis = 2; // z
    flipSign = nx >= 0 ? 1 : -1;
  } else if (ay >= ax && ay >= az) {
    uAxis = 2; // z
    vAxis = 0; // x
    flipSign = ny >= 0 ? 1 : -1;
  } else {
    uAxis = 0; // x
    vAxis = 1; // y
    flipSign = nz >= 0 ? 1 : -1;
  }

  // Coordonnées 2D orientées positivement (CCW)
  const ptsU = new Float64Array(n);
  const ptsV = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const o = polygon[i] * 3;
    ptsU[i] = positions[o + uAxis];
    ptsV[i] = positions[o + vAxis] * flipSign;
  }

  // Aire signée 2D pour s'assurer de l'orientation CCW dans le plan projeté
  let signedArea2 = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    signedArea2 += ptsU[i] * ptsV[j] - ptsU[j] * ptsV[i];
  }

  // Garde l'orientation originale pour les triangles émis
  const ccwSign = signedArea2 >= 0 ? 1 : -1;

  // Chemin rapide pour un quad convexe : choix de la diagonale la plus courte
  if (n === 4) {
    const c0 = cross2D(ptsU[0], ptsV[0], ptsU[1], ptsV[1], ptsU[2], ptsV[2]) * ccwSign;
    const c1 = cross2D(ptsU[1], ptsV[1], ptsU[2], ptsV[2], ptsU[3], ptsV[3]) * ccwSign;
    const c2 = cross2D(ptsU[2], ptsV[2], ptsU[3], ptsV[3], ptsU[0], ptsV[0]) * ccwSign;
    const c3 = cross2D(ptsU[3], ptsV[3], ptsU[0], ptsV[0], ptsU[1], ptsV[1]) * ccwSign;
    if (c0 > 0 && c1 > 0 && c2 > 0 && c3 > 0) {
      const a = polygon[0];
      const b = polygon[1];
      const c = polygon[2];
      const d = polygon[3];
      const d02 = distSq3(positions, a, c);
      const d13 = distSq3(positions, b, d);
      if (d02 <= d13) {
        return { triangles: [a, b, c, a, c, d], degenerate: false };
      }
      return { triangles: [a, b, d, b, c, d], degenerate: false };
    }
  }

  // Ear clipping robuste pour n-gones concaves / quads concaves
  const active: number[] = [];
  for (let i = 0; i < n; i++) {
    active.push(i);
  }

  const triangles: number[] = [];
  let guard = n * n + 10;
  let i = 0;

  while (active.length > 3 && guard > 0) {
    guard--;
    const len = active.length;
    const prevIdx = active[(i + len - 1) % len];
    const currIdx = active[i % len];
    const nextIdx = active[(i + 1) % len];

    const ax2 = ptsU[prevIdx];
    const ay2 = ptsV[prevIdx];
    const bx2 = ptsU[currIdx];
    const by2 = ptsV[currIdx];
    const cx2 = ptsU[nextIdx];
    const cy2 = ptsV[nextIdx];

    const turn = cross2D(ax2, ay2, bx2, by2, cx2, cy2) * ccwSign;
    if (turn > 1e-14) {
      // Vérifie qu'aucun autre sommet actif ne se trouve à l'intérieur du triangle
      let isEar = true;
      for (let k = 0; k < len; k++) {
        const testIdx = active[k];
        if (testIdx === prevIdx || testIdx === currIdx || testIdx === nextIdx) continue;
        const px = ptsU[testIdx];
        const py = ptsV[testIdx];
        const inside =
          ccwSign > 0
            ? pointInTriangle2D(px, py, ax2, ay2, bx2, by2, cx2, cy2)
            : pointInTriangle2D(px, py, cx2, cy2, bx2, by2, ax2, ay2);
        if (inside) {
          isEar = false;
          break;
        }
      }
      if (isEar) {
        triangles.push(polygon[prevIdx], polygon[currIdx], polygon[nextIdx]);
        active.splice(i % len, 1);
        i = i % active.length;
        continue;
      }
    }
    i = (i + 1) % len;
  }

  if (active.length === 3) {
    triangles.push(polygon[active[0]], polygon[active[1]], polygon[active[2]]);
  } else if (triangles.length === 0) {
    // Repli sécurisé en éventail si le polygone présente une micro-auto-intersection
    for (let k = 1; k < n - 1; k++) {
      triangles.push(polygon[0], polygon[k], polygon[k + 1]);
    }
  }

  return { triangles, degenerate: triangles.length === 0 };
}
