import React, { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  BookPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileText,
  MessageSquareText,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BookMeta, ChapterFeedback, ChapterRecord } from '../types/novel';

interface LibraryViewProps {
  book: BookMeta | null;
  chapters: ChapterRecord[];
  feedbacks: ChapterFeedback[];
  isParsing: boolean;
  parseProgress: { percent: number; message: string } | null;
  onUploadEpub: (file: File) => void;
  onCreateManualBook: () => void;
  onOpenAddChapter: () => void;
  onEditChapter: (chapter: ChapterRecord) => void;
  onOpenChapter: (index: number) => void;
  onExportEpub: () => void;
  onAttachStyleReference: (bookId: string, fileName: string, content: string) => void;
  onClearStyleReference: (bookId: string) => void;
  onUpdateBookNotes: (bookId: string, notes: string) => void;
  onToggleFeedbackResolved: (entry: ChapterFeedback) => void;
  onDeleteFeedback: (id: string) => void;
}

const PAGE_SIZE = 100;

export const LibraryView: React.FC<LibraryViewProps> = ({
  book,
  chapters,
  feedbacks,
  isParsing,
  parseProgress,
  onUploadEpub,
  onCreateManualBook,
  onOpenAddChapter,
  onEditChapter,
  onOpenChapter,
  onExportEpub,
  onAttachStyleReference,
  onClearStyleReference,
  onUpdateBookNotes,
  onToggleFeedbackResolved,
  onDeleteFeedback,
}) => {
  const epubInputRef = useRef<HTMLInputElement>(null);
  const styleRefInputRef = useRef<HTMLInputElement>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'translated' | 'untranslated' | 'feedback'>('all');
  const [page, setPage] = useState(0);
  const [showStylePanel, setShowStylePanel] = useState(false);

  const feedbackCountByIndex = useMemo(() => {
    const map = new Map<number, { total: number; open: number }>();
    for (const f of feedbacks) {
      const prev = map.get(f.chapterIndex) || { total: 0, open: 0 };
      prev.total += 1;
      if (!f.resolved) prev.open += 1;
      map.set(f.chapterIndex, prev);
    }
    return map;
  }, [feedbacks]);

  const filteredFeedbacks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return feedbacks;
    return feedbacks.filter(
      (f) =>
        String(f.chapterNumber).includes(q) ||
        f.chapterTitle.toLowerCase().includes(q) ||
        (f.translatedTitle && f.translatedTitle.toLowerCase().includes(q)) ||
        f.feedbackText.toLowerCase().includes(q)
    );
  }, [feedbacks, searchQuery]);

  const filteredChapters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return chapters.filter((ch) => {
      if (filter === 'translated' && ch.status !== 'translated') return false;
      if (filter === 'untranslated' && ch.status === 'translated') return false;
      if (filter === 'feedback' && !feedbackCountByIndex.has(ch.index)) return false;
      if (!q) return true;
      return (
        String(ch.chapterNumber).includes(q) ||
        ch.title.toLowerCase().includes(q) ||
        (ch.translatedTitle && ch.translatedTitle.toLowerCase().includes(q))
      );
    });
  }, [chapters, filter, searchQuery, feedbackCountByIndex]);

  const totalPages = Math.max(1, Math.ceil(filteredChapters.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleChapters = useMemo(
    () => filteredChapters.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [filteredChapters, safePage]
  );

  const handleStyleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !book) return;
    const text = await file.text();
    onAttachStyleReference(book.id, file.name, text);
    e.target.value = '';
  };

  if (isParsing && parseProgress) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <div className="w-14 h-14 mx-auto mb-5 rounded-2xl bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center text-amber-800 dark:text-amber-300">
          <Upload className="w-6 h-6 animate-bounce" />
        </div>
        <h2 className="text-xl font-semibold text-stone-900 dark:text-stone-100 mb-2">
          Importing EPUB Novel
        </h2>
        <p className="text-sm text-stone-600 dark:text-stone-400 mb-6">
          {parseProgress.message}
        </p>
        <div className="w-full h-2.5 bg-stone-200 dark:bg-stone-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-amber-700 dark:bg-amber-500 transition-all duration-200"
            style={{ width: `${parseProgress.percent}%` }}
          />
        </div>
        <p className="mt-2 text-xs font-mono tabular-nums text-stone-500">
          {parseProgress.percent}%
        </p>
      </div>
    );
  }

  if (!book) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 sm:py-20">
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-10 text-center">
          <div className="w-16 h-16 mx-auto mb-5 rounded-2xl bg-amber-50 dark:bg-amber-900/30 border border-amber-200/70 dark:border-amber-800/50 flex items-center justify-center text-amber-700 dark:text-amber-400">
            <BookOpen className="w-8 h-8" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900 dark:text-stone-100 mb-3 text-balance">
            Webnovel Translator & Myanmar Reader
          </h1>
          <p className="text-sm sm:text-base text-stone-600 dark:text-stone-400 leading-relaxed max-w-lg mx-auto mb-8">
            Import an EPUB with 800+ or 1,000+ chapters, or create your own Book and paste chapters manually. Each book keeps its own glossary, 1-chapter continuity, batch translation, and EPUB export.
          </p>

          <input
            ref={epubInputRef}
            type="file"
            accept=".epub"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadEpub(f);
              e.target.value = '';
            }}
            className="hidden"
          />

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => epubInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 min-h-[48px] rounded-2xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 dark:hover:bg-amber-500 text-white font-semibold text-base whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-5 h-5" />
              <span>Import EPUB File</span>
            </button>

            <button
              type="button"
              onClick={onCreateManualBook}
              className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 min-h-[48px] rounded-2xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 hover:bg-stone-100 dark:hover:bg-stone-700 text-stone-900 dark:text-stone-100 font-semibold text-base whitespace-nowrap cursor-pointer"
            >
              <BookPlus className="w-5 h-5" />
              <span>Create Book Manually</span>
            </button>
          </div>

          <div className="mt-8 pt-6 border-t border-stone-200 dark:border-stone-800 grid grid-cols-1 sm:grid-cols-3 gap-4 text-left text-xs sm:text-sm text-stone-600 dark:text-stone-400">
            <div>
              <p className="font-semibold text-stone-900 dark:text-stone-200 mb-1">
                Built-in Myanmar Rules
              </p>
              <p>Professional webnovel style, Pinyin sound table, and uncensored tone rules preloaded.</p>
            </div>
            <div>
              <p className="font-semibold text-stone-900 dark:text-stone-200 mb-1">
                1-Chapter Lookback
              </p>
              <p>Automatically reads the immediately preceding translated chapter for seamless flow.</p>
            </div>
            <div>
              <p className="font-semibold text-stone-900 dark:text-stone-200 mb-1">
                Auto-Saved Locally
              </p>
              <p>Every translated chapter and glossary term saves immediately inside the app.</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const progressPct =
    book.totalChapters > 0
      ? Math.round((book.translatedCount / book.totalChapters) * 100)
      : 0;

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-6 py-5 space-y-5">
      {/* Book Overview Header */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-stone-100 truncate">
              {book.title}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-stone-500 dark:text-stone-400">
              <span>{book.author}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {book.translatedCount} / {book.totalChapters} chapters ({progressPct}%)
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {chapters.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenChapter(book.lastReadChapterIndex || 0)}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <BookOpen className="w-4 h-4" />
                <span>
                  {book.lastReadChapterIndex > 0
                    ? `Continue Ch. ${book.lastReadChapterIndex + 1}`
                    : 'Start Reading'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenAddChapter}
              className={`inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                chapters.length === 0
                  ? 'bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 dark:hover:bg-amber-500 text-white'
                  : 'border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 hover:bg-stone-50 dark:hover:bg-stone-700 text-stone-800 dark:text-stone-200'
              }`}
            >
              <Plus className="w-4 h-4" />
              <span>{chapters.length === 0 ? 'Add First Chapter' : 'Add Chapter'}</span>
            </button>

            <button
              type="button"
              onClick={onExportEpub}
              disabled={book.translatedCount === 0}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 hover:bg-stone-50 dark:hover:bg-stone-700 text-stone-800 dark:text-stone-200 text-sm font-medium transition-colors whitespace-nowrap disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export EPUB</span>
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-4 w-full h-2 bg-stone-100 dark:bg-stone-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-amber-700 dark:bg-amber-500 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Style Reference & Book Notes Toggle */}
        <div className="mt-4 pt-3 border-t border-stone-100 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowStylePanel((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200 py-1 cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            <span>
              {showStylePanel ? 'Hide' : 'Configure'} Style Reference (.txt) & Book Notes
            </span>
          </button>
          {book.styleReferenceName && (
            <span className="text-xs text-amber-800 dark:text-amber-300 font-medium">
              Ref attached: {book.styleReferenceName}
            </span>
          )}
        </div>

        {showStylePanel && (
          <div className="mt-3 pt-3 border-t border-stone-100 dark:border-stone-800 space-y-3">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="text-xs font-medium text-stone-700 dark:text-stone-300">
                  Reference Translated Sample (.txt) — AI learns tone & style only (Rule 9)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={styleRefInputRef}
                    type="file"
                    accept=".txt,.md"
                    onChange={handleStyleFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => styleRefInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 text-xs font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
                  >
                    Upload .txt
                  </button>
                  {book.styleReferenceName && (
                    <button
                      type="button"
                      onClick={() => onClearStyleReference(book.id)}
                      className="px-2.5 py-1.5 rounded-lg text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              {book.styleReferenceText && (
                <p className="text-xs text-stone-500 dark:text-stone-400 bg-stone-50 dark:bg-stone-800/60 p-2.5 rounded-xl line-clamp-2 font-myanmar">
                  {book.styleReferenceText.slice(0, 260)}...
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                Series Notes (Genre, Era, Character Gender/Age Reminders)
              </label>
              <textarea
                rows={2}
                value={book.customBookNotes || ''}
                onChange={(e) => onUpdateBookNotes(book.id, e.target.value)}
                placeholder="Optional: e.g., Xianxia cultivation novel; MC speaks respectfully to Elder Lin..."
                className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/60 text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-600/40"
              />
            </div>
          </div>
        )}
      </section>

      {/* Search, Filter & Paginated Chapter List (Handles 1000+ chapters cleanly) */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
        <div className="p-3 sm:p-4 border-b border-stone-200 dark:border-stone-800 flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Search chapter number or title..."
              className="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-600/40"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-stone-100 dark:bg-stone-800 rounded-xl shrink-0 overflow-x-auto no-scrollbar">
            {(['all', 'translated', 'untranslated', 'feedback'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setFilter(tab);
                  setPage(0);
                }}
                className={`px-3 py-2 min-h-[36px] text-xs font-medium rounded-lg capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === tab
                    ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                {tab === 'feedback' && feedbacks.length > 0
                  ? `Feedback (${feedbacks.length})`
                  : tab}
              </button>
            ))}
          </div>
        </div>

        {/* Fast Page Range Switcher for 1000+ chapters */}
        {filter !== 'feedback' && totalPages > 1 && (
          <div className="px-3 sm:px-4 py-2.5 border-b border-stone-100 dark:border-stone-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-stone-50/70 dark:bg-stone-900/50">
            {Array.from({ length: totalPages }).map((_, idx) => {
              const startNum = idx * PAGE_SIZE + 1;
              const endNum = Math.min((idx + 1) * PAGE_SIZE, filteredChapters.length);
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setPage(idx)}
                  className={`px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    safePage === idx
                      ? 'bg-amber-800 text-white dark:bg-amber-600'
                      : 'bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-700'
                  }`}
                >
                  {startNum}-{endNum}
                </button>
              );
            })}
          </div>
        )}

        {/* Chapter Rows or Feedback Log */}
        {filter === 'feedback' ? (
          filteredFeedbacks.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <MessageSquareText className="w-8 h-8 mx-auto text-stone-300 dark:text-stone-600" />
              <p className="text-sm font-medium text-stone-700 dark:text-stone-300">
                No saved chapter feedback yet
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400 font-myanmar">
                Reader ထဲမှာ အခန်းတစ်ခန်းပြီးတိုင်း Feedback ရေးမှတ်ထားရင် ဒီနေရာမှာ စုစည်းမြင်ရပါမယ်။
              </p>
            </div>
          ) : (
            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              {filteredFeedbacks.map((entry) => (
                <div
                  key={entry.id}
                  className={`p-4 space-y-2 ${entry.resolved ? 'opacity-70' : ''}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenChapter(entry.chapterIndex)}
                      className="min-w-0 flex-1 text-left group cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-500 dark:text-stone-400">
                        <span className="font-mono tabular-nums font-semibold text-amber-800 dark:text-amber-400">
                          Ch. {entry.chapterNumber}
                        </span>
                        {entry.applyToFuture !== false && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Applied to future chapters</span>
                          </>
                        )}
                        {entry.resolved && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                              Resolved
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-0.5 text-sm font-medium text-stone-900 dark:text-stone-100 truncate font-myanmar group-hover:underline">
                        {entry.translatedTitle || entry.chapterTitle}
                      </p>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleFeedbackResolved(entry)}
                        title={entry.resolved ? 'Reopen feedback' : 'Mark resolved'}
                        className={`p-2 min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer ${
                          entry.resolved
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {entry.resolved ? (
                          <RotateCcw className="w-4 h-4" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteFeedback(entry.id)}
                        aria-label={`Delete feedback for Chapter ${entry.chapterNumber}`}
                        className="p-2 min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <p
                    className={`text-sm font-myanmar text-stone-700 dark:text-stone-300 whitespace-pre-wrap break-words leading-relaxed bg-stone-50 dark:bg-stone-800/60 px-3 py-2.5 rounded-xl ${
                      entry.resolved ? 'line-through' : ''
                    }`}
                  >
                    {entry.feedbackText}
                  </p>
                </div>
              ))}
            </div>
          )
        ) : chapters.length === 0 ? (
          <div className="p-10 text-center space-y-4">
            <p className="text-sm text-stone-600 dark:text-stone-400">
              No chapters in &ldquo;{book.title}&rdquo; yet. Add a single chapter or paste multiple chapters at once.
            </p>
            <button
              type="button"
              onClick={onOpenAddChapter}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 text-white text-sm font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Chapters & Text</span>
            </button>
          </div>
        ) : visibleChapters.length === 0 ? (
          <div className="p-10 text-center text-sm text-stone-500 dark:text-stone-400">
            No chapters match your current filter.
          </div>
        ) : (
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {visibleChapters.map((ch) => {
              const isDone = ch.status === 'translated';
              const isLastRead = ch.index === book.lastReadChapterIndex;
              const fbInfo = feedbackCountByIndex.get(ch.index);
              return (
                <div
                  key={ch.key}
                  className="flex items-center gap-1 pr-2 hover:bg-stone-50 dark:hover:bg-stone-800/60 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onOpenChapter(ch.index)}
                    className="flex-1 min-w-0 pl-4 pr-2 py-3.5 min-h-[60px] flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-500 dark:text-stone-400">
                        <span className="font-mono tabular-nums font-medium text-stone-700 dark:text-stone-300">
                          Ch. {ch.chapterNumber}
                        </span>
                        {isLastRead && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-700 dark:text-amber-400 font-medium">
                              Last read
                            </span>
                          </>
                        )}
                        {fbInfo && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                              <MessageSquareText className="w-3 h-3" />
                              <span>
                                {fbInfo.open > 0
                                  ? `${fbInfo.open} feedback`
                                  : `${fbInfo.total} note`}
                              </span>
                            </span>
                          </>
                        )}
                        {ch.status === 'error' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-rose-600 dark:text-rose-400 font-medium">
                              Error
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-0.5 text-sm sm:text-base font-medium text-stone-900 dark:text-stone-100 truncate font-myanmar">
                        {ch.translatedTitle || ch.title}
                      </p>
                      {ch.translatedTitle && ch.translatedTitle !== ch.title && (
                        <p className="text-xs text-stone-400 dark:text-stone-500 truncate">
                          {ch.title}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      {isDone ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-4 h-4" />
                          <span className="hidden sm:inline">Translated</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-stone-400 dark:text-stone-500">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Pending</span>
                        </span>
                      )}
                      <ChevronRight className="w-4 h-4 text-stone-400" />
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onEditChapter(ch)}
                    aria-label={`Edit Chapter ${ch.chapterNumber}`}
                    className="p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-stone-400 hover:text-stone-800 dark:hover:text-stone-200 hover:bg-stone-200/70 dark:hover:bg-stone-700/60 shrink-0 cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Bottom Pagination Controls */}
        {filter !== 'feedback' && totalPages > 1 && (
          <div className="px-4 py-3 border-t border-stone-200 dark:border-stone-800 flex items-center justify-between text-xs text-stone-600 dark:text-stone-400">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Prev 100</span>
            </button>
            <span className="font-mono tabular-nums">
              Page {safePage + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 disabled:opacity-40 cursor-pointer"
            >
              <span>Next 100</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
