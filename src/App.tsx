import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  BookText,
  Cloud,
  Layers,
  ListOrdered,
  Loader2,
  Sliders,
} from 'lucide-react';
import type {
  ApiSettings,
  AppTab,
  BookMeta,
  ChapterFeedback,
  ChapterRecord,
  GlossaryEntry,
  ReaderSettings,
  SavedApiProfile,
} from './types/novel';
import {
  DEFAULT_API_SETTINGS,
  DEFAULT_READER_SETTINGS,
  deleteBookCompletely,
  deleteChapterFeedback,
  deleteGlossaryEntry,
  getAllBooks,
  getChaptersByBook,
  getFeedbacksByBook,
  getGlossaryByBook,
  getPreference,
  replaceBookChapters,
  replaceBookFeedbacks,
  saveBookMeta,
  saveChapter,
  saveChapterFeedback,
  saveChaptersBulk,
  saveGlossaryEntries,
  setPreference,
} from './services/db';
import { parseEpubFile } from './services/epubParser';
import { exportChaptersAsEpub } from './services/epubExporter';
import { buildChapterTranslationPrompts } from './constants/translationGuideline';
import {
  buildReferenceChunks,
  extractGlossaryFromReference,
  extractGlossaryTerms,
  streamTranslateChapter,
} from './services/translationClient';
import { BookTabsBar } from './components/BookTabsBar';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';
import { BatchView, type BatchProgressState } from './components/BatchView';
import {
  GlossaryView,
  type GlossaryImportStatus,
} from './components/GlossaryView';
import { ApiSettingsModal } from './components/ApiSettingsModal';
import { CreateBookModal } from './components/CreateBookModal';
import {
  AddChapterModal,
  type ManualChapterDraft,
} from './components/AddChapterModal';
import {
  OfflineIndicator,
  PWAInstallButton,
} from './components/PWAInstallButton';
import { useAuth } from './components/AuthContext';
import { AccountSyncModal } from './components/AccountSyncModal';
import {
  computeBookSyncKey,
  deleteCloudFeedback,
  deleteCloudGlossaryEntry,
  pushBookMetadata,
  pushFeedback,
  pushGlossaryEntries,
  pushSyncedChapter,
  restoreBookFromCloudOnImport,
  syncBookWithCloud,
  type SyncResultSummary,
} from './services/cloudSync';
import firebaseConfig from '../firebase-applet-config.json';

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function deriveTranslatedTitle(translatedText: string, fallbackTitle: string): string {
  const firstLine = translatedText.split('\n').map((l) => l.trim()).find(Boolean) || '';
  if (firstLine && firstLine.length <= 100) {
    return firstLine.replace(/^#+\s*/, '').trim();
  }
  return fallbackTitle;
}

export default function App() {
  const [books, setBooks] = useState<BookMeta[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [chapters, setChapters] = useState<ChapterRecord[]>([]);
  const [glossary, setGlossary] = useState<GlossaryEntry[]>([]);
  const [feedbacks, setFeedbacks] = useState<ChapterFeedback[]>([]);
  const [activeTab, setActiveTab] = useState<AppTab>('library');
  const [currentChapterIndex, setCurrentChapterIndex] = useState(0);

  const [apiSettings, setApiSettings] = useState<ApiSettings>(DEFAULT_API_SETTINGS);
  const [savedApiProfiles, setSavedApiProfiles] = useState<SavedApiProfile[]>([]);
  const [readerSettings, setReaderSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const [showApiModal, setShowApiModal] = useState(false);
  const [showCreateBookModal, setShowCreateBookModal] = useState(false);
  const [showAddChapterModal, setShowAddChapterModal] = useState(false);
  const [editingManualChapter, setEditingManualChapter] =
    useState<ChapterRecord | null>(null);

  const [isParsing, setIsParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState<{
    percent: number;
    message: string;
  } | null>(null);

  const [isTranslatingSingle, setIsTranslatingSingle] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [translationStatus, setTranslationStatus] = useState('');
  const singleAbortRef = useRef<AbortController | null>(null);

  const [batchState, setBatchState] = useState<BatchProgressState>({
    running: false,
    currentChapterNumber: 0,
    completedCount: 0,
    totalQueue: 0,
    failedCount: 0,
    livePreview: '',
  });
  const batchAbortRef = useRef<AbortController | null>(null);
  const batchStopFlagRef = useRef(false);

  const [pendingDeleteBookId, setPendingDeleteBookId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const { user } = useAuth();
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [glossaryImportStatus, setGlossaryImportStatus] =
    useState<GlossaryImportStatus>({ running: false, message: '' });
  const notesSyncTimerRef = useRef<number | null>(null);
  const userRef = useRef(user);
  userRef.current = user;

  // Refs to ensure sequential batch loops always read latest chapters & glossary
  const chaptersRef = useRef<ChapterRecord[]>([]);
  chaptersRef.current = chapters;
  const glossaryRef = useRef<GlossaryEntry[]>([]);
  glossaryRef.current = glossary;
  const feedbacksRef = useRef<ChapterFeedback[]>([]);
  feedbacksRef.current = feedbacks;
  const booksRef = useRef<BookMeta[]>([]);
  booksRef.current = books;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const formatSyncError = useCallback((err: unknown): string => {
    let raw = err instanceof Error ? err.message : String(err);
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error) raw = parsed.error;
    } catch {
      // keep raw
    }
    if (raw.includes('Quota exceeded') || raw.includes('Free daily')) {
      return `Firestore daily quota exceeded (resets midnight Pacific). Upgrade: https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
    }
    return raw;
  }, []);

  const getBookSyncKey = useCallback((book: BookMeta, chList?: ChapterRecord[]) => {
    return book.syncKey || computeBookSyncKey(book.title, book.author, chList?.[0]?.title);
  }, []);

  const handleSyncActiveBook = useCallback(async (): Promise<SyncResultSummary | null> => {
    const activeUid = userRef.current?.uid;
    const book = booksRef.current.find((b) => b.id === activeBookId);
    if (!activeUid || !book) return null;

    setIsSyncing(true);
    setLastSyncError(null);
    try {
      const result = await syncBookWithCloud({
        uid: activeUid,
        book,
        chapters: chaptersRef.current,
        glossary: glossaryRef.current.filter((g) => g.bookId === book.id),
        feedbacks: feedbacksRef.current.filter((f) => f.bookId === book.id),
      });

      if (result.mergedChapters) {
        await saveChaptersBulk(result.mergedChapters.filter((c) => c.status === 'translated'));
        chaptersRef.current = result.mergedChapters;
        setChapters(result.mergedChapters);
      }
      if (result.mergedGlossary) {
        await saveGlossaryEntries(result.mergedGlossary);
        glossaryRef.current = result.mergedGlossary;
        setGlossary(result.mergedGlossary);
      }
      if (result.mergedFeedbacks) {
        await replaceBookFeedbacks(book.id, result.mergedFeedbacks);
        feedbacksRef.current = result.mergedFeedbacks;
        setFeedbacks(result.mergedFeedbacks);
      }
      if (result.mergedBook) {
        await saveBookMeta(result.mergedBook);
        booksRef.current = booksRef.current.map((b) =>
          b.id === result.mergedBook!.id ? result.mergedBook! : b
        );
        setBooks(booksRef.current);
      }

      setLastSyncedAt(Date.now());
      return result;
    } catch (err) {
      const msg = formatSyncError(err);
      setLastSyncError(msg);
      showToast(`Sync failed: ${msg}`);
      return null;
    } finally {
      setIsSyncing(false);
    }
  }, [activeBookId, formatSyncError, showToast]);

  // Sync night reader theme with Tailwind dark variant for comfortable dark-room usage
  useEffect(() => {
    document.documentElement.classList.toggle('dark', readerSettings.theme === 'night');
  }, [readerSettings.theme]);

  // Initial load from IndexedDB
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [loadedBooks, savedApi, savedProfiles, savedReader, savedActiveBookId] =
          await Promise.all([
            getAllBooks(),
            getPreference<ApiSettings>('apiSettings', DEFAULT_API_SETTINGS),
            getPreference<SavedApiProfile[]>('savedApiProfiles', []),
            getPreference<ReaderSettings>('readerSettings', DEFAULT_READER_SETTINGS),
            getPreference<string | null>('activeBookId', null),
          ]);

        if (!mounted) return;
        setApiSettings({ ...DEFAULT_API_SETTINGS, ...savedApi });
        setSavedApiProfiles(Array.isArray(savedProfiles) ? savedProfiles : []);
        setReaderSettings({ ...DEFAULT_READER_SETTINGS, ...savedReader });
        setBooks(loadedBooks);

        const targetBook =
          loadedBooks.find((b) => b.id === savedActiveBookId) || loadedBooks[0] || null;
        if (targetBook) {
          setActiveBookId(targetBook.id);
          setCurrentChapterIndex(targetBook.lastReadChapterIndex || 0);
          const [chList, gList, fList] = await Promise.all([
            getChaptersByBook(targetBook.id),
            getGlossaryByBook(targetBook.id),
            getFeedbacksByBook(targetBook.id),
          ]);
          if (mounted) {
            setChapters(chList);
            setGlossary(gList);
            setFeedbacks(fList);
          }
        }
      } catch (err) {
        console.error('Failed to initialize storage:', err);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const activeBook = books.find((b) => b.id === activeBookId) || null;

  const handleSelectBook = useCallback(async (bookId: string) => {
    if (batchStopFlagRef.current === false && batchState.running) {
      showToast('Please stop the active batch translation before switching books.');
      return;
    }
    setActiveBookId(bookId);
    await setPreference('activeBookId', bookId);
    const targetBook = booksRef.current.find((b) => b.id === bookId);
    setCurrentChapterIndex(targetBook?.lastReadChapterIndex || 0);
    const [chList, gList, fList] = await Promise.all([
      getChaptersByBook(bookId),
      getGlossaryByBook(bookId),
      getFeedbacksByBook(bookId),
    ]);
    setChapters(chList);
    setGlossary(gList);
    setFeedbacks(fList);
  }, [batchState.running, showToast]);

  const handleUploadEpub = async (file: File) => {
    setIsParsing(true);
    setParseProgress({ percent: 2, message: `Opening ${file.name}...` });
    setActiveTab('library');
    try {
      const parsed = await parseEpubFile(file, (percent, message) => {
        setParseProgress({ percent, message });
      });

      const bookId = `book_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const syncKey = computeBookSyncKey(
        parsed.title,
        parsed.author,
        parsed.chapters[0]?.title
      );
      const now = Date.now();
      let newBook: BookMeta = {
        id: bookId,
        title: parsed.title,
        author: parsed.author,
        totalChapters: parsed.chapters.length,
        translatedCount: 0,
        lastReadChapterIndex: 0,
        createdAt: now,
        updatedAt: now,
        syncKey,
      };

      let chapterRecords: ChapterRecord[] = parsed.chapters.map((ch) => ({
        key: `${bookId}::${ch.index}`,
        bookId,
        index: ch.index,
        chapterNumber: ch.chapterNumber,
        title: ch.title,
        originalText: ch.originalText,
        status: 'untranslated',
        updatedAt: now,
      }));

      let restoredGlossary: GlossaryEntry[] = [];
      let restoredFeedbacks: ChapterFeedback[] = [];
      let restoreSummaryMsg = '';

      if (userRef.current?.uid) {
        setParseProgress({ percent: 94, message: 'Checking cloud backup...' });
        try {
          const restored = await restoreBookFromCloudOnImport({
            uid: userRef.current.uid,
            book: newBook,
            chapters: chapterRecords,
          });
          if (restored) {
            const restoredMap = new Map<number, ChapterRecord>();
            for (const ch of restored.restoredChapters) restoredMap.set(ch.index, ch);
            chapterRecords = chapterRecords.map((ch) => restoredMap.get(ch.index) || ch);
            restoredGlossary = restored.restoredGlossary;
            restoredFeedbacks = restored.restoredFeedbacks;
            const translatedCount = chapterRecords.filter(
              (c) => c.status === 'translated'
            ).length;
            const clampedLastRead = Math.min(
              Math.max(0, chapterRecords.length - 1),
              Math.max(0, restored.cloudBook.lastReadChapterIndex)
            );
            newBook = {
              ...newBook,
              syncKey: restored.syncKey,
              translatedCount,
              lastReadChapterIndex: clampedLastRead,
              customBookNotes: restored.cloudBook.customBookNotes || newBook.customBookNotes,
              updatedAt: Math.max(now, restored.cloudBook.clientUpdatedAt || 0),
            };
            setLastSyncedAt(Date.now());
            if (
              restored.restoredChaptersCount > 0 ||
              restored.restoredGlossaryCount > 0 ||
              restored.restoredFeedbacksCount > 0
            ) {
              restoreSummaryMsg = ` · Cloud မှ ${restored.restoredChaptersCount} ခန်း၊ Glossary ${restored.restoredGlossaryCount} ခု၊ Feedback ${restored.restoredFeedbacksCount} ခု ပြန် Sync လုပ်ပြီးပါပြီ။`;
            }
          }
        } catch (syncErr) {
          console.error('Auto-restore from cloud failed:', syncErr);
          restoreSummaryMsg = ' (Cloud restore skipped — offline or sync error.)';
        }
      }

      setParseProgress({ percent: 98, message: 'Saving chapters locally...' });
      await saveBookMeta(newBook);
      await saveChaptersBulk(chapterRecords);
      if (restoredGlossary.length > 0) {
        await saveGlossaryEntries(restoredGlossary);
      }
      if (restoredFeedbacks.length > 0) {
        await replaceBookFeedbacks(bookId, restoredFeedbacks);
      }
      await setPreference('activeBookId', bookId);

      setBooks((prev) => [...prev, newBook]);
      setActiveBookId(bookId);
      setChapters(chapterRecords);
      chaptersRef.current = chapterRecords;
      setGlossary(restoredGlossary);
      glossaryRef.current = restoredGlossary;
      setFeedbacks(restoredFeedbacks);
      feedbacksRef.current = restoredFeedbacks;
      setCurrentChapterIndex(newBook.lastReadChapterIndex || 0);
      showToast(
        `Imported "${newBook.title}" (${newBook.totalChapters} chapters)${restoreSummaryMsg}`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to parse EPUB file.');
    } finally {
      setIsParsing(false);
      setParseProgress(null);
    }
  };

  const handleCreateManualBook = async (data: {
    title: string;
    author: string;
    customBookNotes?: string;
  }) => {
    if (batchState.running) {
      showToast('Please stop the active batch translation before creating a new book.');
      return;
    }
    const bookId = `book_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = Date.now();
    const newBook: BookMeta = {
      id: bookId,
      title: data.title,
      author: data.author,
      totalChapters: 0,
      translatedCount: 0,
      lastReadChapterIndex: 0,
      customBookNotes: data.customBookNotes,
      createdAt: now,
      updatedAt: now,
      syncKey: computeBookSyncKey(data.title, data.author),
    };

    await saveBookMeta(newBook);
    await setPreference('activeBookId', bookId);

    setBooks((prev) => [...prev, newBook]);
    setActiveBookId(bookId);
    setChapters([]);
    chaptersRef.current = [];
    setGlossary([]);
    glossaryRef.current = [];
    setFeedbacks([]);
    feedbacksRef.current = [];
    setCurrentChapterIndex(0);
    setActiveTab('library');
    setEditingManualChapter(null);
    setShowAddChapterModal(true);
    showToast(`Created "${newBook.title}". Add your chapters now.`);
  };

  const handleAddManualChapters = async (drafts: ManualChapterDraft[]) => {
    if (!activeBook || drafts.length === 0) return;
    const now = Date.now();
    const existing = chaptersRef.current;
    const startIndex = existing.length;

    const newRecords: ChapterRecord[] = drafts.map((d, offset) => ({
      key: `${activeBook.id}::${startIndex + offset}`,
      bookId: activeBook.id,
      index: startIndex + offset,
      chapterNumber: startIndex + offset + 1,
      title: d.title,
      originalText: d.originalText,
      status: 'untranslated',
      updatedAt: now,
    }));

    const nextChapters = [...existing, ...newRecords];
    await saveChaptersBulk(newRecords);

    const updatedBook: BookMeta = {
      ...activeBook,
      totalChapters: nextChapters.length,
      updatedAt: now,
    };
    await saveBookMeta(updatedBook);

    chaptersRef.current = nextChapters;
    setChapters(nextChapters);
    booksRef.current = booksRef.current.map((b) =>
      b.id === updatedBook.id ? updatedBook : b
    );
    setBooks(booksRef.current);
    showToast(
      `Added ${newRecords.length} chapter${newRecords.length === 1 ? '' : 's'} to "${activeBook.title}".`
    );
  };

  const handleUpdateManualChapter = async (
    chapterIndex: number,
    draft: ManualChapterDraft
  ) => {
    if (!activeBook) return;
    const target = chaptersRef.current[chapterIndex];
    if (!target) return;

    const updatedChapter: ChapterRecord = {
      ...target,
      title: draft.title,
      originalText: draft.originalText,
      updatedAt: Date.now(),
    };
    await saveChapter(updatedChapter);
    const nextChapters = chaptersRef.current.map((ch) =>
      ch.index === chapterIndex ? updatedChapter : ch
    );
    chaptersRef.current = nextChapters;
    setChapters(nextChapters);
    const touchedFeedbacks = feedbacksRef.current
      .filter((f) => f.chapterIndex === chapterIndex && f.chapterTitle !== draft.title)
      .map((f) => ({ ...f, chapterTitle: draft.title }));
    if (touchedFeedbacks.length > 0) {
      await Promise.all(touchedFeedbacks.map((f) => saveChapterFeedback(f)));
      const nextFeedbacks = feedbacksRef.current.map((f) => {
        const hit = touchedFeedbacks.find((t) => t.id === f.id);
        return hit || f;
      });
      feedbacksRef.current = nextFeedbacks;
      setFeedbacks(nextFeedbacks);
    }
    showToast(`Updated Chapter ${updatedChapter.chapterNumber}.`);
  };

  const handleDeleteManualChapter = async (chapterIndex: number) => {
    if (!activeBook) return;
    if (batchState.running || isTranslatingSingle) {
      showToast('Stop active translation before deleting a chapter.');
      return;
    }

    const now = Date.now();
    const remaining = chaptersRef.current
      .filter((ch) => ch.index !== chapterIndex)
      .map((ch, idx) => ({
        ...ch,
        key: `${activeBook.id}::${idx}`,
        index: idx,
        chapterNumber: idx + 1,
      }));

    await replaceBookChapters(activeBook.id, remaining);

    const nextFeedbacks = feedbacksRef.current
      .filter((f) => f.bookId === activeBook.id && f.chapterIndex !== chapterIndex)
      .map((f) =>
        f.chapterIndex > chapterIndex
          ? {
              ...f,
              chapterIndex: f.chapterIndex - 1,
              chapterNumber: f.chapterIndex,
            }
          : f
      );
    await replaceBookFeedbacks(activeBook.id, nextFeedbacks);
    feedbacksRef.current = nextFeedbacks;
    setFeedbacks(nextFeedbacks);

    const translatedCount = remaining.filter((c) => c.status === 'translated').length;
    const clampedIndex =
      remaining.length === 0
        ? 0
        : Math.min(currentChapterIndex, remaining.length - 1);

    const updatedBook: BookMeta = {
      ...activeBook,
      totalChapters: remaining.length,
      translatedCount,
      lastReadChapterIndex: clampedIndex,
      updatedAt: now,
    };
    await saveBookMeta(updatedBook);

    chaptersRef.current = remaining;
    setChapters(remaining);
    setCurrentChapterIndex(clampedIndex);
    booksRef.current = booksRef.current.map((b) =>
      b.id === updatedBook.id ? updatedBook : b
    );
    setBooks(booksRef.current);
    showToast('Chapter deleted.');
  };

  const confirmDeleteBook = async () => {
    if (!pendingDeleteBookId) return;
    const idToDelete = pendingDeleteBookId;
    setPendingDeleteBookId(null);

    await deleteBookCompletely(idToDelete);
    const remaining = books.filter((b) => b.id !== idToDelete);
    setBooks(remaining);

    if (activeBookId === idToDelete) {
      const next = remaining[0] || null;
      setActiveBookId(next ? next.id : null);
      await setPreference('activeBookId', next ? next.id : null);
      if (next) {
        const [chList, gList, fList] = await Promise.all([
          getChaptersByBook(next.id),
          getGlossaryByBook(next.id),
          getFeedbacksByBook(next.id),
        ]);
        setChapters(chList);
        setGlossary(gList);
        setFeedbacks(fList);
        setCurrentChapterIndex(next.lastReadChapterIndex || 0);
      } else {
        setChapters([]);
        setGlossary([]);
        setFeedbacks([]);
        feedbacksRef.current = [];
        setCurrentChapterIndex(0);
      }
    }
    showToast('Book removed.');
  };

  const handleOpenChapter = async (index: number) => {
    setCurrentChapterIndex(index);
    setActiveTab('reader');
    if (activeBook) {
      const updated = { ...activeBook, lastReadChapterIndex: index, updatedAt: Date.now() };
      setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      await saveBookMeta(updated);
    }
  };

  const updateChapterAndBookCount = useCallback(
    async (updatedChapter: ChapterRecord) => {
      // Update chapters state + ref immediately
      const nextChapters = chaptersRef.current.map((ch) =>
        ch.index === updatedChapter.index ? updatedChapter : ch
      );
      chaptersRef.current = nextChapters;
      setChapters(nextChapters);
      await saveChapter(updatedChapter);

      const translatedCount = nextChapters.filter((c) => c.status === 'translated').length;
      const targetBook = booksRef.current.find((b) => b.id === updatedChapter.bookId);
      if (targetBook) {
        const updatedBook: BookMeta = {
          ...targetBook,
          translatedCount,
          updatedAt: Date.now(),
        };
        booksRef.current = booksRef.current.map((b) =>
          b.id === updatedBook.id ? updatedBook : b
        );
        setBooks(booksRef.current);
        await saveBookMeta(updatedBook);

        // Background cloud sync for translated chapters only
        const activeUid = userRef.current?.uid;
        if (
          activeUid &&
          updatedChapter.status === 'translated' &&
          updatedChapter.translatedText?.trim()
        ) {
          const syncKey = getBookSyncKey(updatedBook, nextChapters);
          void pushSyncedChapter(activeUid, updatedBook, updatedChapter, syncKey)
            .then(() => {
              setLastSyncedAt(Date.now());
              setLastSyncError(null);
            })
            .catch((err) => {
              setLastSyncError(formatSyncError(err));
            });
        }
      }
    },
    [formatSyncError, getBookSyncKey]
  );

  const runTranslationForChapter = useCallback(
    async (params: {
      book: BookMeta;
      chapterIndex: number;
      signal: AbortSignal;
      onStreamChunk: (text: string) => void;
      onStatus?: (phase: string) => void;
    }): Promise<boolean> => {
      const { book, chapterIndex, signal, onStreamChunk, onStatus } = params;
      const list = chaptersRef.current;
      const target = list[chapterIndex];
      if (!target) return false;

      // Strict 1-chapter lookback: only the immediately preceding chapter (N-1)
      const prevChapter = chapterIndex > 0 ? list[chapterIndex - 1] : null;
      const previousTranslatedChapter =
        prevChapter && prevChapter.translatedText?.trim() ? prevChapter : null;

      const bookFeedbacks = feedbacksRef.current.filter((f) => f.bookId === book.id);
      const currentChapterFeedbacks = bookFeedbacks.filter(
        (f) => f.chapterIndex === chapterIndex && !f.resolved
      );
      const otherBookFeedbacks = bookFeedbacks.filter(
        (f) => f.chapterIndex !== chapterIndex && f.applyToFuture !== false && !f.resolved
      );

      const { systemInstruction, userPrompt } = buildChapterTranslationPrompts({
        bookTitle: book.title,
        currentChapter: target,
        previousTranslatedChapter,
        glossary: glossaryRef.current.filter((g) => g.bookId === book.id),
        styleReferenceText: book.styleReferenceText,
        customBookNotes: book.customBookNotes,
        currentChapterFeedbacks,
        bookFeedbackNotes: otherBookFeedbacks,
      });

      const translatedText = await streamTranslateChapter({
        apiSettings,
        systemInstruction,
        userPrompt,
        signal,
        onChunk: onStreamChunk,
        onStatus,
      });

      if (!translatedText) {
        throw new Error('Model returned empty translation output.');
      }

      const translatedTitle = deriveTranslatedTitle(translatedText, target.title);
      const finishedChapter: ChapterRecord = {
        ...target,
        translatedText,
        translatedTitle,
        status: 'translated',
        errorMessage: undefined,
        updatedAt: Date.now(),
      };

      await updateChapterAndBookCount(finishedChapter);

      // Auto-capture fixed names, items, skills, and terms after each chapter
      if (apiSettings.autoExtractGlossary) {
        const currentBookGlossary = glossaryRef.current.filter(
          (g) => g.bookId === book.id
        );
        const extracted = await extractGlossaryTerms({
          apiSettings,
          bookId: book.id,
          originalText: target.originalText,
          translatedText,
          existingGlossary: currentBookGlossary,
        });

        if (extracted.length > 0) {
          await saveGlossaryEntries(extracted);
          const mergedMap = new Map<string, GlossaryEntry>();
          for (const g of glossaryRef.current) mergedMap.set(g.id, g);
          for (const g of extracted) mergedMap.set(g.id, g);
          const nextGlossary = Array.from(mergedMap.values()).sort(
            (a, b) => b.updatedAt - a.updatedAt
          );
          glossaryRef.current = nextGlossary;
          setGlossary(nextGlossary);

          const activeUid = userRef.current?.uid;
          if (activeUid) {
            const latestBook =
              booksRef.current.find((b) => b.id === book.id) || book;
            const syncKey = getBookSyncKey(latestBook, chaptersRef.current);
            void pushGlossaryEntries(activeUid, latestBook, extracted, syncKey)
              .then(() => {
                setLastSyncedAt(Date.now());
                setLastSyncError(null);
              })
              .catch((err) => setLastSyncError(formatSyncError(err)));
          }
        }
      }

      return true;
    },
    [apiSettings, formatSyncError, getBookSyncKey, updateChapterAndBookCount]
  );

  const handleTranslateSingleChapter = async (index: number) => {
    if (!activeBook) return;
    if (!apiSettings.apiKey.trim()) {
      setShowApiModal(true);
      return;
    }

    const controller = new AbortController();
    singleAbortRef.current = controller;
    setIsTranslatingSingle(true);
    setStreamingText('');
    const thinkingLabel =
      apiSettings.thinkingLevel === 'default'
        ? 'Default'
        : apiSettings.thinkingLevel.toUpperCase();
    setTranslationStatus(`Using ${apiSettings.model} (Thinking: ${thinkingLabel})...`);

    try {
      await runTranslationForChapter({
        book: activeBook,
        chapterIndex: index,
        signal: controller.signal,
        onStreamChunk: (text) => setStreamingText(text),
        onStatus: (phase) => setTranslationStatus(phase),
      });
      showToast(`Chapter ${index + 1} translated & auto-saved.`);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        showToast('Translation stopped.');
      } else {
        const msg = err instanceof Error ? err.message : 'Translation failed';
        const target = chaptersRef.current[index];
        if (target) {
          await updateChapterAndBookCount({
            ...target,
            status: 'error',
            errorMessage: msg,
            updatedAt: Date.now(),
          });
        }
        showToast(msg);
      }
    } finally {
      setIsTranslatingSingle(false);
      setStreamingText('');
      setTranslationStatus('');
      singleAbortRef.current = null;
    }
  };

  const handleStopSingle = () => {
    singleAbortRef.current?.abort();
  };

  const handleStartBatch = async (indices: number[]) => {
    if (!activeBook || indices.length === 0) return;
    if (!apiSettings.apiKey.trim()) {
      setShowApiModal(true);
      return;
    }

    const sortedIndices = [...indices].sort((a, b) => a - b);
    batchStopFlagRef.current = false;

    setBatchState({
      running: true,
      currentChapterNumber: sortedIndices[0] + 1,
      completedCount: 0,
      totalQueue: sortedIndices.length,
      failedCount: 0,
      livePreview: '',
    });

    let completed = 0;
    let failed = 0;

    for (const idx of sortedIndices) {
      if (batchStopFlagRef.current) break;

      const controller = new AbortController();
      batchAbortRef.current = controller;

      setBatchState((prev) => ({
        ...prev,
        currentChapterNumber: idx + 1,
        livePreview: '',
      }));

      let success = false;
      let lastErrMsg = '';

      // Try up to 2 attempts (1 automatic retry after 3s backoff for transient errors)
      for (let attempt = 0; attempt < 2; attempt++) {
        if (batchStopFlagRef.current) break;
        try {
          await runTranslationForChapter({
            book: activeBook,
            chapterIndex: idx,
            signal: controller.signal,
            onStreamChunk: (text) => {
              setBatchState((prev) => ({ ...prev, livePreview: text }));
            },
          });
          success = true;
          break;
        } catch (err) {
          if ((err as Error)?.name === 'AbortError' || batchStopFlagRef.current) {
            break;
          }
          lastErrMsg = err instanceof Error ? err.message : 'Batch error';
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 3000));
          }
        }
      }

      if (batchStopFlagRef.current) break;

      if (success) {
        completed++;
      } else {
        failed++;
        const target = chaptersRef.current[idx];
        if (target) {
          await updateChapterAndBookCount({
            ...target,
            status: 'error',
            errorMessage: lastErrMsg,
            updatedAt: Date.now(),
          });
        }
      }

      setBatchState((prev) => ({
        ...prev,
        completedCount: completed,
        failedCount: failed,
        lastError: lastErrMsg || prev.lastError,
      }));

      if (
        !batchStopFlagRef.current &&
        apiSettings.delayBetweenBatchMs > 0 &&
        idx !== sortedIndices[sortedIndices.length - 1]
      ) {
        await new Promise((r) => setTimeout(r, apiSettings.delayBetweenBatchMs));
      }
    }

    batchAbortRef.current = null;
    setBatchState((prev) => ({ ...prev, running: false }));
    showToast(
      batchStopFlagRef.current
        ? `Batch paused (${completed} chapters saved).`
        : `Batch finished: ${completed} translated${failed ? `, ${failed} failed` : ''}.`
    );
  };

  const handleStopBatch = () => {
    batchStopFlagRef.current = true;
    batchAbortRef.current?.abort();
  };

  const handleSaveManualEdit = async (
    index: number,
    newText: string,
    newTitle?: string
  ) => {
    const target = chaptersRef.current[index];
    if (!target) return;
    await updateChapterAndBookCount({
      ...target,
      translatedText: newText,
      translatedTitle: newTitle || target.translatedTitle,
      status: newText ? 'translated' : 'untranslated',
      updatedAt: Date.now(),
    });
    showToast('Chapter edits saved.');
  };

  const handleExportEpubRange = async (
    chapterIndices: number[] | null,
    includeUntranslatedFallback: boolean
  ) => {
    if (!activeBook) return;
    const subset =
      chapterIndices === null
        ? chaptersRef.current
        : chapterIndices.map((idx) => chaptersRef.current[idx]).filter(Boolean);

    const blob = await exportChaptersAsEpub({
      book: activeBook,
      chapters: subset,
      includeUntranslatedFallback,
    });
    const safeName = activeBook.title.replace(/[^\w\u1000-\u109F\s-]+/g, '').trim() || 'novel';
    downloadBlob(blob, `${safeName}-Myanmar.epub`);
    showToast('EPUB exported successfully.');
  };

  const handleSaveApiSettings = async (next: ApiSettings) => {
    setApiSettings(next);
    await setPreference('apiSettings', next);
    showToast('API settings saved.');
  };

  const handleSaveApiProfile = async (profile: SavedApiProfile) => {
    setSavedApiProfiles((prev) => {
      const exists = prev.some((p) => p.id === profile.id);
      const next = exists
        ? prev.map((p) => (p.id === profile.id ? profile : p))
        : [profile, ...prev];
      const sorted = [...next].sort((a, b) => b.updatedAt - a.updatedAt);
      void setPreference('savedApiProfiles', sorted);
      return sorted;
    });
    showToast(`Saved API profile "${profile.name}".`);
  };

  const handleDeleteApiProfile = async (id: string) => {
    setSavedApiProfiles((prev) => {
      const next = prev.filter((p) => p.id !== id);
      void setPreference('savedApiProfiles', next);
      return next;
    });
    showToast('Removed saved API profile.');
  };

  const handleUpdateReaderSettings = async (next: ReaderSettings) => {
    setReaderSettings(next);
    await setPreference('readerSettings', next);
  };

  const handleSaveGlossaryEntry = async (entry: GlossaryEntry) => {
    await saveGlossaryEntries([entry]);
    setGlossary((prev) => {
      const exists = prev.some((g) => g.id === entry.id);
      if (exists) return prev.map((g) => (g.id === entry.id ? entry : g));
      return [entry, ...prev];
    });
    const activeUid = userRef.current?.uid;
    const book = booksRef.current.find((b) => b.id === entry.bookId);
    if (activeUid && book) {
      const syncKey = getBookSyncKey(book, chaptersRef.current);
      void pushGlossaryEntries(activeUid, book, [entry], syncKey)
        .then(() => setLastSyncedAt(Date.now()))
        .catch((err) => setLastSyncError(formatSyncError(err)));
    }
  };

  const handleDeleteGlossaryEntry = async (id: string) => {
    const existingEntry = glossaryRef.current.find((g) => g.id === id);
    await deleteGlossaryEntry(id);
    setGlossary((prev) => prev.filter((g) => g.id !== id));
    const activeUid = userRef.current?.uid;
    if (activeUid && existingEntry) {
      const book = booksRef.current.find((b) => b.id === existingEntry.bookId);
      if (book) {
        const syncKey = getBookSyncKey(book, chaptersRef.current);
        void deleteCloudGlossaryEntry(activeUid, syncKey, existingEntry.source).catch(
          (err) => setLastSyncError(formatSyncError(err))
        );
      }
    }
  };

  const handleImportGlossaryReferenceFile = async (
    file: File,
    saveAsStyleRef: boolean
  ) => {
    const book = booksRef.current.find((b) => b.id === activeBookId);
    if (!book) return;
    if (!apiSettings.apiKey.trim()) {
      setShowApiModal(true);
      return;
    }

    setGlossaryImportStatus({
      running: true,
      message: `Reading "${file.name}"...`,
    });

    try {
      let fullText = '';
      if (/\.epub$/i.test(file.name)) {
        const parsed = await parseEpubFile(file, (pct, msg) => {
          setGlossaryImportStatus({
            running: true,
            message: `Reading EPUB (${pct}%): ${msg}`,
          });
        });
        fullText = parsed.chapters
          .map((ch) => `${ch.title}\n${ch.originalText}`)
          .join('\n\n');
      } else {
        fullText = await file.text();
      }

      if (!fullText.trim()) {
        throw new Error('The selected file appears to be empty.');
      }

      if (saveAsStyleRef) {
        await handleAttachStyleReference(
          book.id,
          file.name,
          fullText.slice(0, 12000)
        );
      }

      const chunks = buildReferenceChunks(fullText, 4, 14000);
      let workingGlossary = glossaryRef.current.filter((g) => g.bookId === book.id);
      const allSaved: GlossaryEntry[] = [];

      for (let i = 0; i < chunks.length; i++) {
        setGlossaryImportStatus({
          running: true,
          message: `Analyzing section ${i + 1} of ${chunks.length} for glossaries & character address forms...`,
        });

        const extracted = await extractGlossaryFromReference({
          apiSettings,
          bookId: book.id,
          referenceText: chunks[i],
          existingGlossary: workingGlossary,
        });

        if (extracted.length > 0) {
          allSaved.push(...extracted);
          const mergedMap = new Map<string, GlossaryEntry>();
          for (const g of workingGlossary) mergedMap.set(g.id, g);
          for (const g of extracted) mergedMap.set(g.id, g);
          workingGlossary = Array.from(mergedMap.values()).sort(
            (a, b) => b.updatedAt - a.updatedAt
          );
        }
      }

      const uniqueNew = new Map<string, GlossaryEntry>();
      for (const item of allSaved) uniqueNew.set(item.id, item);
      const savedList = Array.from(uniqueNew.values());

      if (savedList.length > 0) {
        await saveGlossaryEntries(savedList);
        const mergedAllMap = new Map<string, GlossaryEntry>();
        for (const g of glossaryRef.current) mergedAllMap.set(g.id, g);
        for (const g of savedList) mergedAllMap.set(g.id, g);
        const nextGlossary = Array.from(mergedAllMap.values()).sort(
          (a, b) => b.updatedAt - a.updatedAt
        );
        glossaryRef.current = nextGlossary;
        setGlossary(nextGlossary);

        const activeUid = userRef.current?.uid;
        if (activeUid) {
          const latestBook =
            booksRef.current.find((b) => b.id === book.id) || book;
          const syncKey = getBookSyncKey(latestBook, chaptersRef.current);
          void pushGlossaryEntries(activeUid, latestBook, savedList, syncKey)
            .then(() => {
              setLastSyncedAt(Date.now());
              setLastSyncError(null);
            })
            .catch((err) => setLastSyncError(formatSyncError(err)));
        }
      }

      const addedAddress = savedList.filter((g) => g.category === 'address').length;
      const addedTerms = savedList.length - addedAddress;
      const summary =
        savedList.length > 0
          ? `"${file.name}" မှ Glossary ${addedTerms} ခုနှင့် ဇာတ်ကောင်အခေါ်အဝေါ် ${addedAddress} ခုကို ရှာဖွေသိမ်းဆည်းပြီးပါပြီ။`
          : `"${file.name}" မှ အသစ်ထပ်မံတွေ့ရှိသော Glossary / အခေါ်အဝေါ် မရှိပါ။`;

      setGlossaryImportStatus({
        running: false,
        message: summary,
        addedTerms,
        addedAddress,
      });
      showToast(summary);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to analyze reference file.';
      setGlossaryImportStatus({
        running: false,
        message: '',
        error: msg,
      });
      showToast(msg);
    }
  };

  const handleSaveChapterFeedback = async (params: {
    chapterIndex: number;
    feedbackText: string;
    applyToFuture: boolean;
    existingId?: string;
  }): Promise<ChapterFeedback | null> => {
    if (!activeBook) return null;
    const ch = chaptersRef.current[params.chapterIndex];
    if (!ch) return null;
    const now = Date.now();
    const existing = params.existingId
      ? feedbacksRef.current.find((f) => f.id === params.existingId)
      : undefined;

    const entry: ChapterFeedback = existing
      ? {
          ...existing,
          chapterTitle: ch.title,
          translatedTitle: ch.translatedTitle,
          feedbackText: params.feedbackText.trim(),
          applyToFuture: params.applyToFuture,
          updatedAt: now,
        }
      : {
          id: `fb_${activeBook.id}_${ch.index}_${now}_${Math.random().toString(36).slice(2, 6)}`,
          bookId: activeBook.id,
          chapterIndex: ch.index,
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.title,
          translatedTitle: ch.translatedTitle,
          feedbackText: params.feedbackText.trim(),
          applyToFuture: params.applyToFuture,
          resolved: false,
          createdAt: now,
          updatedAt: now,
        };

    await saveChapterFeedback(entry);
    const nextFeedbacks = existing
      ? feedbacksRef.current.map((f) => (f.id === entry.id ? entry : f))
      : [entry, ...feedbacksRef.current];
    feedbacksRef.current = nextFeedbacks;
    setFeedbacks(nextFeedbacks);
    const activeUid = userRef.current?.uid;
    if (activeUid) {
      const syncKey = getBookSyncKey(activeBook, chaptersRef.current);
      void pushFeedback(activeUid, activeBook, entry, syncKey)
        .then(() => setLastSyncedAt(Date.now()))
        .catch((err) => setLastSyncError(formatSyncError(err)));
    }
    showToast(
      existing
        ? `Updated feedback for Ch. ${ch.chapterNumber}.`
        : `Saved feedback for Ch. ${ch.chapterNumber}.`
    );
    return entry;
  };

  const handleToggleFeedbackResolved = async (entry: ChapterFeedback) => {
    const updated: ChapterFeedback = {
      ...entry,
      resolved: !entry.resolved,
      updatedAt: Date.now(),
    };
    await saveChapterFeedback(updated);
    const nextFeedbacks = feedbacksRef.current.map((f) =>
      f.id === updated.id ? updated : f
    );
    feedbacksRef.current = nextFeedbacks;
    setFeedbacks(nextFeedbacks);
    const activeUid = userRef.current?.uid;
    const book = booksRef.current.find((b) => b.id === entry.bookId);
    if (activeUid && book) {
      const syncKey = getBookSyncKey(book, chaptersRef.current);
      void pushFeedback(activeUid, book, updated, syncKey)
        .then(() => setLastSyncedAt(Date.now()))
        .catch((err) => setLastSyncError(formatSyncError(err)));
    }
  };

  const handleDeleteChapterFeedback = async (id: string) => {
    const target = feedbacksRef.current.find((f) => f.id === id);
    await deleteChapterFeedback(id);
    const nextFeedbacks = feedbacksRef.current.filter((f) => f.id !== id);
    feedbacksRef.current = nextFeedbacks;
    setFeedbacks(nextFeedbacks);
    const activeUid = userRef.current?.uid;
    if (activeUid && target) {
      const book = booksRef.current.find((b) => b.id === target.bookId);
      if (book) {
        const syncKey = getBookSyncKey(book, chaptersRef.current);
        void deleteCloudFeedback(activeUid, syncKey, id).catch((err) =>
          setLastSyncError(formatSyncError(err))
        );
      }
    }
    showToast('Feedback removed.');
  };

  const handleSaveFeedbackAndRetranslate = async (params: {
    chapterIndex: number;
    feedbackText: string;
    applyToFuture: boolean;
  }) => {
    const saved = await handleSaveChapterFeedback(params);
    if (!saved) return;
    await handleTranslateSingleChapter(params.chapterIndex);
  };

  const handleAttachStyleReference = async (
    bookId: string,
    fileName: string,
    content: string
  ) => {
    const target = books.find((b) => b.id === bookId);
    if (!target) return;
    const updated = {
      ...target,
      styleReferenceName: fileName,
      styleReferenceText: content,
      updatedAt: Date.now(),
    };
    setBooks((prev) => prev.map((b) => (b.id === bookId ? updated : b)));
    await saveBookMeta(updated);
    showToast(`Attached style reference "${fileName}".`);
  };

  const handleClearStyleReference = async (bookId: string) => {
    const target = books.find((b) => b.id === bookId);
    if (!target) return;
    const updated = {
      ...target,
      styleReferenceName: undefined,
      styleReferenceText: undefined,
      updatedAt: Date.now(),
    };
    setBooks((prev) => prev.map((b) => (b.id === bookId ? updated : b)));
    await saveBookMeta(updated);
  };

  const handleUpdateBookNotes = async (bookId: string, notes: string) => {
    const target = books.find((b) => b.id === bookId);
    if (!target) return;
    const updated = { ...target, customBookNotes: notes, updatedAt: Date.now() };
    setBooks((prev) => prev.map((b) => (b.id === bookId ? updated : b)));
    booksRef.current = booksRef.current.map((b) => (b.id === bookId ? updated : b));
    await saveBookMeta(updated);

    // Debounced cloud sync (>= 1.5s) to stay quota-friendly
    if (notesSyncTimerRef.current) {
      window.clearTimeout(notesSyncTimerRef.current);
    }
    const activeUid = userRef.current?.uid;
    if (activeUid) {
      notesSyncTimerRef.current = window.setTimeout(() => {
        const latest = booksRef.current.find((b) => b.id === bookId);
        if (!latest || !userRef.current?.uid) return;
        const syncKey = getBookSyncKey(latest, chaptersRef.current);
        void pushBookMetadata(userRef.current.uid, latest, syncKey)
          .then(() => setLastSyncedAt(Date.now()))
          .catch((err) => setLastSyncError(formatSyncError(err)));
      }, 1500);
    }
  };

  const navItems: Array<{ id: AppTab; label: string; icon: typeof BookOpen }> = [
    { id: 'library', label: 'Library', icon: BookOpen },
    { id: 'reader', label: 'Reader', icon: BookText },
    { id: 'batch', label: 'Batch', icon: Layers },
    { id: 'glossary', label: 'Glossary', icon: ListOrdered },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5] dark:bg-stone-950 text-stone-900 dark:text-stone-100 pb-20 md:pb-8">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-13 sm:h-14 border-b border-stone-200 dark:border-stone-800 bg-white/90 dark:bg-stone-950/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3 sm:gap-8">
          {/* Zone 1: Single text brand mark */}
          <button
            type="button"
            onClick={() => setActiveTab('library')}
            className="text-lg font-bold tracking-tight text-stone-900 dark:text-stone-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            ShweNovel
          </button>

          {/* Zone 2: Clean single-line navigation links (Desktop) */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeTab === item.id
                    ? 'text-amber-800 dark:text-amber-400 underline underline-offset-8 decoration-2'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Install, Account Sync & Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setShowAccountModal(true)}
              aria-label="Account & Cloud Sync"
              title={user ? `Synced as ${user.email || user.displayName || 'Account'}` : 'Sign in to sync'}
              className="inline-flex items-center justify-center w-[38px] h-[38px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors shrink-0 cursor-pointer overflow-hidden"
            >
              {isSyncing ? (
                <Loader2 className="w-4 h-4 animate-spin text-amber-700 dark:text-amber-400" />
              ) : user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Account'}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Cloud
                  className={`w-4 h-4 ${
                    user ? 'text-emerald-600 dark:text-emerald-400' : ''
                  }`}
                />
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowApiModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>{apiSettings.apiKey ? 'API Settings' : 'Add API Key'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Series Book Tabs Strip */}
      {books.length > 0 && (
        <BookTabsBar
          books={books}
          activeBookId={activeBookId}
          onSelectBook={handleSelectBook}
          onUploadEpub={handleUploadEpub}
          onCreateManualBook={() => setShowCreateBookModal(true)}
          onDeleteBook={(id) => setPendingDeleteBookId(id)}
          isParsing={isParsing}
        />
      )}

      {/* Main Content */}
      <main className="flex-1">
        {activeTab === 'library' && (
          <LibraryView
            book={activeBook}
            chapters={chapters}
            feedbacks={feedbacks}
            isParsing={isParsing}
            parseProgress={parseProgress}
            onUploadEpub={handleUploadEpub}
            onCreateManualBook={() => setShowCreateBookModal(true)}
            onOpenAddChapter={() => {
              setEditingManualChapter(null);
              setShowAddChapterModal(true);
            }}
            onEditChapter={(ch) => {
              setEditingManualChapter(ch);
              setShowAddChapterModal(true);
            }}
            onOpenChapter={handleOpenChapter}
            onExportEpub={() => handleExportEpubRange(null, false)}
            onAttachStyleReference={handleAttachStyleReference}
            onClearStyleReference={handleClearStyleReference}
            onUpdateBookNotes={handleUpdateBookNotes}
            onToggleFeedbackResolved={handleToggleFeedbackResolved}
            onDeleteFeedback={handleDeleteChapterFeedback}
          />
        )}

        {activeTab === 'reader' && (
          <ReaderView
            book={activeBook}
            chapters={chapters}
            currentIndex={currentChapterIndex}
            readerSettings={readerSettings}
            isTranslatingSingle={isTranslatingSingle}
            streamingText={streamingText}
            translationStatus={translationStatus}
            hasApiKey={Boolean(apiSettings.apiKey.trim())}
            activeModel={apiSettings.model}
            activeThinkingLevel={apiSettings.thinkingLevel}
            chapterFeedbacks={feedbacks.filter(
              (f) => f.chapterIndex === currentChapterIndex
            )}
            onSelectChapter={handleOpenChapter}
            onTranslateChapter={handleTranslateSingleChapter}
            onStopTranslating={handleStopSingle}
            onSaveManualEdit={handleSaveManualEdit}
            onSaveFeedback={handleSaveChapterFeedback}
            onToggleFeedbackResolved={handleToggleFeedbackResolved}
            onDeleteFeedback={handleDeleteChapterFeedback}
            onSaveAndRetranslate={handleSaveFeedbackAndRetranslate}
            onUpdateReaderSettings={handleUpdateReaderSettings}
            onOpenApiSettings={() => setShowApiModal(true)}
            onGoToLibrary={() => setActiveTab('library')}
          />
        )}

        {activeTab === 'batch' && (
          <BatchView
            book={activeBook}
            chapters={chapters}
            hasApiKey={Boolean(apiSettings.apiKey.trim())}
            batchState={batchState}
            onStartBatch={handleStartBatch}
            onStopBatch={handleStopBatch}
            onExportEpubRange={handleExportEpubRange}
            onOpenApiSettings={() => setShowApiModal(true)}
          />
        )}

        {activeTab === 'glossary' && (
          <GlossaryView
            book={activeBook}
            glossary={glossary}
            autoExtractEnabled={apiSettings.autoExtractGlossary}
            hasApiKey={Boolean(apiSettings.apiKey.trim())}
            importStatus={glossaryImportStatus}
            onToggleAutoExtract={(enabled) =>
              handleSaveApiSettings({ ...apiSettings, autoExtractGlossary: enabled })
            }
            onSaveEntry={handleSaveGlossaryEntry}
            onDeleteEntry={handleDeleteGlossaryEntry}
            onImportReferenceFile={handleImportGlossaryReferenceFile}
            onOpenApiSettings={() => setShowApiModal(true)}
          />
        )}
      </main>

      {/* Fixed Mobile Bottom Navigation Bar (Android Thumb Zone) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border-t border-stone-200 dark:border-stone-800 pb-safe">
        <div className="grid grid-cols-4 h-15 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center h-full min-h-[44px] transition-colors cursor-pointer ${
                  active
                    ? 'text-amber-800 dark:text-amber-400'
                    : 'text-stone-500 dark:text-stone-400'
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? 'stroke-[2.3]' : 'stroke-[1.8]'}`} />
                <span className="text-[11px] font-medium tracking-tight mt-0.5">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Account & Cloud Sync Modal */}
      <AccountSyncModal
        isOpen={showAccountModal}
        activeBook={activeBook}
        activeTranslatedCount={chapters.filter((c) => c.status === 'translated').length}
        activeGlossaryCount={glossary.length}
        activeFeedbackCount={feedbacks.length}
        isSyncing={isSyncing}
        lastSyncedAt={lastSyncedAt}
        lastSyncError={lastSyncError}
        onClose={() => setShowAccountModal(false)}
        onSyncNow={handleSyncActiveBook}
      />

      {/* API Key, Model & Thinking Level Modal */}
      <ApiSettingsModal
        isOpen={showApiModal}
        settings={apiSettings}
        savedProfiles={savedApiProfiles}
        onClose={() => setShowApiModal(false)}
        onSave={handleSaveApiSettings}
        onSaveProfile={handleSaveApiProfile}
        onDeleteProfile={handleDeleteApiProfile}
      />

      {/* Create Custom Book Modal */}
      <CreateBookModal
        isOpen={showCreateBookModal}
        onClose={() => setShowCreateBookModal(false)}
        onCreate={handleCreateManualBook}
      />

      {/* Add / Edit Manual Chapters Modal */}
      {activeBook && (
        <AddChapterModal
          isOpen={showAddChapterModal}
          bookTitle={activeBook.title}
          nextChapterNumber={chapters.length + 1}
          editingChapter={editingManualChapter}
          onClose={() => {
            setShowAddChapterModal(false);
            setEditingManualChapter(null);
          }}
          onAddChapters={handleAddManualChapters}
          onUpdateChapter={handleUpdateManualChapter}
          onDeleteChapter={handleDeleteManualChapter}
        />
      )}

      {/* Delete Book Confirmation Modal (Replaces native window.confirm) */}
      {pendingDeleteBookId && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPendingDeleteBookId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white dark:bg-stone-900 rounded-2xl p-5 border border-stone-200 dark:border-stone-800 shadow-xl"
          >
            <h3 className="text-base font-bold mb-1.5">Remove Book Tab?</h3>
            <p className="text-sm text-stone-600 dark:text-stone-400 mb-5">
              This will delete the book, its translated chapters, and its series glossary from this device.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteBookId(null)}
                className="px-4 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 text-sm font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteBook}
                className="px-4 py-2.5 min-h-[42px] rounded-xl bg-rose-700 text-white text-sm font-semibold cursor-pointer"
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offline Status Banner */}
      <OfflineIndicator />

      {/* Quiet Toast Feedback */}
      {toast && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[90vw] px-4 py-2.5 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs sm:text-sm font-medium shadow-lg text-center">
          {toast}
        </div>
      )}
    </div>
  );
}
