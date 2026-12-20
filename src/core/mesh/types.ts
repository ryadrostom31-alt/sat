/**
 * Structures de données fondamentales pour le pipeline de maillage et de conversion SAT.
 * Indépendant de React et du DOM.
 */

export type LogLevel = 'info' | 'warning' | 'error';

export interface DiagnosticLog {
  level: LogLevel;
  code: string;
  message: string;
  line?: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  diagonal: number;
}

export type SatUnit = 'mm' | 'cm' | 'm' | 'in';

export type AcisVersion = '700' | '400';

export type LineEnding = '\n' | '\r\n';

export type ConversionMode = 'faceted' | 'nurbs';

export interface ConversionOptions {
  /** Mode de reconstruction : B-rep facetté (défaut) ou lisse bicubique (NURBS). */
  mode: ConversionMode;
  /** Unité de sortie écrite dans l'en-tête ACIS (facteur en mm). */
  unit: SatUnit;
  /** Facteur d'échelle uniforme appliqué aux coordonnées OBJ avant export. */
  scale: number;
  /** Tolérance de soudure relative à la diagonale de la bounding box (défaut 1e-6). */
  weldToleranceRelative: number;
  /** Active la fusion des triangles coplanaires adjacents en faces polygonales. */
  mergeCoplanar: boolean;
  /** Tolérance angulaire (en radians) pour la fusion coplanaire (défaut 1e-6). */
  coplanarAngleToleranceRad: number;
  /** Un body SAT par objet/groupe OBJ (true) ou un seul body regroupant tout (false). */
  separateBodiesPerObject: boolean;
  /** Combler automatiquement les trous simples par triangulation en éventail. */
  repairHoles: boolean;
  /** Version ACIS ciblée pour l'en-tête et l'encodage des chaînes. */
  acisVersion: AcisVersion;
  /** Fin de ligne pour le fichier ASCII généré. */
  lineEnding: LineEnding;
  /** Préfixer chaque enregistrement SAT par son index (-0, -1, ...). */
  includeRecordIndices: boolean;
  /** Seuil d'avertissement pour les très grands maillages (nb triangles). */
  maxTrianglesWarning: number;
  /** Mode NURBS : nombre cible de patchs bicubiques quadrangulaires (défaut 60). */
  nurbsTargetPatches: number;
  /** Mode NURBS : ajuster la cage quad sur le maillage d'origine par PCG creux. */
  nurbsFitCage: boolean;
  /** Mode NURBS : nombre d'itérations externes d'ajustement. */
  nurbsFittingIterations: number;
  /** Mode NURBS : poids de régularisation Laplacienne λ. */
  nurbsFairnessWeight: number;
  /** Mode NURBS : préserver le volume signé du maillage d'origine. */
  nurbsPreserveVolume: boolean;
  /** Mode NURBS : seuil d'écart maximal toléré (% de la diagonale bbox, défaut 3 %). */
  nurbsMaxDeviationPct: number;
}

export const DEFAULT_CONVERSION_OPTIONS: ConversionOptions = {
  mode: 'faceted',
  unit: 'mm',
  scale: 1,
  weldToleranceRelative: 1e-6,
  mergeCoplanar: true,
  coplanarAngleToleranceRad: 1e-6,
  separateBodiesPerObject: true,
  repairHoles: false,
  acisVersion: '700',
  lineEnding: '\n',
  includeRecordIndices: false,
  maxTrianglesWarning: 2_000_000,
  nurbsTargetPatches: 60,
  nurbsFitCage: true,
  nurbsFittingIterations: 15,
  nurbsFairnessWeight: 0.08,
  nurbsPreserveVolume: true,
  nurbsMaxDeviationPct: 3.0,
};

/**
 * Facteur de conversion unité -> millimètres attendu par l'en-tête ACIS.
 */
export const UNIT_TO_MM: Record<SatUnit, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
};

/**
 * Maillage triangulaire indexé en double précision (Float64).
 */
export interface TriangleMesh {
  /** Coordonnées [x0, y0, z0, x1, y1, z1, ...] */
  positions: Float64Array;
  /** Nombre réel de sommets utilisés (positions.length >= vertexCount * 3). */
  vertexCount: number;
  /** Indices de triangles [a0, b0, c0, a1, b1, c1, ...] */
  indices: Uint32Array;
  /** Nombre réel de triangles utilisés (indices.length >= triangleCount * 3). */
  triangleCount: number;
  /** Index de l'objet/groupe d'origine pour chaque triangle. */
  groupIds: Uint32Array;
  /** Noms des objets/groupes rencontrés (indexés par groupIds). */
  groupNames: string[];
  /** Couleurs de sommets optionnelles (si étendues v x y z r g b). */
  hasVertexColors: boolean;
}

/**
 * Informations brutes renvoyées par le parser OBJ avant nettoyage.
 */
