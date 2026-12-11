import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, Plus, Trash2, X } from 'lucide-react';
import type { ChapterRecord } from '../types/novel';

export interface ManualChapterDraft {
  title: string;
  originalText: string;
}

interface AddChapterModalProps {
  isOpen: boolean;
  bookTitle: string;
  nextChapterNumber: number;
  editingChapter: ChapterRecord | null;
  onClose: () => void;
  onAddChapters: (chapters: ManualChapterDraft[]) => void;
  onUpdateChapter: (chapterIndex: number, draft: ManualChapterDraft) => void;
  onDeleteChapter: (chapterIndex: number) => void;
}

const CHAPTER_HEADING_REGEX =
  /^(?:chapter\s+\d+|ch\.?\s*\d+|episode\s+\d+|part\s+\d+|第\s*[0-9零一二三四五六七八九十百千万]+\s*[章回节]|===+\s*.+\s*===+)$/i;

const INLINE_HEADING_REGEX =
  /^(?:chapter\s+\d+\s*[:：.-]?.*|ch\.?\s*\d+\s*[:：.-]?.*|episode\s+\d+\s*[:：.-]?.*|第\s*[0-9零一二三四五六七八九十百千万]+\s*[章回节].*)$/i;

function splitBulkTextIntoChapters(
  rawText: string,
  startingNumber: number
): ManualChapterDraft[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Support explicit divider lines like ---CHAPTER--- or ===
  if (/^\s*={4,}\s*$/m.test(normalized)) {
    const blocks = normalized
      .split(/^\s*={4,}\s*$/m)
      .map((b) => b.trim())
      .filter(Boolean);
    if (blocks.length > 1) {
      return blocks.map((block, idx) => {
        const lines = block.split('\n');
        const firstLine = lines[0]?.trim() || '';
        const body = lines.slice(1).join('\n').trim();
        if (firstLine && firstLine.length <= 120 && body) {
          return { title: firstLine, originalText: body };
        }
        return {
          title: `Chapter ${startingNumber + idx}`,
          originalText: block,
        };
      });
    }
  }

  // Detect chapter heading lines (Chapter 1: ..., Ch. 2 ..., 第1章 ...)
  const lines = normalized.split('\n');
  const detected: ManualChapterDraft[] = [];
  let currentTitle = '';
  let currentLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const isHeading =
      trimmed.length > 0 &&
      trimmed.length <= 120 &&
      (CHAPTER_HEADING_REGEX.test(trimmed) || INLINE_HEADING_REGEX.test(trimmed));

    if (isHeading) {
      if (currentLines.join('\n').trim()) {
        detected.push({
          title: currentTitle || `Chapter ${startingNumber + detected.length}`,
          originalText: currentLines.join('\n').trim(),
        });
      }
      currentTitle = trimmed;
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }

  if (currentLines.join('\n').trim()) {
    detected.push({
      title: currentTitle || `Chapter ${startingNumber + detected.length}`,
      originalText: currentLines.join('\n').trim(),
    });
  }

  if (detected.length > 0) {
    return detected;
  }

  return [
    {
      title: `Chapter ${startingNumber}`,
      originalText: normalized,
    },
  ];
}

