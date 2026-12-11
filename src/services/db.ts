import type {
  ApiSettings,
  BookMeta,
  ChapterRecord,
  GlossaryEntry,
  ReaderSettings,
} from '../types/novel';

const DB_NAME = 'ShweNovelDB';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) {
        db.createObjectStore('books', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('chapters')) {
        const chStore = db.createObjectStore('chapters', { keyPath: 'key' });
        chStore.createIndex('by_bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('glossary')) {
        const gStore = db.createObjectStore('glossary', { keyPath: 'id' });
        gStore.createIndex('by_bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('preferences')) {
        db.createObjectStore('preferences', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllBooks(): Promise<BookMeta[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('books', 'readonly');
    const req = tx.objectStore('books').getAll();
    req.onsuccess = () => {
      const books = (req.result as BookMeta[]).sort((a, b) => a.createdAt - b.createdAt);
      resolve(books);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveBookMeta(book: BookMeta): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('books', 'readwrite');
    tx.objectStore('books').put(book);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveChaptersBulk(chapters: ChapterRecord[]): Promise<void> {
  if (chapters.length === 0) return;
  const db = await openDb();
  // Write in chunks of 250 to avoid long single transactions for 1200+ chapter EPUBs
  const chunkSize = 250;
  for (let i = 0; i < chapters.length; i += chunkSize) {
    const slice = chapters.slice(i, i + chunkSize);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('chapters', 'readwrite');
      const store = tx.objectStore('chapters');
      for (const ch of slice) {
        store.put(ch);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

export async function saveChapter(chapter: ChapterRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('chapters', 'readwrite');
    tx.objectStore('chapters').put(chapter);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function replaceBookChapters(
  bookId: string,
  nextChapters: ChapterRecord[]
): Promise<void> {
  const existing = await getChaptersByBook(bookId);
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('chapters', 'readwrite');
    const store = tx.objectStore('chapters');
    for (const ch of existing) {
      store.delete(ch.key);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await saveChaptersBulk(nextChapters);
}

export async function getChaptersByBook(bookId: string): Promise<ChapterRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('chapters', 'readonly');
    const index = tx.objectStore('chapters').index('by_bookId');
    const req = index.getAll(IDBKeyRange.only(bookId));
    req.onsuccess = () => {
      const list = (req.result as ChapterRecord[]).sort((a, b) => a.index - b.index);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getGlossaryByBook(bookId: string): Promise<GlossaryEntry[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('glossary', 'readonly');
    const index = tx.objectStore('glossary').index('by_bookId');
    const req = index.getAll(IDBKeyRange.only(bookId));
    req.onsuccess = () => {
      const list = (req.result as GlossaryEntry[]).sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveGlossaryEntries(entries: GlossaryEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('glossary', 'readwrite');
    const store = tx.objectStore('glossary');
    for (const item of entries) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteGlossaryEntry(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('glossary', 'readwrite');
    tx.objectStore('glossary').delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteBookCompletely(bookId: string): Promise<void> {
  const db = await openDb();
  const chapters = await getChaptersByBook(bookId);
  const glossary = await getGlossaryByBook(bookId);

  return new Promise((resolve, reject) => {
    const tx = db.transaction(['books', 'chapters', 'glossary'], 'readwrite');
    tx.objectStore('books').delete(bookId);
    const chStore = tx.objectStore('chapters');
    for (const ch of chapters) chStore.delete(ch.key);
    const gStore = tx.objectStore('glossary');
    for (const g of glossary) gStore.delete(g.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getPreference<T>(key: string, fallback: T): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('preferences', 'readonly');
    const req = tx.objectStore('preferences').get(key);
    req.onsuccess = () => {
      if (req.result && 'value' in req.result) {
        resolve(req.result.value as T);
      } else {
        resolve(fallback);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export async function setPreference<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('preferences', 'readwrite');
    tx.objectStore('preferences').put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const DEFAULT_API_SETTINGS: ApiSettings = {
  family: 'gemini',
  provider: 'gemini',
  apiKey: '',
  baseUrl: '',
  model: 'gemini-4-hydrogen',
  thinkingLevel: 'default',
  useStreaming: true,
  autoExtractGlossary: true,
  delayBetweenBatchMs: 800,
};

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: 'sepia',
  fontSize: 18,
  lineHeight: 2.0,
  paragraphSpacing: 16,
  showOriginalInline: false,
};
