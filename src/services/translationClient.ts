import { Capacitor } from '@capacitor/core';
import type {
  ApiSettings,
  GlossaryCategory,
  GlossaryEntry,
} from '../types/novel';
import {
  nativeExtractGlossaryFromReference,
  nativeExtractGlossaryTerms,
  nativeFetchProxyModels,
  nativeTestApiConnection,
  nativeTranslateChapter,
} from './nativeApiClient';

export interface StreamTranslateParams {
  apiSettings: ApiSettings;
  systemInstruction: string;
  userPrompt: string;
  signal?: AbortSignal;
  onChunk: (accumulatedText: string) => void;
  onStatus?: (phase: string) => void;
}

function createAbortError(): Error {
  const err = new Error('Translation stopped.');
  err.name = 'AbortError';
  return err;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);
  const onParentAbort = () => controller.abort(createAbortError());
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

export async function streamTranslateChapter(
  params: StreamTranslateParams
): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    return nativeTranslateChapter(params);
  }

  const { apiSettings, systemInstruction, userPrompt, signal, onChunk, onStatus } = params;

  if (signal?.aborted) {
    throw createAbortError();
  }

  const payload = JSON.stringify({
    provider: apiSettings.provider,
    apiKey: apiSettings.apiKey,
    baseUrl: apiSettings.baseUrl,
    model: apiSettings.model,
    thinkingLevel: apiSettings.thinkingLevel,
    useStreaming: apiSettings.useStreaming ?? true,
    systemInstruction,
    userPrompt,
  });

  // 1. Start background translation job (with 1 automatic retry for flaky mobile connections)
  let startResponse: Response | null = null;
  let lastStartErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) throw createAbortError();
    try {
      startResponse = await fetchWithTimeout(
        '/api/translate/start',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        },
        15000,
        signal
      );
      if (startResponse.status >= 502 && startResponse.status <= 504 && attempt === 0) {
        await sleepWithAbort(1000, signal);
        continue;
      }
      break;
    } catch (err) {
      if (signal?.aborted || (err as Error)?.name === 'AbortError') {
        if (signal?.aborted) throw createAbortError();
      }
      lastStartErr = err;
      if (attempt === 0) {
        onStatus?.('Reconnecting to start translation...');
        await sleepWithAbort(1000, signal);
      }
    }
  }

  if (!startResponse) {
    const msg = lastStartErr instanceof Error ? lastStartErr.message : 'Network error';
    throw new Error(`[Browser Connection] ${msg}`);
  }

  if (!startResponse.ok) {
    let msg = `Translation failed (HTTP ${startResponse.status})`;
    try {
      const data = await startResponse.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const startData = (await startResponse.json()) as { jobId?: string };
  const jobId = startData?.jobId;
  if (!jobId) {
    throw new Error('Server did not return a translation job ID.');
  }

  const cancelRemoteJob = () => {
    void fetch(`/api/translate/cancel/${encodeURIComponent(jobId)}`, {
      method: 'POST',
      keepalive: true,
    }).catch(() => {});
  };

  let lastText = '';
  let lastPhase = '';
  let consecutivePollFailures = 0;
  const maxPollFailures = 24;

  // 2. Short-poll job status until completion (immune to Android Chrome/VPN/Cloud Run SSE drops)
  while (true) {
    if (signal?.aborted) {
      cancelRemoteJob();
      throw createAbortError();
    }

    try {
      const pollResp = await fetchWithTimeout(
        `/api/translate/job/${encodeURIComponent(jobId)}`,
        {
          method: 'GET',
          cache: 'no-store',
        },
        10000,
        signal
      );

      if (pollResp.status === 404) {
        const errData = (await pollResp.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          errData?.error || 'Translation session expired on server. Please retry.'
        );
      }

      if (pollResp.status >= 500) {
        throw new Error(`Temporary server hiccup (HTTP ${pollResp.status})`);
      }

      const job = (await pollResp.json()) as {
        status: 'running' | 'done' | 'error';
        text?: string;
        phase?: string;
        error?: string;
      };

      consecutivePollFailures = 0;

      if (job.phase && job.phase !== lastPhase) {
        lastPhase = job.phase;
        onStatus?.(job.phase);
      }

      if (typeof job.text === 'string' && job.text !== lastText) {
        lastText = job.text;
        onChunk(job.text);
      }

      if (job.status === 'done') {
        return (job.text || '').trim();
      }

      if (job.status === 'error') {
        // Return terminal marker object or break loop cleanly outside transient catch
        return await Promise.reject(
          Object.assign(new Error(job.error || 'Translation failed.'), { isTerminalJobError: true })
        );
      }

      await sleepWithAbort(800, signal);
    } catch (err) {
      if (signal?.aborted) {
        cancelRemoteJob();
        throw createAbortError();
      }
      if ((err as { isTerminalJobError?: boolean })?.isTerminalJobError) {
        throw err;
      }
      const lowerMsg = err instanceof Error ? err.message.toLowerCase() : '';
      const isTransient =
        lowerMsg.includes('network') ||
        lowerMsg.includes('fetch') ||
        lowerMsg.includes('load failed') ||
        lowerMsg.includes('offline') ||
        lowerMsg.includes('timed out') ||
        lowerMsg.startsWith('temporary server hiccup');

      if (!isTransient) {
        throw err;
      }

      consecutivePollFailures += 1;
      if (consecutivePollFailures >= maxPollFailures) {
        const detail = err instanceof Error ? err.message : 'network error';
        throw new Error(
          `[Browser Connection] Lost connection while polling (${detail}). Please check your internet/VPN and retry.`
        );
      }
      onStatus?.(
        `Connection hiccup (${consecutivePollFailures}/${maxPollFailures}) — reconnecting...`
      );
      await sleepWithAbort(1300, signal);
    }
  }
}

export async function extractGlossaryTerms(params: {
  apiSettings: ApiSettings;
  bookId: string;
  originalText: string;
  translatedText: string;
  existingGlossary: GlossaryEntry[];
}): Promise<GlossaryEntry[]> {
  if (Capacitor.isNativePlatform()) {
    return nativeExtractGlossaryTerms(params);
  }

  const { apiSettings, bookId, originalText, translatedText, existingGlossary } = params;

  const response = await fetch('/api/translate/glossary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: apiSettings.provider,
      apiKey: apiSettings.apiKey,
      baseUrl: apiSettings.baseUrl,
      model: apiSettings.model,
      originalText,
      translatedText,
      existingGlossary: existingGlossary.map((g) => ({
        source: g.source,
        target: g.target,
        category: g.category,
      })),
    }),
  });

  if (!response.ok) return [];
  const data = await response.json();
  const rawTerms = Array.isArray(data?.terms) ? data.terms : [];
  const now = Date.now();

  const existingBySource = new Map<string, GlossaryEntry>();
  for (const g of existingGlossary) {
    existingBySource.set(g.source.trim().toLowerCase(), g);
  }

  const validCategories = new Set<GlossaryCategory>([
    'character',
    'address',
    'item',
    'skill',
    'location',
    'term',
  ]);

  const toSave: GlossaryEntry[] = [];
  for (const item of rawTerms) {
    const source = String(item?.source || '').trim();
    const target = String(item?.target || '').trim();
    if (!source || !target) continue;

    const key = source.toLowerCase();
    const existing = existingBySource.get(key);
    // Never overwrite user-locked glossary entries!
    if (existing?.locked) continue;
    // Skip if already recorded with identical translation
    if (existing && existing.target === target) continue;

    const rawCat = String(item?.category || 'term').toLowerCase() as GlossaryCategory;
    const category: GlossaryCategory = validCategories.has(rawCat) ? rawCat : 'term';

    toSave.push({
      id: existing ? existing.id : `${bookId}::${key}::${Math.random().toString(36).slice(2, 7)}`,
      bookId,
      source,
      target,
      category,
      notes: item?.notes ? String(item.notes).trim() : existing?.notes,
      locked: existing?.locked ?? false,
      updatedAt: now,
    });
  }

  return toSave;
}