export const AddChapterModal: React.FC<AddChapterModalProps> = ({
  isOpen,
  bookTitle,
  nextChapterNumber,
  editingChapter,
  onClose,
  onAddChapters,
  onUpdateChapter,
  onDeleteChapter,
}) => {
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [title, setTitle] = useState('');
  const [originalText, setOriginalText] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const txtInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setConfirmDelete(false);
    if (editingChapter) {
      setMode('single');
      setTitle(editingChapter.title);
      setOriginalText(editingChapter.originalText);
      setBulkText('');
    } else {
      setMode('single');
      setTitle(`Chapter ${nextChapterNumber}`);
      setOriginalText('');
      setBulkText('');
    }
  }, [isOpen, editingChapter, nextChapterNumber]);

  const bulkPreview = useMemo(() => {
    if (mode !== 'bulk' || !bulkText.trim()) return [];
    return splitBulkTextIntoChapters(bulkText, nextChapterNumber);
  }, [mode, bulkText, nextChapterNumber]);

  if (!isOpen) return null;

  const handleLoadTxtFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setError(null);
    if (mode === 'bulk') {
      setBulkText(text);
    } else {
      setOriginalText(text);
      if (!title.trim() || title === `Chapter ${nextChapterNumber}`) {
        const cleanFileTitle = file.name.replace(/\.(txt|md)$/i, '').trim();
        if (cleanFileTitle) setTitle(cleanFileTitle);
      }
    }
    e.target.value = '';
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (editingChapter) {
      if (!originalText.trim()) {
        setError('Chapter text cannot be empty.');
        return;
      }
      onUpdateChapter(editingChapter.index, {
        title: title.trim() || `Chapter ${editingChapter.chapterNumber}`,
        originalText: originalText.trim(),
      });
      onClose();
      return;
    }

    if (mode === 'single') {
      if (!originalText.trim()) {
        setError('Please paste or type the chapter text.');
        return;
      }
      onAddChapters([
        {
          title: title.trim() || `Chapter ${nextChapterNumber}`,
          originalText: originalText.trim(),
        },
      ]);
      onClose();
      return;
    }

    if (bulkPreview.length === 0) {
      setError('Please paste text or load a .txt file to split into chapters.');
      return;
    }
    onAddChapters(bulkPreview);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-2xl border border-stone-200 dark:border-stone-800"
      >
        <div className="w-10 h-1.5 bg-stone-300 dark:bg-stone-700 rounded-full mx-auto mb-4 sm:hidden" />

        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold truncate">
              {editingChapter
                ? `Edit Chapter ${editingChapter.chapterNumber}`
                : 'Add Chapters'}
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
              {bookTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chapter modal"
            className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switch (when adding) */}
        {!editingChapter && (
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-stone-100 dark:bg-stone-800 rounded-xl mb-4">
            <button
              type="button"
              onClick={() => {
                setMode('single');
                setError(null);
              }}
              className={`py-2 min-h-[40px] px-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'single'
                  ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              Single Chapter
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('bulk');
                setError(null);
              }}
              className={`py-2 min-h-[40px] px-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'bulk'
                  ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              Paste Multiple Chapters
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            ref={txtInputRef}
            type="file"
            accept=".txt,.md,text/plain"
            onChange={handleLoadTxtFile}
            className="hidden"
          />

          {mode === 'single' || editingChapter ? (
            <>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-medium text-stone-600 dark:text-stone-400">
                    Chapter Title
                  </label>
                  <button
                    type="button"
                    onClick={() => txtInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    <span>Load from .txt</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={`Chapter ${editingChapter?.chapterNumber ?? nextChapterNumber}`}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-600/40"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-medium text-stone-600 dark:text-stone-400">
                    Original Source Text
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-stone-400">
                    {originalText.trim().length} chars
                  </span>
                </div>
                <textarea
                  rows={11}
                  value={originalText}
                  onChange={(e) => {
                    setOriginalText(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Paste or type the chapter text here (English, Chinese, etc.)..."
                  className="w-full px-3.5 py-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm leading-relaxed text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-600/40"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-medium text-stone-600 dark:text-stone-400">
                    Paste Text or Load .txt (Auto-splits on Chapter headings or ==== lines)
                  </label>
                  <button
                    type="button"
                    onClick={() => txtInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-400 hover:underline shrink-0 cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    <span>Load .txt</span>
                  </button>
                </div>
                <textarea
                  rows={10}
                  value={bulkText}
                  onChange={(e) => {
                    setBulkText(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={`Chapter 1: Awakening\nParagraph one...\n\nChapter 2: The Journey\nParagraph one...\n\n(Or separate any chapters using ==== on its own line)`}
                  className="w-full px-3.5 py-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm leading-relaxed text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-600/40"
                />
              </div>

              {bulkPreview.length > 0 && (
                <div className="p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/50 space-y-1.5">
                  <p className="text-xs font-semibold text-stone-800 dark:text-stone-200 font-mono tabular-nums">
                    Detected {bulkPreview.length} chapter{bulkPreview.length === 1 ? '' : 's'}:
                  </p>
                  <div className="max-h-28 overflow-y-auto space-y-1 text-xs text-stone-600 dark:text-stone-400">
                    {bulkPreview.slice(0, 20).map((ch, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          Ch. {nextChapterNumber + idx}: {ch.title}
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-stone-400 shrink-0">
                          {ch.originalText.length} chars
                        </span>
                      </div>
                    ))}
                    {bulkPreview.length > 20 && (
                      <p className="text-[11px] text-stone-400">
                        + {bulkPreview.length - 20} more chapters...
                      </p>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {error && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <div className="pt-1 flex flex-wrap items-center justify-between gap-2.5">
            {editingChapter && !confirmDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 text-sm font-medium hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete Chapter</span>
              </button>
            )}

            {editingChapter && confirmDelete && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onDeleteChapter(editingChapter.index);
                    onClose();
                  }}
                  className="px-3.5 py-2.5 min-h-[44px] rounded-xl bg-rose-700 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 text-xs sm:text-sm cursor-pointer"
                >
                  Keep
                </button>
              </div>
            )}

            <div className="flex flex-1 justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-3 min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 text-sm font-medium hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-5 py-3 min-h-[44px] rounded-xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-sm font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {editingChapter
                    ? 'Save Chapter'
                    : mode === 'bulk'
                    ? `Add ${bulkPreview.length || ''} Chapters`.trim()
                    : 'Add Chapter'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
