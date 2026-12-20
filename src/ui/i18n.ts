/**
 * Dictionnaire d'internationalisation FR (défaut) / EN.
 */

export type Locale = 'fr' | 'en';

export interface Translations {
  brand: string;
  navWorkspace: string;
  navDiagnostics: string;
  navSpec: string;
  downloadSat: string;
  downloadZip: string;
  addFiles: string;
  dropTitle: string;
  dropSubtitle: string;
  dropHint: string;
  sampleTitle: string;
  queueTitle: string;
  emptyQueue: string;
  cancel: string;
  remove: string;
  reconvertAll: string;
  statusPending: string;
  statusParsing: string;
  statusConverting: string;
  statusOk: string;
  statusError: string;
  statusCancelled: string;
  tabDiagnostics: string;
  tabOptions: string;
  tabLog: string;
  tabPreviewSat: string;
  optUnit: string;
  optScale: string;
  optWeldTol: string;
  optMergeCoplanar: string;
  optCoplanarAngle: string;
  optSeparateBodies: string;
  optSeparateDesc: string;
  optRepairHoles: string;
  optRepairDesc: string;
  optAcisVersion: string;
  optLineEnding: string;
  optRecordIndices: string;
  optApplyHint: string;
  viewShaded: string;
  viewWireframe: string;
  viewEdges: string;
  viewBoundary: string;
  viewNonManifold: string;
  viewBbox: string;
  viewGrid: string;
  viewAxes: string;
  viewReset: string;
  hideToolbar: string;
  showToolbar: string;
  noFileSelected: string;
  noFileSubtitle: string;
  decimatedNotice: string;
  diagTopology: string;
  diagMesh: string;
  diagSat: string;
  diagGeometry: string;
  diagTimings: string;
  watertightYes: string;
  watertightNo: string;
  manifoldYes: string;
  manifoldNo: string;
  bodySolid: string;
  bodySheet: string;
  bodyMixed: string;
  limitsTitle: string;
  limitsFaceted: string;
  limitsNurbs: string;
  limitsMaterials: string;
  themeLight: string;
  themeDark: string;
  localNotice: string;
  modeLabel: string;
  modeFaceted: string;
  modeNurbs: string;
  optNurbsTitle: string;
  optNurbsPatches: string;
  optNurbsFit: string;
  optNurbsFitDesc: string;
  optNurbsIterations: string;
  optNurbsFairness: string;
  optNurbsPreserveVol: string;
  optNurbsPreserveVolDesc: string;
  optNurbsAcisNote: string;
  diagNurbs: string;
  viewInputMesh: string;
  viewNurbsSmooth: string;
  viewSeams: string;
  viewHeatmap: string;
  heatmapLegendTitle: string;
  optNurbsMaxDevPct: string;
  optNurbsMaxDevDesc: string;
  nurbsRefusedTitle: string;
  nurbsRetryMorePatches: string;
  nurbsThinWarning: string;
  nurbsLongestEdges: string;
  nurbsHighDevZones: string;
  nurbsOutsideTol: string;
  nurbsFlippedNormals: string;
  nurbsInsideSurface: string;
  nurbsRejectedCps: string;
  nurbsRejectedQem: string;
  nurbsOobCps: string;
  nurbsNonFiniteCps: string;
  nurbsFitSummary: string;
  nurbsRefusedSatPreview: string;
  nurbsHeatmapAutoNotice: string;
}