/**
 * Slices a large translated reference text into evenly spaced representative chunks
 * so character names and address forms across beginning, middle, and later chapters are covered.
 */
export function buildReferenceChunks(
  fullText: string,
  maxChunks = 4,
  chunkSize = 14000
): string[] {
  const cleaned = fullText.trim();
  if (!cleaned) return [];
  if (cleaned.length <= chunkSize) return [cleaned];

  const totalPossible = Math.ceil(cleaned.length / chunkSize);
  const count = Math.min(maxChunks, totalPossible);
  if (count <= 1) return [cleaned.slice(0, chunkSize)];

  const maxStart = Math.max(0, cleaned.length - chunkSize);
  const chunks: string[] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.round((i / (count - 1)) * maxStart);
    chunks.push(cleaned.slice(start, start + chunkSize));
  }
  return chunks;
}

export async function extractGlossaryFromReference(params: {
  apiSettings: ApiSettings;
  bookId: string;
  referenceText: string;
  existingGlossary: GlossaryEntry[];
}): Promise<GlossaryEntry[]> {
  if (Capacitor.isNativePlatform()) {
    return nativeExtractGlossaryFromReference(params);
  }

  const { apiSettings, bookId, referenceText, existingGlossary } = params;

  const response = await fetch('/api/translate/glossary-reference', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: apiSettings.provider,
      apiKey: apiSettings.apiKey,
      baseUrl: apiSettings.baseUrl,
      model: apiSettings.model,
      referenceText,
      existingGlossary: existingGlossary.map((g) => ({
        source: g.source,
        target: g.target,
        category: g.category,
      })),
    }),
  });

  if (!response.ok) {
    let errMsg = `Extraction failed (HTTP ${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.error) errMsg = String(errData.error);
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }

  const data = await response.json();
  const rawTerms = Array.isArray(data?.terms) ? data.terms : [];
  const now = Date.now();

  const existingBySource = new Map<string, GlossaryEntry>();
  for (const g of existingGlossary) {
    existingBySource.set(g.source.trim().toLowerCase(), g);
  }

  const validCategories = new Set<GlossaryCategory>([
    'character',
    'address',
    'item',
    'skill',
    'location',
    'term',
  ]);

  const toSave: GlossaryEntry[] = [];
  for (const item of rawTerms) {
    const source = String(item?.source || '').trim();
    const target = String(item?.target || '').trim();
    if (!source || !target) continue;

    const key = source.toLowerCase();
    const existing = existingBySource.get(key);
    if (existing?.locked) continue;
    if (existing && existing.target === target) continue;

    const rawCat = String(item?.category || 'term').toLowerCase() as GlossaryCategory;
    const category: GlossaryCategory = validCategories.has(rawCat) ? rawCat : 'term';

    toSave.push({
      id: existing ? existing.id : `${bookId}::${key}::${Math.random().toString(36).slice(2, 7)}`,
      bookId,
      source,
      target,
      category,
      notes: item?.notes ? String(item.notes).trim() : existing?.notes,
      locked: existing?.locked ?? false,
      updatedAt: now,
    });
  }

  return toSave;
}

export async function testApiConnection(apiSettings: ApiSettings): Promise<{
  ok: boolean;
  reply?: string;
  error?: string;
}> {
  if (Capacitor.isNativePlatform()) {
    return nativeTestApiConnection(apiSettings);
  }

  const response = await fetch('/api/test-connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: apiSettings.provider,
      apiKey: apiSettings.apiKey,
      baseUrl: apiSettings.baseUrl,
      model: apiSettings.model,
      thinkingLevel: apiSettings.thinkingLevel,
    }),
  });
  const data = await response.json();
  return data;
}

export async function fetchProxyModels(
  apiKey: string,
  baseUrl: string
): Promise<{ ok: boolean; models: string[]; error?: string }> {
  if (Capacitor.isNativePlatform()) {
    return nativeFetchProxyModels(apiKey, baseUrl);
  }

  const response = await fetch('/api/list-models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey, baseUrl }),
  });
  return response.json();
}

/**
 * Parses chapter range expressions like "1-279", "1, 5, 10-25, 100"
 * into sorted unique 1-based chapter numbers within [1, maxChapter].
 */
export function parseChapterRangeInput(input: string, maxChapter: number): number[] {
  const result = new Set<number>();
  const parts = input.split(/[,\s]+/).map((p) => p.trim()).filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-');
      const start = Math.max(1, parseInt(startStr, 10));
      const end = Math.min(maxChapter, parseInt(endStr, 10));
      if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end) {
        for (let n = start; n <= end; n++) {
          result.add(n);
        }
      }
    } else {
      const num = parseInt(part, 10);
      if (!Number.isNaN(num) && num >= 1 && num <= maxChapter) {
        result.add(num);
      }
    }
  }

  return Array.from(result).sort((a, b) => a - b);
}
