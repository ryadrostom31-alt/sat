# FacetSAT — Convertisseur `.obj` vers ACIS `.sat`

Application web **100 % côté client** (aucun upload serveur) convertissant des maillages Wavefront `.obj` en fichiers B-rep ACIS `.sat` (ASCII facetté) avec aperçu 3D interactif et validation topologique.

## Fonctionnalités

- **Parser OBJ streaming** (`src/core/obj/parser.ts`) en double précision (`Float64Array` / `Uint32Array`) : support des indices 1-based et négatifs, `v`, `v/vt`, `v//vn`, `v/vt/vn`, n-gones (y compris concaves), `o`/`g`, fins de ligne CRLF, continuations `\`, journal d'erreurs numérotées par ligne.
- **Nettoyage et topologie** (`src/core/mesh/`) : triangulation (diagonale la plus courte pour quads convexes, *ear clipping* avec projection de Newell pour n-gones), soudure par grille spatiale 3D, suppression des triangles dégénérés/dupliqués, classification manifold / bord / non-manifold, harmonisation d'orientation par BFS, inversion automatique des volumes signés négatifs, réparation optionnelle de trous simples.
- **Fusion coplanaire optionnelle** (`src/core/mesh/coplanar.ts`) : transforme un cube de 12 triangles en **6 faces planes** (12 arêtes, 8 sommets, 24 coedges, `V − E + F = 2`).
- **Génération ACIS SAT ASCII** (`src/core/sat/`) : hiérarchie complète `body → lump → shell → face → loop → coedge → edge → vertex → point` + `plane-surface` / `straight-curve`. Cible par défaut : **ACIS 7.0 (`700`)** (option ACIS 4.0 `400`).
- **Web Worker dédié** (`src/workers/convert.worker.ts`) avec buffers `Transferable` et bouton d'annulation.
- **Aperçu 3D Three.js** (`src/ui/Viewport3D.tsx`) : ombré, filaire, arêtes vives, arêtes de bord (rouge), arêtes non-manifold (orange), grille, axes, boîte englobante, recadrage automatique.
- **Export** : téléchargement `.sat` individuel ou archive `.zip` (via `fflate`).
- **Interface FR / EN**, thème clair / sombre.

## Scripts

```bash
npm install
npm run dev      # Lance le serveur de développement Vite
npm test         # Exécute la suite de tests unitaires Vitest
npm run lint     # Vérification TypeScript strict (tsc --noEmit)
npm run build    # Build de production
npm run preview  # Prévisualisation du build
```

## Architecture

```text
src/
  core/                    # Cœur pur TypeScript (sans React ni DOM)
    obj/parser.ts          # Parser OBJ streaming
    mesh/types.ts          # Structures de données et options
    mesh/weld.ts           # Soudure spatiale et nettoyage
    mesh/triangulate.ts    # Triangulation des quads et n-gones
    mesh/topology.ts       # Structure half-edge, boucles et composantes
    mesh/validate.ts       # Orientation BFS, volumes signés, réparation
    mesh/coplanar.ts       # Fusion coplanaire
    sat/entities.ts        # Types des entités ACIS
    sat/builder.ts         # Maillage -> graphe B-rep ACIS
    sat/writer.ts          # Sérialiseur texte ASCII SAT (chunks)
    convert.ts             # Pipeline complet
  workers/
    convert.worker.ts      # Web Worker (module)
  ui/                      # Interface React + Three.js
docs/
  SAT_FORMAT.md            # Spécification exacte du SAT généré
tests/
  fixtures/                # cube, tetra, quads, sphere, open-plane, nonmanifold, negative-indices, multi-object
  satReader.ts             # Relecteur/validateur indépendant SAT
  converter.test.ts        # Tests unitaires Vitest
