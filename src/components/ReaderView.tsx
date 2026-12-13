import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  Languages,
  Loader2,
  MessageSquareText,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type {
  BookMeta,
  ChapterFeedback,
  ChapterRecord,
  ReaderSettings,
  ReaderTheme,
} from '../types/novel';
import { ChapterFeedbackPanel } from './ChapterFeedbackPanel';

interface ReaderViewProps {
  book: BookMeta | null;
  chapters: ChapterRecord[];
  currentIndex: number;
  readerSettings: ReaderSettings;
  isTranslatingSingle: boolean;
  streamingText: string;
  translationStatus?: string;
  hasApiKey: boolean;
  activeModel?: string;
  activeThinkingLevel?: string;
  chapterFeedbacks: ChapterFeedback[];
  onSelectChapter: (index: number) => void;
  onTranslateChapter: (index: number) => void;
  onStopTranslating: () => void;
  onSaveManualEdit: (index: number, newText: string, newTitle?: string) => void;
  onSaveFeedback: (params: {
    chapterIndex: number;
    feedbackText: string;
    applyToFuture: boolean;
    existingId?: string;
  }) => Promise<ChapterFeedback | null>;
  onToggleFeedbackResolved: (entry: ChapterFeedback) => void;
  onDeleteFeedback: (id: string) => void;
  onSaveAndRetranslate: (params: {
    chapterIndex: number;
    feedbackText: string;
    applyToFuture: boolean;
  }) => Promise<void>;
  onUpdateReaderSettings: (next: ReaderSettings) => void;
  onOpenApiSettings: () => void;
  onGoToLibrary: () => void;
}

const THEME_STYLES: Record<
  ReaderTheme,
  { container: string; text: string; muted: string; surface: string; border: string }
> = {
  paper: {
    container: 'bg-[#FAF8F5]',
    text: 'text-stone-900',
    muted: 'text-stone-500',
    surface: 'bg-white',
    border: 'border-stone-200',
  },
  sepia: {
    container: 'bg-[#F4ECD8]',
    text: 'text-[#3D3122]',
    muted: 'text-[#78664E]',
    surface: 'bg-[#FAF3E3]',
    border: 'border-[#DFD2B6]',
  },
  night: {
    container: 'bg-[#121211]',
    text: 'text-[#DCD8D0]',
    muted: 'text-[#8E887E]',
    surface: 'bg-[#1C1B19]',
    border: 'border-[#2E2C28]',
  },
};

