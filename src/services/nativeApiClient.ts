import { CapacitorHttp, type HttpResponse } from '@capacitor/core';
import type {
  ApiSettings,
  GlossaryCategory,
  GlossaryEntry,
  ThinkingOption,
} from '../types/novel';

export interface NativeTranslateParams {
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

async function nativeHttpRequest(params: {
  url: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  data?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<HttpResponse> {
  if (params.signal?.aborted) {
    throw createAbortError();
  }

  const reqPromise = CapacitorHttp.request({
    url: params.url,
    method: params.method,
    headers: {
      'User-Agent': 'ShweNovel/1.0',
      ...(params.headers || {}),
    },
    data: params.data,
    connectTimeout: 30_000,
    readTimeout: params.timeoutMs ?? 120_000,
  });

  if (!params.signal) {
    return reqPromise;
  }

  return await new Promise<HttpResponse>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    params.signal?.addEventListener('abort', onAbort, { once: true });
    reqPromise.then(
      (res) => {
        params.signal?.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        params.signal?.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

function asJsonObject(data: unknown): Record<string, unknown> {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore
    }
  }
  return {};
}

function rawDataToString(data: unknown): string {
  if (typeof data === 'string') return data;
  try {
    return JSON.stringify(data);
  } catch {
    return String(data ?? '');
  }
}

function extractApiErrorMessage(data: unknown, status: number): string {
  const parsed = asJsonObject(data);
  const errField = parsed.error as Record<string, unknown> | string | undefined;
  const msg =
    (typeof errField === 'object' && errField?.message
      ? String(errField.message)
      : '') ||
    (typeof parsed.message === 'string' ? parsed.message : '') ||
    (typeof parsed.detail === 'string' ? parsed.detail : '') ||
    (typeof errField === 'string' ? errField : '');
  if (msg) return `${msg} (HTTP ${status})`;
  const raw = rawDataToString(data);
  return raw
    ? `${raw.slice(0, 260)} (HTTP ${status})`
    : `Upstream API error (HTTP ${status})`;
}

function formatThinkingLabel(level?: ThinkingOption): string {
  if (!level || level === 'default') return 'Default';
  return level.toUpperCase();
}

function stripLeadingThinkBlock(text: string): string {
  const trimmedStart = text.trimStart();
  if (trimmedStart.startsWith('<think>')) {
    const endIdx = trimmedStart.indexOf('</think>');
    if (endIdx !== -1) {
      return trimmedStart.slice(endIdx + '</think>'.length).trimStart();
    }
    return '';
  }
  if (trimmedStart.startsWith('<thinking>')) {
    const endIdx = trimmedStart.indexOf('</thinking>');
    if (endIdx !== -1) {
      return trimmedStart.slice(endIdx + '</thinking>'.length).trimStart();
    }
    return '';
  }
  return text;
}

function isGemini25(model: string): boolean {
  return model.toLowerCase().includes('gemini-2.5');
}

function isGemini3Or4(model: string): boolean {
  const m = model.toLowerCase();
  return m.includes('gemini-4') || m.includes('gemini-3');
}

function mapGeminiRestThinkingConfig(
  model: string,
  level?: ThinkingOption
): Record<string, unknown> | undefined {
  if (!level || level === 'default') return undefined;

  if (isGemini25(model)) {
    const isPro = model.toLowerCase().includes('pro');
    if (level === 'none' || level === 'minimal') {
      return isPro ? { thinkingBudget: 1024 } : { thinkingBudget: 0 };
    }
    if (level === 'low') return { thinkingBudget: 2048 };
    if (level === 'medium') return { thinkingBudget: 8192 };
    if (level === 'high' || level === 'xhigh' || level === 'max') {
      return { thinkingBudget: 24576 };
    }
    return undefined;
  }

  if (!isGemini3Or4(model)) return undefined;
  const m = model.toLowerCase();
  const isGemini4Flagship =
    m.includes('gemini-4-hydrogen') ||
    m.includes('gemini-4-neon') ||
    m.includes('gemini-4-argon') ||
    m.includes('gemini-4-carbon');
  const supportsXHigh =
    m.includes('gemini-4-neon') || m.includes('gemini-4-hydrogen');

  if (level === 'max' || level === 'xhigh') {
    return { thinkingLevel: supportsXHigh ? 'XHIGH' : 'HIGH' };
  }
  if (level === 'high') return { thinkingLevel: 'HIGH' };
  if (level === 'medium') return { thinkingLevel: 'MEDIUM' };
  if (level === 'low') return { thinkingLevel: 'LOW' };
  if (level === 'minimal' || level === 'none') {
    return { thinkingLevel: isGemini4Flagship ? 'LOW' : 'MINIMAL' };
  }
  return undefined;
}

function extractGeminiRestText(data: unknown): string {
  const parsed = asJsonObject(data);
  const candidates = parsed.candidates as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(candidates) || candidates.length === 0) return '';
  const content = candidates[0]?.content as Record<string, unknown> | undefined;
  const parts = content?.parts as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => !p?.thought && typeof p?.text === 'string')
    .map((p) => String(p.text))
    .join('');
}

function isDeepSeekV4Unified(model: string): boolean {
  const m = model.toLowerCase();
  return (
    m.includes('deepseek-flash') ||
    m.includes('deepseek-v4') ||
    m.includes('deepseek-v3.2')
  );
}

function isOpenAINativeModel(model: string): boolean {
  const m = model.toLowerCase();
  return (
    m.includes('gpt-') ||
    /^o[134]($|[-.])/.test(m) ||
    m.includes('/o1') ||
    m.includes('/o3') ||
    m.includes('/o4')
  );
}

function isClaudeManualBudgetModel(model: string): boolean {
  const m = model.toLowerCase();
  return (
    m.includes('4-5') ||
    m.includes('4.5') ||
    m.includes('3-7') ||
    m.includes('3.7')
  );
}

function normalizeAnthropicMessagesUrl(baseUrl?: string): string {
  const raw = (baseUrl || 'https://api.anthropic.com').trim().replace(/\/+$/, '');
  if (raw.endsWith('/v1/messages')) return raw;
  if (raw.endsWith('/v1')) return `${raw}/messages`;
  return `${raw}/v1/messages`;
}

function normalizeOpenAIChatUrl(baseUrl?: string): string {
  const raw = (baseUrl || 'https://api.openai.com/v1')
    .trim()
    .replace(/\/+$/, '');
  if (raw.endsWith('/chat/completions')) return raw;
  if (raw.endsWith('/v1') || /\/v\d+$/.test(raw)) {
    return `${raw}/chat/completions`;
  }
  return `${raw}/v1/chat/completions`;
}

function normalizeGeminiProxyGenerateUrl(baseUrl: string, model: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  const cleanModel = model.replace(/^models\//, '');
  if (clean.endsWith('/v1beta') || clean.endsWith('/v1')) {
    return `${clean}/models/${encodeURIComponent(cleanModel)}:generateContent`;
  }
  return `${clean}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;
}

function extractOpenAIText(data: unknown): { text: string; error?: string } {
  const parsed = asJsonObject(data);
  if (parsed.error && typeof parsed.error === 'object') {
    const msg = (parsed.error as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return { text: '', error: msg.trim() };
  } else if (typeof parsed.error === 'string' && parsed.error.trim()) {
    return { text: '', error: parsed.error.trim() };
  }
  const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
  const first = Array.isArray(choices) ? choices[0] : undefined;
  if (!first) return { text: '' };
  const msg = first.message as Record<string, unknown> | undefined;
  if (msg && typeof msg.content === 'string') {
    return { text: stripLeadingThinkBlock(msg.content) };
  }
  if (msg && Array.isArray(msg.content)) {
    const joined = msg.content
      .map((part) =>
        part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
          ? (part as { text: string }).text
          : ''
      )
      .join('');
    return { text: stripLeadingThinkBlock(joined) };
  }
  if (typeof first.text === 'string') {
    return { text: stripLeadingThinkBlock(first.text) };
  }
  return { text: '' };
}

function buildAnthropicBody(params: {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  thinkingLevel?: ThinkingOption;
  includeThinking: boolean;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model: params.model,
    max_tokens: 16384,
    stream: false,
    system: params.systemInstruction,
    messages: [{ role: 'user', content: params.userPrompt }],
  };

  if (
    params.includeThinking &&
    params.thinkingLevel &&
    params.thinkingLevel !== 'default'
  ) {
    if (isClaudeManualBudgetModel(params.model)) {
      if (params.thinkingLevel !== 'none' && params.thinkingLevel !== 'minimal') {
        const budgetMap: Record<string, number> = {
          low: 2048,
          medium: 8192,
          high: 16384,
          xhigh: 16384,
          max: 24576,
        };
        const budget = budgetMap[params.thinkingLevel] ?? 8192;
        payload.max_tokens = Math.max(16384, budget + 8192);
        payload.thinking = { type: 'enabled', budget_tokens: budget };
      }
    } else {
      const effort =
        params.thinkingLevel === 'none' || params.thinkingLevel === 'minimal'
          ? 'low'
          : params.thinkingLevel;
      payload.thinking = { type: 'adaptive' };
      payload.output_config = { effort };
    }
  }

  return payload;
}

function buildOpenAIBody(params: {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  thinkingLevel?: ThinkingOption;
  includeReasoningParams: boolean;
  includeTokenLimit: boolean;
  forceMaxTokensField?: boolean;
  responseFormatJson?: boolean;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: params.model,
    stream: false,
    messages: [
      { role: 'system', content: params.systemInstruction },
      { role: 'user', content: params.userPrompt },
    ],
  };

  if (params.responseFormatJson) {
    body.response_format = { type: 'json_object' };
  }

  if (params.includeTokenLimit) {
    if (!params.forceMaxTokensField && isOpenAINativeModel(params.model)) {
      body.max_completion_tokens = 16384;
    } else {
      body.max_tokens = 16384;
    }
  }

  if (
    params.includeReasoningParams &&
    params.thinkingLevel &&
    params.thinkingLevel !== 'default'
  ) {
    if (isDeepSeekV4Unified(params.model)) {
      if (params.thinkingLevel === 'none' || params.thinkingLevel === 'minimal') {
        body.thinking = { type: 'disabled' };
      } else {
        body.thinking = { type: 'enabled' };
        body.reasoning_effort =
          params.thinkingLevel === 'xhigh' ? 'high' : params.thinkingLevel;
      }
    } else {
      body.reasoning_effort = params.thinkingLevel;
    }
  }

  return body;
}

function getRetryAfterMs(headers: Record<string, string> | undefined, status: number): number {
  const raw = headers?.['retry-after'] || headers?.['Retry-After'];
  if (raw) {
    const sec = Number(raw);
    if (!Number.isNaN(sec) && sec > 0) {
      return Math.min(10_000, Math.max(2_000, Math.round(sec * 1000)));
    }
  }
  return status === 503 || status === 429 ? 4000 : 1500;
}

function isNonRetriableStatus(status: number): boolean {
  return (
    status === 400 ||
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    status === 422
  );
}

async function callOpenAIWithCompat(params: {
  url: string;
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  thinkingLevel?: ThinkingOption;
  responseFormatJson?: boolean;
  signal?: AbortSignal;
}): Promise<HttpResponse> {
  const send = (opts: {
    thinkingLevel?: ThinkingOption;
    includeReasoningParams: boolean;
    includeTokenLimit: boolean;
    forceMaxTokensField?: boolean;
  }) =>
    nativeHttpRequest({
      url: params.url,
      method: 'POST',
      signal: params.signal,
      timeoutMs: 120_000,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      data: buildOpenAIBody({
        model: params.model,
        systemInstruction: params.systemInstruction,
        userPrompt: params.userPrompt,
        thinkingLevel: opts.thinkingLevel,
        includeReasoningParams: opts.includeReasoningParams,
        includeTokenLimit: opts.includeTokenLimit,
        forceMaxTokensField: opts.forceMaxTokensField,
        responseFormatJson: params.responseFormatJson,
      }),
    });

  let resp = await send({
    thinkingLevel: params.thinkingLevel,
    includeReasoningParams: Boolean(
      params.thinkingLevel && params.thinkingLevel !== 'default'
    ),
    includeTokenLimit: true,
    forceMaxTokensField: false,
  });

  if (resp.status === 400) {
    const isExtended =
      params.thinkingLevel === 'xhigh' || params.thinkingLevel === 'max';
    resp = await send({
      thinkingLevel: isExtended ? 'high' : params.thinkingLevel,
      includeReasoningParams: Boolean(
        params.thinkingLevel && params.thinkingLevel !== 'default'
      ),
      includeTokenLimit: true,
      forceMaxTokensField: true,
    });
  }

  if (resp.status === 400) {
    resp = await send({
      thinkingLevel: undefined,
      includeReasoningParams: false,
      includeTokenLimit: false,
      forceMaxTokensField: true,
    });
  }

  return resp;
}

export async function nativeTranslateChapter(
  params: NativeTranslateParams
): Promise<string> {
  const { apiSettings, systemInstruction, userPrompt, signal, onChunk, onStatus } =
    params;

  if (!apiSettings.apiKey.trim()) {
    throw new Error('API Key is required. Please add it in API Settings.');
  }
  if (!apiSettings.model.trim()) {
    throw new Error('Model is required. Please select a model in API Settings.');
  }

  const trimmedKey = apiSettings.apiKey.trim();
  const trimmedModel = apiSettings.model.trim();
  const thinkingTag = formatThinkingLabel(apiSettings.thinkingLevel);

  onStatus?.(`Using ${trimmedModel} (Thinking: ${thinkingTag})...`);

  // 1. Official Google Gemini
  if (apiSettings.provider === 'gemini') {
    const cleanModel = trimmedModel.replace(/^models\//, '');
    const thinkingConfig = mapGeminiRestThinkingConfig(
      cleanModel,
      apiSettings.thinkingLevel
    );
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(trimmedKey)}`;
    const resp = await nativeHttpRequest({
      url,
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      data: {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        ...(thinkingConfig ? { generationConfig: { thinkingConfig } } : {}),
      },
    });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(extractApiErrorMessage(resp.data, resp.status));
    }
    const text = extractGeminiRestText(resp.data).trim();
    if (!text) throw new Error('Model returned empty translation output.');
    onChunk(text);
    return text;
  }

  // 2. Gemini Proxy (native or /v1 OpenAI-compatible fallback)
  if (apiSettings.provider === 'gemini-proxy') {
    const trimmedBase = (apiSettings.baseUrl || '').trim().replace(/\/+$/, '');
    if (!trimmedBase) {
      throw new Error('Proxy Base URL is required for Gemini Proxy mode.');
    }
    const isLikelyOpenAIV1 =
      /\/v1$/i.test(trimmedBase) && !trimmedBase.includes('googleapis.com');

    if (!isLikelyOpenAIV1) {
      const thinkingConfig = mapGeminiRestThinkingConfig(
        trimmedModel,
        apiSettings.thinkingLevel
      );
      const endpoint = normalizeGeminiProxyGenerateUrl(trimmedBase, trimmedModel);
      const sep = endpoint.includes('?') ? '&' : '?';
      const resp = await nativeHttpRequest({
        url: `${endpoint}${sep}key=${encodeURIComponent(trimmedKey)}`,
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-goog-api-key': trimmedKey,
        },
        data: {
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          ...(thinkingConfig ? { generationConfig: { thinkingConfig } } : {}),
        },
      });
      if (resp.status >= 200 && resp.status < 300) {
        const text = extractGeminiRestText(resp.data).trim();
        if (!text) throw new Error('Model returned empty translation output.');
        onChunk(text);
        return text;
      }
      if (resp.status !== 404 && resp.status !== 405 && resp.status !== 400) {
        throw new Error(extractApiErrorMessage(resp.data, resp.status));
      }
    }
  }

