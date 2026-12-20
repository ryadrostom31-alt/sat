# Spécification ACIS SAT 7.0 (ASM) des entités spline — Phase 0 (Rosetta)

**Statut : Phase 0 COMPLÈTE — grammaire `exactsur` / `exactcur` / `exppc` 100 % confirmée sur des exports Fusion/ASM réels.**

Sources analysées avec `tests/satDump.ts` :
- `public/assets/aistudio/cube01_06ecbc53.txt` (101 enregistrements, cube plan ACIS 700 ASM, 0 `spline-surface`)
- `public/assets/aistudio/forme_a5b10ca5.txt` (505 enregistrements, 3 bodies ACIS 700 ASM : 2 `spline-surface` `rotsur`, 8 `intcurve-curve` `surfintcur`, 22 `pcurve`)
- `public/assets/aistudio/forme02_399e6ede.txt` (194 enregistrements, 1 sheet body ACIS 700 ASM : **9 `spline-surface` `exactsur` bicubiques 4×4**, **24 `intcurve-curve` `exactcur` cubiques**, **36 `pcurve` `exppc`**, 36 `coedge`, 24 `edge`, 16 `vertex`, 16 `point`, 9 `face`, 9 `loop`)

---

## 1. En-tête commun (identique au mode facetté validé dans Revit 2021)

```text
700 0 1 0
30 Autodesk Translation Framework 20 ASM 232.8.1.65535 NT 24 <POSIX ctime 24 car.>
1 9.999999999999999547e-07 1.000000000000000036e-10
```
Marqueur de fin : `End-of-ACIS-data`.

Chaque entité porte le préfixe `$-1 -1 $-1` (attribut, id sous-type `-1`, historique `$-1`), puis ses champs et `#`.

---

## 2. Règle universelle des multiplicités de nœuds ACIS

Sur **toutes** les courbes et surfaces (`forme_a5b10ca5.txt` et `forme02_399e6ede.txt`), ACIS **supprime le premier et le dernier nœud redondants** :

$$\sum \text{mult} = n_{\text{CP}} + d - 1$$

| Entité | Degré `d` | `n_CP` | Nœuds distincts | Forme ACIS | `∑ mult` | Certitude |
| :--- | :---: | :---: | :---: | :--- | :---: | :---: |
| Bézier cubique (`exactsur` / `exactcur`) | 3 | 4 | 2 | `0 3 1 3` | `6` (`4+3-1`) | **certain** |
| Bézier cubique inversé (`exactcur`) | 3 | 4 | 2 | `-1 3 -0 3` | `6` | **certain** |
| Segment UV (`exppc`) | 1 | 2 | 2 | `0 1 1 1` | `2` (`2+1-1`) | **certain** |
| Segment UV inversé (`exppc`) | 1 | 2 | 2 | `-1 1 -0 1` | `2` | **certain** |
| `spline-surface rotsur` U (`forme`) | 2 | 9 | 5 | `-π:2, -π/2:2, 0:2, π/2:2, π:2` | `10` | **certain** |
| `spline-surface rotsur` V (`forme`) | 2 | 3 | 2 | `0:2, 0.543956:2` | `4` | **certain** |

---

## 3. `spline-surface` — sous-type `exactsur` (patch bicubique non rationnel `nubs`)

Observé à l'identique sur les **9/9** `spline-surface` de `forme02_399e6ede.txt` :

```text
spline-surface $-1 -1 $-1 forward { exactsur full nubs 3 3 open open none none 2 2
	0 3 1 3
	0 3 1 3
	<P[0][0].x> <P[0][0].y> <P[0][0].z>
	<P[1][0].x> <P[1][0].y> <P[1][0].z>
	<P[2][0].x> <P[2][0].y> <P[2][0].z>
	<P[3][0].x> <P[3][0].y> <P[3][0].z>
	... (16 points 3D, u varie le plus vite : for j=0..3 { for i=0..3 { P[i][j] } }) ...
	<P[3][3].x> <P[3][3].y> <P[3][3].z>
	0

	0
	0
	0
	0
	0
	0
	F 1 F 0 F 1 F 0 } I I I I #
```

| Champ | Valeur | Certitude | Remarque |
| :--- | :--- | :---: | :--- |
| Préfixe | `$-1 -1 $-1 forward {` | **certain** | Identique sur 9/9 surfaces |
| Sous-type | `exactsur full nubs 3 3` | **certain** | Pas de jeton de rationalité (`none`/`both`) pour `nubs` |
| Fermeture / singularités | `open open none none` | **certain** | Patch rectangulaire ouvert sans pôle |
| Comptes nœuds | `2 2` | **certain** | 2 nœuds distincts en U, 2 en V |
| Nœuds U puis V | `0 3 1 3` puis `0 3 1 3` | **certain** | `∑ mult = 4 + 3 - 1 = 6` |
| Points de contrôle | 16 triplets `x y z` | **certain** | **`u` varie le plus vite** (vérifié sur `forme` et `forme02`) |
| Tolérance d'ajustement | `0` | **certain** | Suivie d'une ligne vide optionnelle dans l'export ASM |
| Six zéros internes | `0 0 0 0 0 0` | **certain** | Identique sur `rotsur` et `exactsur` |
| Drapeaux de fin internes | `F 1 F 0 F 1 F 0` | **certain** | Présent sur 9/9 `exactsur` (absent de `rotsur`) |
| Bornes externes | `} I I I I #` | **certain** | Identique sur 9/9 `exactsur` |

---

