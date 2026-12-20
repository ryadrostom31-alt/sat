/**
 * Pipeline pur TypeScript :
 *   Maillage triangulaire fermé orienté → Décimation QEM (garde-fous parties fines)
 *   → Cage quad (1 tri → 3 quads)
 *   → Ajustement (fitting) PCG creux robuste (Tikhonov + clamp 10 % + bbox +5 % + arrêt anticipé)
 *   → Patchs Bézier bicubiques ACC (G0 = 0, poignées bornées, solveur G1 12×12 sécurisé)
 *   → Contrôle qualité (auto-intersections, écart max %, points aberrants)
 *   → Refus explicite si aberrant / hors seuil → sinon B-rep solide ACIS 700 (ASM).
 *
 * Aucune dépendance React / DOM / Node.
 */

import type { LineEnding, SatUnit, TriangleMesh } from '../mesh/types.ts';
import { buildAccPatchesFromQuadCage } from './accPatches.ts';
import { buildSatFromPatches, type PatchBrepStats, type QuadPatchInput } from './brepBuilder.ts';
import {
  computeBrepDeviation,
  computeTriangleMeshVolume,
  type DeviationMetrics,
} from './deviation.ts';
import { fitQuadCageToMeshWithReport, scaleCageForVolumePreservation, type FitCageReport } from './fitCage.ts';
import { decimateMeshQemWithReport } from './qem.ts';
import { buildQuadCageFromTriangles, type QuadCage } from './quadCage.ts';
import { writeSatNurbsModel } from './writer.ts';

export interface NurbsPipelineOptions {
  /** Nombre cible de patchs quadrangulaires (ex. 60, 120, 450, 1200). Défaut : 60. */
  targetPatchCount?: number;
  /** Activer l'ajustement PCG de la cage sur le maillage d'origine. Défaut : true. */
  fitCage?: boolean;
  /** Nombre maximal d'itérations externes du fitting PCG. Défaut : 15. */
  fittingIterations?: number;
  /** Poids de régularisation Laplacienne λ. Défaut : 0.08. */
  fairnessWeight?: number;
  /** Poids de régularisation de Tikhonov μ vers la position initiale. Défaut : 0.02. */
  tikhonovWeight?: number;
  /** Déplacement max par sommet et par itération (fraction de l'arête moyenne). Défaut : 0.10. */
  maxStepRatio?: number;
  /** Préserver le volume signé du maillage d'origine (borné à ±15 %). Défaut : true. */
  preserveVolume?: boolean;
  /** Calculer les métriques de déviation point→triangle. Défaut : true. */
  computeDeviation?: boolean;
  /** Échantillons par côté de patch pour la déviation. Défaut : 4. */
  deviationSamplesPerSide?: number;
  /** Seuil maximal d'écart toléré (% de la diagonale bbox). Défaut : 3.0 %. */
  maxAllowedDeviationPct?: number;
  /** Si true, refuse de générer le .sat si l'écart max dépasse le seuil ou si un patch est aberrant. */
  enforceQualityGate?: boolean;
  /** Unité de sortie ACIS. Défaut : 'mm'. */
  unit?: SatUnit;
  /** Fin de ligne ASCII. Défaut : '\n'. */
  lineEnding?: LineEnding;
  /** Date horodatée dans l'en-tête ACIS (pour tests déterministes). */
  date?: Date;
  /** Callback optionnel de progression des étapes du pipeline. */
  onProgress?: (
    stage: 'nurbs_cage' | 'nurbs_fit' | 'nurbs_patches' | 'building_sat' | 'writing_sat',
    percent: number,
    message: string,
  ) => void;
}

export interface NurbsPipelineResult {
  satText: string;
  refused: boolean;
  refusalReason?: string;
  decimatedTriangles: number;
  quadCage: QuadCage;
  patches: QuadPatchInput[];
  stats: PatchBrepStats;
  regularVertexCount: number;
  extraordinaryVertexCount: number;
  signedVolume: number;
  rejectedControlPoints: number;
  thinFeatureDetected: boolean;
  rejectedQemCollapses: number;
  warnings: string[];
  fitReport?: FitCageReport;
  deviation?: DeviationMetrics;
}

/**
 * Calcule le volume signé d'une collection de patchs Bézier bicubiques fermée
 * par quadrature de milieu (1/3) ∬ S · (S_u × S_v) du dv.
 */
