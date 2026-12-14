import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  BookMeta,
  ChapterFeedback,
  ChapterRecord,
  GlossaryCategory,
  GlossaryEntry,
} from '../types/novel';
import { OperationType, db, handleFirestoreError } from './firebase';

// Schema bounds mirrored verbatim from firebase-blueprint.json
const MAX_DISPLAY_NAME = 120;
const MAX_EMAIL = 254;
const MAX_PHOTO_URL = 500;
const MAX_BOOK_TITLE = 300;
const MAX_AUTHOR = 200;
const MAX_CHAPTER_INDEX = 20000;
const MAX_BOOK_NOTES = 10000;
const MAX_CHAPTER_TITLE = 400;
const MAX_TRANSLATED_TEXT = 180000;
const MAX_GLOSSARY_TERM = 300;
const MAX_GLOSSARY_NOTES = 1000;
const MAX_FEEDBACK_TEXT = 4000;
const MAX_EPOCH = 9999999999999;

const SAFE_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
const VALID_CATEGORIES = new Set<GlossaryCategory>([
  'character',
  'address',
  'item',
  'skill',
  'location',
  'term',
]);

function clampStr(val: string | undefined | null, maxLen: number): string {
  if (!val) return '';
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampInt(val: number | undefined | null, min: number, max: number): number {
  const n = Math.floor(Number.isFinite(val) ? Number(val) : min);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function clampEpoch(val: number | undefined | null): number {
  const n = Math.floor(Number.isFinite(val) ? Number(val) : Date.now());
  if (n < 0) return 0;
  if (n > MAX_EPOCH) return MAX_EPOCH;
  return n;
}

function normalizeForKey(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, ' ')
    .replace(/[\p{P}\p{S}]+/gu, '')
    .trim();
}

/**
 * Deterministic 64-bit FNV-1a hex hash (dual 32-bit lanes) so sync keys and
 * glossary/feedback doc IDs stay strictly ASCII `[a-z0-9]` and match across devices.
 */
function hashHex64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`;
}

export function computeBookSyncKey(
  title: string,
  author?: string,
  fallbackFirstChapter?: string
): string {
  const normTitle = normalizeForKey(title || '');
  const rawAuthor = (author || '').trim();
  const isUnknownAuthor =
    !rawAuthor || rawAuthor.toLowerCase() === 'unknown author' || rawAuthor === 'Unknown';
  const normAuthor = isUnknownAuthor ? '' : normalizeForKey(rawAuthor);
  const seed = normTitle
    ? normAuthor
      ? `${normTitle}|${normAuthor}`
      : normTitle
    : normalizeForKey(fallbackFirstChapter || 'untitled');
  return `bk_${hashHex64(seed)}`;
}

export function computeTitleOnlySyncKey(title: string): string | null {
  const normTitle = normalizeForKey(title || '');
  if (!normTitle) return null;
  return `bk_${hashHex64(normTitle)}`;
}

export function computeGlossarySyncId(source: string): string {
  const norm = source.normalize('NFKC').trim().toLowerCase();
  return `gl_${hashHex64(norm)}`;
}

export function computeFeedbackSyncId(localId: string): string {
  if (localId.length >= 3 && localId.length <= 128 && SAFE_ID_REGEX.test(localId)) {
    return localId;
  }
  return `fb_${hashHex64(localId)}`;
}

export interface CloudBookSummary {
  syncKey: string;
  title: string;
  author: string;
  totalChapters: number;
  translatedCount: number;
  lastReadChapterIndex: number;
  customBookNotes: string;
  clientUpdatedAt: number;
}

export interface SyncResultSummary {
  syncKey: string;
  pushedChapters: number;
  pulledChapters: number;
  pushedGlossary: number;
  pulledGlossary: number;
  pushedFeedbacks: number;
  pulledFeedbacks: number;
  mergedChapters?: ChapterRecord[];
  mergedGlossary?: GlossaryEntry[];
  mergedFeedbacks?: ChapterFeedback[];
  mergedBook?: BookMeta;
}

export interface CloudRestoreResult {
  syncKey: string;
  cloudBook: CloudBookSummary;
  restoredChapters: ChapterRecord[];
  restoredGlossary: GlossaryEntry[];
  restoredFeedbacks: ChapterFeedback[];
  restoredChaptersCount: number;
  restoredGlossaryCount: number;
  restoredFeedbacksCount: number;
}

function getBookDocRef(uid: string, syncKey: string) {
  return doc(db, 'users', uid, 'books', syncKey);
}

function getChapterDocRef(uid: string, syncKey: string, index: number) {
  return doc(db, 'users', uid, 'books', syncKey, 'chapters', `ch_${index}`);
}

function getGlossaryDocRef(uid: string, syncKey: string, entryId: string) {
  return doc(db, 'users', uid, 'books', syncKey, 'glossary', entryId);
}

function getFeedbackDocRef(uid: string, syncKey: string, feedbackId: string) {
  return doc(db, 'users', uid, 'books', syncKey, 'feedbacks', feedbackId);
}

function buildBookCreatePayload(uid: string, book: BookMeta, syncKey: string) {
  return {
    ownerUid: uid,
    syncKey,
    title: clampStr(book.title.trim() || 'Untitled Book', MAX_BOOK_TITLE),
    author: clampStr(book.author || '', MAX_AUTHOR),
    totalChapters: clampInt(book.totalChapters, 0, MAX_CHAPTER_INDEX),
    translatedCount: clampInt(book.translatedCount, 0, MAX_CHAPTER_INDEX),
    lastReadChapterIndex: clampInt(book.lastReadChapterIndex, 0, MAX_CHAPTER_INDEX),
    customBookNotes: clampStr(book.customBookNotes || '', MAX_BOOK_NOTES),
    clientUpdatedAt: clampEpoch(book.updatedAt),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildBookUpdatePayload(book: BookMeta) {
  return {
    title: clampStr(book.title.trim() || 'Untitled Book', MAX_BOOK_TITLE),
    author: clampStr(book.author || '', MAX_AUTHOR),
    totalChapters: clampInt(book.totalChapters, 0, MAX_CHAPTER_INDEX),
    translatedCount: clampInt(book.translatedCount, 0, MAX_CHAPTER_INDEX),
    lastReadChapterIndex: clampInt(book.lastReadChapterIndex, 0, MAX_CHAPTER_INDEX),
    customBookNotes: clampStr(book.customBookNotes || '', MAX_BOOK_NOTES),
    clientUpdatedAt: clampEpoch(book.updatedAt),
    updatedAt: serverTimestamp(),
  };
}

function buildChapterCreatePayload(uid: string, syncKey: string, ch: ChapterRecord) {
  const index = clampInt(ch.index, 0, MAX_CHAPTER_INDEX);
  return {
    ownerUid: uid,
    syncKey,
    index,
    chapterNumber: clampInt(ch.chapterNumber || index + 1, 1, MAX_CHAPTER_INDEX + 1),
    title: clampStr(ch.title || '', MAX_CHAPTER_TITLE),
    translatedTitle: clampStr(ch.translatedTitle || '', MAX_CHAPTER_TITLE),
    translatedText: clampStr(ch.translatedText || '', MAX_TRANSLATED_TEXT),
    status: 'translated' as const,
    clientUpdatedAt: clampEpoch(ch.updatedAt),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildChapterUpdatePayload(ch: ChapterRecord) {
  const index = clampInt(ch.index, 0, MAX_CHAPTER_INDEX);
  return {
    chapterNumber: clampInt(ch.chapterNumber || index + 1, 1, MAX_CHAPTER_INDEX + 1),
    title: clampStr(ch.title || '', MAX_CHAPTER_TITLE),
    translatedTitle: clampStr(ch.translatedTitle || '', MAX_CHAPTER_TITLE),
    translatedText: clampStr(ch.translatedText || '', MAX_TRANSLATED_TEXT),
    status: 'translated' as const,
    clientUpdatedAt: clampEpoch(ch.updatedAt),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeCategory(cat: string): GlossaryCategory {
  return VALID_CATEGORIES.has(cat as GlossaryCategory)
    ? (cat as GlossaryCategory)
    : 'term';
}

function buildGlossaryCreatePayload(
  uid: string,
  syncKey: string,
  entryId: string,
  g: GlossaryEntry
) {
  return {
    ownerUid: uid,
    syncKey,
    id: entryId,
    source: clampStr(g.source.trim(), MAX_GLOSSARY_TERM),
    target: clampStr(g.target.trim(), MAX_GLOSSARY_TERM),
    category: sanitizeCategory(g.category),
    notes: clampStr(g.notes || '', MAX_GLOSSARY_NOTES),
    locked: Boolean(g.locked),
    clientUpdatedAt: clampEpoch(g.updatedAt),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildGlossaryUpdatePayload(g: GlossaryEntry) {
  return {
    source: clampStr(g.source.trim(), MAX_GLOSSARY_TERM),
    target: clampStr(g.target.trim(), MAX_GLOSSARY_TERM),
    category: sanitizeCategory(g.category),
    notes: clampStr(g.notes || '', MAX_GLOSSARY_NOTES),
    locked: Boolean(g.locked),
    clientUpdatedAt: clampEpoch(g.updatedAt),
    updatedAt: serverTimestamp(),
  };
}

function buildFeedbackCreatePayload(
  uid: string,
  syncKey: string,
  feedbackId: string,
  f: ChapterFeedback
) {
  return {
    ownerUid: uid,
    syncKey,
    id: feedbackId,
    chapterIndex: clampInt(f.chapterIndex, 0, MAX_CHAPTER_INDEX),
    chapterNumber: clampInt(f.chapterNumber || f.chapterIndex + 1, 1, MAX_CHAPTER_INDEX + 1),
    chapterTitle: clampStr(f.chapterTitle || '', MAX_CHAPTER_TITLE),
    translatedTitle: clampStr(f.translatedTitle || '', MAX_CHAPTER_TITLE),
    feedbackText: clampStr(f.feedbackText.trim(), MAX_FEEDBACK_TEXT),
    applyToFuture: f.applyToFuture !== false,
    resolved: Boolean(f.resolved),
    clientCreatedAt: clampEpoch(f.createdAt),
    clientUpdatedAt: clampEpoch(f.updatedAt),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildFeedbackUpdatePayload(f: ChapterFeedback) {
  return {
    chapterIndex: clampInt(f.chapterIndex, 0, MAX_CHAPTER_INDEX),
    chapterNumber: clampInt(f.chapterNumber || f.chapterIndex + 1, 1, MAX_CHAPTER_INDEX + 1),
    chapterTitle: clampStr(f.chapterTitle || '', MAX_CHAPTER_TITLE),
    translatedTitle: clampStr(f.translatedTitle || '', MAX_CHAPTER_TITLE),
    feedbackText: clampStr(f.feedbackText.trim(), MAX_FEEDBACK_TEXT),
    applyToFuture: f.applyToFuture !== false,
    resolved: Boolean(f.resolved),
    clientUpdatedAt: clampEpoch(f.updatedAt),
    updatedAt: serverTimestamp(),
  };
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerUid: user.uid,
        displayName: clampStr(user.displayName || '', MAX_DISPLAY_NAME),
        email: clampStr(user.email || '', MAX_EMAIL),
        photoURL: clampStr(user.photoURL || '', MAX_PHOTO_URL),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: clampStr(user.displayName || '', MAX_DISPLAY_NAME),
        email: clampStr(user.email || '', MAX_EMAIL),
        photoURL: clampStr(user.photoURL || '', MAX_PHOTO_URL),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listCloudBooks(uid: string): Promise<CloudBookSummary[]> {
  const path = `users/${uid}/books`;
  try {
    const q = query(
      collection(db, path),
      where('ownerUid', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          syncKey: String(data.syncKey || d.id),
          title: String(data.title || 'Untitled'),
          author: String(data.author || ''),
          totalChapters: Number(data.totalChapters || 0),
          translatedCount: Number(data.translatedCount || 0),
          lastReadChapterIndex: Number(data.lastReadChapterIndex || 0),
          customBookNotes: String(data.customBookNotes || ''),
          clientUpdatedAt: Number(data.clientUpdatedAt || 0),
        };
      })
      .sort((a, b) => b.clientUpdatedAt - a.clientUpdatedAt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function upsertBookDoc(uid: string, book: BookMeta, syncKey: string): Promise<void> {
  const path = `users/${uid}/books/${syncKey}`;
  const ref = getBookDocRef(uid, syncKey);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, buildBookCreatePayload(uid, book, syncKey));
    } else {
      await updateDoc(ref, buildBookUpdatePayload(book));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function pushBookMetadata(
  uid: string,
  book: BookMeta,
  syncKey: string
): Promise<void> {
  await upsertBookDoc(uid, book, syncKey);
}

export async function pushSyncedChapter(
  uid: string,
  book: BookMeta,
  chapter: ChapterRecord,
  syncKey: string
): Promise<void> {
  if (chapter.status !== 'translated' || !chapter.translatedText?.trim()) return;
  await upsertBookDoc(uid, book, syncKey);
  const path = `users/${uid}/books/${syncKey}/chapters/ch_${chapter.index}`;
  const ref = getChapterDocRef(uid, syncKey, chapter.index);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, buildChapterCreatePayload(uid, syncKey, chapter));
    } else {
      await updateDoc(ref, buildChapterUpdatePayload(chapter));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function pushGlossaryEntries(
  uid: string,
  book: BookMeta,
  entries: GlossaryEntry[],
  syncKey: string
): Promise<void> {
  const valid = entries.filter((g) => g.source.trim() && g.target.trim());
  if (valid.length === 0) return;
  await upsertBookDoc(uid, book, syncKey);
  for (const entry of valid) {
    const entryId = computeGlossarySyncId(entry.source);
    const path = `users/${uid}/books/${syncKey}/glossary/${entryId}`;
    const ref = getGlossaryDocRef(uid, syncKey, entryId);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, buildGlossaryCreatePayload(uid, syncKey, entryId, entry));
      } else {
        await updateDoc(ref, buildGlossaryUpdatePayload(entry));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }
}

export async function deleteCloudGlossaryEntry(
  uid: string,
  syncKey: string,
  source: string
): Promise<void> {
  const entryId = computeGlossarySyncId(source);
  const path = `users/${uid}/books/${syncKey}/glossary/${entryId}`;
  try {
    const bookSnap = await getDoc(getBookDocRef(uid, syncKey));
    if (!bookSnap.exists()) return;
    await deleteDoc(getGlossaryDocRef(uid, syncKey, entryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function pushFeedback(
  uid: string,
  book: BookMeta,
  feedback: ChapterFeedback,
  syncKey: string
): Promise<void> {
  if (!feedback.feedbackText.trim()) return;
  await upsertBookDoc(uid, book, syncKey);
  const feedbackId = computeFeedbackSyncId(feedback.id);
  const path = `users/${uid}/books/${syncKey}/feedbacks/${feedbackId}`;
  const ref = getFeedbackDocRef(uid, syncKey, feedbackId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, buildFeedbackCreatePayload(uid, syncKey, feedbackId, feedback));
    } else {
      await updateDoc(ref, buildFeedbackUpdatePayload(feedback));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCloudFeedback(
  uid: string,
  syncKey: string,
  feedbackId: string
): Promise<void> {
  const safeId = computeFeedbackSyncId(feedbackId);
  const path = `users/${uid}/books/${syncKey}/feedbacks/${safeId}`;
  try {
    const bookSnap = await getDoc(getBookDocRef(uid, syncKey));
    if (!bookSnap.exists()) return;
    await deleteDoc(getFeedbackDocRef(uid, syncKey, safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

async function fetchCloudBookBundle(uid: string, syncKey: string) {
  const bookPath = `users/${uid}/books/${syncKey}`;
  const bookRef = getBookDocRef(uid, syncKey);
  let bookSnap;
  try {
    bookSnap = await getDoc(bookRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, bookPath);
  }
  if (!bookSnap.exists()) return null;

  const bookData = bookSnap.data();
  const cloudBook: CloudBookSummary = {
    syncKey: String(bookData.syncKey || syncKey),
    title: String(bookData.title || ''),
    author: String(bookData.author || ''),
    totalChapters: Number(bookData.totalChapters || 0),
    translatedCount: Number(bookData.translatedCount || 0),
    lastReadChapterIndex: Number(bookData.lastReadChapterIndex || 0),
    customBookNotes: String(bookData.customBookNotes || ''),
    clientUpdatedAt: Number(bookData.clientUpdatedAt || 0),
  };

  const chPath = `users/${uid}/books/${syncKey}/chapters`;
  const gPath = `users/${uid}/books/${syncKey}/glossary`;
  const fPath = `users/${uid}/books/${syncKey}/feedbacks`;

  const [chSnap, gSnap, fSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, chPath),
        where('ownerUid', '==', uid),
        where('syncKey', '==', syncKey),
        limit(5000)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, chPath)),
    getDocs(
      query(
        collection(db, gPath),
        where('ownerUid', '==', uid),
        where('syncKey', '==', syncKey),
        limit(2000)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, gPath)),
    getDocs(
      query(
        collection(db, fPath),
        where('ownerUid', '==', uid),
        where('syncKey', '==', syncKey),
        limit(1000)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, fPath)),
  ]);

  return { cloudBook, chSnap, gSnap, fSnap };
}

/**
 * Checks Firestore for a previously synced copy when importing an EPUB.
 * Checks primary `title + author` key first, then falls back to `title`-only key.
 */
export async function restoreBookFromCloudOnImport(params: {
  uid: string;
  book: BookMeta;
  chapters: ChapterRecord[];
}): Promise<CloudRestoreResult | null> {
  const { uid, book, chapters } = params;
  const firstTitle = chapters[0]?.title;
  const primaryKey = book.syncKey || computeBookSyncKey(book.title, book.author, firstTitle);
  const titleOnlyKey = computeTitleOnlySyncKey(book.title);

  let matchedKey = primaryKey;
  let bundle = await fetchCloudBookBundle(uid, primaryKey);
  if (!bundle && titleOnlyKey && titleOnlyKey !== primaryKey) {
    bundle = await fetchCloudBookBundle(uid, titleOnlyKey);
    if (bundle) matchedKey = titleOnlyKey;
  }
  if (!bundle) return null;

  const { cloudBook, chSnap, gSnap, fSnap } = bundle;
  const restoredChapters: ChapterRecord[] = [];
  const chapterByIndex = new Map<number, ChapterRecord>();
  for (const ch of chapters) chapterByIndex.set(ch.index, ch);

  for (const d of chSnap.docs) {
    const data = d.data();
    const index = Number(data.index);
    const translatedText = String(data.translatedText || '');
    if (!Number.isFinite(index) || !translatedText.trim()) continue;
    const localCh = chapterByIndex.get(index);
    if (!localCh) continue;

    restoredChapters.push({
      ...localCh,
      translatedTitle: String(data.translatedTitle || localCh.title),
      translatedText,
      status: 'translated',
      errorMessage: undefined,
      updatedAt: Number(data.clientUpdatedAt || Date.now()),
    });
  }

  const restoredGlossary: GlossaryEntry[] = gSnap.docs
    .map((d) => {
      const data = d.data();
      const source = String(data.source || '').trim();
      const target = String(data.target || '').trim();
      if (!source || !target) return null;
      return {
        id: String(data.id || d.id),
        bookId: book.id,
        source,
        target,
        category: sanitizeCategory(String(data.category || 'term')),
        notes: data.notes ? String(data.notes) : undefined,
        locked: Boolean(data.locked),
        updatedAt: Number(data.clientUpdatedAt || Date.now()),
      } as GlossaryEntry;
    })
    .filter((item): item is GlossaryEntry => item !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const restoredFeedbacks: ChapterFeedback[] = fSnap.docs
    .map((d) => {
      const data = d.data();
      const feedbackText = String(data.feedbackText || '').trim();
      if (!feedbackText) return null;
      const chIdx = Number(data.chapterIndex || 0);
      const localCh = chapterByIndex.get(chIdx);
      return {
        id: String(data.id || d.id),
        bookId: book.id,
        chapterIndex: chIdx,
        chapterNumber: Number(data.chapterNumber || chIdx + 1),
        chapterTitle: String(data.chapterTitle || localCh?.title || `Chapter ${chIdx + 1}`),
        translatedTitle: data.translatedTitle
          ? String(data.translatedTitle)
          : localCh?.translatedTitle,
        feedbackText,
        applyToFuture: data.applyToFuture !== false,
        resolved: Boolean(data.resolved),
        createdAt: Number(data.clientCreatedAt || Date.now()),
        updatedAt: Number(data.clientUpdatedAt || Date.now()),
      } as ChapterFeedback;
    })
    .filter((item): item is ChapterFeedback => item !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  return {
    syncKey: matchedKey,
    cloudBook,
    restoredChapters,
    restoredGlossary,
    restoredFeedbacks,
    restoredChaptersCount: restoredChapters.length,
    restoredGlossaryCount: restoredGlossary.length,
    restoredFeedbacksCount: restoredFeedbacks.length,
  };
}

/**
 * Full bidirectional LWW sync between IndexedDB state and Firestore for the active book.
 * Never uploads untranslated raw EPUB chapters or API keys.
 */
export async function syncBookWithCloud(params: {
  uid: string;
  book: BookMeta;
  chapters: ChapterRecord[];
  glossary: GlossaryEntry[];
  feedbacks: ChapterFeedback[];
}): Promise<SyncResultSummary> {
  const { uid, book, chapters, glossary, feedbacks } = params;
  const primaryKey =
    book.syncKey || computeBookSyncKey(book.title, book.author, chapters[0]?.title);
  const titleOnlyKey = computeTitleOnlySyncKey(book.title);

  let syncKey = primaryKey;
  let bundle = await fetchCloudBookBundle(uid, primaryKey);
  if (!bundle && titleOnlyKey && titleOnlyKey !== primaryKey) {
    const alt = await fetchCloudBookBundle(uid, titleOnlyKey);
    if (alt) {
      bundle = alt;
      syncKey = titleOnlyKey;
    }
  }

  const localTranslated = chapters.filter(
    (c) => c.status === 'translated' && c.translatedText?.trim()
  );

  // If book has nothing locally and nothing in cloud, skip creating an empty cloud doc
  if (!bundle && localTranslated.length === 0 && glossary.length === 0 && feedbacks.length === 0) {
    return {
      syncKey,
      pushedChapters: 0,
      pulledChapters: 0,
      pushedGlossary: 0,
      pulledGlossary: 0,
      pushedFeedbacks: 0,
      pulledFeedbacks: 0,
    };
  }

  // Ensure parent book doc exists before subcollection writes (Master Gate)
  if (!bundle) {
    await setDoc(getBookDocRef(uid, syncKey), buildBookCreatePayload(uid, book, syncKey));
  }

  const cloudChapterMap = new Map<number, { updatedAt: number; data: Record<string, unknown> }>();
  const cloudGlossaryMap = new Map<string, { docId: string; updatedAt: number; data: Record<string, unknown> }>();
  const cloudFeedbackMap = new Map<string, { updatedAt: number; data: Record<string, unknown> }>();

  if (bundle) {
    for (const d of bundle.chSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      cloudChapterMap.set(Number(data.index), {
        updatedAt: Number(data.clientUpdatedAt || 0),
        data,
      });
    }
    for (const d of bundle.gSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      const normSource = String(data.source || '').normalize('NFKC').trim().toLowerCase();
      if (normSource) {
        cloudGlossaryMap.set(normSource, {
          docId: d.id,
          updatedAt: Number(data.clientUpdatedAt || 0),
          data,
        });
      }
    }
    for (const d of bundle.fSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      cloudFeedbackMap.set(String(data.id || d.id), {
        updatedAt: Number(data.clientUpdatedAt || 0),
        data,
      });
    }
  }

  // ---- Merge Chapters ----
  const nextChapters = [...chapters];
  const localChapterByIdx = new Map<number, number>();
  nextChapters.forEach((c, i) => localChapterByIdx.set(c.index, i));

  let pulledChapters = 0;
  let pushedChapters = 0;
  const chaptersToWrite: Array<{ ch: ChapterRecord; isCreate: boolean }> = [];

  for (const [idx, remote] of cloudChapterMap.entries()) {
    const arrPos = localChapterByIdx.get(idx);
    if (arrPos === undefined) continue;
    const local = nextChapters[arrPos];
    const localHasTranslation =
      local.status === 'translated' && Boolean(local.translatedText?.trim());
    if (!localHasTranslation || remote.updatedAt > local.updatedAt) {
      const remoteText = String(remote.data.translatedText || '');
      if (remoteText.trim()) {
        nextChapters[arrPos] = {
          ...local,
          translatedTitle: String(remote.data.translatedTitle || local.title),
          translatedText: remoteText,
          status: 'translated',
          errorMessage: undefined,
          updatedAt: remote.updatedAt || Date.now(),
        };
        pulledChapters++;
      }
    }
  }

  for (const local of nextChapters) {
    if (local.status !== 'translated' || !local.translatedText?.trim()) continue;
    const remote = cloudChapterMap.get(local.index);
    if (!remote) {
      chaptersToWrite.push({ ch: local, isCreate: true });
    } else if (local.updatedAt > remote.updatedAt) {
      chaptersToWrite.push({ ch: local, isCreate: false });
    }
  }

  // ---- Merge Glossary ----
  const glossaryMap = new Map<string, GlossaryEntry>();
  for (const g of glossary) {
    glossaryMap.set(g.source.normalize('NFKC').trim().toLowerCase(), g);
  }
  let pulledGlossary = 0;
  let pushedGlossary = 0;
  const glossaryToWrite: Array<{ entry: GlossaryEntry; entryId: string; isCreate: boolean }> = [];

  for (const [normSource, remote] of cloudGlossaryMap.entries()) {
    const local = glossaryMap.get(normSource);
    if (!local || remote.updatedAt > local.updatedAt) {
      glossaryMap.set(normSource, {
        id: String(remote.data.id || remote.docId),
        bookId: book.id,
        source: String(remote.data.source || '').trim(),
        target: String(remote.data.target || '').trim(),
        category: sanitizeCategory(String(remote.data.category || 'term')),
        notes: remote.data.notes ? String(remote.data.notes) : undefined,
        locked: Boolean(remote.data.locked),
        updatedAt: remote.updatedAt || Date.now(),
      });
      pulledGlossary++;
    }
  }

  for (const [normSource, local] of glossaryMap.entries()) {
    if (!local.source.trim() || !local.target.trim()) continue;
    const remote = cloudGlossaryMap.get(normSource);
    const entryId = remote?.docId || computeGlossarySyncId(local.source);
    if (!remote) {
      glossaryToWrite.push({ entry: local, entryId, isCreate: true });
    } else if (local.updatedAt > remote.updatedAt) {
      glossaryToWrite.push({ entry: local, entryId, isCreate: false });
    }
  }

  // ---- Merge Feedbacks ----
  const feedbackMap = new Map<string, ChapterFeedback>();
  for (const f of feedbacks) {
    feedbackMap.set(computeFeedbackSyncId(f.id), f);
  }
  let pulledFeedbacks = 0;
  let pushedFeedbacks = 0;
  const feedbacksToWrite: Array<{ fb: ChapterFeedback; fbId: string; isCreate: boolean }> = [];

  for (const [fbId, remote] of cloudFeedbackMap.entries()) {
    const local = feedbackMap.get(fbId);
    if (!local || remote.updatedAt > local.updatedAt) {
      const chIdx = Number(remote.data.chapterIndex || 0);
      const localCh = chapters.find((c) => c.index === chIdx);
      feedbackMap.set(fbId, {
        id: fbId,
        bookId: book.id,
        chapterIndex: chIdx,
        chapterNumber: Number(remote.data.chapterNumber || chIdx + 1),
        chapterTitle: String(remote.data.chapterTitle || localCh?.title || `Chapter ${chIdx + 1}`),
        translatedTitle: remote.data.translatedTitle
          ? String(remote.data.translatedTitle)
          : localCh?.translatedTitle,
        feedbackText: String(remote.data.feedbackText || ''),
        applyToFuture: remote.data.applyToFuture !== false,
        resolved: Boolean(remote.data.resolved),
        createdAt: Number(remote.data.clientCreatedAt || Date.now()),
        updatedAt: remote.updatedAt || Date.now(),
      });
      pulledFeedbacks++;
    }
  }

  for (const [fbId, local] of feedbackMap.entries()) {
    if (!local.feedbackText.trim()) continue;
    const remote = cloudFeedbackMap.get(fbId);
    if (!remote) {
      feedbacksToWrite.push({ fb: local, fbId, isCreate: true });
    } else if (local.updatedAt > remote.updatedAt) {
      feedbacksToWrite.push({ fb: local, fbId, isCreate: false });
    }
  }

  // Write chapters in small batches (10 per batch) to respect payload & UTF-8 limits
  for (let i = 0; i < chaptersToWrite.length; i += 10) {
    const chunk = chaptersToWrite.slice(i, i + 10);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const ref = getChapterDocRef(uid, syncKey, item.ch.index);
      if (item.isCreate) {
        batch.set(ref, buildChapterCreatePayload(uid, syncKey, item.ch));
      } else {
        batch.update(ref, buildChapterUpdatePayload(item.ch));
      }
    }
    try {
      await batch.commit();
      pushedChapters += chunk.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/books/${syncKey}/chapters`);
    }
  }

  // Write glossary entries in batches of 40
  for (let i = 0; i < glossaryToWrite.length; i += 40) {
    const chunk = glossaryToWrite.slice(i, i + 40);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const ref = getGlossaryDocRef(uid, syncKey, item.entryId);
      if (item.isCreate) {
        batch.set(ref, buildGlossaryCreatePayload(uid, syncKey, item.entryId, item.entry));
      } else {
        batch.update(ref, buildGlossaryUpdatePayload(item.entry));
      }
    }
    try {
      await batch.commit();
      pushedGlossary += chunk.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/books/${syncKey}/glossary`);
    }
  }

  // Write feedbacks in batches of 40
  for (let i = 0; i < feedbacksToWrite.length; i += 40) {
    const chunk = feedbacksToWrite.slice(i, i + 40);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const ref = getFeedbackDocRef(uid, syncKey, item.fbId);
      if (item.isCreate) {
        batch.set(ref, buildFeedbackCreatePayload(uid, syncKey, item.fbId, item.fb));
      } else {
        batch.update(ref, buildFeedbackUpdatePayload(item.fb));
      }
    }
    try {
      await batch.commit();
      pushedFeedbacks += chunk.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/books/${syncKey}/feedbacks`);
    }
  }

  const nextTranslatedCount = nextChapters.filter(
    (c) => c.status === 'translated' && c.translatedText?.trim()
  ).length;
  const mergedNotes =
    bundle && !book.customBookNotes && bundle.cloudBook.customBookNotes
      ? bundle.cloudBook.customBookNotes
      : bundle && bundle.cloudBook.clientUpdatedAt > book.updatedAt
        ? bundle.cloudBook.customBookNotes || book.customBookNotes
        : book.customBookNotes;
  const mergedLastRead =
    bundle && bundle.cloudBook.clientUpdatedAt > book.updatedAt
      ? Math.min(
          Math.max(0, nextChapters.length - 1),
          Math.max(0, bundle.cloudBook.lastReadChapterIndex)
        )
      : book.lastReadChapterIndex;

  const mergedBook: BookMeta = {
    ...book,
    syncKey,
    totalChapters: nextChapters.length,
    translatedCount: nextTranslatedCount,
    lastReadChapterIndex: mergedLastRead,
    customBookNotes: mergedNotes,
    updatedAt: Math.max(book.updatedAt, bundle?.cloudBook.clientUpdatedAt || 0),
  };

  // Update book summary if anything changed or newly created
  if (
    !bundle ||
    pushedChapters > 0 ||
    pushedGlossary > 0 ||
    pushedFeedbacks > 0 ||
    bundle.cloudBook.translatedCount !== mergedBook.translatedCount ||
    bundle.cloudBook.totalChapters !== mergedBook.totalChapters ||
    bundle.cloudBook.customBookNotes !== (mergedBook.customBookNotes || '') ||
    bundle.cloudBook.lastReadChapterIndex !== mergedBook.lastReadChapterIndex
  ) {
    try {
      await updateDoc(getBookDocRef(uid, syncKey), buildBookUpdatePayload(mergedBook));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/books/${syncKey}`);
    }
  }

  return {
    syncKey,
    pushedChapters,
    pulledChapters,
    pushedGlossary,
    pulledGlossary,
    pushedFeedbacks,
    pulledFeedbacks,
    mergedChapters: pulledChapters > 0 ? nextChapters : undefined,
    mergedGlossary:
      pulledGlossary > 0
        ? Array.from(glossaryMap.values()).sort((a, b) => b.updatedAt - a.updatedAt)
        : undefined,
    mergedFeedbacks:
      pulledFeedbacks > 0
        ? Array.from(feedbackMap.values()).sort((a, b) => b.updatedAt - a.updatedAt)
        : undefined,
    mergedBook,
  };
}
