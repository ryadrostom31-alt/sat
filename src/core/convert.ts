/**
 * Pipeline complet de conversion Wavefront .obj -> ACIS .sat (B-rep facetté).
 * Pur TypeScript, indépendant de React et du DOM (utilisable en Web Worker et en Node).
 */

import { buildPlanarFaces } from './mesh/coplanar.ts';
import {
  DEFAULT_CONVERSION_OPTIONS,
  computeBoundingBox,
  type ConversionOptions,
  type ConversionProgress,
  type ConversionResult,
  type DiagnosticLog,
  type PreviewGeometryData,
  type TriangleMesh,
} from './mesh/types.ts';
import { fixOrientationAndOptionallyRepair } from './mesh/validate.ts';
import { weldAndCleanMesh } from './mesh/weld.ts';
import { convertMeshToNurbsBrep } from './nurbs/pipeline.ts';
import { buildNurbsPreviewData } from './nurbs/previewMesh.ts';
import { parseObjStream, parseObjString, type ParseObjResult } from './obj/parser.ts';
import { buildSatModel } from './sat/builder.ts';
import { writeSatModel } from './sat/writer.ts';

export type ProgressCallback = (progress: ConversionProgress) => void;

const MAX_PREVIEW_TRIANGLES = 150_000;

/**
 * Construit les tableaux Float32 transférables pour l'aperçu 3D Three.js.
 */
function buildPreviewGeometry(
  mesh: TriangleMesh,
  boundarySegments: Float32Array,
  nonManifoldSegments: Float32Array,
): PreviewGeometryData {
  const bbox = computeBoundingBox(mesh.positions, mesh.vertexCount);
  const originalTriangleCount = mesh.triangleCount;
  const decimated = originalTriangleCount > MAX_PREVIEW_TRIANGLES;

  let positions: Float32Array;
  let indices: Uint32Array;

  if (!decimated) {
    positions = new Float32Array(mesh.vertexCount * 3);
    for (let i = 0; i < positions.length; i++) {
      positions[i] = mesh.positions[i];
    }
    indices = new Uint32Array(mesh.triangleCount * 3);
    indices.set(mesh.indices.subarray(0, mesh.triangleCount * 3));
  } else {
    // Sous-échantillonnage uniforme pour préserver la fluidité de l'aperçu 3D sans altérer le SAT exporté
    const step = Math.ceil(originalTriangleCount / MAX_PREVIEW_TRIANGLES);
    const keepCount = Math.ceil(originalTriangleCount / step);
    const outPos: number[] = [];
    const outIdx = new Uint32Array(keepCount * 3);
    const remap = new Int32Array(mesh.vertexCount);
    remap.fill(-1);
    let nextV = 0;
    let outT = 0;

    for (let t = 0; t < originalTriangleCount && outT < keepCount; t += step) {
      const o = t * 3;
      for (let k = 0; k < 3; k++) {
        const v = mesh.indices[o + k];
        let nv = remap[v];
        if (nv === -1) {
          nv = nextV++;
          remap[v] = nv;
          const vo = v * 3;
          outPos.push(mesh.positions[vo], mesh.positions[vo + 1], mesh.positions[vo + 2]);
        }
        outIdx[outT * 3 + k] = nv;
      }
      outT++;
    }
    positions = new Float32Array(outPos);
    indices = outIdx.subarray(0, outT * 3);
  }

  // Calcul des normales de sommets lisses pour le rendu studio
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    const acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    normals[a] += nx;
    normals[a + 1] += ny;
    normals[a + 2] += nz;
    normals[b] += nx;
    normals[b + 1] += ny;
    normals[b + 2] += nz;
    normals[c] += nx;
    normals[c + 1] += ny;
    normals[c + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i];
    const y = normals[i + 1];
    const z = normals[i + 2];
    const len = Math.sqrt(x * x + y * y + z * z);
    if (len > 1e-12) {
      normals[i] = x / len;
      normals[i + 1] = y / len;
      normals[i + 2] = z / len;
    }
  }

  return {
    positions,
    indices,
    normals,
    boundarySegments,
    nonManifoldSegments,
    boundingBox: bbox,
    decimated,
    originalTriangleCount,
  };
}

/**
 * Exécute le pipeline de conversion à partir d'un ParseObjResult déjà parsé.
 */