```

## Options de conversion

- **Unité de sortie** : `mm`, `cm`, `m`, `in` (facteur d'unité ACIS correspondant).
- **Échelle géométrique** : multiplicateur uniforme appliqué aux coordonnées OBJ.
- **Tolérance de soudure** : fraction de la diagonale de la boîte englobante (défaut `1e-6`).
- **Fusion des faces coplanaires** : activée par défaut (angle max configurable en radians, défaut `1e-6`).
- **Un body SAT par objet / groupe** vs un body unique.
- **Combler les trous simples** : désactivé par défaut (triangulation en éventail des boucles fermées).
- **Version ACIS** : `700` (ACIS 7.0) ou `400` (ACIS 4.0).
- **Fins de ligne** : `LF` ou `CRLF`.

## Validation manuelle dans un logiciel CAO

1. Téléchargez `cube.sat` (issu de `cube.obj`, 10 mm, fusion coplanaire activée).
2. Ouvrez-le dans **Autodesk Fusion**, **Inventor**, **SolidWorks**, **Rhino**, **BricsCAD** ou **CAD Exchanger Viewer**.
3. Vérifiez :
   - Le corps est reconnu comme un **solide fermé unique** (pas de surface ouverte).
   - Il possède exactement **6 faces planes**, **12 arêtes** et **8 sommets**.
   - Son volume mesuré est de **1000 mm³** et son aire totale de **600 mm²**.

## Mode Lisse (NURBS) — Solides organiques

En plus du mode **Facetté** historique, FacetSAT propose un mode **Lisse (NURBS)** (`src/core/nurbs/`) validé dans **Autodesk Revit 2021** :

- **Décimation QEM** (`qem.ts`) + **subdivision « 1 triangle → 3 quads »** (`quadCage.ts`) garantissant une cage 100 % quadrangulaire, fermée, manifold et de genre préservé.
- **Ajustement de la cage** (`fitCage.ts`) par gradient conjugué creux (PCG) avec régularisation laplacienne et préservation du volume signé.
- **Patchs Bézier bicubiques ACC** (`accPatches.ts`) + **solveur G1 12×12** (`g1Solver.ts`) conservant la continuité G0 exacte (courbes `intcurve-curve` partagées bit-à-bit) et la continuité C2 sur les grilles régulières de valence 4.
- **Sérialisation ACIS 7.0 ASM** (`brepBuilder.ts`, `writer.ts`) : `spline-surface` (`exactsur`), `intcurve-curve` (`exactcur`), `pcurve` (`exppc` avec références `{ ref <k> }` exactes), arêtes lisses `@7 tangent`.
- **Métriques et aperçu 3D** (`deviation.ts`, `previewMesh.ts`) : écarts max / RMS / moyen / P95, erreur relative de volume, mode **Coutures** et carte thermique **Écarts** dans la visionneuse Three.js.

## Limites connues

- **Mode Facetté** : le `.sat` généré contient uniquement des faces planaires (pas de surfaces analytiques ni NURBS).
- **Mode Lisse (NURBS)** :
  - L'entrée doit être un **maillage fermé et manifold** (un seul *lump*). Les maillages ouverts ou non-manifold doivent être réparés ou convertis en mode Facetté.
  - La topologie (genre / nombre de trous) est préservée via la condition de lien stricte lors de la décimation QEM.
  - Le mode Lisse émet toujours au format **ACIS 7.0 (`700` ASM)**.
  - Dans **Revit** en style visuel *Lignes cachées*, les frontières topologiques entre patchs (arêtes `@7 tangent`) peuvent rester affichées comme des lignes de couture fines, même si la surface est géométriquement lisse.
- **Matériaux** : les textures, fichiers `.mtl`, coordonnées UV et couleurs de sommets ne sont pas exportés dans le `.sat`.
- Voir [`docs/SAT_FORMAT.md`](docs/SAT_FORMAT.md) et [`docs/SAT_SPLINE_FORMAT.md`](docs/SAT_SPLINE_FORMAT.md) pour les détails techniques vérifiés du format ACIS SAT.