  // 3. Anthropic Direct / Proxy
  if (apiSettings.provider === 'anthropic') {
    const endpoint = normalizeAnthropicMessagesUrl(apiSettings.baseUrl);
    let resp = await nativeHttpRequest({
      url: endpoint,
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-api-key': trimmedKey,
        Authorization: `Bearer ${trimmedKey}`,
        'anthropic-version': '2023-06-01',
      },
      data: buildAnthropicBody({
        model: trimmedModel,
        systemInstruction,
        userPrompt,
        thinkingLevel: apiSettings.thinkingLevel,
        includeThinking: true,
      }),
    });

    if (resp.status === 400) {
      resp = await nativeHttpRequest({
        url: endpoint,
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-api-key': trimmedKey,
          Authorization: `Bearer ${trimmedKey}`,
          'anthropic-version': '2023-06-01',
        },
        data: buildAnthropicBody({
          model: trimmedModel,
          systemInstruction,
          userPrompt,
          thinkingLevel: undefined,
          includeThinking: false,
        }),
      });
    }

    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(extractApiErrorMessage(resp.data, resp.status));
    }

    const parsed = asJsonObject(resp.data);
    const content = parsed.content as Array<Record<string, unknown>> | undefined;
    const text = Array.isArray(content)
      ? content
          .filter((b) => b?.type === 'text' && typeof b?.text === 'string')
          .map((b) => String(b.text))
          .join('')
          .trim()
      : '';
    if (!text) throw new Error('Model returned empty translation output.');
    onChunk(text);
    return text;
  }

  // 4. OpenAI-Compatible (ChatGPT / DeepSeek / Proxy / Gemini-Proxy /v1 fallback)
  const chatUrl = normalizeOpenAIChatUrl(apiSettings.baseUrl);
  const maxAttempts = 3;
  let lastErr = '';

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) throw createAbortError();
    if (attempt > 0) {
      onStatus?.(`Retrying ${trimmedModel} (Thinking: ${thinkingTag})...`);
    }

    const resp = await callOpenAIWithCompat({
      url: chatUrl,
      apiKey: trimmedKey,
      model: trimmedModel,
      systemInstruction,
      userPrompt,
      thinkingLevel: apiSettings.thinkingLevel,
      signal,
    });

    if (resp.status >= 200 && resp.status < 300) {
      const extracted = extractOpenAIText(resp.data);
      if (extracted.error) {
        throw new Error(extracted.error);
      }
      const text = extracted.text.trim();
      if (!text) {
        throw new Error('Model returned empty translation output.');
      }
      onChunk(text);
      return text;
    }

    lastErr = extractApiErrorMessage(resp.data, resp.status);
    if (isNonRetriableStatus(resp.status)) {
      throw new Error(`[Upstream Proxy (${trimmedModel})] ${lastErr}`);
    }

    if (attempt < maxAttempts - 1) {
      const waitMs = getRetryAfterMs(resp.headers, resp.status);
      if (resp.status === 503 || resp.status === 429) {
        onStatus?.(
          `Proxy busy (HTTP ${resp.status}) — waiting ${Math.round(waitMs / 1000)}s to retry ${trimmedModel} (${thinkingTag})...`
        );
      }
      await sleepWithAbort(waitMs, signal);
    }
  }

  throw new Error(`[Upstream Proxy (${trimmedModel})] ${lastErr}`);
}

