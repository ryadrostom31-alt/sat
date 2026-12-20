/**
 * Vue documentaire intégrée présentant le layout ACIS SAT 7.0 (ASM/Fusion) généré par défaut,
 * ainsi que la variante historique ACIS 4.0.
 */

import type { Translations } from './i18n.ts';

interface SpecViewProps {
  t: Translations;
}

const ENTITY_TABLE: { entity: string; format: string; note: string }[] = [
  {
    entity: 'body',
    format: 'body $-1 -1 $-1 <lump> $-1 $-1 #',
    note: 'Racine du solide ou de la surface ouverte.',
  },
  {
    entity: 'lump',
    format: 'lump $-1 -1 $-1 <next> <shell> <body> #',
    note: 'Une composante connexe par lump.',
  },
  {
    entity: 'shell',
    format: 'shell $-1 -1 $-1 <next> $-1 <face> $-1 <lump> #',
    note: 'Enveloppe de faces rattachée au lump.',
  },
  {
    entity: 'face',
    format: 'face $-1 -1 $-1 <next> <loop> <shell> $-1 <surface> <sense> <sides> [out] #',
    note: 'single pour un solide fermé ; double out pour une coque ouverte.',
  },
  {
    entity: 'loop',
    format: 'loop $-1 -1 $-1 <next> <coedge> <face> #',
    note: 'Boucle externe ou interne chaînée sur la face.',
  },
  {
    entity: 'coedge',
    format: 'coedge $-1 -1 $-1 <next> <prev> <partner> <edge> <sense> <loop> $-1 #',
    note: 'Chaîne circulaire next/prev ; partner réciproque sur arête manifold.',
  },
  {
    entity: 'edge',
    format: 'edge $-1 -1 $-1 <v0> <t0> <v1> <t1> <coedge> <curve> <sense> @7 unknown #',
    note: 't0 = 0, t1 = longueur. Suffixe @7 unknown émis sur chaque arête en version 700.',
  },
  {
    entity: 'vertex',
    format: 'vertex $-1 -1 $-1 <edge> <point> #',
    note: 'Sommet topologique partagé pointant vers un point unique.',
  },
  {
    entity: 'point',
    format: 'point $-1 -1 $-1 <x> <y> <z> #',
    note: 'Coordonnées 3D en double précision (17 chiffres significatifs).',
  },
  {
    entity: 'plane-surface',
    format: 'plane-surface $-1 -1 $-1 <root> <normal> <udir> forward_v I I I I #',
    note: 'Plan infini de référence de chaque face (repère orthonormé droit).',
  },
  {
    entity: 'straight-curve',
    format: 'straight-curve $-1 -1 $-1 <root> <dir> I I #',
    note: 'Droite infinie unitaire de chaque arête (mode Facetté).',
  },
  {
    entity: 'spline-surface',
    format: 'spline-surface $-1 -1 $-1 forward_v { exactsur … } I I I I #',
    note: 'Patch Bézier bicubique 4×4 non trimmé (mode Lisse NURBS, validé Revit 2021).',
  },
  {
    entity: 'intcurve-curve',
    format: 'intcurve-curve $-1 -1 $-1 forward { exactcur … } I I #',
    note: 'Courbe de bordure cubique partagée bit-à-bit entre deux patchs voisins (G0 = 0).',
  },
  {
    entity: 'pcurve',
    format: 'pcurve $-1 -1 $-1 0 { exppc … { ref <k> } } #',
    note: 'Courbe paramétrique UV liée par index combiné { ref <k> } (arêtes lisses @7 tangent).',
  },
];

export function SpecView({ t }: SpecViewProps) {
  return (
    <div className="mx-auto max-w-4xl px-6 py-10 space-y-10 overflow-y-auto h-full">
      <section className="space-y-2 border-b border-slate-200 dark:border-slate-800 pb-6">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Spécification interne ACIS SAT 7.0 (layout ASM / Fusion)
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          Par défaut, FacetSAT émet des fichiers ASCII au layout{' '}
          <strong className="font-semibold text-slate-900 dark:text-slate-100">
            ACIS 7.0 (version 700, compatible Autodesk ASM / Revit 2021)
          </strong>{' '}
          aligné sur les exports Fusion : mode{' '}
          <strong className="font-semibold text-slate-900 dark:text-slate-100">Facetté</strong>{' '}
          (plans + droites, suffixe <code className="font-mono">@7 unknown</code>) et mode{' '}
          <strong className="font-semibold text-slate-900 dark:text-slate-100">Lisse (NURBS)</strong>{' '}
          (patchs bicubiques non trimmés + courbes partagées, arêtes lisses{' '}
          <code className="font-mono">@7 tangent</code>).
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          En-tête et terminaison (défaut ACIS 7.0 ASM)
        </h2>
        <pre className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200">
{`700 0 1 0
30 Autodesk Translation Framework 20 ASM 232.8.1.65535 NT 24 Sun Dec 20 12:03:08 2026
1 9.999999999999999547e-07 1.000000000000000036e-10
... enregistrements terminés par # ...
End-of-ACIS-data`}
        </pre>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Ordre des champs par entité (ACIS 7.0 ASM)
        </h2>
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Entité</th>
                <th className="px-4 py-2.5 font-semibold">Format ASCII</th>
                <th className="px-4 py-2.5 font-semibold">Rôle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {ENTITY_TABLE.map((row) => (
                <tr key={row.entity}>
                  <td className="px-4 py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {row.entity}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                    {row.format}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">
                    {row.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-8 md:grid-cols-2 border-t border-slate-200 dark:border-slate-800 pt-6">
        <div className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {t.limitsTitle}
          </h2>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            {t.limitsFaceted} {t.limitsNurbs} {t.limitsMaterials}
          </p>
        </div>

        <div className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Validation CAO (Revit 2021)
          </h2>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Mode Facetté (<code className="font-mono">cube.obj</code> 10 mm) : solide fermé à 6 faces
            planes, 12 arêtes, 8 sommets, 24 coedges (1000 mm³). Mode Lisse NURBS (sphère r=50, tore
            60/20) : solides fermés lisses avec arêtes <code className="font-mono">@7 tangent</code>{' '}
            et erreur de volume quasi nulle.
          </p>
        </div>
      </section>
    </div>
  );
}
