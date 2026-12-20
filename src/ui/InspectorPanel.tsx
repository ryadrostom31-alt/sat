/**
 * Panneau d'inspection droit à onglets : Diagnostic, Options, Journal et Extrait SAT.
 * Respecte la discipline typographique (chiffres tabulaires, séparateurs fins, zéro pill).
 */

import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type {
  AcisVersion,
  ConversionOptions,
  LineEnding,
  SatUnit,
} from '../core/mesh/types.ts';
import { formatBytes, formatDuration } from './download.ts';
import type { ConversionJob } from './FileQueue.tsx';
import type { Translations } from './i18n.ts';

export type InspectorTab = 'diagnostics' | 'options' | 'log' | 'preview';

interface InspectorPanelProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  job: ConversionJob | null;
  options: ConversionOptions;
  onOptionsChange: (next: ConversionOptions) => void;
  onApplyOptions: () => void;
  onRetryWithMorePatches?: (targetPatchCount: number) => void;
  t: Translations;
}

function MetricRow({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-xs">
      <dt className="text-slate-600 dark:text-slate-400">{label}</dt>
      <dd
        className={`text-right font-medium text-slate-900 dark:text-slate-100 ${
          mono ? 'font-mono tabular-nums' : ''
        }`}
      >
        {value}
      </dd>
    </div>
  );
}

