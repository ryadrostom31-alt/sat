# Spécification interne du format ACIS SAT généré (`FacetSAT`)

Ce document précise la structure ASCII exacte émise par `src/core/sat/writer.ts`, alignée sur un export **Autodesk Fusion (ASM)** au format **ACIS 7.0 (`700`)** pour la compatibilité avec **Autodesk Revit 2021**.

## 1. Version par défaut : ACIS 7.0 (`700`, layout ASM / Fusion)

- **Cible par défaut** : **ACIS 7.0 (`700`)**, aligné sur l'export Fusion (Autodesk ShapeManager) :
  - Ligne 1 : `700 0 <nb_bodies> 0`
  - Ligne 2 : `30 Autodesk Translation Framework 20 ASM 232.8.1.65535 NT 24 <date ctime>` (sans `@`)
  - Ligne 3 : `<facteur_mm> 9.999999999999999547e-07 1.000000000000000036e-10`
  - Chaque entité porte `-1 $-1` immédiatement après son pointeur d'attribut (`$-1 -1 $-1` lorsque sans attribut).
  - Chaque enregistrement `edge` se termine par `@7 unknown`.
  - Indices `-0`, `-1`, … désactivés par défaut (`includeRecordIndices: false`).
- **Variante historique optionnelle** : **ACIS 4.0 (`400`)** sans `-1 $-1` ni `@7 unknown`.

## 2. Ordre exact des champs par entité (ACIS 7.0 ASM)

| Entité | Format ASCII sérialisé |
| :--- | :--- |
| `body` | `body $-1 -1 $-1 <lump> $-1 $-1 #` |
| `lump` | `lump $-1 -1 $-1 <next> <shell> <body> #` |
| `shell` | `shell $-1 -1 $-1 <next> $-1 <face> $-1 <lump> #` |
| `face` | `face $-1 -1 $-1 <next> <loop> <shell> $-1 <surface> <sense> <sides> [in\|out] #` |
| `loop` | `loop $-1 -1 $-1 <next> <coedge> <face> #` |
| `coedge` | `coedge $-1 -1 $-1 <next> <prev> <partner> <edge> <sense> <loop> $-1 #` |
| `edge` | `edge $-1 -1 $-1 <v0> <t0> <v1> <t1> <coedge> <curve> <sense> @7 unknown #` |
| `vertex` | `vertex $-1 -1 $-1 <edge> <point> #` |
| `point` | `point $-1 -1 $-1 <x> <y> <z> #` |
| `plane-surface` | `plane-surface $-1 -1 $-1 <root> <normal> <udir> forward_v I I I I #` |
| `straight-curve` | `straight-curve $-1 -1 $-1 <root> <dir> I I #` |

- Pour un maillage fermé manifold : `sides = single` (**solid body**).
- Pour une coque ouverte ou non-manifold : `sides = double out` (**sheet body**).
- Terminaison : `End-of-ACIS-data`.

## 3. Validation automatique (`src/core/sat/validator.ts`)

Le validateur indépendant relit le texte ASCII généré et vérifie :
- l'en-tête à 3 lignes (version `700`/`400`, chaînes longueur-préfixées sans `@`, date POSIX `ctime` de 24 caractères, facteur d'unité et tolérances) ;
- ASCII pur, terminateurs `#` et marqueur `End-of-ACIS-data` ;
- la présence de `-1 $-1` après le pointeur d'attribut sur chaque entité en `700` et le suffixe `@7 unknown` sur chaque `edge` en `700` ;
- le nombre exact et l'ordre des champs, la résolution et le typage de chaque pointeur `$n`, zéro entité orpheline ;
- la fermeture circulaire `next`/`prev` de chaque `loop` et la réciprocité `partner` de chaque `coedge` ;
- les écarts géométriques extrémités d'`edge` vs `straight-curve` (≤ `1e-6`), sommets de `face` vs `plane-surface` (≤ `1e-5`), orthonormalité des plans et unitarité des courbes ;
- la caractéristique d'Euler `V - E + F = 2` par `shell` solide fermé manifold, ainsi que le volume signé et l'aire totale recalculés.