export interface ParsedObjStats {
  rawVertexCount: number;
  rawTexCoordCount: number;
  rawNormalCount: number;
  rawFaceCount: number;
  triangulatedCount: number;
  groupCount: number;
  polygonCountNgon: number;
  degeneratePolygonCount: number;
  parseTimeMs: number;
}

/**
 * Arête non orientée classifiée dans la structure topologique.
 */
export interface UndirectedEdgeRecord {
  /** Sommet minimum (a < b). */
  a: number;
  /** Sommet maximum. */
  b: number;
  /** Nombre de triangles incidents. */
  faceCount: number;
  /** Indice du premier demi-arête orientée dans halfEdges. */
  firstTriangle: number;
  /** Orientation dans le premier triangle (1 si a->b, -1 si b->a). */
  firstDir: number;
}

export interface TopologyReport {
  totalEdges: number;
  boundaryEdges: number;
  manifoldEdges: number;
  nonManifoldEdges: number;
  boundaryLoopCount: number;
  /** Boucles de bord ordonnées (chaque boucle est une liste d'indices de sommets). */
  boundaryLoops: number[][];
  /** Composantes connexes (liste des indices de triangles). */
  components: number[][];
  /** Segments [x0,y0,z0,x1,y1,z1,...] pour les arêtes de bord (affichage rouge). */
  boundarySegments: Float32Array;
  /** Segments [x0,y0,z0,x1,y1,z1,...] pour les arêtes non-manifold (affichage orange). */
  nonManifoldSegments: Float32Array;
}

/**
 * Face planaire issue soit d'un triangle unique soit d'une fusion coplanaire.
 */
export interface PlanarFace {
  /** Index de l'objet/groupe d'origine. */
  groupId: number;
  /** Index de la composante connexe / shell. */
  componentId: number;
  /** Point racine sur le plan. */
  origin: Vec3;
  /** Normale unitaire sortante. */
  normal: Vec3;
  /** Direction U unitaire orthogonale à normal. */
  uDir: Vec3;
  /** Boucles ordonnées d'indices de sommets (boucle 0 = externe, 1..n = trous éventuels). */
  loops: number[][];
  /** Aire totale de la face. */
  area: number;
  /** Indices des triangles sources ayant formé cette face. */
  sourceTriangles: number[];
}

export interface NurbsHighDeviationZoneSummary {
  center: Vec3;
  maxDeviation: number;
  sampleCount: number;
}

export interface NurbsLongestEdgeSummary {
  length: number;
  ratioToMedian: number;
  start: Vec3;
  end: Vec3;
}

export interface NurbsDiagnosticsSummary {
  patchCount: number;
  decimatedTriangles: number;
  regularVertexCount: number;
  extraordinaryVertexCount: number;
  tangentEdges: number;
  totalEdges: number;
  maxEdgeAngleDeg: number;
  maxEdgeGap: number;
  sampleCount: number;
  maxDeviation: number;
  meanDeviation: number;
  rmsDeviation: number;
  p95Deviation: number;
  meshVolume: number;
  nurbsVolume: number;
  relativeVolumeErrorPct: number;
  boundingDiagonal: number;
  rejectedControlPoints: number;
  rejectedQemCollapses: number;
  thinFeatureDetected: boolean;
  outsideToleranceCount: number;
  outsideTolerancePct: number;
  flippedNormalCount: number;
  flippedNormalPct: number;
  insideSurfaceCount: number;
  insideSurfacePct: number;
  outOfBoundsControlPoints: number;
  nonFiniteControlPoints: number;
  highDeviationZones: NurbsHighDeviationZoneSummary[];
  longestEdges: NurbsLongestEdgeSummary[];
  warnings: string[];
  fitIterationsRun?: number;
  fitStoppedEarly?: boolean;
  fitRejectedIterations?: number;
  refused: boolean;
  refusalReason?: string;
}

export interface MeshDiagnostics {
  mode?: ConversionMode;
  verticesBeforeWeld: number;
  verticesAfterWeld: number;
  trianglesBeforeClean: number;
  trianglesAfterClean: number;
  removedDegenerateTriangles: number;
  removedDuplicateTriangles: number;
  filledHoleTriangles: number;
  flippedComponents: number;
  totalEdges: number;
  boundaryEdges: number;
  manifoldEdges: number;
  nonManifoldEdges: number;
  boundaryLoopCount: number;
  componentCount: number;
  watertight: boolean;
  isManifold: boolean;
  bodyType: 'solid' | 'sheet' | 'mixed';
  signedVolume: number;
  surfaceArea: number;
  boundingBox: BoundingBox;
  eulerCharacteristic: number;
  satFaceCount: number;
  satEdgeCount: number;
  satVertexCount: number;
  satCoedgeCount: number;
  satBodyCount: number;
  satLumpCount: number;
  satShellCount: number;
  satEntityCount: number;
  satByteSize: number;
  nurbs?: NurbsDiagnosticsSummary;
  timings: {
    parseMs: number;
    cleanMs: number;
    topologyMs: number;
    coplanarMs: number;
    satBuildMs: number;
    satWriteMs: number;
    totalMs: number;
  };
}

