/**
 * Application principale FacetSAT — convertisseur Wavefront .obj -> ACIS .sat (B-rep facetté).
 * Traitement 100 % côté client via Web Worker dédié.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FolderArchive, Globe, Moon, Sun } from 'lucide-react';
import {
  DEFAULT_CONVERSION_OPTIONS,
  type ConversionOptions,
} from './core/mesh/types.ts';
import type { WorkerRequest, WorkerResponse } from './workers/convert.worker.ts';
import { downloadAllAsZip, downloadSatFile } from './ui/download.ts';
import { FileQueue, type ConversionJob } from './ui/FileQueue.tsx';
import { SAMPLE_FIXTURES, type SampleFixture } from './ui/fixtures.ts';
import { getTranslations, type Locale } from './ui/i18n.ts';
import { InspectorPanel, type InspectorTab } from './ui/InspectorPanel.tsx';
import { SpecView } from './ui/SpecView.tsx';
import { Viewport3D } from './ui/Viewport3D.tsx';

type ActiveRoute = 'workspace' | 'spec';

function makeJobId(): string {
  return `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [locale, setLocale] = useState<Locale>('fr');
  const [route, setRoute] = useState<ActiveRoute>('workspace');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('diagnostics');
  const [options, setOptions] = useState<ConversionOptions>(DEFAULT_CONVERSION_OPTIONS);
  const [jobs, setJobs] = useState<ConversionJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  const workersRef = useRef<Map<string, Worker>>(new Map());
  const optionsRef = useRef<ConversionOptions>(options);
  optionsRef.current = options;

  const t = useMemo(() => getTranslations(locale), [locale]);

  // Synchronise la classe .dark sur <html> (Tailwind v4 @custom-variant dark)
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Nettoie tous les Web Workers au démontage
  useEffect(() => {
    const map = workersRef.current;
    return () => {
      for (const worker of map.values()) {
        worker.terminate();
      }
      map.clear();
    };
  }, []);

  const runWorkerJob = useCallback((job: ConversionJob, opts: ConversionOptions): void => {
    const prevWorker = workersRef.current.get(job.id);
    if (prevWorker) {
      prevWorker.terminate();
      workersRef.current.delete(job.id);
    }

    const worker = new Worker(new URL('./workers/convert.worker.ts', import.meta.url), {
      type: 'module',
    });
    workersRef.current.set(job.id, worker);

    setJobs((prev) =>
      prev.map((j) =>
        j.id === job.id
          ? {
              ...j,
              status: 'parsing',
              errorMessage: undefined,
              progress: { stage: 'parsing', percent: 5, message: 'Initialisation du worker…' },
            }
          : j,
      ),
    );

    worker.onmessage = (event: MessageEvent<WorkerResponse>): void => {
      const msg = event.data;
      if (msg.jobId !== job.id) return;

      if (msg.type === 'progress') {
        setJobs((prev) =>
          prev.map((j) =>
            j.id === job.id
              ? {
                  ...j,
                  status: msg.progress.stage === 'parsing' ? 'parsing' : 'converting',
                  progress: msg.progress,
                }
              : j,
          ),
        );
        return;
      }

      if (msg.type === 'done') {
        worker.terminate();
        workersRef.current.delete(job.id);
        setJobs((prev) =>
          prev.map((j) =>
            j.id === job.id
              ? {
                  ...j,
                  status: 'done',
                  progress: { stage: 'done', percent: 100, message: 'Conversion terminée.' },
                  result: msg.result,
                  errorMessage: undefined,
                }
              : j,
          ),
        );
        if (msg.result.refused) {
          setInspectorTab('diagnostics');
        }
        return;
      }

      if (msg.type === 'error') {
        worker.terminate();
        workersRef.current.delete(job.id);
        setJobs((prev) =>
          prev.map((j) =>
            j.id === job.id
              ? {
                  ...j,
                  status: 'error',
                  errorMessage: msg.message,
                }
              : j,
          ),
        );
      }
    };

    worker.onerror = (err: ErrorEvent): void => {
      worker.terminate();
      workersRef.current.delete(job.id);
      setJobs((prev) =>
        prev.map((j) =>
          j.id === job.id
            ? {
                ...j,
                status: 'error',
                errorMessage: err.message || 'Erreur inattendue du Web Worker.',
              }
            : j,
        ),
      );
    };

    const payload: WorkerRequest =
      job.source.kind === 'file'
        ? { type: 'convert-file', jobId: job.id, file: job.source.file, options: opts }
        : { type: 'convert-text', jobId: job.id, text: job.source.text, options: opts };

    worker.postMessage(payload);
  }, []);

  const handleAddFiles = useCallback(
    (fileList: FileList): void => {
      const added: ConversionJob[] = [];
      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        const job: ConversionJob = {
          id: makeJobId(),
          filename: file.name,
          fileSize: file.size,
          source: { kind: 'file', file },
          status: 'pending',
          progress: { stage: 'parsing', percent: 0, message: 'En attente…' },
        };
        added.push(job);
      }
      if (added.length === 0) return;

      setJobs((prev) => [...added, ...prev]);
      setSelectedJobId(added[0].id);
      setRoute('workspace');

      for (const job of added) {
        runWorkerJob(job, optionsRef.current);
      }
    },
    [runWorkerJob],
  );

  const handleLoadSample = useCallback(
    (fixture: SampleFixture): void => {
      const nextOpts: ConversionOptions = fixture.suggestedMode
        ? { ...optionsRef.current, mode: fixture.suggestedMode }
        : optionsRef.current;
      if (fixture.suggestedMode) {
        setOptions(nextOpts);
      }
      const job: ConversionJob = {
        id: makeJobId(),
        filename: fixture.filename,
        fileSize: fixture.content.length,
        source: { kind: 'text', text: fixture.content },
        status: 'pending',
        progress: { stage: 'parsing', percent: 0, message: 'En attente…' },
      };
      setJobs((prev) => [job, ...prev]);
      setSelectedJobId(job.id);
      setRoute('workspace');
      runWorkerJob(job, nextOpts);
    },
    [runWorkerJob],
  );

  const handleModeSwitch = useCallback(
    (mode: ConversionOptions['mode']): void => {
      const nextOpts: ConversionOptions = { ...optionsRef.current, mode };
      setOptions(nextOpts);
      if (selectedJobId) {
        const current = jobs.find((j) => j.id === selectedJobId);
        if (current) {
          runWorkerJob(current, nextOpts);
        }
      }
    },
    [jobs, selectedJobId, runWorkerJob],
  );

  // Charge automatiquement cube.obj au démarrage pour montrer un résultat immédiat
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    handleLoadSample(SAMPLE_FIXTURES[0]);
  }, [handleLoadSample]);

  const handleCancelJob = useCallback((id: string): void => {
    const worker = workersRef.current.get(id);
    if (worker) {
      worker.terminate();
      workersRef.current.delete(id);
    }
    setJobs((prev) =>
      prev.map((j) =>
        j.id === id
          ? {
              ...j,
              status: 'cancelled',
              progress: { stage: 'done', percent: 0, message: 'Annulé par l’utilisateur.' },
            }
          : j,
      ),
    );
  }, []);

  const handleRemoveJob = useCallback((id: string): void => {
    const worker = workersRef.current.get(id);
    if (worker) {
      worker.terminate();
      workersRef.current.delete(id);
    }
    setJobs((prev) => {
      const next = prev.filter((j) => j.id !== id);
      setSelectedJobId((cur) => (cur === id ? (next[0]?.id ?? null) : cur));
      return next;
    });
  }, []);

  const handleReconvertAll = useCallback((): void => {
    const opts = optionsRef.current;
    setJobs((current) => {
      for (const job of current) {
        runWorkerJob(job, opts);
      }
      return current;
    });
  }, [runWorkerJob]);

  const handleRetryWithMorePatches = useCallback(
    (targetPatches: number): void => {
      const nextOpts: ConversionOptions = {
        ...optionsRef.current,
        mode: 'nurbs',
        nurbsTargetPatches: targetPatches,
      };
      setOptions(nextOpts);
      if (selectedJobId) {
        const current = jobs.find((j) => j.id === selectedJobId);
        if (current) {
          runWorkerJob(current, nextOpts);
        }
      }
    },
    [jobs, selectedJobId, runWorkerJob],
  );

  const selectedJob = useMemo(
    () => jobs.find((j) => j.id === selectedJobId) ?? null,
    [jobs, selectedJobId],
  );

  const selectedCanDownload =
    selectedJob?.result !== undefined &&
    !selectedJob.result.refused &&
    selectedJob.result.satChunks.length > 0;

  const readyJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.status === 'done' &&
          j.result !== undefined &&
          !j.result.refused &&
          j.result.satChunks.length > 0,
      ),
    [jobs],
  );

  const handlePrimaryDownload = (): void => {
    if (selectedCanDownload && selectedJob?.result) {
      downloadSatFile(selectedJob.result.satChunks, selectedJob.filename);
    } else if (!selectedJob && readyJobs.length > 0 && readyJobs[0].result) {
      downloadSatFile(readyJobs[0].result.satChunks, readyJobs[0].filename);
    }
  };

  const handleDownloadZip = (): void => {
    if (readyJobs.length === 0) return;
    downloadAllAsZip(
      readyJobs.map((j) => ({
        filename: j.filename,
        chunks: j.result!.satChunks,
      })),
    );
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Bar : contrat strict en 3 zones */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-5">
        <button
          type="button"
          onClick={() => setRoute('workspace')}
          className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          {t.brand}
        </button>

        <nav className="hidden sm:flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => setRoute('workspace')}
            className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 dark:hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
              route === 'workspace'
                ? 'text-blue-700 dark:text-blue-400 underline underline-offset-8 decoration-2'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t.navWorkspace}
          </button>
          <button
            type="button"
            onClick={() => {
              setRoute('workspace');
              setInspectorTab('diagnostics');
            }}
            className="whitespace-nowrap shrink-0 text-slate-600 dark:text-slate-400 transition-colors hover:text-slate-900 dark:hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600"
          >
            {t.navDiagnostics}
          </button>
          <button
            type="button"
            onClick={() => setRoute('spec')}
            className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 dark:hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
              route === 'spec'
                ? 'text-blue-700 dark:text-blue-400 underline underline-offset-8 decoration-2'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t.navSpec}
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            disabled={!selectedCanDownload && (selectedJob !== null || readyJobs.length === 0)}
            onClick={handlePrimaryDownload}
            className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <Download className="h-3.5 w-3.5" />
            {t.downloadSat}
          </button>
        </div>
      </header>

      {/* Contenu principal */}
      {route === 'spec' ? (
        <main className="flex-1 overflow-hidden bg-white dark:bg-slate-950">
          <SpecView t={t} />
        </main>
      ) : (
        <main className="flex flex-1 flex-col overflow-hidden">
          {/* Barre d'outils secondaire de l'atelier (ZIP, langue, thème) */}
          <div className="flex h-10 shrink-0 items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-5 text-xs">
            <div className="flex items-center gap-2 min-w-0 text-slate-600 dark:text-slate-400">
              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                {selectedJob ? selectedJob.filename : t.brand}
              </span>
              {selectedJob?.result && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="whitespace-nowrap font-mono tabular-nums">
                    ACIS {options.acisVersion}
                  </span>
                  <span aria-hidden="true" className="hidden md:inline">·</span>
                  <span className="hidden md:inline whitespace-nowrap">
                    {selectedJob.result.diagnostics.bodyType === 'solid'
                      ? t.bodySolid
                      : selectedJob.result.diagnostics.bodyType === 'sheet'
                        ? t.bodySheet
                        : t.bodyMixed}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="hidden lg:inline">·</span>
              <span className="hidden lg:inline whitespace-nowrap text-slate-500">
                {t.localNotice}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Sélecteur de mode Facetté / Lisse (NURBS) dans la barre d'outils */}
              <div
                role="group"
                aria-label={t.modeLabel}
                className="flex items-center gap-0.5 rounded-md bg-slate-200/75 dark:bg-slate-800 p-0.5"
              >
                <button
                  type="button"
                  onClick={() => handleModeSwitch('faceted')}
                  className={`rounded-sm px-2.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    options.mode === 'faceted'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {t.modeFaceted}
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch('nurbs')}
                  className={`rounded-sm px-2.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    options.mode === 'nurbs'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {t.modeNurbs}
                </button>
              </div>
              {readyJobs.length > 1 && (
                <button
                  type="button"
                  onClick={handleDownloadZip}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  <FolderArchive className="h-3.5 w-3.5" />
                  {t.downloadZip} ({readyJobs.length})
                </button>
              )}

              <button
                type="button"
                onClick={() => setLocale((l) => (l === 'fr' ? 'en' : 'fr'))}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
                aria-label="Changer la langue / Switch language"
              >
                <Globe className="h-3.5 w-3.5" />
                {locale.toUpperCase()}
              </button>

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label={darkMode ? t.themeLight : t.themeDark}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">
                  {darkMode ? t.themeLight : t.themeDark}
                </span>
              </button>
            </div>
          </div>

          {/* Grille principale 3 colonnes (responsive : empilée sur petit écran) */}
          <div className="grid flex-1 grid-cols-1 lg:grid-cols-[300px_1fr_340px] overflow-y-auto lg:overflow-hidden">
            <div className="lg:h-full lg:overflow-hidden">
              <FileQueue
                jobs={jobs}
                selectedJobId={selectedJobId}
                locale={locale}
                t={t}
                onSelectJob={setSelectedJobId}
                onAddFiles={handleAddFiles}
                onLoadSample={handleLoadSample}
                onCancelJob={handleCancelJob}
                onRemoveJob={handleRemoveJob}
                onReconvertAll={handleReconvertAll}
              />
            </div>

            <div className="relative min-h-[380px] lg:min-h-0 lg:h-full">
              <Viewport3D
                preview={selectedJob?.result?.preview ?? null}
                bodyType={selectedJob?.result?.diagnostics.bodyType}
                unit={options.unit}
                darkMode={darkMode}
                t={t}
                onDropFiles={handleAddFiles}
              />
            </div>

            <div className="lg:h-full lg:overflow-hidden">
              <InspectorPanel
                activeTab={inspectorTab}
                onTabChange={setInspectorTab}
                job={selectedJob}
                options={options}
                onOptionsChange={setOptions}
                onApplyOptions={handleReconvertAll}
                onRetryWithMorePatches={handleRetryWithMorePatches}
                t={t}
              />
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
