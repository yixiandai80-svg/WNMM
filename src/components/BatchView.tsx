import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileDown,
  Loader2,
  Play,
  Square,
} from 'lucide-react';
import type { BookMeta, ChapterRecord } from '../types/novel';
import { parseChapterRangeInput } from '../services/translationClient';

export interface BatchProgressState {
  running: boolean;
  currentChapterNumber: number;
  completedCount: number;
  totalQueue: number;
  failedCount: number;
  livePreview: string;
  lastError?: string;
}

interface BatchViewProps {
  book: BookMeta | null;
  chapters: ChapterRecord[];
  hasApiKey: boolean;
  batchState: BatchProgressState;
  onStartBatch: (chapterIndices: number[]) => void;
  onStopBatch: () => void;
  onExportEpubRange: (
    chapterIndices: number[] | null,
    includeUntranslatedFallback: boolean
  ) => Promise<void>;
  onOpenApiSettings: () => void;
}

export const BatchView: React.FC<BatchViewProps> = ({
  book,
  chapters,
  hasApiKey,
  batchState,
  onStartBatch,
  onStopBatch,
  onExportEpubRange,
  onOpenApiSettings,
}) => {
  const [scopeMode, setScopeMode] = useState<'all' | 'range'>('range');
  const [rangeInput, setRangeInput] = useState('1-50');
  const [overwriteExisting, setOverwriteExisting] = useState(false);

  const [exportScope, setExportScope] = useState<'all' | 'range'>('all');
  const [exportRangeInput, setExportRangeInput] = useState('1-279');
  const [includeFallback, setIncludeFallback] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const selectedIndices = useMemo(() => {
    if (!book || chapters.length === 0) return [];
    let targetNums: number[];
    if (scopeMode === 'all') {
      targetNums = chapters.map((c) => c.chapterNumber);
    } else {
      targetNums = parseChapterRangeInput(rangeInput, chapters.length);
    }

    return targetNums
      .map((num) => num - 1)
      .filter((idx) => {
        const ch = chapters[idx];
        if (!ch) return false;
        if (!overwriteExisting && ch.status === 'translated') return false;
        return true;
      });
  }, [book, chapters, scopeMode, rangeInput, overwriteExisting]);

  const exportPreviewCount = useMemo(() => {
    if (chapters.length === 0) return 0;
    const subset =
      exportScope === 'all'
        ? chapters
        : parseChapterRangeInput(exportRangeInput, chapters.length)
            .map((n) => chapters[n - 1])
            .filter(Boolean);

    return subset.filter((ch) =>
      includeFallback ? true : Boolean(ch.translatedText?.trim())
    ).length;
  }, [chapters, exportScope, exportRangeInput, includeFallback]);

  if (!book) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center text-sm text-stone-500 dark:text-stone-400">
        Import an EPUB book first to run batch translation or export EPUBs.
      </div>
    );
  }

  const handleExport = async () => {
    setExportError(null);
    setIsExporting(true);
    try {
      const indices =
        exportScope === 'all'
          ? null
          : parseChapterRangeInput(exportRangeInput, chapters.length).map((n) => n - 1);
      await onExportEpubRange(indices, includeFallback);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setIsExporting(false);
    }
  };

  const pct =
    batchState.totalQueue > 0
      ? Math.round((batchState.completedCount / batchState.totalQueue) * 100)
      : 0;

  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-6 py-5 space-y-5">
      {/* Batch Translation Card */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 sm:p-6 space-y-5">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-stone-900 dark:text-stone-100">
            Batch Translation
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-stone-500 dark:text-stone-400">
            Translates chapters sequentially in ascending order. Each chapter automatically reads the immediately preceding translated chapter + this book&apos;s glossary and auto-saves on completion.
          </p>
        </div>

        {/* Scope Mode Segmented Tabs */}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-stone-100 dark:bg-stone-800 rounded-xl">
            <button
              type="button"
              disabled={batchState.running}
              onClick={() => setScopeMode('range')}
              className={`py-2.5 min-h-[42px] rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                scopeMode === 'range'
                  ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              Select Range (e.g. 1-279)
            </button>
            <button
              type="button"
              disabled={batchState.running}
              onClick={() => setScopeMode('all')}
              className={`py-2.5 min-h-[42px] rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                scopeMode === 'all'
                  ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              All Chapters ({chapters.length})
            </button>
          </div>

          {scopeMode === 'range' && (
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1.5">
                Chapter Numbers (supports ranges and commas: 1-279, or 5, 12, 40-80)
              </label>
              <input
                type="text"
                disabled={batchState.running}
                value={rangeInput}
                onChange={(e) => setRangeInput(e.target.value)}
                placeholder="1-279"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 font-mono text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-600/40"
              />
            </div>
          )}

          <label className="flex items-center gap-2.5 py-1 text-sm text-stone-700 dark:text-stone-300 cursor-pointer">
            <input
              type="checkbox"
              disabled={batchState.running}
              checked={overwriteExisting}
              onChange={(e) => setOverwriteExisting(e.target.checked)}
              className="w-4 h-4 accent-amber-700 rounded"
            />
            <span>Re-translate chapters that are already translated</span>
          </label>
        </div>

        {/* Live Progress or Start CTA */}
        {batchState.running ? (
          <div className="p-4 rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/20 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Translating Chapter {batchState.currentChapterNumber}...</span>
              </div>
              <span className="text-xs font-mono tabular-nums text-amber-800 dark:text-amber-300">
                {batchState.completedCount} / {batchState.totalQueue} ({pct}%)
              </span>
            </div>

            <div className="w-full h-2 bg-amber-200/70 dark:bg-amber-900/50 rounded-full overflow-hidden">
              <div
                className="h-full bg-amber-700 dark:bg-amber-500 transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>

            {batchState.livePreview && (
              <p className="text-xs text-stone-600 dark:text-stone-300 font-myanmar leading-relaxed line-clamp-3 bg-white/80 dark:bg-stone-900/80 p-3 rounded-xl border border-stone-200/70 dark:border-stone-800">
                {batchState.livePreview.slice(-300)}
              </p>
            )}

            <button
              type="button"
              onClick={onStopBatch}
              className="w-full py-3 min-h-[44px] rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Square className="w-4 h-4 fill-current" />
              <span>Pause / Stop Batch</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {batchState.lastError && (
              <div className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{batchState.lastError}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <span className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 font-mono tabular-nums">
                Ready to translate: {selectedIndices.length} chapter
                {selectedIndices.length === 1 ? '' : 's'}
              </span>

              {!hasApiKey ? (
                <button
                  type="button"
                  onClick={onOpenApiSettings}
                  className="px-5 py-3 min-h-[48px] rounded-xl bg-amber-800 text-white text-sm font-semibold cursor-pointer"
                >
                  Configure API Key First
                </button>
              ) : (
                <button
                  type="button"
                  disabled={selectedIndices.length === 0}
                  onClick={() => onStartBatch(selectedIndices)}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] rounded-xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-sm font-semibold transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Start Batch Translation</span>
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Export Translated Chapters as EPUB */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-stone-900 dark:text-stone-100">
              Export Translated Chapters as EPUB
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-stone-500 dark:text-stone-400">
              Bundle all chapters you have translated (whether individually or via batch) into a clean Myanmar EPUB file ready for Android readers.
            </p>
          </div>
          <FileDown className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-1" />
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-1 bg-stone-100 dark:bg-stone-800 rounded-xl">
          <button
            type="button"
            onClick={() => setExportScope('all')}
            className={`py-2.5 min-h-[40px] rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
              exportScope === 'all'
                ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                : 'text-stone-600 dark:text-stone-400'
            }`}
          >
            All Translated ({book.translatedCount})
          </button>
          <button
            type="button"
            onClick={() => setExportScope('range')}
            className={`py-2.5 min-h-[40px] rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
              exportScope === 'range'
                ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                : 'text-stone-600 dark:text-stone-400'
            }`}
          >
            Select Range
          </button>
        </div>

        {exportScope === 'range' && (
          <div>
            <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1.5">
              Chapters to Export (e.g. 1-279)
            </label>
            <input
              type="text"
              value={exportRangeInput}
              onChange={(e) => setExportRangeInput(e.target.value)}
              placeholder="1-279"
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 font-mono text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-600/40"
            />
          </div>
        )}

        <label className="flex items-center gap-2.5 py-1 text-sm text-stone-700 dark:text-stone-300 cursor-pointer">
          <input
            type="checkbox"
            checked={includeFallback}
            onChange={(e) => setIncludeFallback(e.target.checked)}
            className="w-4 h-4 accent-amber-700 rounded"
          />
          <span>Include original text for untranslated chapters in selection</span>
        </label>

        {exportError && (
          <p className="text-xs text-rose-600 dark:text-rose-400">{exportError}</p>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <span className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 font-mono tabular-nums">
            Chapters included: {exportPreviewCount}
          </span>
          <button
            type="button"
            disabled={isExporting || exportPreviewCount === 0}
            onClick={handleExport}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-40 cursor-pointer"
          >
            {isExporting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>Download .epub</span>
          </button>
        </div>
      </section>
    </div>
  );
};
