/**
 * Construction de la structure half-edge / arêtes non orientées.
 * Classifie les arêtes (bord, manifold, non-manifold), extrait les boucles de bord
 * et calcule les composantes connexes.
 */

import type { TopologyReport, TriangleMesh } from './types.ts';

export interface EdgeIncident {
  triangle: number;
  /** +1 si le triangle parcourt l'arête min->max, -1 si max->min. */
  dir: number;
  /** Indice local de l'arête dans le triangle (0, 1 ou 2). */
  localEdge: number;
}

export interface MeshTopology {
  report: TopologyReport;
  /** Map clé d'arête -> liste des triangles incidents. */
  edgeMap: Map<string, EdgeIncident[]>;
  /** Voisins manifold par demi-arête [tri*3 + localEdge] -> triangle opposé (-1 si non manifold/bord). */
  oppositeTriangle: Int32Array;
  /** Composante connexe par triangle. */
  triangleComponent: Int32Array;
}

export function undirectedEdgeKey(u: number, v: number): string {
  return u < v ? `${u}:${v}` : `${v}:${u}`;
}

export function parseEdgeKey(key: string): [number, number] {
  const idx = key.indexOf(':');
  return [Number(key.slice(0, idx)), Number(key.slice(idx + 1))];
}

/**
 * Construit la topologie complète d'un maillage triangulaire indexé.
 */
export function buildTopology(mesh: TriangleMesh): MeshTopology {
  const { indices, triangleCount, positions } = mesh;
  const edgeMap = new Map<string, EdgeIncident[]>();
  const oppositeTriangle = new Int32Array(triangleCount * 3);
  oppositeTriangle.fill(-1);

  for (let t = 0; t < triangleCount; t++) {
    const o = t * 3;
    const v0 = indices[o];
    const v1 = indices[o + 1];
    const v2 = indices[o + 2];

    const pairs: [number, number, number][] = [
      [v0, v1, 0],
      [v1, v2, 1],
      [v2, v0, 2],
    ];

    for (let e = 0; e < 3; e++) {
      const u = pairs[e][0];
      const v = pairs[e][1];
      const localEdge = pairs[e][2];
      const a = u < v ? u : v;
      const b = u < v ? v : u;
      const dir = u < v ? 1 : -1;
      const key = `${a}:${b}`;
      let list = edgeMap.get(key);
      if (!list) {
        list = [{ triangle: t, dir, localEdge }];
        edgeMap.set(key, list);
      } else {
        list.push({ triangle: t, dir, localEdge });
      }
    }
  }

  let boundaryEdges = 0;
  let manifoldEdges = 0;
  let nonManifoldEdges = 0;

  const boundaryCoords: number[] = [];
  const nonManifoldCoords: number[] = [];
  // Arêtes dirigées de bord (dans le sens opposé au triangle) pour reconstruire les boucles
  const boundaryOutgoing = new Map<number, number[]>();

  // Liste d'adjacence pour les composantes connexes (toutes arêtes partagées)
  const adj: number[][] = Array.from({ length: triangleCount }, () => []);

  for (const [key, incidents] of edgeMap) {
    const count = incidents.length;
    const [a, b] = parseEdgeKey(key);

    if (count === 1) {
      boundaryEdges++;
      const oa = a * 3;
      const ob = b * 3;
      boundaryCoords.push(
        positions[oa],
        positions[oa + 1],
        positions[oa + 2],
        positions[ob],
        positions[ob + 1],
        positions[ob + 2],
      );
      const inc = incidents[0];
      // Sens du triangle le long de cette arête : si dir === 1 => a->b, donc boucle de bord u->v
      const from = inc.dir === 1 ? a : b;
      const to = inc.dir === 1 ? b : a;
      let nexts = boundaryOutgoing.get(from);
      if (!nexts) {
        nexts = [to];
        boundaryOutgoing.set(from, nexts);
      } else {
        nexts.push(to);
      }
    } else if (count === 2) {
      manifoldEdges++;
      const i0 = incidents[0];
      const i1 = incidents[1];
      oppositeTriangle[i0.triangle * 3 + i0.localEdge] = i1.triangle;
      oppositeTriangle[i1.triangle * 3 + i1.localEdge] = i0.triangle;
      adj[i0.triangle].push(i1.triangle);
      adj[i1.triangle].push(i0.triangle);
    } else {
      nonManifoldEdges++;
      const oa = a * 3;
      const ob = b * 3;
      nonManifoldCoords.push(
        positions[oa],
        positions[oa + 1],
        positions[oa + 2],
        positions[ob],
        positions[ob + 1],
        positions[ob + 2],
      );
      const base = incidents[0].triangle;
      for (let k = 1; k < count; k++) {
        const other = incidents[k].triangle;
        adj[base].push(other);
        adj[other].push(base);
      }
    }
  }

  // Extraction des boucles de bord ordonnées
  const usedDirected = new Set<string>();
  const boundaryLoops: number[][] = [];

  for (const [startVertex, nexts] of boundaryOutgoing) {
    for (let i = 0; i < nexts.length; i++) {
      const firstNext = nexts[i];
      const firstKey = `${startVertex}->${firstNext}`;
      if (usedDirected.has(firstKey)) continue;

      const loop: number[] = [startVertex];
      let curr = startVertex;
      let next = firstNext;
      usedDirected.add(firstKey);

      let safety = boundaryEdges + 2;
      while (safety-- > 0) {
        if (next === startVertex) {
          boundaryLoops.push(loop);
          break;
        }
        loop.push(next);
        const candidates = boundaryOutgoing.get(next);
        if (!candidates || candidates.length === 0) break;
        let chosen = -1;
        for (let c = 0; c < candidates.length; c++) {
          const candKey = `${next}->${candidates[c]}`;
          if (!usedDirected.has(candKey)) {
            chosen = candidates[c];
            usedDirected.add(candKey);
            break;
          }
        }
        if (chosen === -1) break;
        curr = next;
        next = chosen;
        void curr;
      }
    }
  }

  // Composantes connexes via BFS
  const triangleComponent = new Int32Array(triangleCount);
  triangleComponent.fill(-1);
  const components: number[][] = [];
  const queue: number[] = [];

  for (let start = 0; start < triangleCount; start++) {
    if (triangleComponent[start] !== -1) continue;
    const compId = components.length;
    const comp: number[] = [];
    queue.length = 0;
    queue.push(start);
    triangleComponent[start] = compId;
    let head = 0;

    while (head < queue.length) {
      const t = queue[head++];
      comp.push(t);
      const neighbors = adj[t];
      for (let k = 0; k < neighbors.length; k++) {
        const nb = neighbors[k];
        if (triangleComponent[nb] === -1) {
          triangleComponent[nb] = compId;
          queue.push(nb);
        }
      }
    }

    components.push(comp);
  }

  return {
    report: {
      totalEdges: edgeMap.size,
      boundaryEdges,
      manifoldEdges,
      nonManifoldEdges,
      boundaryLoopCount: boundaryLoops.length,
      boundaryLoops,
      components,
      boundarySegments: new Float32Array(boundaryCoords),
      nonManifoldSegments: new Float32Array(nonManifoldCoords),
    },
    edgeMap,
    oppositeTriangle,
    triangleComponent,
  };
}