export const ReaderView: React.FC<ReaderViewProps> = ({
  book,
  chapters,
  currentIndex,
  readerSettings,
  isTranslatingSingle,
  streamingText,
  translationStatus,
  hasApiKey,
  activeModel,
  activeThinkingLevel,
  chapterFeedbacks,
  onSelectChapter,
  onTranslateChapter,
  onStopTranslating,
  onSaveManualEdit,
  onSaveFeedback,
  onToggleFeedbackResolved,
  onDeleteFeedback,
  onSaveAndRetranslate,
  onUpdateReaderSettings,
  onOpenApiSettings,
  onGoToLibrary,
}) => {
  const [showAppearanceSheet, setShowAppearanceSheet] = useState(false);
  const [showOriginalTab, setShowOriginalTab] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [chromeHidden, setChromeHidden] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const chapter = chapters[currentIndex];
  const prevChapter = currentIndex > 0 ? chapters[currentIndex - 1] : null;
  const theme = THEME_STYLES[readerSettings.theme];

  useEffect(() => {
    setIsEditing(false);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [currentIndex, book?.id]);

  if (!book || !chapter) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <BookOpen className="w-10 h-10 mx-auto mb-3 text-stone-400" />
        <p className="text-base font-medium text-stone-800 dark:text-stone-200 mb-4">
          {book
            ? `"${book.title}" has no chapters yet. Add chapters in Library to start reading.`
            : 'Create a book or import an EPUB to start reading.'}
        </p>
        <button
          type="button"
          onClick={onGoToLibrary}
          className="px-5 py-2.5 min-h-[44px] rounded-xl bg-amber-800 text-white text-sm font-medium cursor-pointer"
        >
          Go to Library
        </button>
      </div>
    );
  }

  const activeTranslatedText = isTranslatingSingle
    ? streamingText
    : chapter.translatedText || '';

  const hasTranslation = Boolean(activeTranslatedText.trim());
  const hasPrevContinuity = Boolean(prevChapter?.translatedText?.trim());

  const rawParagraphs = (showOriginalTab ? chapter.originalText : activeTranslatedText)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const headerTitleClean = (chapter.translatedTitle || '').replace(/^#+\s*/, '').trim();
  const paragraphs =
    !showOriginalTab &&
    !isTranslatingSingle &&
    headerTitleClean &&
    rawParagraphs.length > 1 &&
    rawParagraphs[0].replace(/^#+\s*/, '').trim() === headerTitleClean
      ? rawParagraphs.slice(1)
      : rawParagraphs;

  const originalParagraphs = chapter.originalText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const startEdit = () => {
    setEditDraft(chapter.translatedText || '');
    setIsEditing(true);
  };

  const commitEdit = () => {
    const cleaned = editDraft.trim();
    const firstLine = cleaned.split('\n')[0]?.trim();
    onSaveManualEdit(
      chapter.index,
      cleaned,
      firstLine && firstLine.length <= 100 ? firstLine : chapter.translatedTitle
    );
    setIsEditing(false);
  };

  return (
    <div
      ref={scrollContainerRef}
      className={`min-h-[calc(100vh-8rem)] transition-colors duration-200 ${theme.container} ${theme.text}`}
    >
      {/* Compact Sticky Reader Utility Bar */}
      {!chromeHidden && (
        <div
          className={`sticky top-0 z-20 border-b ${theme.border} ${theme.surface}/95 backdrop-blur-md`}
        >
          <div className="max-w-3xl mx-auto px-3 sm:px-6 h-12 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`text-xs font-mono tabular-nums font-semibold shrink-0 ${theme.muted}`}>
                Ch. {chapter.chapterNumber}/{chapters.length}
              </span>
              <span className={`text-xs truncate ${theme.muted}`}>
                {hasPrevContinuity
                  ? `· Lookback: Ch. ${prevChapter!.chapterNumber} ready`
                  : currentIndex > 0
                  ? `· Ch. ${prevChapter!.chapterNumber} untranslated`
                  : '· First chapter'}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowOriginalTab((v) => !v)}
                className={`px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  showOriginalTab
                    ? 'bg-amber-800 text-white'
                    : `${theme.muted} hover:bg-black/5 dark:hover:bg-white/10`
                }`}
              >
                <Languages className="w-3.5 h-3.5" />
                <span>{showOriginalTab ? 'Burmese' : 'Original'}</span>
              </button>

              {hasTranslation && !isTranslatingSingle && !showOriginalTab && (
                <button
                  type="button"
                  onClick={isEditing ? commitEdit : startEdit}
                  aria-label="Edit translation"
                  className={`p-2 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center ${theme.muted} hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer`}
                >
                  {isEditing ? <Check className="w-4 h-4 text-emerald-600" /> : <Edit3 className="w-4 h-4" />}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById('chapter-feedback-panel');
                  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                aria-label="Chapter feedback"
                className={`px-2 py-1.5 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center gap-1 text-xs font-mono tabular-nums hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer ${
                  chapterFeedbacks.length > 0
                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                    : theme.muted
                }`}
              >
                <MessageSquareText className="w-4 h-4" />
                {chapterFeedbacks.length > 0 && (
                  <span>{chapterFeedbacks.length}</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowAppearanceSheet(true)}
                aria-label="Reading typography settings"
                className={`p-2 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center ${theme.muted} hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer`}
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Reading Canvas */}
      <article
        onClick={() => {
          if (!isEditing && !isTranslatingSingle) {
            setChromeHidden((v) => !v);
          }
        }}
        className="max-w-[70ch] mx-auto px-4 sm:px-8 pt-6 pb-28"
      >
        <header className="mb-6 pb-4 border-b border-current/10">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <p className={`text-xs font-mono tabular-nums ${theme.muted}`}>
              Chapter {chapter.chapterNumber} of {chapters.length}
            </p>
            {activeModel && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenApiSettings();
                }}
                className={`text-[11px] font-mono ${theme.muted} hover:underline cursor-pointer`}
              >
                {activeModel}
                {activeThinkingLevel ? ` · ${activeThinkingLevel}` : ''}
              </button>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-bold leading-snug font-myanmar">
            {showOriginalTab
              ? chapter.title
              : chapter.translatedTitle || chapter.title}
          </h1>
          {!showOriginalTab && chapter.translatedTitle && chapter.translatedTitle !== chapter.title && (
            <p className={`mt-1 text-xs ${theme.muted}`}>{chapter.title}</p>
          )}
        </header>

        {/* Error notice */}
        {chapter.status === 'error' && chapter.errorMessage && !isTranslatingSingle && (
          <div className="mb-6 p-4 rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-sm flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">Translation Error</p>
              <p className="text-xs mt-1 opacity-90">{chapter.errorMessage}</p>
            </div>
          </div>
        )}

        {/* Editing Mode */}
        {isEditing ? (
          <div className="space-y-3" onClick={(e) => e.stopPropagation()}>
            <textarea
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              rows={18}
              className={`w-full p-4 rounded-2xl border ${theme.border} ${theme.surface} ${theme.text} font-myanmar focus:outline-none focus:ring-2 focus:ring-amber-600/40`}
              style={{
                fontSize: `${readerSettings.fontSize}px`,
                lineHeight: readerSettings.lineHeight,
              }}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-current/20 text-sm font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={commitEdit}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-amber-800 text-white text-sm font-semibold cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </div>
        ) : showOriginalTab || hasTranslation || isTranslatingSingle ? (
          <div
            className="font-myanmar"
            style={{
              fontSize: `${readerSettings.fontSize}px`,
              lineHeight: readerSettings.lineHeight,
            }}
          >
            {paragraphs.map((para, idx) => (
              <div
                key={idx}
                style={{ marginBottom: `${readerSettings.paragraphSpacing}px` }}
              >
                <p className="break-words">{para}</p>
                {!showOriginalTab &&
                  readerSettings.showOriginalInline &&
                  originalParagraphs[idx] && (
                    <p className={`mt-1.5 text-sm leading-relaxed font-sans ${theme.muted}`}>
                      {originalParagraphs[idx]}
                    </p>
                  )}
              </div>
            ))}
            {isTranslatingSingle && (
              <div className="inline-flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400 mt-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {translationStatus ||
                    (streamingText
                      ? 'Translating smoothly in Burmese...'
                      : 'AI is reading context & thinking...')}
                </span>
              </div>
            )}
          </div>
        ) : (
          /* Untranslated Empty State inside Reader */
          <div
            onClick={(e) => e.stopPropagation()}
            className={`rounded-3xl border ${theme.border} ${theme.surface} p-6 sm:p-8 text-center my-6`}
          >
            <Sparkles className="w-9 h-9 mx-auto mb-3 text-amber-700 dark:text-amber-400" />
            <h2 className="text-lg font-semibold mb-2">Chapter {chapter.chapterNumber} is not translated yet</h2>
            <p className={`text-sm mb-6 max-w-md mx-auto ${theme.muted}`}>
              {hasPrevContinuity
                ? `Chapter ${prevChapter!.chapterNumber}'s translation will be read automatically before translating for seamless continuity.`
                : 'Uses your built-in Myanmar translation guidelines and series glossary.'}
            </p>

            {!hasApiKey ? (
              <button
                type="button"
                onClick={onOpenApiSettings}
                className="inline-flex items-center gap-2 px-5 py-3 min-h-[48px] rounded-2xl bg-amber-800 text-white text-sm font-semibold cursor-pointer"
              >
                <span>Add API Key to Translate</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => onTranslateChapter(chapter.index)}
                  className="inline-flex items-center gap-2 px-6 py-3 min-h-[48px] rounded-2xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Translate Chapter {chapter.chapterNumber}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowOriginalTab(true)}
                  className={`inline-flex items-center gap-2 px-4 py-3 min-h-[48px] rounded-2xl border ${theme.border} text-sm font-medium cursor-pointer`}
                >
                  <Eye className="w-4 h-4" />
                  <span>Read Original</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Per-Chapter Translation Feedback Panel */}
        <ChapterFeedbackPanel
          chapter={chapter}
          feedbacks={chapterFeedbacks}
          hasApiKey={hasApiKey}
          isTranslating={isTranslatingSingle}
          themeSurface={theme.surface}
          themeBorder={theme.border}
          themeMuted={theme.muted}
          onSaveFeedback={onSaveFeedback}
          onToggleResolved={onToggleFeedbackResolved}
          onDeleteFeedback={onDeleteFeedback}
          onSaveAndRetranslate={onSaveAndRetranslate}
        />

        {/* Thumb-Friendly Bottom Chapter Navigation & Action Bar */}
        <div
          onClick={(e) => e.stopPropagation()}
          className={`mt-8 pt-5 border-t border-current/15 flex items-center justify-between gap-2`}
        >
          <button
            type="button"
            disabled={currentIndex === 0 || isTranslatingSingle}
            onClick={() => onSelectChapter(currentIndex - 1)}
            className={`flex items-center justify-center gap-1.5 px-4 py-3 min-h-[48px] rounded-2xl border ${theme.border} ${theme.surface} text-sm font-medium disabled:opacity-35 cursor-pointer`}
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Prev</span>
          </button>

          {isTranslatingSingle ? (
            <button
              type="button"
              onClick={onStopTranslating}
              className="flex items-center justify-center gap-1.5 px-4 py-3 min-h-[48px] rounded-2xl bg-rose-700 text-white text-sm font-semibold cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (!hasApiKey) {
                  onOpenApiSettings();
                } else {
                  setShowOriginalTab(false);
                  onTranslateChapter(chapter.index);
                }
              }}
              className={`flex items-center justify-center gap-1.5 px-4 py-3 min-h-[48px] rounded-2xl ${
                hasTranslation
                  ? `border ${theme.border} ${theme.surface} text-sm font-medium`
                  : 'bg-amber-800 dark:bg-amber-600 text-white text-sm font-semibold'
              } cursor-pointer`}
            >
              {hasTranslation ? (
                <>
                  <RotateCcw className="w-4 h-4" />
                  <span>Re-translate</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Translate</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            disabled={currentIndex >= chapters.length - 1 || isTranslatingSingle}
            onClick={() => onSelectChapter(currentIndex + 1)}
            className={`flex items-center justify-center gap-1.5 px-4 py-3 min-h-[48px] rounded-2xl border ${theme.border} ${theme.surface} text-sm font-medium disabled:opacity-35 cursor-pointer`}
          >
            <span>Next</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </article>

      {/* Mobile Bottom Sheet for Reader Typography & Themes */}
      {showAppearanceSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center"
          onClick={() => setShowAppearanceSheet(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 rounded-t-3xl sm:rounded-3xl p-5 pb-8 sm:pb-6 shadow-2xl border border-stone-200 dark:border-stone-800"
          >
            <div className="w-10 h-1.5 bg-stone-300 dark:bg-stone-700 rounded-full mx-auto mb-4 sm:hidden" />
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-base font-semibold">Reading Comfort</h3>
              <button
                type="button"
                onClick={() => setShowAppearanceSheet(false)}
                className="p-2 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-5">
              {/* Theme Picker */}
              <div>
                <p className="text-xs font-medium text-stone-500 dark:text-stone-400 mb-2">
                  Paper Theme
                </p>
                <div className="grid grid-cols-3 gap-2.5">
                  {(
                    [
                      { id: 'paper', label: 'Paper', bg: 'bg-[#FAF8F5] text-stone-900 border-stone-300' },
                      { id: 'sepia', label: 'Sepia', bg: 'bg-[#F4ECD8] text-[#3D3122] border-[#D6C6A5]' },
                      { id: 'night', label: 'Night', bg: 'bg-[#141413] text-[#DCD8D0] border-stone-700' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        onUpdateReaderSettings({ ...readerSettings, theme: t.id })
                      }
                      className={`py-3 min-h-[44px] rounded-xl border text-sm font-medium transition-all cursor-pointer ${t.bg} ${
                        readerSettings.theme === t.id
                          ? 'ring-2 ring-amber-700 dark:ring-amber-500'
                          : 'opacity-80'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Font Size */}
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-medium text-stone-500 dark:text-stone-400">
                    Burmese Font Size
                  </span>
                  <span className="font-mono tabular-nums font-semibold">
                    {readerSettings.fontSize}px
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateReaderSettings({
                        ...readerSettings,
                        fontSize: Math.max(14, readerSettings.fontSize - 1),
                      })
                    }
                    className="w-12 h-11 rounded-xl border border-stone-200 dark:border-stone-700 font-semibold cursor-pointer"
                  >
                    A-
                  </button>
                  <input
                    type="range"
                    min={14}
                    max={26}
                    value={readerSettings.fontSize}
                    onChange={(e) =>
                      onUpdateReaderSettings({
                        ...readerSettings,
                        fontSize: Number(e.target.value),
                      })
                    }
                    className="flex-1 accent-amber-700"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateReaderSettings({
                        ...readerSettings,
                        fontSize: Math.min(26, readerSettings.fontSize + 1),
                      })
                    }
                    className="w-12 h-11 rounded-xl border border-stone-200 dark:border-stone-700 font-semibold cursor-pointer"
                  >
                    A+
                  </button>
                </div>
              </div>

              {/* Line Height */}
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-medium text-stone-500 dark:text-stone-400">
                    Line Spacing
                  </span>
                  <span className="font-mono tabular-nums font-semibold">
                    {readerSettings.lineHeight.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1.65}
                  max={2.4}
                  step={0.05}
                  value={readerSettings.lineHeight}
                  onChange={(e) =>
                    onUpdateReaderSettings({
                      ...readerSettings,
                      lineHeight: Number(e.target.value),
                    })
                  }
                  className="w-full accent-amber-700"
                />
              </div>

              {/* Inline Original Toggle */}
              <label className="flex items-center justify-between py-2 cursor-pointer">
                <span className="text-sm font-medium">Show original paragraph below Burmese</span>
                <input
                  type="checkbox"
                  checked={readerSettings.showOriginalInline}
                  onChange={(e) =>
                    onUpdateReaderSettings({
                      ...readerSettings,
                      showOriginalInline: e.target.checked,
                    })
                  }
                  className="w-5 h-5 accent-amber-700 rounded"
                />
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