const FR: Translations = {
  brand: 'FacetSAT',
  navWorkspace: 'Atelier',
  navDiagnostics: 'Diagnostic',
  navSpec: 'Format SAT',
  downloadSat: 'Télécharger .sat',
  downloadZip: 'Tout (.zip)',
  addFiles: 'Ajouter .obj',
  dropTitle: 'Déposer des fichiers .obj',
  dropSubtitle: 'Glisser-déposer ou parcourir depuis votre machine',
  dropHint: 'Traitement 100 % local · aucun envoi serveur',
  sampleTitle: 'Exemples intégrés',
  queueTitle: 'Fichiers',
  emptyQueue: 'Aucun fichier chargé. Déposez un .obj ou ouvrez un exemple ci-dessous.',
  cancel: 'Annuler',
  remove: 'Retirer',
  reconvertAll: 'Reconvertir',
  statusPending: 'En attente',
  statusParsing: 'Lecture OBJ',
  statusConverting: 'Conversion',
  statusOk: 'Prêt',
  statusError: 'Erreur',
  statusCancelled: 'Annulé',
  tabDiagnostics: 'Diagnostic',
  tabOptions: 'Options',
  tabLog: 'Journal',
  tabPreviewSat: 'Extrait SAT',
  optUnit: 'Unité de sortie',
  optScale: 'Échelle géométrique',
  optWeldTol: 'Tolérance de soudure (× diagonale)',
  optMergeCoplanar: 'Fusionner les faces coplanaires',
  optCoplanarAngle: 'Angle coplanaire max (rad)',
  optSeparateBodies: 'Un body SAT par objet / groupe',
  optSeparateDesc: 'Désactivé : regroupe tout dans un seul body',
  optRepairHoles: 'Combler les trous simples',
  optRepairDesc: 'Triangulation en éventail des boucles fermées',
  optAcisVersion: 'Version ACIS',
  optLineEnding: 'Fins de ligne',
  optRecordIndices: 'Indices d’enregistrement (-0, -1…)',
  optApplyHint: 'Les modifications sont appliquées lors de la reconversion.',
  viewShaded: 'Ombré',
  viewWireframe: 'Filaire',
  viewEdges: 'Arêtes',
  viewBoundary: 'Bord',
  viewNonManifold: 'Non-manifold',
  viewBbox: 'Boîte',
  viewGrid: 'Grille',
  viewAxes: 'Axes',
  viewReset: 'Recadrer',
  hideToolbar: 'Masquer les outils',
  showToolbar: 'Afficher les outils',
  noFileSelected: 'Prêt pour la conversion',
  noFileSubtitle: 'Déposez un maillage Wavefront .obj ou choisissez un modèle d’exemple dans la colonne de gauche.',
  decimatedNotice: 'Aperçu 3D allégé pour préserver la fluidité — le fichier .sat contient la géométrie complète.',
  diagTopology: 'Topologie',
  diagMesh: 'Maillage',
  diagSat: 'Entités ACIS SAT',
  diagGeometry: 'Géométrie',
  diagTimings: 'Temps d’exécution',
  watertightYes: 'Étanche (fermé)',
  watertightNo: 'Ouvert',
  manifoldYes: 'Manifold',
  manifoldNo: 'Non-manifold',
  bodySolid: 'Solid body',
  bodySheet: 'Sheet body (double face)',
  bodyMixed: 'Mixte (solid + sheet)',
  limitsTitle: 'Limites connues du convertisseur',
  limitsFaceted: 'En mode Facetté, le fichier SAT est un B-rep planaire uniquement (pas de surfaces analytiques).',
  limitsNurbs: 'En mode Lisse (NURBS), l’entrée doit être un solide organique fermé et manifold (un seul lump). Les coutures topologiques restent visibles en vue Lignes cachées dans Revit.',
  limitsMaterials: 'Les textures, matériaux (.mtl), UV et couleurs de sommets ne sont pas exportés dans le SAT.',
  themeLight: 'Thème clair',
  themeDark: 'Thème sombre',
  localNotice: 'Conversion locale dans le navigateur',
  modeLabel: 'Mode',
  modeFaceted: 'Facetté',
  modeNurbs: 'Lisse (NURBS)',
  optNurbsTitle: 'Paramètres Lisse (NURBS)',
  optNurbsPatches: 'Nombre cible de patchs',
  optNurbsFit: 'Ajuster la cage au maillage',
  optNurbsFitDesc: 'Optimisation PCG creux pour coller à la forme source',
  optNurbsIterations: 'Itérations d’ajustement',
  optNurbsFairness: 'Poids de lissage laplacien (λ)',
  optNurbsPreserveVol: 'Préserver le volume',
  optNurbsPreserveVolDesc: 'Corrige le rétrécissement de la limite Catmull–Clark',
  optNurbsAcisNote: 'Le mode Lisse (NURBS) émet toujours en ACIS 7.0 (700 ASM), validé dans Revit 2021.',
  diagNurbs: 'Surface NURBS & déviation',
  viewInputMesh: 'Maillage',
  viewNurbsSmooth: 'NURBS',
  viewSeams: 'Coutures',
  viewHeatmap: 'Écarts',
  heatmapLegendTitle: 'Écart surface',
  optNurbsMaxDevPct: 'Seuil d’écart max (%)',
  optNurbsMaxDevDesc: 'Refuse l’export .sat au-delà de ce % de la diagonale',
  nurbsRefusedTitle: 'Export SAT refusé (qualité insuffisante)',
  nurbsRetryMorePatches: 'Réessayer avec',
  nurbsThinWarning: 'Zones fines détectées : surveillez les ailes ou parois minces.',
  nurbsLongestEdges: 'Arêtes les plus longues',
  nurbsHighDevZones: 'Zones à fort écart',
  nurbsOutsideTol: 'Surface hors tolérance',
  nurbsFlippedNormals: 'Normales inversées',
  nurbsInsideSurface: 'Intérieur maillage',
  nurbsRejectedCps: 'Pts de contrôle rejetés / bornés',
  nurbsRejectedQem: 'Collapses QEM bloqués',
  nurbsOobCps: 'Pts hors bbox (+5 %)',
  nurbsNonFiniteCps: 'Pts non finis (NaN/∞)',
  nurbsFitSummary: 'Itérations d’ajustement',
  nurbsRefusedSatPreview: 'Aucun fichier .sat n’a été généré car la géométrie dépasse les garde-fous de qualité. Consultez la carte thermique et augmentez le nombre de triangles de cage.',
  nurbsHeatmapAutoNotice: 'Carte thermique activée automatiquement pour localiser les écarts.',
};