export function InspectorPanel({
  activeTab,
  onTabChange,
  job,
  options,
  onOptionsChange,
  onApplyOptions,
  onRetryWithMorePatches,
  t,
}: InspectorPanelProps) {
  const result = job?.result;
  const diag = result?.diagnostics;
  const logCount = result?.logs.length ?? 0;

  const tabs: { id: InspectorTab; label: string }[] = [
    { id: 'diagnostics', label: t.tabDiagnostics },
    { id: 'options', label: t.tabOptions },
    { id: 'log', label: logCount > 0 ? `${t.tabLog} (${logCount})` : t.tabLog },
    { id: 'preview', label: t.tabPreviewSat },
  ];

  const update = <K extends keyof ConversionOptions>(key: K, value: ConversionOptions[K]): void => {
    onOptionsChange({ ...options, [key]: value });
  };

  return (
    <aside className="flex h-full flex-col border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
      {/* Onglets */}
      <div
        role="tablist"
        aria-label="Inspection et paramètres"
        className="flex items-center border-b border-slate-200 dark:border-slate-800 px-2 overflow-x-auto"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(tab.id)}
              className={`relative px-2.5 py-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-blue-600 ${
                active
                  ? 'text-blue-700 dark:text-blue-400'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 bottom-0 h-0.5 bg-blue-700 dark:bg-blue-400"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Contenu */}
      <div className="flex-1 overflow-y-auto p-4">
        {activeTab === 'diagnostics' && (
          <>
            {!diag ? (
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {t.emptyQueue}
              </p>
            ) : (
              <div className="space-y-5">
                {/* Synthèse d'état */}
                <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {diag.watertight && diag.isManifold ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    )}
                    <span>
                      {diag.bodyType === 'solid'
                        ? t.bodySolid
                        : diag.bodyType === 'sheet'
                          ? t.bodySheet
                          : t.bodyMixed}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                    {diag.mode === 'nurbs' ? t.modeNurbs : t.modeFaceted}
                    <span aria-hidden="true"> · </span>
                    {diag.watertight ? t.watertightYes : t.watertightNo}
                    <span aria-hidden="true"> · </span>
                    {diag.isManifold ? t.manifoldYes : t.manifoldNo}
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">χ = {diag.eulerCharacteristic}</span>
                  </p>
                </div>

                {/* Bannière de refus explicite */}
                {diag.nurbs?.refused && (
                  <div
                    role="alert"
                    className="rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 p-3 text-xs text-red-900 dark:text-red-200 space-y-2"
                  >
                    <div className="flex items-start gap-2">
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                      <div className="min-w-0 space-y-1">
                        <p className="font-semibold">{t.nurbsRefusedTitle}</p>
                        <p className="leading-snug text-[11px] text-red-800 dark:text-red-300">
                          {diag.nurbs.refusalReason}
                        </p>
                        <p className="text-[11px] text-red-700/90 dark:text-red-400">
                          {t.nurbsHeatmapAutoNotice}
                        </p>
                      </div>
                    </div>
                    {onRetryWithMorePatches && (() => {
                      const cur = Math.max(diag.nurbs.patchCount, options.nurbsTargetPatches);
                      const nextPatches = cur < 1200 ? 1200 : cur < 1800 ? 1800 : cur + 600;
                      const nextTris = Math.round(nextPatches / 3);
                      return (
                        <button
                          type="button"
                          onClick={() => onRetryWithMorePatches(nextPatches)}
                          className="w-full rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 dark:bg-red-600 dark:hover:bg-red-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                        >
                          {t.nurbsRetryMorePatches} {nextTris} tri ({nextPatches} patchs)
                        </button>
                      );
                    })()}
                  </div>
                )}

                {/* Surface NURBS & déviation */}
                {diag.nurbs && (
                  <section className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {t.diagNurbs}
                    </h3>

                    {diag.nurbs.thinFeatureDetected && (
                      <div className="flex items-start gap-2 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span className="leading-snug">{t.nurbsThinWarning}</span>
                      </div>
                    )}

                    <dl className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                      <MetricRow
                        label="Patchs bicubiques"
                        value={String(diag.nurbs.patchCount)}
                      />
                      <MetricRow
                        label="Triangles décimés"
                        value={String(diag.nurbs.decimatedTriangles)}
                      />
                      <MetricRow
                        label="Sommets rég. / extra."
                        value={`${diag.nurbs.regularVertexCount} / ${diag.nurbs.extraordinaryVertexCount}`}
                      />
                      <MetricRow
                        label="Arêtes @7 tangent"
                        value={`${diag.nurbs.tangentEdges} / ${diag.nurbs.totalEdges}`}
                      />
                      <MetricRow
                        label="Angle dièdre max"
                        value={`${diag.nurbs.maxEdgeAngleDeg.toFixed(4)}°`}
                      />
                      <MetricRow
                        label="Écart G0 max"
                        value={diag.nurbs.maxEdgeGap.toExponential(1)}
                      />
                      <MetricRow
                        label={`Écart moyen (${options.unit})`}
                        value={`${diag.nurbs.meanDeviation.toFixed(3)} (${((diag.nurbs.meanDeviation / Math.max(diag.nurbs.boundingDiagonal, 1e-9)) * 100).toFixed(2)} %)`}
                      />
                      <MetricRow
                        label={`Écart max (${options.unit})`}
                        value={`${diag.nurbs.maxDeviation.toFixed(3)} (${((diag.nurbs.maxDeviation / Math.max(diag.nurbs.boundingDiagonal, 1e-9)) * 100).toFixed(2)} %)`}
                      />
                      <MetricRow
                        label={`Écart RMS (${options.unit})`}
                        value={`${diag.nurbs.rmsDeviation.toFixed(3)} (${((diag.nurbs.rmsDeviation / Math.max(diag.nurbs.boundingDiagonal, 1e-9)) * 100).toFixed(2)} %)`}
                      />
                      <MetricRow
                        label={`Écart P95 (${options.unit})`}
                        value={diag.nurbs.p95Deviation.toFixed(3)}
                      />
                      <MetricRow
                        label={t.nurbsOutsideTol}
                        value={`${diag.nurbs.outsideTolerancePct.toFixed(2)} % (${diag.nurbs.outsideToleranceCount})`}
                      />
                      <MetricRow
                        label={t.nurbsFlippedNormals}
                        value={`${diag.nurbs.flippedNormalPct.toFixed(2)} % (${diag.nurbs.flippedNormalCount})`}
                      />
                      <MetricRow
                        label={t.nurbsInsideSurface}
                        value={`${diag.nurbs.insideSurfacePct.toFixed(2)} % (${diag.nurbs.insideSurfaceCount})`}
                      />
                      <MetricRow
                        label={t.nurbsRejectedCps}
                        value={String(diag.nurbs.rejectedControlPoints)}
                      />
                      <MetricRow
                        label={t.nurbsOobCps}
                        value={String(diag.nurbs.outOfBoundsControlPoints)}
                      />
                      <MetricRow
                        label={t.nurbsNonFiniteCps}
                        value={String(diag.nurbs.nonFiniteControlPoints)}
                      />
                      <MetricRow
                        label={t.nurbsRejectedQem}
                        value={String(diag.nurbs.rejectedQemCollapses)}
                      />
                      {diag.nurbs.fitIterationsRun !== undefined && (
                        <MetricRow
                          label={t.nurbsFitSummary}
                          value={`${diag.nurbs.fitIterationsRun}${diag.nurbs.fitStoppedEarly ? ' (stop)' : ''}${diag.nurbs.fitRejectedIterations ? ` · ${diag.nurbs.fitRejectedIterations} rb` : ''}`}
                        />
                      )}
                      <MetricRow
                        label="Erreur de volume"
                        value={`${diag.nurbs.relativeVolumeErrorPct >= 0 ? '+' : ''}${diag.nurbs.relativeVolumeErrorPct.toFixed(2)} %`}
                      />
                    </dl>

                    {diag.nurbs.longestEdges.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                        <h4 className="mb-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          {t.nurbsLongestEdges}
                        </h4>
                        <ul className="space-y-1 font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-300">
                          {diag.nurbs.longestEdges.slice(0, 5).map((edge, idx) => (
                            <li key={idx} className="flex justify-between gap-2">
                              <span className="text-slate-500">#{idx + 1}</span>
                              <span>
                                {edge.length.toFixed(3)} {options.unit} ({edge.ratioToMedian.toFixed(2)}×)
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {diag.nurbs.highDeviationZones.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                        <h4 className="mb-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          {t.nurbsHighDevZones}
                        </h4>
                        <ul className="space-y-1 font-mono tabular-nums text-[10px] text-slate-700 dark:text-slate-300">
                          {diag.nurbs.highDeviationZones.slice(0, 5).map((z, idx) => (
                            <li key={idx} className="flex justify-between gap-2">
                              <span className="truncate text-slate-500">
                                ({z.center.x.toFixed(1)}, {z.center.y.toFixed(1)}, {z.center.z.toFixed(1)})
                              </span>
                              <span className="shrink-0">
                                {z.maxDeviation.toFixed(3)} · n={z.sampleCount}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </section>
                )}

                {/* Topologie */}
                <section>
                  <h3 className="mb-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t.diagTopology}
                  </h3>
                  <dl className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    <MetricRow label="Arêtes totales" value={diag.totalEdges.toLocaleString('fr-FR')} />
                    <MetricRow label="Arêtes manifold" value={diag.manifoldEdges.toLocaleString('fr-FR')} />
                    <MetricRow label="Arêtes de bord" value={diag.boundaryEdges.toLocaleString('fr-FR')} />
                    <MetricRow label="Arêtes non-manifold" value={diag.nonManifoldEdges.toLocaleString('fr-FR')} />
                    <MetricRow label="Trous (boucles de bord)" value={String(diag.boundaryLoopCount)} />
                    <MetricRow label="Composantes connexes" value={String(diag.componentCount)} />
                    <MetricRow label="Composantes inversées" value={String(diag.flippedComponents)} />
                  </dl>
                </section>

                {/* Maillage */}
                <section>
                  <h3 className="mb-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t.diagMesh}
                  </h3>
                  <dl className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    <MetricRow
                      label="Sommets (avant / après)"
                      value={`${diag.verticesBeforeWeld} → ${diag.verticesAfterWeld}`}
                    />
                    <MetricRow
                      label="Triangles (avant / après)"
                      value={`${diag.trianglesBeforeClean} → ${diag.trianglesAfterClean}`}
                    />
                    <MetricRow label="Dégénérés retirés" value={String(diag.removedDegenerateTriangles)} />
                    <MetricRow label="Doublons retirés" value={String(diag.removedDuplicateTriangles)} />
                    <MetricRow label="Triangles de réparation" value={String(diag.filledHoleTriangles)} />
                  </dl>
                </section>

                {/* Géométrie */}
                <section>
                  <h3 className="mb-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t.diagGeometry}
                  </h3>
                  <dl className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    <MetricRow
                      label={`Volume signé (${options.unit}³)`}
                      value={diag.watertight ? diag.signedVolume.toFixed(4) : '—'}
                    />
                    <MetricRow
                      label={`Aire totale (${options.unit}²)`}
                      value={diag.surfaceArea.toFixed(4)}
                    />
                    <MetricRow
                      label={`Dimensions (${options.unit})`}
                      value={`${diag.boundingBox.sizeX.toFixed(2)} × ${diag.boundingBox.sizeY.toFixed(2)} × ${diag.boundingBox.sizeZ.toFixed(2)}`}
                    />
                    <MetricRow
                      label={`Diagonale (${options.unit})`}
                      value={diag.boundingBox.diagonal.toFixed(4)}
                    />
                  </dl>
                </section>

                {/* Entités SAT */}
                <section>
                  <h3 className="mb-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t.diagSat}
                  </h3>
                  <dl className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    <MetricRow label="Bodies / Lumps / Shells" value={`${diag.satBodyCount} / ${diag.satLumpCount} / ${diag.satShellCount}`} />
                    <MetricRow label="Faces" value={String(diag.satFaceCount)} />
                    <MetricRow label="Arêtes (edges)" value={String(diag.satEdgeCount)} />
                    <MetricRow label="Coedges" value={String(diag.satCoedgeCount)} />
                    <MetricRow label="Sommets (vertices)" value={String(diag.satVertexCount)} />
                    <MetricRow label="Enregistrements totaux" value={String(diag.satEntityCount)} />
                    <MetricRow label="Taille ASCII" value={formatBytes(diag.satByteSize)} />
                  </dl>
                </section>

                {/* Temps */}
                <section>
                  <h3 className="mb-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t.diagTimings}
                  </h3>
                  <dl className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    <MetricRow label="Parsing OBJ" value={formatDuration(diag.timings.parseMs)} />
                    <MetricRow label="Soudure & nettoyage" value={formatDuration(diag.timings.cleanMs)} />
                    <MetricRow label="Topologie & orientation" value={formatDuration(diag.timings.topologyMs)} />
                    <MetricRow label="Fusion coplanaire" value={formatDuration(diag.timings.coplanarMs)} />
                    <MetricRow label="Graphe B-rep + SAT" value={formatDuration(diag.timings.satBuildMs + diag.timings.satWriteMs)} />
                    <MetricRow label="Total" value={formatDuration(diag.timings.totalMs)} />
                  </dl>
                </section>
              </div>
            )}
          </>
        )}

        {activeTab === 'options' && (
          <div className="space-y-4">
            {/* Sélecteur de mode */}
            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.modeLabel}
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-1">
                <button
                  type="button"
                  onClick={() => update('mode', 'faceted')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    options.mode === 'faceted'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.modeFaceted}
                </button>
                <button
                  type="button"
                  onClick={() => update('mode', 'nurbs')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    options.mode === 'nurbs'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.modeNurbs}
                </button>
              </div>
            </div>

            {options.mode === 'nurbs' && (
              <div className="space-y-3 border-y border-slate-200 dark:border-slate-800 py-3">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {t.optNurbsTitle}
                </h3>

                <label className="block">
                  <span className="mb-1 block text-xs text-slate-700 dark:text-slate-300">
                    {t.optNurbsPatches}
                  </span>
                  <select
                    value={options.nurbsTargetPatches}
                    onChange={(e) => update('nurbsTargetPatches', Number(e.target.value))}
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    <option value={36}>36 (12 tri)</option>
                    <option value={60}>60 (20 tri)</option>
                    <option value={120}>120 (40 tri)</option>
                    <option value={240}>240 (80 tri)</option>
                    <option value={450}>450 (150 tri)</option>
                    <option value={900}>900 (300 tri)</option>
                    <option value={1200}>1200 (400 tri)</option>
                    <option value={1800}>1800 (600 tri)</option>
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1 block text-xs text-slate-700 dark:text-slate-300">
                    {t.optNurbsMaxDevPct}
                  </span>
                  <input
                    type="number"
                    min={0.2}
                    max={25}
                    step={0.1}
                    value={options.nurbsMaxDeviationPct}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 0.2 && v <= 25) {
                        update('nurbsMaxDeviationPct', v);
                      }
                    }}
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                  />
                  <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                    {t.optNurbsMaxDevDesc}
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.nurbsFitCage}
                    onChange={(e) => update('nurbsFitCage', e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-700"
                  />
                  <span className="text-xs">
                    <span className="block font-medium text-slate-800 dark:text-slate-200">
                      {t.optNurbsFit}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {t.optNurbsFitDesc}
                    </span>
                  </span>
                </label>

                {options.nurbsFitCage && (
                  <div className="grid grid-cols-2 gap-3 pl-6">
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-slate-600 dark:text-slate-400">
                        {t.optNurbsIterations}
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        step={1}
                        value={options.nurbsFittingIterations}
                        onChange={(e) => {
                          const v = Math.round(Number(e.target.value));
                          if (Number.isFinite(v) && v >= 1 && v <= 20) {
                            update('nurbsFittingIterations', v);
                          }
                        }}
                        className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                      />
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] text-slate-600 dark:text-slate-400">
                        {t.optNurbsFairness}
                      </span>
                      <input
                        type="number"
                        min={0.001}
                        max={1}
                        step="any"
                        value={options.nurbsFairnessWeight}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 0.001 && v <= 1) {
                            update('nurbsFairnessWeight', v);
                          }
                        }}
                        className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                      />
                    </label>
                  </div>
                )}

                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.nurbsPreserveVolume}
                    onChange={(e) => update('nurbsPreserveVolume', e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-700"
                  />
                  <span className="text-xs">
                    <span className="block font-medium text-slate-800 dark:text-slate-200">
                      {t.optNurbsPreserveVol}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {t.optNurbsPreserveVolDesc}
                    </span>
                  </span>
                </label>

                <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                  {t.optNurbsAcisNote}
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.optUnit}
                </span>
                <select
                  value={options.unit}
                  onChange={(e) => update('unit', e.target.value as SatUnit)}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  <option value="mm">mm (×1)</option>
                  <option value="cm">cm (×10)</option>
                  <option value="m">m (×1000)</option>
                  <option value="in">in (×25.4)</option>
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.optScale}
                </span>
                <input
                  type="number"
                  step="any"
                  min="0.000001"
                  value={options.scale}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v > 0) update('scale', v);
                  }}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                />
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.optWeldTol}
              </span>
              <input
                type="number"
                step="any"
                min="0"
                value={options.weldToleranceRelative}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0) update('weldToleranceRelative', v);
                }}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
              />
            </label>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-3">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.mergeCoplanar}
                  onChange={(e) => update('mergeCoplanar', e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-700"
                />
                <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  {t.optMergeCoplanar}
                </span>
              </label>

              {options.mergeCoplanar && (
                <label className="block pl-6">
                  <span className="mb-1 block text-xs text-slate-600 dark:text-slate-400">
                    {t.optCoplanarAngle}
                  </span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={options.coplanarAngleToleranceRad}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 0) update('coplanarAngleToleranceRad', v);
                    }}
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                  />
                </label>
              )}

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.separateBodiesPerObject}
                  onChange={(e) => update('separateBodiesPerObject', e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-700"
                />
                <span className="text-xs">
                  <span className="block font-medium text-slate-800 dark:text-slate-200">
                    {t.optSeparateBodies}
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    {t.optSeparateDesc}
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.repairHoles}
                  onChange={(e) => update('repairHoles', e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-700"
                />
                <span className="text-xs">
                  <span className="block font-medium text-slate-800 dark:text-slate-200">
                    {t.optRepairHoles}
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    {t.optRepairDesc}
                  </span>
                </span>
              </label>
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.optAcisVersion}
                  </span>
                  <select
                    value={options.acisVersion}
                    onChange={(e) => update('acisVersion', e.target.value as AcisVersion)}
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    <option value="700">ACIS 7.0 (700 ASM) — Revit 2021</option>
                    <option value="400">ACIS 4.0 (400)</option>
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.optLineEnding}
                  </span>
                  <select
                    value={options.lineEnding}
                    onChange={(e) => update('lineEnding', e.target.value as LineEnding)}
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    <option value={'\n'}>LF (\n)</option>
                    <option value={'\r\n'}>CRLF (\r\n)</option>
                  </select>
                </label>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.includeRecordIndices}
                  onChange={(e) => update('includeRecordIndices', e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-700"
                />
                <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  {t.optRecordIndices}
                </span>
              </label>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={onApplyOptions}
                className="w-full rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                {t.reconvertAll}
              </button>
              <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                {t.optApplyHint}
              </p>
            </div>

            {/* Rappel explicite des limites */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 space-y-1.5">
              <p className="font-semibold text-slate-700 dark:text-slate-300">{t.limitsTitle}</p>
              <p>{t.limitsFaceted}</p>
              <p>{t.limitsNurbs}</p>
              <p>{t.limitsMaterials}</p>
            </div>
          </div>
        )}

        {activeTab === 'log' && (
          <>
            {!result || result.logs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Aucun avertissement ni erreur enregistré pour ce fichier.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {result.logs.map((entry, idx) => (
                  <li key={`${entry.code}-${idx}`} className="flex items-start gap-2 py-2.5 text-xs">
                    {entry.level === 'error' ? (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                    ) : entry.level === 'warning' ? (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                    )}
                    <div className="min-w-0">
                      <p className="leading-snug text-slate-800 dark:text-slate-200">
                        {entry.message}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                        {entry.code}
                        {entry.line !== undefined ? ` · L${entry.line}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {activeTab === 'preview' && (
          <>
            {!result ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.emptyQueue}</p>
            ) : result.refused ? (
              <div className="rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-3 text-xs leading-relaxed text-red-900 dark:text-red-200">
                {t.nurbsRefusedSatPreview}
              </div>
            ) : (
              <pre className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre">
                {result.satPreview}
              </pre>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
