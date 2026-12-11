import React, { useRef } from 'react';
import { BookOpen, BookPlus, Plus, X } from 'lucide-react';
import type { BookMeta } from '../types/novel';

interface BookTabsBarProps {
  books: BookMeta[];
  activeBookId: string | null;
  onSelectBook: (bookId: string) => void;
  onUploadEpub: (file: File) => void;
  onCreateManualBook: () => void;
  onDeleteBook: (bookId: string) => void;
  isParsing: boolean;
}

export const BookTabsBar: React.FC<BookTabsBarProps> = ({
  books,
  activeBookId,
  onSelectBook,
  onUploadEpub,
  onCreateManualBook,
  onDeleteBook,
  isParsing,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadEpub(file);
      e.target.value = '';
    }
  };

  return (
    <div className="border-b border-stone-200 dark:border-stone-800 bg-stone-100/70 dark:bg-stone-900/60">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 flex items-center gap-2 overflow-x-auto no-scrollbar py-2">
        {books.map((book) => {
          const isActive = book.id === activeBookId;
          return (
            <div
              key={book.id}
              className={`group flex items-center shrink-0 rounded-xl border transition-colors ${
                isActive
                  ? 'bg-white dark:bg-stone-800 border-stone-300 dark:border-stone-700 shadow-xs'
                  : 'bg-transparent border-transparent hover:bg-stone-200/60 dark:hover:bg-stone-800/50'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectBook(book.id)}
                className="flex items-center gap-2 pl-3 pr-2 py-2 min-h-[40px] text-left whitespace-nowrap shrink-0 cursor-pointer"
              >
                <BookOpen
                  className={`w-4 h-4 shrink-0 ${
                    isActive
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-stone-400 dark:text-stone-500'
                  }`}
                />
                <span
                  className={`text-sm font-medium max-w-[150px] sm:max-w-[200px] truncate ${
                    isActive
                      ? 'text-stone-900 dark:text-stone-100'
                      : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  {book.title}
                </span>
                <span className="text-xs font-mono tabular-nums text-stone-400 dark:text-stone-500">
                  {book.translatedCount}/{book.totalChapters}
                </span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteBook(book.id);
                }}
                aria-label={`Remove ${book.title}`}
                className="p-2 mr-1 rounded-lg text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-stone-100 dark:hover:bg-stone-700/60 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}

        <input
          ref={fileInputRef}
          type="file"
          accept=".epub"
          onChange={handleFileChange}
          className="hidden"
        />
        <button
          type="button"
          disabled={isParsing}
          onClick={() => fileInputRef.current?.click()}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl text-sm font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-900/30 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{isParsing ? 'Importing...' : 'Add EPUB'}</span>
        </button>

        <button
          type="button"
          onClick={onCreateManualBook}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl text-sm font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-200/70 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <BookPlus className="w-4 h-4" />
          <span>New Book</span>
        </button>
      </div>
    </div>
  );
};