## 4. `intcurve-curve` — sous-type `exactcur` (courbe cubique 3D autonome `nubs`)

Observé à l'identique sur les **24/24** `intcurve-curve` de `forme02_399e6ede.txt` :

```text
intcurve-curve $-1 -1 $-1 forward { exactcur full nubs 3 open 2
	0 3 1 3
	<C0.x> <C0.y> <C0.z>
	<C1.x> <C1.y> <C1.z>
	<C2.x> <C2.y> <C2.z>
	<C3.x> <C3.y> <C3.z>
	0

	null_surface
	null_surface
	nullbs
	nullbs
	I I
	0
	0
	0
	F 1 F 0 } I I #
```

| Champ | Valeur | Certitude | Remarque |
| :--- | :--- | :---: | :--- |
| En-tête | `$-1 -1 $-1 forward { exactcur full nubs 3 open 2` | **certain** | 24/24 `exactcur` identiques |
| Nœuds | `0 3 1 3` (ou `-1 3 -0 3` si domaine `[-1, 0]`) | **certain** | `edge` utilise exactement les bornes `0 1` (ou `-1 -0`) |
| Points de contrôle | 4 triplets `x y z` | **certain** | Identiques aux points de bord de la `spline-surface` |
| Tolérance | `0` | **certain** | Suivie des marqueurs `null_surface`, `null_surface`, `nullbs`, `nullbs` |
| Queue interne | `I I 0 0 0 F 1 F 0` | **certain** | 24/24 `exactcur` identiques |
| Queue externe | `} I I #` | **certain** | 24/24 `exactcur` identiques |

---

## 5. `pcurve` — sous-type `exppc` (segment UV degré 1)

Observé sur les **36/36** `pcurve` de `forme02_399e6ede.txt` :

```text
pcurve $-1 -1 $-1 0 forward { exppc nubs 1 open 2
	0 1 1 1
	<u0> <v0>
	<u1> <v1>
	0
	spline forward { ref <REF_INDEX> } I I I I
	} 0 0 #
```

### Découverte critique sur `{ ref <REF_INDEX> }` (vérifiée 36/36, 0 erreur)

`REF_INDEX` n'est **pas** l'index parmi les `spline-surface` seules : c'est l'**index 0-based dans la liste combinée des entités `{spline-surface, intcurve-curve, pcurve}` dans l'ordre d'apparition du fichier**.

Preuve sur `forme02_399e6ede.txt` (69 entités dans cette liste combinée) :
- `ref 0` → enregistrement `#9` (`spline-surface`)
- `ref 1` → enregistrement `#13` (`spline-surface`)
- `ref 2` → enregistrement `#18` (`spline-surface`)
- `ref 4` → enregistrement `#28` (`spline-surface`)
- `ref 10` → enregistrement `#49` (`spline-surface`)
- `ref 21` → enregistrement `#81` (`spline-surface`)
- `ref 34` → enregistrement `#115` (`spline-surface`)
- `ref 44` → enregistrement `#143` (`spline-surface`)
- `ref 52` → enregistrement `#165` (`spline-surface`)

*(Le writer `src/core/nurbs/writer.ts` calcule donc `ref` automatiquement en comptant les `spline-surface`, `intcurve-curve` et `pcurve` émises avant chaque surface.)*

### Règle des paramètres UV selon le sens du `coedge` (vérifiée sur face `#5` de `forme02_399e6ede.txt`)

- `coedge` `forward` → `pcurve` a le **même intervalle** de nœuds que l'`edge` (`[t0, t1]`).
- `coedge` `reversed` → `pcurve` a l'**intervalle opposé** (`[-t1, -t0]`) et va du UV de départ au UV d'arrivée du `coedge`.
- Sur le patch unique de Phase 1, les 4 coedges suivent la boucle CCW `(0,0) → (1,0) → (1,1) → (0,1) → (0,0)` en `forward`, donc tous les `edge` et `pcurve` utilisent `[0, 1]`.

---

## 6. Topologie `sheet body` (patch ouvert de Phase 1)

| Entité | Format ACIS 700 ASM confirmé | Certitude |
| :--- | :--- | :---: |
| `body` | `body $-1 -1 $-1 <lump> $-1 $-1 #` | **certain** |
| `lump` | `lump $-1 -1 $-1 $-1 <shell> <body> #` | **certain** |
| `shell` | `shell $-1 -1 $-1 $-1 $-1 <face> $-1 <lump> #` | **certain** |
| `face` | `face $-1 -1 $-1 $-1 <loop> <shell> $-1 <spline-surface> forward double out #` | **certain** (9/9 faces de `forme02`) |
| `loop` | `loop $-1 -1 $-1 $-1 <coedge> <face> #` | **certain** |
| `coedge` | `coedge $-1 -1 $-1 <next> <prev> <partner> <edge> <sense> <loop> <pcurve> #` | **certain** (`partner = $-1` sur bord ouvert) |
| `edge` | `edge $-1 -1 $-1 <v0> 0 <v1> 1 <coedge> <intcurve> forward @7 unknown #` | **certain** (`@7 unknown` sur bords ouverts `#36`, `#65`) |
| `vertex` | `vertex $-1 -1 $-1 <edge> <point> #` | **certain** |
| `point` | `point $-1 -1 $-1 x y z #` | **certain** |

Les attributs Fusion (`rgb_color-st-attrib`, `ATTRIB_CUSTOM-attrib`, `DXID-attrib`) sont des métadonnées optionnelles omises en Phase 1 (`$attrib = $-1`, identique au cube facetté validé dans Revit 2021).