export async function nativeExtractGlossaryTerms(params: {
  apiSettings: ApiSettings;
  bookId: string;
  originalText: string;
  translatedText: string;
  existingGlossary: GlossaryEntry[];
}): Promise<GlossaryEntry[]> {
  const { apiSettings, bookId, originalText, translatedText, existingGlossary } =
    params;

  if (!apiSettings.apiKey.trim() || !apiSettings.model.trim()) return [];

  const trimmedKey = apiSettings.apiKey.trim();
  const trimmedModel = apiSettings.model.trim();
  const existingList = existingGlossary
    .slice(0, 250)
    .map((g) => `${g.source} => ${g.target} (${g.category})`)
    .join('\n');

  const systemPrompt =
    'You extract consistent proper nouns, fixed terminology, and character-to-character address forms/pronouns from a webnovel chapter and its Burmese translation. Return ONLY valid JSON with a "terms" array.';
  const userPrompt = `Extract ONLY NEW or important fixed proper nouns (people/character names, special items/artifacts, skills/techniques, locations/sects/realms, cultivation ranks/titles) AND notable character-to-character address forms / pronouns (how Character A addresses Character B and refers to self, e.g., source: "Lin Ming → Elder Sun", target: "ကျွန်တော် / ဆရာကြီး", category: "address") that are NOT already listed in Existing Glossary.

Existing Glossary (skip duplicates unless a better canonical match is needed):
${existingList || '(none yet)'}

Original Chapter Excerpt:
${originalText.slice(0, 8000)}

Burmese Translation Excerpt:
${translatedText.slice(0, 9000)}

Return JSON strictly matching:
{
  "terms": [
    {
      "source": "Original name/term OR 'Speaker → Listener'",
      "target": "Burmese translation used OR 'Self pronoun / Address term'",
      "category": "character" | "address" | "item" | "skill" | "location" | "term",
      "notes": "Brief 3-6 word context"
    }
  ]
}
Only include genuinely recurring or notable entries (max 25 terms). If none, return {"terms": []}.`;

  let rawContent = '{"terms":[]}';

  try {
    if (apiSettings.provider === 'gemini') {
      const cleanModel = trimmedModel.replace(/^models\//, '');
      const resp = await nativeHttpRequest({
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(trimmedKey)}`,
        method: 'POST',
        timeoutMs: 60_000,
        headers: { 'Content-Type': 'application/json' },
        data: {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        },
      });
      if (resp.status >= 200 && resp.status < 300) {
        rawContent = extractGeminiRestText(resp.data) || '{"terms":[]}';
      }
    } else if (apiSettings.provider === 'anthropic') {
      const resp = await nativeHttpRequest({
        url: normalizeAnthropicMessagesUrl(apiSettings.baseUrl),
        method: 'POST',
        timeoutMs: 60_000,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': trimmedKey,
          Authorization: `Bearer ${trimmedKey}`,
          'anthropic-version': '2023-06-01',
        },
        data: {
          model: trimmedModel,
          max_tokens: 2048,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        },
      });
      if (resp.status >= 200 && resp.status < 300) {
        const parsed = asJsonObject(resp.data);
        const content = parsed.content as Array<Record<string, unknown>> | undefined;
        const textBlock = Array.isArray(content)
          ? content.find((b) => b?.type === 'text')
          : null;
        rawContent = String(textBlock?.text || '{"terms":[]}');
      }
    } else {
      const chatUrl = normalizeOpenAIChatUrl(apiSettings.baseUrl);
      const resp = await callOpenAIWithCompat({
        url: chatUrl,
        apiKey: trimmedKey,
        model: trimmedModel,
        systemInstruction: systemPrompt,
        userPrompt,
        thinkingLevel: undefined,
        responseFormatJson: true,
      });
      if (resp.status >= 200 && resp.status < 300) {
        rawContent = extractOpenAIText(resp.data).text || '{"terms":[]}';
      }
    }
  } catch {
    return [];
  }

  const cleaned = rawContent
    .replace(/^```json\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  let rawTerms: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : '{"terms":[]}');
    if (Array.isArray(parsed.terms)) rawTerms = parsed.terms;
  } catch {
    return [];
  }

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
    const category: GlossaryCategory = validCategories.has(rawCat)
      ? rawCat
      : 'term';
    toSave.push({
      id: existing
        ? existing.id
        : `${bookId}::${key}::${Math.random().toString(36).slice(2, 7)}`,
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

export async function nativeExtractGlossaryFromReference(params: {
  apiSettings: ApiSettings;
  bookId: string;
  referenceText: string;
  existingGlossary: GlossaryEntry[];
}): Promise<GlossaryEntry[]> {
  const { apiSettings, bookId, referenceText, existingGlossary } = params;
  if (!apiSettings.apiKey.trim()) {
    throw new Error('API Key is required. Please add it in API Settings.');
  }
  if (!apiSettings.model.trim()) {
    throw new Error('Model is required. Please select a model in API Settings.');
  }

  const trimmedKey = apiSettings.apiKey.trim();
  const trimmedModel = apiSettings.model.trim();
  const existingList = existingGlossary
    .slice(0, 300)
    .map((g) => `${g.source} => ${g.target} (${g.category})`)
    .join('\n');

  const systemPrompt =
    'You analyze a Burmese-translated webnovel excerpt and extract both (1) proper nouns/glossary terms and (2) character-to-character address forms and pronouns (ဇာတ်ကောင်အချင်းချင်း အခေါ်အဝေါ်နှင့် နာမ်စားများ). Return ONLY valid JSON with a "terms" array.';
  const userPrompt = `Carefully read this already-translated Burmese webnovel excerpt and extract:
1. Proper nouns & fixed glossary entries (categories: "character", "item", "skill", "location", "term"):
   - If the original English/Chinese name appears in the text, put it in "source" and the exact Burmese spelling in "target".
   - If the text is Burmese-only, put the exact canonical Burmese name/term in BOTH "source" and "target" (or Pinyin/romanized in "source" ONLY when obvious — otherwise exact Burmese spelling so matching stays accurate).
2. Character-to-character address forms, honorifics & pronouns (category: "address"):
   - Identify every clear pair of characters interacting in dialogue.
   - Format "source" as: "SpeakerName → ListenerName" (e.g. "လင်းမင် → အကြီးအကဲ ဆွန်း").
   - Format "target" as: "SelfPronoun / ListenerAddress" (e.g. "ကျွန်တော် / ဆရာကြီး" or "ငါ / မင်း" or "ကျွန်မ / ရှင်").
   - Put brief relationship/tone context in "notes" (e.g. "Respectful junior to senior", "Close friends, same age", "Teasing couple").

Existing Glossary (do NOT duplicate entries that already exist with the same source & target):
${existingList || '(none yet)'}

Translated Novel Excerpt:
${referenceText.slice(0, 16000)}

Return JSON strictly matching:
{
  "terms": [
    {
      "source": "Name/Term OR 'Speaker → Listener'",
      "target": "Burmese term OR 'Self pronoun / Address term'",
      "category": "character" | "address" | "item" | "skill" | "location" | "term",
      "notes": "Brief 3-8 word context"
    }
  ]
}
Extract up to 45 high-value entries (prioritizing character names, character address pairs, locations, skills, and key items). If none, return {"terms": []}.`;

  let rawContent = '{"terms":[]}';

  if (apiSettings.provider === 'gemini') {
    const cleanModel = trimmedModel.replace(/^models\//, '');
    const resp = await nativeHttpRequest({
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(trimmedKey)}`,
      method: 'POST',
      timeoutMs: 90_000,
      headers: { 'Content-Type': 'application/json' },
      data: {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      },
    });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(extractApiErrorMessage(resp.data, resp.status));
    }
    rawContent = extractGeminiRestText(resp.data) || '{"terms":[]}';
  } else if (apiSettings.provider === 'anthropic') {
    const resp = await nativeHttpRequest({
      url: normalizeAnthropicMessagesUrl(apiSettings.baseUrl),
      method: 'POST',
      timeoutMs: 90_000,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': trimmedKey,
        Authorization: `Bearer ${trimmedKey}`,
        'anthropic-version': '2023-06-01',
      },
      data: {
        model: trimmedModel,
        max_tokens: 4096,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      },
    });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(extractApiErrorMessage(resp.data, resp.status));
    }
    const parsed = asJsonObject(resp.data);
    const content = parsed.content as Array<Record<string, unknown>> | undefined;
    const textBlock = Array.isArray(content)
      ? content.find((b) => b?.type === 'text')
      : null;
    rawContent = String(textBlock?.text || '{"terms":[]}');
  } else {
    const chatUrl = normalizeOpenAIChatUrl(apiSettings.baseUrl);
    const resp = await callOpenAIWithCompat({
      url: chatUrl,
      apiKey: trimmedKey,
      model: trimmedModel,
      systemInstruction: systemPrompt,
      userPrompt,
      thinkingLevel: undefined,
      responseFormatJson: true,
    });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(extractApiErrorMessage(resp.data, resp.status));
    }
    rawContent = extractOpenAIText(resp.data).text || '{"terms":[]}';
  }

  const cleaned = rawContent
    .replace(/^```json\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  let rawTerms: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : '{"terms":[]}');
    if (Array.isArray(parsed.terms)) rawTerms = parsed.terms;
  } catch {
    throw new Error('Could not parse glossary response from the model.');
  }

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
    const category: GlossaryCategory = validCategories.has(rawCat)
      ? rawCat
      : 'term';
    toSave.push({
      id: existing
        ? existing.id
        : `${bookId}::${key}::${Math.random().toString(36).slice(2, 7)}`,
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

export async function nativeTestApiConnection(
  apiSettings: ApiSettings
): Promise<{ ok: boolean; reply?: string; error?: string }> {
  const trimmedKey = apiSettings.apiKey.trim();
  const trimmedModel = apiSettings.model.trim();
  if (!trimmedKey) return { ok: false, error: 'Please enter your API key first.' };
  if (!trimmedModel) return { ok: false, error: 'Please select a model first.' };

  try {
    const reply = await nativeTranslateChapter({
      apiSettings: {
        ...apiSettings,
        thinkingLevel: 'default',
      },
      systemInstruction: 'You are a connection verifier.',
      userPrompt: 'Reply with exactly: OK',
      onChunk: () => {},
    });
    return { ok: true, reply: `${reply.trim()} [${trimmedModel}]` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Connection failed.',
    };
  }
}

export async function nativeFetchProxyModels(
  apiKey: string,
  baseUrl: string
): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const trimmedKey = apiKey.trim();
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmedKey) {
    return { ok: false, models: [], error: 'Please enter your API key first.' };
  }
  if (!cleanBase) {
    return {
      ok: false,
      models: [],
      error: 'Please enter your Proxy Base URL first.',
    };
  }

  const modelsUrl = cleanBase.endsWith('/models')
    ? cleanBase
    : cleanBase.endsWith('/v1') || /\/v\d+$/.test(cleanBase)
    ? `${cleanBase}/models`
    : `${cleanBase}/v1/models`;

  try {
    const resp = await nativeHttpRequest({
      url: modelsUrl,
      method: 'GET',
      timeoutMs: 15_000,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${trimmedKey}`,
        'x-api-key': trimmedKey,
      },
    });
    if (resp.status < 200 || resp.status >= 300) {
      return {
        ok: false,
        models: [],
        error: extractApiErrorMessage(resp.data, resp.status),
      };
    }
    const parsed = asJsonObject(resp.data);
    const dataArr = parsed.data as Array<{ id?: unknown }> | undefined;
    const models = Array.isArray(dataArr)
      ? dataArr
          .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
          .filter(Boolean)
      : [];
    return { ok: true, models };
  } catch (err) {
    return {
      ok: false,
      models: [],
      error: err instanceof Error ? err.message : 'Failed to fetch models.',
    };
  }
}
