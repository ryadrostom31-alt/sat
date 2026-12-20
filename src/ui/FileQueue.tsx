/**
 * Colonne gauche : zone de dépôt .obj, file d'attente avec progression réelle
 * et exemples intégrés prêts à tester sans upload.
 */

import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileBox,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ConversionProgress, ConversionResult } from '../core/mesh/types.ts';
import { formatBytes, formatDuration } from './download.ts';
import { SAMPLE_FIXTURES, type SampleFixture } from './fixtures.ts';
import type { Locale, Translations } from './i18n.ts';

export type JobStatus = 'pending' | 'parsing' | 'converting' | 'done' | 'error' | 'cancelled';

export interface ConversionJob {
  id: string;
  filename: string;
  fileSize: number;
  source: { kind: 'file'; file: File } | { kind: 'text'; text: string };
  status: JobStatus;
  progress: ConversionProgress;
  result?: ConversionResult;
  errorMessage?: string;
}

interface FileQueueProps {
  jobs: ConversionJob[];
  selectedJobId: string | null;
  locale: Locale;
  t: Translations;
  onSelectJob: (id: string) => void;
  onAddFiles: (files: FileList) => void;
  onLoadSample: (fixture: SampleFixture) => void;
  onCancelJob: (id: string) => void;
  onRemoveJob: (id: string) => void;
  onReconvertAll: () => void;
}

export function FileQueue({
  jobs,
  selectedJobId,
  locale,
  t,
  onSelectJob,
  onAddFiles,
  onLoadSample,
  onCancelJob,
  onRemoveJob,
  onReconvertAll,
}: FileQueueProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const renderStatus = (job: ConversionJob) => {
    switch (job.status) {
      case 'pending':
        return <span className="text-slate-500 dark:text-slate-400">{t.statusPending}</span>;
      case 'parsing':
        return (
          <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400">
            <Loader2 className="h-3 w-3 animate-spin" />
            {t.statusParsing}
          </span>
        );
      case 'converting':
        return (
          <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400">
            <Loader2 className="h-3 w-3 animate-spin" />
            {t.statusConverting}
          </span>
        );
      case 'done':
        return (
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="h-3 w-3" />
            {t.statusOk}
          </span>
        );
      case 'error':
        return (
          <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400">
            <AlertCircle className="h-3 w-3" />
            {t.statusError}
          </span>
        );
      case 'cancelled':
        return <span className="text-slate-500 dark:text-slate-400">{t.statusCancelled}</span>;
    }
  };

  return (
    <aside className="flex h-full flex-col border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
      {/* Zone de dépôt */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800">
        <div
          role="button"
          tabIndex={0}
          aria-label={t.dropTitle}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files.length > 0) {
              onAddFiles(e.dataTransfer.files);
            }
          }}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
            dragActive
              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
              : 'border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/60 dark:bg-slate-900/40'
          }`}
        >
          <Upload className="mb-2 h-5 w-5 text-slate-500 dark:text-slate-400" strokeWidth={1.75} />
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t.dropTitle}
          </span>
          <span className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            {t.dropSubtitle}
          </span>
          <span className="mt-2 text-[11px] text-slate-500 dark:text-slate-500">
            {t.dropHint}
          </span>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".obj,text/plain"
          multiple
          className="sr-only"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
      </div>

      {/* File d'attente des fichiers */}
      <div className="flex-1 overflow-y-auto">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100 dark:border-slate-800/80">
          <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {t.queueTitle}
            {jobs.length > 0 && (
              <span className="ml-1.5 font-mono tabular-nums font-normal text-slate-500">
                · {jobs.length}
              </span>
            )}
          </h2>
          {jobs.length > 0 && (
            <button
              type="button"
              onClick={onReconvertAll}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <RefreshCw className="h-3 w-3" />
              {t.reconvertAll}
            </button>
          )}
        </div>

        {jobs.length === 0 ? (
          <p className="px-4 py-6 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {t.emptyQueue}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {jobs.map((job) => {
              const selected = job.id === selectedJobId;
              const isActive = job.status === 'parsing' || job.status === 'converting';
              return (
                <li key={job.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectJob(job.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectJob(job.id);
                      }
                    }}
                    className={`group flex flex-col gap-1.5 px-4 py-3 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-blue-600 ${
                      selected
                        ? 'bg-blue-50/75 dark:bg-slate-800/80'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileBox
                          className={`h-4 w-4 shrink-0 ${
                            selected
                              ? 'text-blue-700 dark:text-blue-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        />
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {job.filename}
                        </span>
                      </div>

                      {isActive ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCancelJob(job.id);
                          }}
                          title={t.cancel}
                          aria-label={`${t.cancel} ${job.filename}`}
                          className="shrink-0 rounded p-0.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-slate-100"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveJob(job.id);
                          }}
                          title={t.remove}
                          aria-label={`${t.remove} ${job.filename}`}
                          className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      {renderStatus(job)}
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {job.result
                          ? `${formatBytes(job.result.diagnostics.satByteSize)} · ${formatDuration(job.result.diagnostics.timings.totalMs)}`
                          : formatBytes(job.fileSize)}
                      </span>
                    </div>

                    {isActive && (
                      <div className="mt-0.5">
                        <div className="h-1 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                          <div
                            className="h-full bg-blue-700 dark:bg-blue-500 transition-all duration-150"
                            style={{ width: `${Math.max(5, job.progress.percent)}%` }}
                          />
                        </div>
                        <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {job.progress.message}
                        </p>
                      </div>
                    )}

                    {job.status === 'error' && job.errorMessage && (
                      <p className="text-[11px] leading-snug text-red-700 dark:text-red-400">
                        {job.errorMessage}
                      </p>
                    )}

                    {job.result && (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>{job.result.diagnostics.satFaceCount}F</span>
                        <span aria-hidden="true">·</span>
                        <span>{job.result.diagnostics.satEdgeCount}E</span>
                        <span aria-hidden="true">·</span>
                        <span>{job.result.diagnostics.satVertexCount}V</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans">
                          {job.result.diagnostics.bodyType === 'solid'
                            ? 'solid'
                            : job.result.diagnostics.bodyType === 'sheet'
                              ? 'sheet'
                              : 'mixed'}
                        </span>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Exemples intégrés */}
      <div className="border-t border-slate-200 dark:border-slate-800 p-4">
        <h3 className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
          {t.sampleTitle}
        </h3>
        <div className="grid grid-cols-2 gap-1.5">
          {SAMPLE_FIXTURES.map((fixture) => (
            <button
              key={fixture.id}
              type="button"
              onClick={() => onLoadSample(fixture)}
              className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-left text-xs text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors truncate focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {locale === 'fr' ? fixture.labelFr : fixture.labelEn}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