const EN: Translations = {
  brand: 'FacetSAT',
  navWorkspace: 'Workspace',
  navDiagnostics: 'Diagnostics',
  navSpec: 'SAT Format',
  downloadSat: 'Download .sat',
  downloadZip: 'All (.zip)',
  addFiles: 'Add .obj',
  dropTitle: 'Drop .obj files',
  dropSubtitle: 'Drag and drop or browse from your computer',
  dropHint: '100% local processing · zero server upload',
  sampleTitle: 'Built-in samples',
  queueTitle: 'Files',
  emptyQueue: 'No files loaded yet. Drop an .obj or pick a sample below.',
  cancel: 'Cancel',
  remove: 'Remove',
  reconvertAll: 'Reconvert',
  statusPending: 'Queued',
  statusParsing: 'Parsing OBJ',
  statusConverting: 'Converting',
  statusOk: 'Ready',
  statusError: 'Error',
  statusCancelled: 'Cancelled',
  tabDiagnostics: 'Diagnostics',
  tabOptions: 'Options',
  tabLog: 'Log',
  tabPreviewSat: 'SAT Extract',
  optUnit: 'Output unit',
  optScale: 'Scale factor',
  optWeldTol: 'Weld tolerance (× diagonal)',
  optMergeCoplanar: 'Merge coplanar faces',
  optCoplanarAngle: 'Max coplanar angle (rad)',
  optSeparateBodies: 'One SAT body per object / group',
  optSeparateDesc: 'Off: combines all objects into one body',
  optRepairHoles: 'Fill simple holes',
  optRepairDesc: 'Fan triangulation of closed boundary loops',
  optAcisVersion: 'ACIS version',
  optLineEnding: 'Line endings',
  optRecordIndices: 'Record indices (-0, -1…)',
  optApplyHint: 'Changes apply when clicking Reconvert.',
  viewShaded: 'Shaded',
  viewWireframe: 'Wireframe',
  viewEdges: 'Edges',
  viewBoundary: 'Boundary',
  viewNonManifold: 'Non-manifold',
  viewBbox: 'Bounds',
  viewGrid: 'Grid',
  viewAxes: 'Axes',
  viewReset: 'Fit view',
  hideToolbar: 'Hide tools',
  showToolbar: 'Show tools',
  noFileSelected: 'Ready to convert',
  noFileSubtitle: 'Drop a Wavefront .obj mesh or select a sample model from the left column.',
  decimatedNotice: '3D preview decimated for smooth rendering — exported .sat contains full geometry.',
  diagTopology: 'Topology',
  diagMesh: 'Mesh',
  diagSat: 'ACIS SAT entities',
  diagGeometry: 'Geometry',
  diagTimings: 'Execution times',
  watertightYes: 'Watertight',
  watertightNo: 'Open',
  manifoldYes: 'Manifold',
  manifoldNo: 'Non-manifold',
  bodySolid: 'Solid body',
  bodySheet: 'Sheet body (double-sided)',
  bodyMixed: 'Mixed (solid + sheet)',
  limitsTitle: 'Known converter limitations',
  limitsFaceted: 'In Faceted mode, output SAT files contain planar faces only (no analytic surfaces).',
  limitsNurbs: 'In Smooth (NURBS) mode, input must be a closed manifold organic solid (single lump). Topological patch seams remain visible in Revit Hidden Line view.',
  limitsMaterials: 'Textures, materials (.mtl), UVs, and vertex colors are not exported to SAT.',
  themeLight: 'Light theme',
  themeDark: 'Dark theme',
  localNotice: 'Local in-browser conversion',
  modeLabel: 'Mode',
  modeFaceted: 'Faceted',
  modeNurbs: 'Smooth (NURBS)',
  optNurbsTitle: 'Smooth (NURBS) settings',
  optNurbsPatches: 'Target patch count',
  optNurbsFit: 'Fit cage to input mesh',
  optNurbsFitDesc: 'Sparse PCG fitting against source geometry',
  optNurbsIterations: 'Fitting iterations',
  optNurbsFairness: 'Laplacian fairness weight (λ)',
  optNurbsPreserveVol: 'Preserve volume',
  optNurbsPreserveVolDesc: 'Compensates Catmull–Clark limit shrinkage',
  optNurbsAcisNote: 'Smooth (NURBS) mode always outputs ACIS 7.0 (700 ASM), validated for Revit 2021.',
  diagNurbs: 'NURBS surface & deviation',
  viewInputMesh: 'Mesh',
  viewNurbsSmooth: 'NURBS',
  viewSeams: 'Seams',
  viewHeatmap: 'Deviation',
  heatmapLegendTitle: 'Surface error',
  optNurbsMaxDevPct: 'Max deviation threshold (%)',
  optNurbsMaxDevDesc: 'Refuses .sat export above this % of bbox diagonal',
  nurbsRefusedTitle: 'SAT export refused (quality gate)',
  nurbsRetryMorePatches: 'Retry with',
  nurbsThinWarning: 'Thin features detected: inspect thin wings or walls carefully.',
  nurbsLongestEdges: 'Longest edges',
  nurbsHighDevZones: 'High-deviation zones',
  nurbsOutsideTol: 'Surface outside tolerance',
  nurbsFlippedNormals: 'Flipped normals',
  nurbsInsideSurface: 'Inside source mesh',
  nurbsRejectedCps: 'Rejected / clamped CPs',
  nurbsRejectedQem: 'Blocked QEM collapses',
  nurbsOobCps: 'CPs outside bbox (+5%)',
  nurbsNonFiniteCps: 'Non-finite CPs (NaN/∞)',
  nurbsFitSummary: 'Fitting iterations',
  nurbsRefusedSatPreview: 'No .sat file was generated because geometry failed quality checks. Inspect the heatmap and increase cage triangles.',
  nurbsHeatmapAutoNotice: 'Heatmap enabled automatically to highlight deviation zones.',
};

export function getTranslations(locale: Locale): Translations {
  return locale === 'fr' ? FR : EN;
}