export type ConversionStage =
  | 'parsing'
  | 'welding'
  | 'topology'
  | 'orientation'
  | 'coplanar'
  | 'nurbs_cage'
  | 'nurbs_fit'
  | 'nurbs_patches'
  | 'building_sat'
  | 'writing_sat'
  | 'done';

export interface ConversionProgress {
  stage: ConversionStage;
  percent: number;
  message: string;
}

/**
 * Géométrie tessellée des patchs bicubiques pour l'aperçu 3D (coutures + heatmap d'écarts).
 */
export interface NurbsPreviewData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  seamSegments: Float32Array;
  deviations: Float32Array;
  maxDeviation: number;
  patchCount: number;
  /** Si true, la visionneuse active automatiquement la carte thermique des écarts. */
  autoHeatmap?: boolean;
}

/**
 * Géométrie allégée pour l'aperçu Three.js (Float32Array transférables).
 */
export interface PreviewGeometryData {
  positions: Float32Array;
  indices: Uint32Array;
  normals: Float32Array;
  boundarySegments: Float32Array;
  nonManifoldSegments: Float32Array;
  boundingBox: BoundingBox;
  /** Indique si l'aperçu a été décimé pour préserver la fluidité. */
  decimated: boolean;
  originalTriangleCount: number;
  /** Données de prévisualisation lisse (présentes uniquement en mode NURBS). */
  nurbs?: NurbsPreviewData;
}

export interface ConversionResult {
  /** Texte SAT ASCII complet (ou chunks joints). */
  satChunks: string[];
  /** Extrait lisible des premières lignes du SAT pour inspection rapide. */
  satPreview: string;
  /** Diagnostics complets du maillage et du SAT produit. */
  diagnostics: MeshDiagnostics;
  /** Statistiques brutes de parsing. */
  parseStats: ParsedObjStats;
  /** Journal d'informations, avertissements et erreurs. */
  logs: DiagnosticLog[];
  /** Données de prévisualisation 3D. */
  preview: PreviewGeometryData;
  /** Indique que l'export SAT a été explicitement refusé par le contrôle qualité. */
  refused?: boolean;
  /** Raison explicite du refus le cas échéant. */
  refusalReason?: string;
}

export function createBoundingBox(): BoundingBox {
  return {
    minX: Infinity,
    minY: Infinity,
    minZ: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
    maxZ: -Infinity,
    sizeX: 0,
    sizeY: 0,
    sizeZ: 0,
    diagonal: 0,
  };
}

export function computeBoundingBox(positions: Float64Array, vertexCount: number): BoundingBox {
  if (vertexCount === 0) {
    return {
      minX: 0,
      minY: 0,
      minZ: 0,
      maxX: 0,
      maxY: 0,
      maxZ: 0,
      sizeX: 0,
      sizeY: 0,
      sizeZ: 0,
      diagonal: 0,
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const x = positions[o];
    const y = positions[o + 1];
    const z = positions[o + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const sizeX = maxX - minX;
  const sizeY = maxY - minY;
  const sizeZ = maxZ - minZ;
  return {
    minX,
    minY,
    minZ,
    maxX,
    maxY,
    maxZ,
    sizeX,
    sizeY,
    sizeZ,
    diagonal: Math.sqrt(sizeX * sizeX + sizeY * sizeY + sizeZ * sizeZ),
  };
}

/**
 * Calcule le produit scalaire / vectoriel utilitaires en Float64.
 */
export function normalizeVec3(x: number, y: number, z: number): Vec3 | null {
  const len = Math.sqrt(x * x + y * y + z * z);
  if (!Number.isFinite(len) || len <= 1e-18) {
    return null;
  }
  return { x: x / len, y: y / len, z: z / len };
}

/**
 * Construit un vecteur U unitaire orthogonal à la normale unitaire donnée.
 */
export function computeOrthonormalU(normal: Vec3): Vec3 {
  // Choisit l'axe le moins aligné avec normal pour garantir une orthogonalisation stable.
  const ax = Math.abs(normal.x);
  const ay = Math.abs(normal.y);
  const az = Math.abs(normal.z);
  let rx = 0;
  let ry = 0;
  let rz = 0;
  if (ax <= ay && ax <= az) {
    rx = 1;
  } else if (ay <= az) {
    ry = 1;
  } else {
    rz = 1;
  }
  // u = ref × normal
  const ux = ry * normal.z - rz * normal.y;
  const uy = rz * normal.x - rx * normal.z;
  const uz = rx * normal.y - ry * normal.x;
  const normalized = normalizeVec3(ux, uy, uz);
  if (normalized) return normalized;
  return { x: 1, y: 0, z: 0 };
}
