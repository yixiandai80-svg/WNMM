import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Edit3,
  MessageSquareText,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ChapterFeedback, ChapterRecord } from '../types/novel';

interface ChapterFeedbackPanelProps {
  chapter: ChapterRecord;
  feedbacks: ChapterFeedback[];
  hasApiKey: boolean;
  isTranslating: boolean;
  themeSurface: string;
  themeBorder: string;
  themeMuted: string;
  onSaveFeedback: (params: {
    chapterIndex: number;
    feedbackText: string;
    applyToFuture: boolean;
    existingId?: string;
  }) => Promise<ChapterFeedback | null>;
  onToggleResolved: (entry: ChapterFeedback) => void;
  onDeleteFeedback: (id: string) => void;
  onSaveAndRetranslate: (params: {
    chapterIndex: number;
    feedbackText: string;
    applyToFuture: boolean;
  }) => Promise<void>;
}

function formatFeedbackDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

export const ChapterFeedbackPanel: React.FC<ChapterFeedbackPanelProps> = ({
  chapter,
  feedbacks,
  hasApiKey,
  isTranslating,
  themeSurface,
  themeBorder,
  themeMuted,
  onSaveFeedback,
  onToggleResolved,
  onDeleteFeedback,
  onSaveAndRetranslate,
}) => {
  const [draft, setDraft] = useState('');
  const [applyToFuture, setApplyToFuture] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editApplyToFuture, setEditApplyToFuture] = useState(true);

  const unresolvedCount = feedbacks.filter((f) => !f.resolved).length;

  const handleSave = async () => {
    const trimmed = draft.trim();
    if (!trimmed || isSaving) return;
    setIsSaving(true);
    try {
      const saved = await onSaveFeedback({
        chapterIndex: chapter.index,
        feedbackText: trimmed,
        applyToFuture,
      });
      if (saved) {
        setDraft('');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAndRetranslate = async () => {
    const trimmed = draft.trim();
    if (!trimmed || isSaving || isTranslating) return;
    setIsSaving(true);
    try {
      setDraft('');
      await onSaveAndRetranslate({
        chapterIndex: chapter.index,
        feedbackText: trimmed,
        applyToFuture,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const startEdit = (entry: ChapterFeedback) => {
    setEditingId(entry.id);
    setEditDraft(entry.feedbackText);
    setEditApplyToFuture(entry.applyToFuture !== false);
  };

  const commitEdit = async (entry: ChapterFeedback) => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    await onSaveFeedback({
      chapterIndex: entry.chapterIndex,
      feedbackText: trimmed,
      applyToFuture: editApplyToFuture,
      existingId: entry.id,
    });
    setEditingId(null);
  };

  return (
    <section
      id="chapter-feedback-panel"
      onClick={(e) => e.stopPropagation()}
      className={`mt-8 rounded-2xl border ${themeBorder} ${themeSurface} p-4 sm:p-5 space-y-4`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MessageSquareText className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-semibold">
              Chapter {chapter.chapterNumber} Feedback
            </h2>
          </div>
          <p className={`mt-1 text-xs font-myanmar ${themeMuted}`}>
            အမှားပါတာ သို့မဟုတ် ပြင်ချင်တဲ့ အချက်တွေကို ဒီအခန်းနဲ့ တွဲမှတ်ထားနိုင်ပါတယ်။
          </p>
        </div>
        {feedbacks.length > 0 && (
          <span className={`text-xs font-mono tabular-nums shrink-0 ${themeMuted}`}>
            {unresolvedCount > 0 ? `${unresolvedCount} open` : `${feedbacks.length} saved`}
          </span>
        )}
      </div>

      {/* Add Feedback Input */}
      <div className="space-y-3">
        <textarea
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="ဥပမာ - ဇာတ်ကောင်အမည် စာလုံးပေါင်းမှားနေတယ်၊ စကားပြောလေသံ ပိုသဘာဝကျအောင် ပြင်ပေးပါ..."
          className={`w-full px-3.5 py-2.5 rounded-xl border ${themeBorder} bg-transparent text-sm font-myanmar placeholder:opacity-55 focus:outline-none focus:ring-2 focus:ring-amber-600/40 resize-y`}
        />

        <label className="flex items-center gap-2.5 text-xs sm:text-sm cursor-pointer select-none">
          <input
            type="checkbox"
            checked={applyToFuture}
            onChange={(e) => setApplyToFuture(e.target.checked)}
            className="w-4 h-4 accent-amber-700 rounded shrink-0"
          />
          <span className={themeMuted}>
            Remember for upcoming chapters in this book
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!draft.trim() || isSaving}
            onClick={handleSave}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 text-white text-sm font-semibold whitespace-nowrap disabled:opacity-40 transition-colors cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Save Feedback</span>
          </button>

          {hasApiKey && (
            <button
              type="button"
              disabled={!draft.trim() || isSaving || isTranslating}
              onClick={handleSaveAndRetranslate}
              className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl border ${themeBorder} text-sm font-medium whitespace-nowrap disabled:opacity-40 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer`}
            >
              <Sparkles className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              <span>Save &amp; Re-translate</span>
            </button>
          )}
        </div>
      </div>

      {/* Saved Feedback Items for This Chapter */}
      {feedbacks.length > 0 && (
        <div className="pt-3 border-t border-current/10 space-y-2.5">
          {feedbacks.map((entry) => {
            const isEditingEntry = editingId === entry.id;
            return (
              <div
                key={entry.id}
                className={`p-3 rounded-xl border ${themeBorder} ${
                  entry.resolved ? 'opacity-65' : ''
                }`}
              >
                {isEditingEntry ? (
                  <div className="space-y-2.5">
                    <textarea
                      rows={3}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border ${themeBorder} bg-transparent text-sm font-myanmar focus:outline-none focus:ring-2 focus:ring-amber-600/40`}
                    />
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editApplyToFuture}
                        onChange={(e) => setEditApplyToFuture(e.target.checked)}
                        className="w-4 h-4 accent-amber-700 rounded"
                      />
                      <span className={themeMuted}>
                        Remember for upcoming chapters
                      </span>
                    </label>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className={`inline-flex items-center gap-1 px-3 py-2 min-h-[38px] rounded-lg border ${themeBorder} text-xs font-medium cursor-pointer`}
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => commitEdit(entry)}
                        disabled={!editDraft.trim()}
                        className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] rounded-lg bg-amber-800 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Update</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p
                      className={`text-sm font-myanmar whitespace-pre-wrap break-words leading-relaxed ${
                        entry.resolved ? 'line-through' : ''
                      }`}
                    >
                      {entry.feedbackText}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] ${themeMuted}`}>
                        <span>Ch. {entry.chapterNumber}</span>
                        {formatFeedbackDate(entry.updatedAt) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{formatFeedbackDate(entry.updatedAt)}</span>
                          </>
                        )}
                        {entry.applyToFuture !== false && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-700 dark:text-amber-400 font-medium">
                              Applied to future chapters
                            </span>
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

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onToggleResolved(entry)}
                          title={entry.resolved ? 'Reopen note' : 'Mark as resolved'}
                          className={`p-2 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer ${
                            entry.resolved
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {entry.resolved ? (
                            <RotateCcw className="w-3.5 h-3.5" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(entry)}
                          aria-label="Edit feedback"
                          className={`p-2 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center ${themeMuted} hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteFeedback(entry.id)}
                          aria-label="Delete feedback"
                          className="p-2 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