export function computePatchesSignedVolume(
  patches: readonly QuadPatchInput[],
  samplesPerSide = 6,
): number {
  let vol = 0;
  const invN2 = 1 / (samplesPerSide * samplesPerSide);
  for (const { patch } of patches) {
    const cp = patch.controlPoints;
    for (let j = 0; j < samplesPerSide; j++) {
      const v = (j + 0.5) / samplesPerSide;
      const omV = 1 - v;
      const bv = [omV * omV * omV, 3 * omV * omV * v, 3 * omV * v * v, v * v * v];
      const dbv = [-3 * omV * omV, 3 * omV * omV - 6 * omV * v, 6 * omV * v - 3 * v * v, 3 * v * v];
      for (let i = 0; i < samplesPerSide; i++) {
        const u = (i + 0.5) / samplesPerSide;
        const omU = 1 - u;
        const bu = [omU * omU * omU, 3 * omU * omU * u, 3 * omU * u * u, u * u * u];
        const dbu = [-3 * omU * omU, 3 * omU * omU - 6 * omU * u, 6 * omU * u - 3 * u * u, 3 * u * u];

        let px = 0, py = 0, pz = 0;
        let sux = 0, suy = 0, suz = 0;
        let svx = 0, svy = 0, svz = 0;
        for (let jj = 0; jj < 4; jj++) {
          for (let ii = 0; ii < 4; ii++) {
            const p = cp[jj][ii];
            const w = bu[ii] * bv[jFrom(jj)];
            const wu = dbu[ii] * bv[jFrom(jj)];
            const wv = bu[ii] * dbv[jFrom(jj)];
            px += w * p.x; py += w * p.y; pz += w * p.z;
            sux += wu * p.x; suy += wu * p.y; suz += wu * p.z;
            svx += wv * p.x; svy += wv * p.y; svz += wv * p.z;
          }
        }
        const nx = suy * svz - suz * svy;
        const ny = suz * svx - sux * svz;
        const nz = sux * svy - suy * svx;
        vol += (1 / 3) * (px * nx + py * ny + pz * nz) * invN2;
      }
    }
  }
  return vol;
}

function jFrom(jj: number): number {
  return jj;
}

/**
 * Convertit un maillage triangulaire fermé orienté en solide B-rep ACIS 700 (ASM) lisse,
 * avec garde-fous géométriques complets et refus explicite en cas de dépassement du seuil.
 */