export function convertParsedMeshToSat(
  parsed: ParseObjResult,
  rawOptions?: Partial<ConversionOptions>,
  onProgress?: ProgressCallback,
): ConversionResult {
  const totalStart = performance.now();
  const options: ConversionOptions = { ...DEFAULT_CONVERSION_OPTIONS, ...rawOptions };
  const logs: DiagnosticLog[] = [...parsed.logs];

  if (parsed.mesh.triangleCount === 0) {
    logs.push({
      level: 'error',
      code: 'EMPTY_MESH',
      message: 'Aucun triangle valide trouvé dans le fichier OBJ.',
    });
  }

  if (parsed.mesh.triangleCount > options.maxTrianglesWarning) {
    logs.push({
      level: 'warning',
      code: 'LARGE_MESH',
      message: `Maillage très volumineux (${parsed.mesh.triangleCount.toLocaleString('fr-FR')} triangles) : le fichier SAT facetté risque d'être très lourd.`,
    });
  }

  // 1. Soudure et nettoyage
  onProgress?.({ stage: 'welding', percent: 35, message: 'Soudure des sommets et nettoyage…' });
  const cleanStart = performance.now();
  const weldRes = weldAndCleanMesh(parsed.mesh, options.weldToleranceRelative);
  const cleanMs = performance.now() - cleanStart;

  if (weldRes.removedDegenerateTriangles > 0) {
    logs.push({
      level: 'warning',
      code: 'DEGENERATE_REMOVED',
      message: `${weldRes.removedDegenerateTriangles} triangle(s) dégénéré(s) supprimé(s).`,
    });
  }
  if (weldRes.removedDuplicateTriangles > 0) {
    logs.push({
      level: 'warning',
      code: 'DUPLICATES_REMOVED',
      message: `${weldRes.removedDuplicateTriangles} face(s) dupliquée(s) supprimée(s).`,
    });
  }

  // 2. Topologie, harmonisation d'orientation et réparation optionnelle
  onProgress?.({ stage: 'orientation', percent: 52, message: 'Analyse topologique et orientation…' });
  const topoStart = performance.now();
  const orientRes = fixOrientationAndOptionallyRepair(weldRes.mesh, options.repairHoles);
  const topologyMs = performance.now() - topoStart;

  if (orientRes.filledHoleTriangles > 0) {
    logs.push({
      level: 'info',
      code: 'HOLES_REPAIRED',
      message: `${orientRes.filledHoleTriangles} triangle(s) ajouté(s) pour combler les trous simples.`,
    });
  }
  if (orientRes.flippedComponents > 0) {
    logs.push({
      level: 'info',
      code: 'NORMALS_FLIPPED',
      message: `${orientRes.flippedComponents} composante(s) fermée(s) inversée(s) pour orienter les normales vers l'extérieur.`,
    });
  }

  const topoReport = orientRes.topology.report;
  const isWatertight = topoReport.boundaryEdges === 0 && topoReport.nonManifoldEdges === 0 && orientRes.mesh.triangleCount > 0;
  const isManifold = topoReport.nonManifoldEdges === 0;

  if (topoReport.boundaryEdges > 0) {
    logs.push({
      level: 'warning',
      code: 'OPEN_MESH',
      message: `Maillage ouvert (${topoReport.boundaryEdges} arêtes de bord, ${topoReport.boundaryLoopCount} trou(s)) : exporté en sheet body (faces double face).`,
    });
  }
  if (topoReport.nonManifoldEdges > 0) {
    logs.push({
      level: 'error',
      code: 'NON_MANIFOLD',
      message: `Arêtes non-manifold détectées (${topoReport.nonManifoldEdges}) : certaines arêtes sont partagées par plus de 2 faces.`,
    });
  }

  // Branche Lisse (NURBS) — exige un maillage fermé et manifold
  if (options.mode === 'nurbs') {
    if (orientRes.mesh.triangleCount === 0) {
      throw new Error('Aucun triangle valide trouvé dans le fichier OBJ.');
    }
    if (!isManifold) {
      throw new Error(
        `Le mode Lisse (NURBS) exige un maillage manifold (${topoReport.nonManifoldEdges} arête(s) non-manifold détectée(s)). Utilisez le mode Facetté pour inspecter ce fichier.`,
      );
    }
    if (!isWatertight) {
      throw new Error(
        `Le mode Lisse (NURBS) exige un maillage fermé (${topoReport.boundaryEdges} arête(s) de bord, ${topoReport.boundaryLoopCount} trou(s)). Activez « Combler les trous simples » ou passez en mode Facetté.`,
      );
    }
    if (options.acisVersion === '400') {
      logs.push({
        level: 'info',
        code: 'NURBS_FORCE_ACIS700',
        message: 'Le mode Lisse (NURBS) émet toujours au format ACIS 7.0 (700 ASM), validé pour Revit 2021.',
      });
    }

    const nurbsStart = performance.now();
    const samplesPerSide = 4;
    const nurbsRes = convertMeshToNurbsBrep(orientRes.mesh, {
      targetPatchCount: options.nurbsTargetPatches,
      fitCage: options.nurbsFitCage,
      fittingIterations: options.nurbsFittingIterations,
      fairnessWeight: options.nurbsFairnessWeight,
      preserveVolume: options.nurbsPreserveVolume,
      maxAllowedDeviationPct: options.nurbsMaxDeviationPct,
      enforceQualityGate: true,
      computeDeviation: true,
      deviationSamplesPerSide: samplesPerSide,
      unit: options.unit,
      lineEnding: options.lineEnding,
      onProgress: (stage, percent, message) => {
        onProgress?.({ stage, percent, message });
      },
    });
    const nurbsMs = performance.now() - nurbsStart;

    const bbox = computeBoundingBox(orientRes.mesh.positions, orientRes.mesh.vertexCount);
    const preview = buildPreviewGeometry(
      orientRes.mesh,
      topoReport.boundarySegments,
      topoReport.nonManifoldSegments,
    );
    preview.nurbs = buildNurbsPreviewData(nurbsRes.patches, nurbsRes.deviation, samplesPerSide);
    if (nurbsRes.refused) {
      preview.nurbs.autoHeatmap = true;
    }

    for (const w of nurbsRes.warnings) {
      logs.push({
        level: 'warning',
        code: 'NURBS_WARNING',
        message: w,
      });
    }

    const V = nurbsRes.stats.vertices;
    const E = nurbsRes.stats.edges;
    const F = nurbsRes.stats.faces;

    let satChunks: string[] = [];
    let satPreview = '';
    let satByteSize = 0;
    let entityLines = 0;

    if (nurbsRes.refused) {
      logs.push({
        level: 'error',
        code: 'NURBS_REFUSED',
        message:
          nurbsRes.refusalReason ??
          'Export SAT refusé : écart maximal dépassé ou patch aberrant détecté.',
      });
      onProgress?.({
        stage: 'done',
        percent: 100,
        message: 'Export refusé — inspectez la carte thermique.',
      });
    } else {
      satChunks = [nurbsRes.satText];
      satByteSize = new TextEncoder().encode(nurbsRes.satText).byteLength;
      satPreview = nurbsRes.satText.split(/\r?\n/).slice(0, 80).join('\n');
      entityLines = nurbsRes.satText.split(/\r?\n/).filter((l) => l.trimEnd().endsWith('#')).length;
      logs.push({
        level: 'info',
        code: 'NURBS_BUILT',
        message: `Solide lisse NURBS généré : ${F} patchs bicubiques, ${nurbsRes.stats.tangentEdges}/${E} arêtes tangentes (angle max ${nurbsRes.stats.maxEdgeAngleDeg.toFixed(3)}°).`,
      });
      onProgress?.({ stage: 'done', percent: 100, message: 'Conversion lisse terminée.' });
    }

    return {
      satChunks,
      satPreview,
      parseStats: parsed.stats,
      logs,
      preview,
      refused: nurbsRes.refused,
      refusalReason: nurbsRes.refusalReason,
      diagnostics: {
        mode: 'nurbs',
        verticesBeforeWeld: weldRes.verticesBeforeWeld,
        verticesAfterWeld: weldRes.verticesAfterWeld,
        trianglesBeforeClean: weldRes.trianglesBeforeClean,
        trianglesAfterClean: weldRes.trianglesAfterClean,
        removedDegenerateTriangles: weldRes.removedDegenerateTriangles,
        removedDuplicateTriangles: weldRes.removedDuplicateTriangles,
        filledHoleTriangles: orientRes.filledHoleTriangles,
        flippedComponents: orientRes.flippedComponents,
        totalEdges: topoReport.totalEdges,
        boundaryEdges: topoReport.boundaryEdges,
        manifoldEdges: topoReport.manifoldEdges,
        nonManifoldEdges: topoReport.nonManifoldEdges,
        boundaryLoopCount: topoReport.boundaryLoopCount,
        componentCount: topoReport.components.length,
        watertight: true,
        isManifold: true,
        bodyType: 'solid',
        signedVolume: nurbsRes.signedVolume,
        surfaceArea: orientRes.surfaceArea,
        boundingBox: bbox,
        eulerCharacteristic: V - E + F,
        satFaceCount: nurbsRes.refused ? 0 : F,
        satEdgeCount: nurbsRes.refused ? 0 : E,
        satVertexCount: nurbsRes.refused ? 0 : V,
        satCoedgeCount: nurbsRes.refused ? 0 : nurbsRes.stats.coedges,
        satBodyCount: nurbsRes.refused ? 0 : 1,
        satLumpCount: nurbsRes.refused ? 0 : 1,
        satShellCount: nurbsRes.refused ? 0 : 1,
        satEntityCount: entityLines,
        satByteSize,
        nurbs: nurbsRes.deviation
          ? {
              patchCount: F,
              decimatedTriangles: nurbsRes.decimatedTriangles,
              regularVertexCount: nurbsRes.regularVertexCount,
              extraordinaryVertexCount: nurbsRes.extraordinaryVertexCount,
              tangentEdges: nurbsRes.stats.tangentEdges,
              totalEdges: E,
              maxEdgeAngleDeg: nurbsRes.stats.maxEdgeAngleDeg,
              maxEdgeGap: nurbsRes.stats.maxEdgeGap,
              sampleCount: nurbsRes.deviation.sampleCount,
              maxDeviation: nurbsRes.deviation.maxDeviation,
              meanDeviation: nurbsRes.deviation.meanDeviation,
              rmsDeviation: nurbsRes.deviation.rmsDeviation,
              p95Deviation: nurbsRes.deviation.p95Deviation,
              meshVolume: nurbsRes.deviation.meshVolume,
              nurbsVolume: nurbsRes.deviation.nurbsVolume,
              relativeVolumeErrorPct: nurbsRes.deviation.relativeVolumeErrorPct,
              boundingDiagonal: bbox.diagonal,
              rejectedControlPoints: nurbsRes.rejectedControlPoints,
              rejectedQemCollapses: nurbsRes.rejectedQemCollapses,
              thinFeatureDetected: nurbsRes.thinFeatureDetected,
              outsideToleranceCount: nurbsRes.deviation.outsideToleranceCount,
              outsideTolerancePct: nurbsRes.deviation.outsideTolerancePct,
              flippedNormalCount: nurbsRes.deviation.flippedNormalCount,
              flippedNormalPct: nurbsRes.deviation.flippedNormalPct,
              insideSurfaceCount: nurbsRes.deviation.insideSurfaceCount,
              insideSurfacePct: nurbsRes.deviation.insideSurfacePct,
              outOfBoundsControlPoints: nurbsRes.deviation.outOfBoundsControlPoints,
              nonFiniteControlPoints: nurbsRes.deviation.nonFiniteControlPoints,
              highDeviationZones: nurbsRes.deviation.highDeviationZones,
              longestEdges: nurbsRes.deviation.longestEdges,
              warnings: nurbsRes.warnings,
              fitIterationsRun: nurbsRes.fitReport?.iterationsRun,
              fitStoppedEarly: nurbsRes.fitReport?.stoppedEarly,
              fitRejectedIterations: nurbsRes.fitReport?.rejectedIterations,
              refused: nurbsRes.refused,
              refusalReason: nurbsRes.refusalReason,
            }
          : undefined,
        timings: {
          parseMs: parsed.stats.parseTimeMs,
          cleanMs,
          topologyMs,
          coplanarMs: 0,
          satBuildMs: nurbsMs,
          satWriteMs: 0,
          totalMs: performance.now() - totalStart,
        },
      },
    };
  }

  // 3. Fusion coplanaire optionnelle
  onProgress?.({ stage: 'coplanar', percent: 68, message: 'Regroupement des faces coplanaires…' });
  const copStart = performance.now();
  const planarFaces = buildPlanarFaces(
    orientRes.mesh,
    orientRes.topology,
    options.mergeCoplanar,
    options.coplanarAngleToleranceRad,
  );
  const coplanarMs = performance.now() - copStart;

  // 4. Construction du graphe B-rep ACIS
  onProgress?.({ stage: 'building_sat', percent: 82, message: 'Construction du graphe B-rep ACIS…' });
  const buildStart = performance.now();
  const satModel = buildSatModel({
    mesh: orientRes.mesh,
    faces: planarFaces,
    componentClosed: orientRes.componentClosed,
    componentManifold: orientRes.componentManifold,
    separateBodiesPerObject: options.separateBodiesPerObject,
  });
  const satBuildMs = performance.now() - buildStart;

  // 5. Sérialisation ASCII SAT
  onProgress?.({ stage: 'writing_sat', percent: 94, message: 'Écriture du fichier SAT ASCII…' });
  const writeStart = performance.now();
  const satText = writeSatModel(satModel, {
    acisVersion: options.acisVersion,
    unit: options.unit,
    lineEnding: options.lineEnding,
    includeRecordIndices: options.includeRecordIndices,
  });
  const satWriteMs = performance.now() - writeStart;

  const bbox = computeBoundingBox(orientRes.mesh.positions, orientRes.mesh.vertexCount);
  const bodyType: 'solid' | 'sheet' | 'mixed' =
    satModel.hasSolidShell && satModel.hasSheetShell
      ? 'mixed'
      : satModel.hasSolidShell
        ? 'solid'
        : 'sheet';

  const V = satModel.counts.vertices;
  const E = satModel.counts.edges;
  const F = satModel.counts.faces;

  const preview = buildPreviewGeometry(
    orientRes.mesh,
    topoReport.boundarySegments,
    topoReport.nonManifoldSegments,
  );

  onProgress?.({ stage: 'done', percent: 100, message: 'Conversion terminée.' });

  return {
    satChunks: satText.chunks,
    satPreview: satText.preview,
    parseStats: parsed.stats,
    logs,
    preview,
    diagnostics: {
      mode: 'faceted',
      verticesBeforeWeld: weldRes.verticesBeforeWeld,
      verticesAfterWeld: weldRes.verticesAfterWeld,
      trianglesBeforeClean: weldRes.trianglesBeforeClean,
      trianglesAfterClean: weldRes.trianglesAfterClean,
      removedDegenerateTriangles: weldRes.removedDegenerateTriangles,
      removedDuplicateTriangles: weldRes.removedDuplicateTriangles,
      filledHoleTriangles: orientRes.filledHoleTriangles,
      flippedComponents: orientRes.flippedComponents,
      totalEdges: topoReport.totalEdges,
      boundaryEdges: topoReport.boundaryEdges,
      manifoldEdges: topoReport.manifoldEdges,
      nonManifoldEdges: topoReport.nonManifoldEdges,
      boundaryLoopCount: topoReport.boundaryLoopCount,
      componentCount: topoReport.components.length,
      watertight: isWatertight,
      isManifold,
      bodyType,
      signedVolume: orientRes.signedVolume,
      surfaceArea: orientRes.surfaceArea,
      boundingBox: bbox,
      eulerCharacteristic: V - E + F,
      satFaceCount: F,
      satEdgeCount: E,
      satVertexCount: V,
      satCoedgeCount: satModel.counts.coedges,
      satBodyCount: satModel.counts.bodies,
      satLumpCount: satModel.counts.lumps,
      satShellCount: satModel.counts.shells,
      satEntityCount: satModel.entities.length,
      satByteSize: satText.byteSize,
      timings: {
        parseMs: parsed.stats.parseTimeMs,
        cleanMs,
        topologyMs,
        coplanarMs,
        satBuildMs,
        satWriteMs,
        totalMs: performance.now() - totalStart,
      },
    },
  };
}

