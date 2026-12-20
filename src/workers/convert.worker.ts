/// <reference lib="webworker" />

/**
 * Web Worker (module) exécutant le parsing streaming, le nettoyage, la topologie
 * et la sérialisation ACIS SAT hors du thread principal.
 * Transfère les TypedArrays d'aperçu 3D via Transferable (zéro copie).
 */

import { convertObjStreamToSat, convertObjStringToSat } from '../core/convert.ts';
import type { ConversionOptions, ConversionProgress, ConversionResult } from '../core/mesh/types.ts';

export type WorkerRequest =
  | {
      type: 'convert-file';
      jobId: string;
      file: File;
      options: ConversionOptions;
    }
  | {
      type: 'convert-text';
      jobId: string;
      text: string;
      options: ConversionOptions;
    };

export type WorkerResponse =
  | {
      type: 'progress';
      jobId: string;
      progress: ConversionProgress;
    }
  | {
      type: 'done';
      jobId: string;
      result: ConversionResult;
    }
  | {
      type: 'error';
      jobId: string;
      message: string;
    };

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<WorkerRequest>): Promise<void> => {
  const req = event.data;
  try {
    const onProgress = (progress: ConversionProgress): void => {
      const msg: WorkerResponse = {
        type: 'progress',
        jobId: req.jobId,
        progress,
      };
      ctx.postMessage(msg);
    };

    const result =
      req.type === 'convert-file'
        ? await convertObjStreamToSat(req.file.stream(), req.file.size, req.options, onProgress)
        : convertObjStringToSat(req.text, req.options, onProgress);

    // Transfère les buffers d'aperçu 3D sans copie vers le thread principal
    const transferables: Transferable[] = [
      result.preview.positions.buffer,
      result.preview.indices.buffer,
      result.preview.normals.buffer,
      result.preview.boundarySegments.buffer,
      result.preview.nonManifoldSegments.buffer,
    ];
    if (result.preview.nurbs) {
      transferables.push(
        result.preview.nurbs.positions.buffer,
        result.preview.nurbs.normals.buffer,
        result.preview.nurbs.indices.buffer,
        result.preview.nurbs.seamSegments.buffer,
        result.preview.nurbs.deviations.buffer,
      );
    }

    const doneMsg: WorkerResponse = {
      type: 'done',
      jobId: req.jobId,
      result,
    };
    ctx.postMessage(doneMsg, transferables);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur inconnue pendant la conversion.';
    const errMsg: WorkerResponse = {
      type: 'error',
      jobId: req.jobId,
      message,
    };
    ctx.postMessage(errMsg);
  }
};