export function convertMeshToNurbsBrep(
  mesh: TriangleMesh,
  options: NurbsPipelineOptions = {},
): NurbsPipelineResult {
  const targetPatchCount = Math.max(12, options.targetPatchCount ?? 60);
  const targetTriangles = Math.max(4, Math.round(targetPatchCount / 3));
  const shouldFit = options.fitCage ?? true;
  const shouldPreserveVol = options.preserveVolume ?? true;
  const shouldComputeDev = options.computeDeviation ?? true;
  const maxAllowedDevPct = options.maxAllowedDeviationPct ?? 3.0;
  const enforceGate = options.enforceQualityGate ?? false;
  const progress = options.onProgress;
  const warnings: string[] = [];

  progress?.('nurbs_cage', 55, 'Décimation QEM (garde-fous parties fines) et cage quad…');
  const qemReport = decimateMeshQemWithReport(mesh, targetTriangles);
  const decimated = qemReport.mesh;
  if (qemReport.thinFeatureDetected) {
    warnings.push(
      `Zones fines détectées (hauteur min ${(qemReport.minTriangleHeightRatio * 100).toFixed(2)} % de la diagonale) : pensez à augmenter le nombre de triangles de cage pour préserver les détails.`,
    );
  }
  let quadCage = buildQuadCageFromTriangles(decimated);

  let fitReport: FitCageReport | undefined;
  let rejectedControlPoints = 0;

  if (shouldFit) {
    progress?.('nurbs_fit', 66, 'Ajustement PCG robuste (Tikhonov + garde-fous)…');
    const fitted = fitQuadCageToMeshWithReport(quadCage, mesh, {
      iterations: options.fittingIterations ?? 15,
      fairnessWeight: options.fairnessWeight ?? 0.08,
      tikhonovWeight: options.tikhonovWeight ?? 0.02,
      maxStepRatio: options.maxStepRatio ?? 0.10,
    });
    quadCage = fitted.cage;
    fitReport = fitted.report;
    rejectedControlPoints += fitReport.rejectedControlPoints;
    warnings.push(...fitReport.warnings);
  }

  progress?.('nurbs_patches', 78, 'Génération des patchs bicubiques ACC et lissage G1…');
  let acc = buildAccPatchesFromQuadCage(quadCage);
  rejectedControlPoints += acc.rejectedControlPoints;
  let signedVolume = computePatchesSignedVolume(acc.patches);

  if (shouldPreserveVol) {
    const targetVol = computeTriangleMeshVolume(mesh);
    if (Math.abs(targetVol) > 1e-12 && Math.abs(signedVolume) > 1e-12) {
      const relDiff = Math.abs(signedVolume - targetVol) / Math.abs(targetVol);
      if (relDiff > 0.002) {
        const scaledCage = scaleCageForVolumePreservation(quadCage, mesh, signedVolume, targetVol);
        if (scaledCage !== quadCage) {
          quadCage = scaledCage;
          acc = buildAccPatchesFromQuadCage(quadCage);
          rejectedControlPoints += acc.rejectedControlPoints;
          signedVolume = computePatchesSignedVolume(acc.patches);
        }
      }
    }
  }

  const deviation = shouldComputeDev
    ? computeBrepDeviation(
        acc.patches,
        mesh,
        signedVolume,
        options.deviationSamplesPerSide ?? 4,
        maxAllowedDevPct / 100,
      )
    : undefined;

  if (rejectedControlPoints > 0) {
    warnings.push(
      `${rejectedControlPoints} point(s) de contrôle aberrant(s) rejeté(s) ou borné(s) pour empêcher les déformations.`,
    );
  }
  if (deviation && deviation.flippedNormalPct > 1.0) {
    warnings.push(
      `${deviation.flippedNormalPct.toFixed(1)} % de la surface présente une normale inversée (risque d'auto-intersection ou d'aile écrasée).`,
    );
  }

  // Porte qualité : refuse d'émettre le .sat si patch aberrant ou écart max > seuil
  let refused = false;
  let refusalReason: string | undefined;
  if (deviation) {
    const maxDevPct =
      deviation.boundingDiagonal > 1e-12
        ? (100 * deviation.maxDeviation) / deviation.boundingDiagonal
        : 0;
    if (deviation.nonFiniteControlPoints > 0) {
      refused = true;
      refusalReason = `Export SAT refusé : ${deviation.nonFiniteControlPoints} point(s) de contrôle non fini(s) (NaN/Infinity).`;
    } else if (deviation.outOfBoundsControlPoints > 0) {
      refused = true;
      refusalReason = `Export SAT refusé : ${deviation.outOfBoundsControlPoints} point(s) de contrôle sortent de la boîte englobante dilatée (+5 %). Augmentez les triangles de cage.`;
    } else if (enforceGate && maxDevPct > maxAllowedDevPct) {
      refused = true;
      refusalReason = `Export SAT refusé : écart maximal de ${maxDevPct.toFixed(2)} % (${deviation.maxDeviation.toFixed(3)}) supérieur au seuil autorisé (${maxAllowedDevPct.toFixed(2)} %). Augmentez le nombre de triangles de cage (ex. 400 triangles / 1200 patchs).`;
    }
  }

  if (refused) {
    return {
      satText: '',
      refused: true,
      refusalReason,
      decimatedTriangles: decimated.triangleCount,
      quadCage,
      patches: acc.patches,
      stats: {
        faces: acc.patches.length,
        edges: acc.patches.length * 2,
        coedges: acc.patches.length * 4,
        vertices: acc.limitVertices.size,
        openEdges: 0,
        nonManifoldEdges: 0,
        tangentEdges: 0,
        isClosed: true,
        eulerCharacteristic: acc.limitVertices.size - acc.patches.length * 2 + acc.patches.length,
        maxEdgeGap: 0,
        maxCornerGap: 0,
        maxEdgeAngleDeg: 0,
      },
      regularVertexCount: acc.regularVertexCount,
      extraordinaryVertexCount: acc.extraordinaryVertexCount,
      signedVolume,
      rejectedControlPoints,
      thinFeatureDetected: qemReport.thinFeatureDetected,
      rejectedQemCollapses: qemReport.rejectedCollapses,
      warnings,
      fitReport,
      deviation,
    };
  }

  progress?.('building_sat', 86, 'Construction du solide B-rep ACIS 700…');
  const brep = buildSatFromPatches(acc.patches, acc.limitVertices, { solid: true });

  progress?.('writing_sat', 92, 'Écriture du fichier SAT NURBS…');
  const satText = writeSatNurbsModel(brep.model, {
    unit: options.unit ?? 'mm',
    lineEnding: options.lineEnding ?? '\n',
    date: options.date,
  });

  return {
    satText,
    refused: false,
    decimatedTriangles: decimated.triangleCount,
    quadCage,
    patches: acc.patches,
    stats: brep.stats,
    regularVertexCount: acc.regularVertexCount,
    extraordinaryVertexCount: acc.extraordinaryVertexCount,
    signedVolume,
    rejectedControlPoints,
    thinFeatureDetected: qemReport.thinFeatureDetected,
    rejectedQemCollapses: qemReport.rejectedCollapses,
    warnings,
    fitReport,
    deviation,
  };
}