/**
 * Convertit un contenu OBJ (chaîne) directement en résultat SAT.
 */
export function convertObjStringToSat(
  objText: string,
  rawOptions?: Partial<ConversionOptions>,
  onProgress?: ProgressCallback,
): ConversionResult {
  const options: ConversionOptions = { ...DEFAULT_CONVERSION_OPTIONS, ...rawOptions };
  onProgress?.({ stage: 'parsing', percent: 10, message: 'Lecture du fichier OBJ…' });
  const parsed = parseObjString(objText, options.scale);
  return convertParsedMeshToSat(parsed, options, onProgress);
}

/**
 * Convertit un flux OBJ (File.stream()) en résultat SAT.
 */
export async function convertObjStreamToSat(
  stream: ReadableStream<Uint8Array>,
  totalBytes: number,
  rawOptions?: Partial<ConversionOptions>,
  onProgress?: ProgressCallback,
): Promise<ConversionResult> {
  const options: ConversionOptions = { ...DEFAULT_CONVERSION_OPTIONS, ...rawOptions };
  const parsed = await parseObjStream(stream, totalBytes, options.scale, {
    onProgress: (read, total) => {
      const pct = total > 0 ? Math.min(30, Math.round((read / total) * 30)) : 15;
      onProgress?.({
        stage: 'parsing',
        percent: pct,
        message: `Lecture OBJ (${pct > 0 ? Math.round((read / total) * 100) : 0} %)…`,
      });
    },
  });
  return convertParsedMeshToSat(parsed, options, onProgress);
}
