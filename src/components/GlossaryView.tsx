import React, { useMemo, useRef, useState } from 'react';
import {
  FileUp,
  Loader2,
  Lock,
  Plus,
  Search,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { BookMeta, GlossaryCategory, GlossaryEntry } from '../types/novel';

export interface GlossaryImportStatus {
  running: boolean;
  message: string;
  addedTerms?: number;
  addedAddress?: number;
  error?: string;
}

interface GlossaryViewProps {
  book: BookMeta | null;
  glossary: GlossaryEntry[];
  autoExtractEnabled: boolean;
  hasApiKey: boolean;
  importStatus: GlossaryImportStatus;
  onToggleAutoExtract: (enabled: boolean) => void;
  onSaveEntry: (entry: GlossaryEntry) => void;
  onDeleteEntry: (id: string) => void;
  onImportReferenceFile: (file: File, saveAsStyleRef: boolean) => Promise<void>;
  onOpenApiSettings: () => void;
}

const CATEGORIES: Array<{ id: GlossaryCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'character', label: 'Characters' },
  { id: 'address', label: 'Address' },
  { id: 'item', label: 'Items' },
  { id: 'skill', label: 'Skills' },
  { id: 'location', label: 'Locations' },
  { id: 'term', label: 'Terms' },
];

export const GlossaryView: React.FC<GlossaryViewProps> = ({
  book,
  glossary,
  autoExtractEnabled,
  hasApiKey,
  importStatus,
  onToggleAutoExtract,
  onSaveEntry,
  onDeleteEntry,
  onImportReferenceFile,
  onOpenApiSettings,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<GlossaryCategory | 'all'>('all');
  const [newSource, setNewSource] = useState('');
  const [newTarget, setNewTarget] = useState('');
  const [newCategory, setNewCategory] = useState<GlossaryCategory>('character');
  const [newNotes, setNewNotes] = useState('');
  const [saveAsStyleRef, setSaveAsStyleRef] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return glossary.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.source.toLowerCase().includes(q) ||
        item.target.toLowerCase().includes(q) ||
        (item.notes && item.notes.toLowerCase().includes(q))
      );
    });
  }, [glossary, categoryFilter, search]);

  if (!book) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center text-sm text-stone-500 dark:text-stone-400">
        Select or import an EPUB book to manage its isolated series glossary.
      </div>
    );
  }

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSource.trim() || !newTarget.trim()) return;
    onSaveEntry({
      id: `${book.id}::${newSource.trim().toLowerCase()}::${Date.now()}`,
      bookId: book.id,
      source: newSource.trim(),
      target: newTarget.trim(),
      category: newCategory,
      notes: newNotes.trim() || undefined,
      locked: true,
      updatedAt: Date.now(),
    });
    setNewSource('');
    setNewTarget('');
    setNewNotes('');
  };

  const handlePickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!hasApiKey) {
      onOpenApiSettings();
      return;
    }
    await onImportReferenceFile(file, saveAsStyleRef);
  };

  const isAddressMode = newCategory === 'address';

  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-6 py-5 space-y-5">
      {/* Import Translated Reference (.txt / .epub) */}
      <section className="bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/50 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
              Extract from Translated File (.txt / .epub)
            </h3>
            <p className="mt-0.5 text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
              ဘာသာပြန်ပြီးသား `.txt` သို့ `.epub` ဖိုင်ထည့်လိုက်ပါက ပါဝင်သော
              Glossaries နှင့် ဇာတ်ကောင်အချင်းချင်း အခေါ်အဝေါ် / နာမ်စားများကို
              အလိုအလျောက် ရှာဖွေပြီး ဒီစာအုပ်၏ Glossary ထဲ သိမ်းဆည်းပေးပါမည်။
            </p>
          </div>
          <div className="shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.epub"
              onChange={handlePickFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => {
                if (!hasApiKey) {
                  onOpenApiSettings();
                  return;
                }
                fileInputRef.current?.click();
              }}
              disabled={importStatus.running}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-sm font-semibold disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              {importStatus.running ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileUp className="w-4 h-4" />
              )}
              <span>
                {importStatus.running ? 'Analyzing...' : 'Upload .txt / .epub'}
              </span>
            </button>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-stone-700 dark:text-stone-300 cursor-pointer">
          <input
            type="checkbox"
            checked={saveAsStyleRef}
            onChange={(e) => setSaveAsStyleRef(e.target.checked)}
            className="w-3.5 h-3.5 accent-amber-700 rounded"
          />
          <span>Also save a sample as this book&apos;s Style Reference</span>
        </label>

        {importStatus.running && importStatus.message && (
          <div className="text-xs font-medium text-amber-900 dark:text-amber-300 bg-white/70 dark:bg-stone-900/60 border border-amber-200/70 dark:border-amber-900/50 rounded-xl px-3.5 py-2.5">
            {importStatus.message}
          </div>
        )}

        {!importStatus.running && importStatus.error && (
          <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5 break-words">
            {importStatus.error}
          </div>
        )}

        {!importStatus.running &&
          !importStatus.error &&
          (importStatus.addedTerms !== undefined ||
            importStatus.addedAddress !== undefined) && (
            <div className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-xl px-3.5 py-2.5">
              {importStatus.message}
            </div>
          )}
      </section>

      {/* Header & Auto-Capture Toggle */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-stone-900 dark:text-stone-100">
              Series Glossary · {book.title}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-stone-500 dark:text-stone-400">
              Isolated strictly to this Book Tab so names, terms, and character address
              rules never mix across different series. Locked entries always override AI
              guesses.
            </p>
          </div>
          <label className="inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-stone-100 dark:bg-stone-800 text-xs sm:text-sm font-medium text-stone-800 dark:text-stone-200 shrink-0 cursor-pointer">
            <input
              type="checkbox"
              checked={autoExtractEnabled}
              onChange={(e) => onToggleAutoExtract(e.target.checked)}
              className="w-4 h-4 accent-amber-700 rounded"
            />
            <span>Auto-capture after each chapter</span>
          </label>
        </div>

        {/* Add New Fixed Term Form */}
        <form
          onSubmit={handleAdd}
          className="mt-5 pt-4 border-t border-stone-100 dark:border-stone-800 grid grid-cols-1 sm:grid-cols-12 gap-2.5"
        >
          <input
            type="text"
            value={newSource}
            onChange={(e) => setNewSource(e.target.value)}
            placeholder={
              isAddressMode
                ? 'A → B (e.g. Lin Ming → Elder Sun)'
                : 'Original term (e.g. Lin Ming)'
            }
            className="sm:col-span-3 px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm"
          />
          <input
            type="text"
            value={newTarget}
            onChange={(e) => setNewTarget(e.target.value)}
            placeholder={
              isAddressMode
                ? 'Self / Address (e.g. ကျွန်တော် / ဆရာကြီး)'
                : 'Burmese term (e.g. လင်းမင်)'
            }
            className="sm:col-span-3 px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm font-myanmar"
          />
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value as GlossaryCategory)}
            className="sm:col-span-2 px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm"
          >
            <option value="character">Character</option>
            <option value="address">Address / Pronoun</option>
            <option value="item">Item</option>
            <option value="skill">Skill</option>
            <option value="location">Location</option>
            <option value="term">Term</option>
          </select>
          <input
            type="text"
            value={newNotes}
            onChange={(e) => setNewNotes(e.target.value)}
            placeholder={
              isAddressMode ? 'Relationship / tone' : 'Note (optional)'
            }
            className="sm:col-span-2 px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm"
          />
          <button
            type="submit"
            disabled={!newSource.trim() || !newTarget.trim()}
            className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 text-white text-sm font-semibold disabled:opacity-40 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add</span>
          </button>
        </form>
      </section>

      {/* Filter & Term List */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
        <div className="p-3 sm:p-4 border-b border-stone-200 dark:border-stone-800 flex flex-col sm:flex-row gap-3 justify-between">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search glossary terms & address forms..."
              className="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar p-1 bg-stone-100 dark:bg-stone-800 rounded-xl">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  categoryFilter === cat.id
                    ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                    : 'text-stone-600 dark:text-stone-400'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-stone-500 dark:text-stone-400">
            {glossary.length === 0
              ? 'No glossary entries yet. Upload a translated .txt/.epub file above or translate a chapter to capture terms automatically.'
              : 'No terms match your search.'}
          </div>
        ) : (
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {filtered.map((entry) => (
              <div
                key={entry.id}
                className="px-4 py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-semibold text-stone-900 dark:text-stone-100 font-myanmar">
                      {entry.source}
                    </span>
                    <span className="text-stone-400" aria-hidden="true">
                      →
                    </span>
                    <span className="text-sm font-semibold text-amber-800 dark:text-amber-300 font-myanmar">
                      {entry.target}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-stone-500 dark:text-stone-400">
                    <span
                      className={
                        entry.category === 'address'
                          ? 'text-amber-700 dark:text-amber-400 font-medium'
                          : 'capitalize'
                      }
                    >
                      {entry.category === 'address'
                        ? 'Address / Pronoun'
                        : entry.category}
                    </span>
                    {entry.notes && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{entry.notes}</span>
                      </>
                    )}
                    {entry.locked && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 dark:text-amber-400">Locked</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onSaveEntry({
                        ...entry,
                        locked: !entry.locked,
                        updatedAt: Date.now(),
                      })
                    }
                    title={
                      entry.locked
                        ? 'Unlock term'
                        : 'Lock term so AI never changes it'
                    }
                    className={`p-2.5 min-h-[42px] min-w-[42px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                      entry.locked
                        ? 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/30'
                        : 'text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800'
                    }`}
                  >
                    {entry.locked ? (
                      <Lock className="w-4 h-4" />
                    ) : (
                      <Unlock className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteEntry(entry.id)}
                    aria-label={`Delete ${entry.source}`}
                    className="p-2.5 min-h-[42px] min-w-[42px] rounded-xl text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
