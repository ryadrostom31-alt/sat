/**
 * Utilitaires de téléchargement côté client (.sat individuel et archive .zip via fflate).
 */

import { strToU8, zipSync } from 'fflate';

export function objNameToSatName(filename: string): string {
  return filename.replace(/\.obj$/i, '') + '.sat';
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSatFile(chunks: string[], originalObjName: string): void {
  const blob = new Blob(chunks, { type: 'text/plain;charset=ascii' });
  triggerBlobDownload(blob, objNameToSatName(originalObjName));
}

export function downloadAllAsZip(
  items: { filename: string; chunks: string[] }[],
  zipName = 'facetsat-export.zip',
): void {
  const files: Record<string, Uint8Array> = {};
  const usedNames = new Map<string, number>();

  for (const item of items) {
    let satName = objNameToSatName(item.filename);
    const seen = usedNames.get(satName) ?? 0;
    usedNames.set(satName, seen + 1);
    if (seen > 0) {
      const dot = satName.lastIndexOf('.');
      satName = `${satName.slice(0, dot)}_${seen + 1}${satName.slice(dot)}`;
    }
    files[satName] = strToU8(item.chunks.join(''));
  }

  const zipped = zipSync(files, { level: 6 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const blob = new Blob([copy], { type: 'application/zip' });
  triggerBlobDownload(blob, zipName);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function formatDuration(ms: number): string {
  if (ms < 1) return '< 1 ms';
  if (ms < 1000) return `${ms.toFixed(1)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}
