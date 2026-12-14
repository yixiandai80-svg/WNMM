export type ModelFamily = 'gemini' | 'claude' | 'openai' | 'deepseek';

export type ProviderMode =
  | 'gemini'
  | 'gemini-proxy'
  | 'anthropic'
  | 'openai-compatible';

export type ThinkingOption =
  | 'default'
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export interface ApiSettings {
  family?: ModelFamily;
  provider: ProviderMode;
  apiKey: string;
  baseUrl: string;
  model: string;
  thinkingLevel: ThinkingOption;
  useStreaming?: boolean;
  autoExtractGlossary: boolean;
  delayBetweenBatchMs: number;
}

export interface SavedApiProfile {
  id: string;
  name: string;
  family?: ModelFamily;
  provider: ProviderMode;
  baseUrl: string;
  apiKey: string;
  model?: string;
  thinkingLevel?: ThinkingOption;
  useStreaming?: boolean;
  updatedAt: number;
}

export type GlossaryCategory =
  | 'character'
  | 'address'
  | 'item'
  | 'skill'
  | 'location'
  | 'term';

export interface GlossaryEntry {
  id: string;
  bookId: string;
  source: string;
  target: string;
  category: GlossaryCategory;
  notes?: string;
  locked?: boolean;
  updatedAt: number;
}

export interface BookMeta {
  id: string;
  title: string;
  author: string;
  totalChapters: number;
  translatedCount: number;
  lastReadChapterIndex: number;
  createdAt: number;
  updatedAt: number;
  styleReferenceName?: string;
  styleReferenceText?: string;
  customBookNotes?: string;
  syncKey?: string;
}

export interface ChapterRecord {
  key: string; // `${bookId}::${index}`
  bookId: string;
  index: number; // 0-based
  chapterNumber: number; // 1-based display number
  title: string;
  translatedTitle?: string;
  originalText: string;
  translatedText?: string;
  status: 'untranslated' | 'translating' | 'translated' | 'error';
  errorMessage?: string;
  updatedAt: number;
}

export interface ChapterFeedback {
  id: string;
  bookId: string;
  chapterIndex: number;
  chapterNumber: number;
  chapterTitle: string;
  translatedTitle?: string;
  feedbackText: string;
  applyToFuture?: boolean;
  resolved?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type ReaderTheme = 'paper' | 'sepia' | 'night';

export interface ReaderSettings {
  theme: ReaderTheme;
  fontSize: number; // px, e.g. 16..24
  lineHeight: number; // e.g. 1.75..2.3
  paragraphSpacing: number; // px, e.g. 12..28
  showOriginalInline: boolean;
}

export type AppTab = 'library' | 'reader' | 'batch' | 'glossary';
