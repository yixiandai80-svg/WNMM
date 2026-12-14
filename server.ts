import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type ProviderMode = 'gemini' | 'gemini-proxy' | 'anthropic' | 'openai-compatible';
type ThinkingOption =
  | 'default'
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

interface ProxyRequestBody {
  provider: ProviderMode;
  apiKey: string;
  baseUrl?: string;
  model: string;
  thinkingLevel?: ThinkingOption;
  useStreaming?: boolean;
  systemInstruction: string;
  userPrompt: string;
}

interface GlossaryExtractBody {
  provider: ProviderMode;
  apiKey: string;
  baseUrl?: string;
  model: string;
  originalText: string;
  translatedText: string;
  existingGlossary: Array<{ source: string; target: string; category: string }>;
}

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 32 });

interface UpstreamHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  stream: http.IncomingMessage;
}

function requestUpstream(params: {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<UpstreamHttpResponse> {
  return new Promise((resolve, reject) => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(params.url);
    } catch {
      reject(new Error(`Invalid API Base URL: ${params.url}`));
      return;
    }

    const isHttps = parsedUrl.protocol === 'https:';
    const lib = isHttps ? https : http;
    const timeoutMs = params.timeoutMs ?? 300_000;

    if (params.signal?.aborted) {
      const abortErr = new Error('Request aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }

    const reqHeaders: Record<string, string> = {
      'User-Agent': 'ShweNovel/1.0',
      ...params.headers,
    };
    if (params.body !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(params.body, 'utf8'));
    }

    const req = lib.request(
      {
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname,
        port: parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: params.method,
        agent: isHttps ? httpsAgent : httpAgent,
        headers: reqHeaders,
        timeout: timeoutMs,
      },
      (res) => {
        resolve({
          status: res.statusCode ?? 500,
          headers: res.headers,
          stream: res,
        });
      }
    );

    const onAbort = () => {
      const abortErr = new Error('Request aborted');
      abortErr.name = 'AbortError';
      req.destroy(abortErr);
      reject(abortErr);
    };

    params.signal?.addEventListener('abort', onAbort, { once: true });

    req.on('timeout', () => {
      req.destroy(new Error(`Upstream API timed out after ${Math.round(timeoutMs / 1000)}s`));
    });

    req.on('error', (err) => {
      params.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });

    req.on('close', () => {
      params.signal?.removeEventListener('abort', onAbort);
    });

    if (params.body !== undefined) {
      req.write(params.body);
    }
    req.end();
  });
}

function readStreamAsText(stream: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.on('error', (err) => reject(err));
  });
}

function formatDetailedError(err: unknown): string {
  if (!(err instanceof Error)) return 'Translation request failed';
  const anyErr = err as Error & {
    code?: string;
    cause?: { code?: string; message?: string };
  };
  const code = anyErr.code || anyErr.cause?.code;
  const causeMsg = anyErr.cause?.message;
  if (code && causeMsg) return `${anyErr.message} (${code}: ${causeMsg})`;
  if (code) return `${anyErr.message} (${code})`;
  if (causeMsg) return `${anyErr.message} (${causeMsg})`;
  return anyErr.message || 'Translation request failed';
}

function isGemini25(model: string): boolean {
  return model.toLowerCase().includes('gemini-2.5');
}

function isGemini3Or4(model: string): boolean {
  const m = model.toLowerCase();
  return m.includes('gemini-4') || m.includes('gemini-3');
}

function mapGeminiThinkingConfig(
  model: string,
  level?: ThinkingOption
): { thinkingLevel?: ThinkingLevel; thinkingBudget?: number } | undefined {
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
  const supportsXHigh = m.includes('gemini-4-neon') || m.includes('gemini-4-hydrogen');

  if (level === 'max' || level === 'xhigh') {
    return { thinkingLevel: supportsXHigh ? ThinkingLevel.XHIGH : ThinkingLevel.HIGH };
  }
  if (level === 'high') return { thinkingLevel: ThinkingLevel.HIGH };
  if (level === 'medium') return { thinkingLevel: ThinkingLevel.MEDIUM };
  if (level === 'low') return { thinkingLevel: ThinkingLevel.LOW };
  if (level === 'minimal' || level === 'none') {
    return {
      thinkingLevel: isGemini4Flagship ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
    };
  }
  return undefined;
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

function isClaudeManualBudgetModel(model: string): boolean {
  const m = model.toLowerCase();
  return m.includes('4-5') || m.includes('4.5') || m.includes('3-7') || m.includes('3.7');
}

function buildAnthropicPayload(params: {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  thinkingLevel?: ThinkingOption;
  stream: boolean;
  includeThinking: boolean;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model: params.model,
    max_tokens: 16384,
    stream: params.stream,
    system: params.systemInstruction,
    messages: [{ role: 'user', content: params.userPrompt }],
  };

  if (params.includeThinking && params.thinkingLevel && params.thinkingLevel !== 'default') {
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

function normalizeAnthropicMessagesUrl(baseUrl?: string): string {
  const raw = (baseUrl || 'https://api.anthropic.com').trim().replace(/\/+$/, '');
  if (raw.endsWith('/v1/messages')) return raw;
  if (raw.endsWith('/v1')) return `${raw}/messages`;
  return `${raw}/v1/messages`;
}

function normalizeOpenAIChatUrl(baseUrl?: string): string {
  const raw = (baseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  if (raw.endsWith('/chat/completions')) return raw;
  if (raw.endsWith('/v1') || /\/v\d+$/.test(raw)) return `${raw}/chat/completions`;
  return `${raw}/v1/chat/completions`;
}

function normalizeGeminiProxyUrl(baseUrl: string, model: string, stream: boolean): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  const cleanModel = model.replace(/^models\//, '');
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  if (clean.endsWith('/v1beta') || clean.endsWith('/v1')) {
    return `${clean}/models/${encodeURIComponent(cleanModel)}:${action}`;
  }
  return `${clean}/v1beta/models/${encodeURIComponent(cleanModel)}:${action}`;
}

function sendSSE(res: Response, payload: Record<string, unknown>) {
  if (!res.writableEnded) {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }
}

function extractApiErrorMessage(raw: string, status: number): string {
  try {
    const parsed = JSON.parse(raw);
    const msg =
      parsed?.error?.message ||
      parsed?.message ||
      parsed?.detail ||
      (typeof parsed?.error === 'string' ? parsed.error : '');
    if (msg) return `${msg} (HTTP ${status})`;
  } catch {
    // ignore JSON parse error
  }
  return raw ? `${raw.slice(0, 260)} (HTTP ${status})` : `Upstream API error (HTTP ${status})`;
}

async function callOpenAICompatibleOnce(params: {
  url: string;
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  thinkingLevel?: ThinkingOption;
  stream: boolean;
  includeReasoningParams: boolean;
  includeTokenLimit?: boolean;
  forceMaxTokensField?: boolean;
  responseFormatJson?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<UpstreamHttpResponse> {
  const body: Record<string, unknown> = {
    model: params.model,
    stream: params.stream,
    messages: [
      { role: 'system', content: params.systemInstruction },
      { role: 'user', content: params.userPrompt },
    ],
  };

  if (params.responseFormatJson) {
    body.response_format = { type: 'json_object' };
  }

  const shouldSetTokenLimit = params.includeTokenLimit ?? true;
  if (shouldSetTokenLimit) {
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

  return requestUpstream({
    url: params.url,
    method: 'POST',
    signal: params.signal,
    timeoutMs: params.timeoutMs ?? 90_000,
    headers: {
      'Content-Type': 'application/json',
      Accept: params.stream ? 'text/event-stream' : 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify(body),
  });
}

class UpstreamStatusError extends Error {
  status: number;
  retryAfterMs?: number;
  constructor(message: string, status: number, retryAfterHeader?: string | string[]) {
    super(message);
    this.name = 'UpstreamStatusError';
    this.status = status;
    const rawRetry = Array.isArray(retryAfterHeader) ? retryAfterHeader[0] : retryAfterHeader;
    if (rawRetry) {
      const sec = Number(rawRetry);
      if (!Number.isNaN(sec) && sec > 0) {
        this.retryAfterMs = Math.min(10_000, Math.max(2_000, Math.round(sec * 1000)));
      }
    }
  }
}

function isNonRetriableStatusError(err: unknown): boolean {
  if (err instanceof UpstreamStatusError) {
    return (
      err.status === 400 ||
      err.status === 401 ||
      err.status === 402 ||
      err.status === 403 ||
      err.status === 404 ||
      err.status === 422
    );
  }
  return false;
}

function extractOpenAIChunk(parsed: Record<string, unknown>): {
  text?: string;
  thinking?: boolean;
  finishReason?: string;
  error?: string;
} {
  if (parsed.error && typeof parsed.error === 'object') {
    const errObj = parsed.error as { message?: unknown };
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return { error: errObj.message.trim() };
    }
  } else if (typeof parsed.error === 'string' && parsed.error.trim()) {
    return { error: parsed.error.trim() };
  }

  const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
  const first = Array.isArray(choices) ? choices[0] : undefined;
  if (first) {
    const finishReason =
      typeof first.finish_reason === 'string' ? first.finish_reason : undefined;
    const delta = first.delta as Record<string, unknown> | undefined;
    if (delta) {
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        return { text: delta.content, finishReason };
      }
      if (Array.isArray(delta.content)) {
        const joined = delta.content
          .map((part) =>
            part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
              ? (part as { text: string }).text
              : ''
          )
          .join('');
        if (joined) return { text: joined, finishReason };
      }
      if (
        (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) ||
        (typeof delta.reasoning === 'string' && delta.reasoning.length > 0)
      ) {
        return { thinking: true, finishReason };
      }
    }

    const message = first.message as Record<string, unknown> | undefined;
    if (message && typeof message.content === 'string' && message.content.length > 0) {
      return { text: message.content, finishReason };
    }

    if (typeof first.text === 'string' && first.text.length > 0) {
      return { text: first.text, finishReason };
    }

    if (finishReason) {
      return { finishReason };
    }
  } else if (typeof parsed.message === 'string' && parsed.message.trim()) {
    return { error: parsed.message.trim() };
  }

  if (parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
    return { text: parsed.delta };
  }

  return {};
}

async function iterateNodeStreamLines(
  stream: http.IncomingMessage,
  shouldStop: () => boolean,
  onLine: (line: string) => void
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const rawChunk of stream) {
    if (shouldStop()) {
      stream.destroy();
      break;
    }
    buffer += decoder.decode(rawChunk as Buffer, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (shouldStop()) break;
      onLine(line);
    }
  }

  if (!shouldStop() && buffer.trim()) {
    onLine(buffer);
  }
}

interface TranslationJob {
  id: string;
  status: 'running' | 'done' | 'error';
  text: string;
  phase: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
  abortController: AbortController;
}

interface TranslationSink {
  signal: AbortSignal;
  isAborted: () => boolean;
  setPhase: (phase: string) => void;
  appendText: (chunk: string) => void;
  replaceText: (fullText: string) => void;
}

const translationJobs = new Map<string, TranslationJob>();

function pruneExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of translationJobs.entries()) {
    if (job.status !== 'running' && now - job.updatedAt > 15 * 60_000) {
      translationJobs.delete(id);
    } else if (now - job.createdAt > 45 * 60_000) {
      job.abortController.abort();
      translationJobs.delete(id);
    }
  }
}

async function executeTranslation(
  body: ProxyRequestBody,
  sink: TranslationSink
): Promise<void> {
  const {
    provider,
    apiKey,
    baseUrl,
    model,
    thinkingLevel,
    useStreaming = true,
    systemInstruction,
    userPrompt,
  } = body;

  const trimmedKey = apiKey.trim();
  const trimmedModel = model.trim();

  if (provider === 'gemini') {
    const ai = new GoogleGenAI({
      apiKey: trimmedKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const thinkingConfig = mapGeminiThinkingConfig(trimmedModel, thinkingLevel);
    const thinkingTag = formatThinkingLabel(thinkingLevel);
    sink.setPhase(`Using ${trimmedModel} (Thinking: ${thinkingTag})...`);

    const stream = await ai.models.generateContentStream({
      model: trimmedModel,
      contents: userPrompt,
      config: {
        systemInstruction,
        ...(thinkingConfig ? { thinkingConfig } : {}),
      },
    });

    let hasText = false;
    for await (const chunk of stream) {
      if (sink.isAborted()) break;
      if (chunk.text) {
        if (!hasText) {
          hasText = true;
          sink.setPhase(`Translating with ${trimmedModel} (${thinkingTag})...`);
        }
        sink.appendText(chunk.text);
      }
    }
    if (!sink.isAborted() && !hasText) {
      throw new Error('Model returned empty translation output.');
    }
    return;
  }

  if (provider === 'gemini-proxy') {
    if (!baseUrl || !baseUrl.trim()) {
      throw new Error('Proxy Base URL is required for Gemini Proxy mode.');
    }
    const trimmedBase = baseUrl.trim().replace(/\/+$/, '');
    // If user entered a standard /v1 OpenAI-compatible reseller URL (e.g. https://bansos.gratis/v1),
    // try Gemini native first ONLY if it isn't explicitly a /v1 OpenAI path, and auto-fallback on 404/405/400.
    const isLikelyOpenAIV1 = /\/v1$/i.test(trimmedBase) && !trimmedBase.includes('googleapis.com');

    if (!isLikelyOpenAIV1) {
      const thinkingConfig = mapGeminiThinkingConfig(trimmedModel, thinkingLevel);

      const runGeminiProxyNonStream = async (): Promise<string> => {
        const endpoint = normalizeGeminiProxyUrl(baseUrl, trimmedModel, false);
        const separator = endpoint.includes('?') ? '&' : '?';
        const urlWithKey = `${endpoint}${separator}key=${encodeURIComponent(trimmedKey)}`;
        const resp = await requestUpstream({
          url: urlWithKey,
          method: 'POST',
          signal: sink.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'x-goog-api-key': trimmedKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            ...(thinkingConfig ? { generationConfig: { thinkingConfig } } : {}),
          }),
        });
        const rawBody = await readStreamAsText(resp.stream);
        if (resp.status < 200 || resp.status >= 300) {
          throw new UpstreamStatusError(extractApiErrorMessage(rawBody, resp.status), resp.status);
        }
        const parsed = JSON.parse(rawBody);
        const parts = parsed?.candidates?.[0]?.content?.parts;
        if (!Array.isArray(parts)) return '';
        return parts
          .filter((p: { text?: string; thought?: boolean }) => p?.text && !p?.thought)
          .map((p: { text: string }) => p.text)
          .join('');
      };

      const runGeminiProxyStream = async (): Promise<boolean> => {
        const endpoint = normalizeGeminiProxyUrl(baseUrl, trimmedModel, true);
        const separator = endpoint.includes('?') ? '&' : '?';
        const urlWithKey = `${endpoint}${separator}key=${encodeURIComponent(trimmedKey)}`;

        const upstream = await requestUpstream({
          url: urlWithKey,
          method: 'POST',
          signal: sink.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'x-goog-api-key': trimmedKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            ...(thinkingConfig ? { generationConfig: { thinkingConfig } } : {}),
          }),
        });

        if (upstream.status < 200 || upstream.status >= 300) {
          const errText = await readStreamAsText(upstream.stream);
          throw new UpstreamStatusError(
            extractApiErrorMessage(errText, upstream.status),
            upstream.status
          );
        }

        const contentType = String(upstream.headers['content-type'] || '');
        if (contentType.includes('application/json')) {
          const rawJson = JSON.parse(await readStreamAsText(upstream.stream));
          const parts = rawJson?.candidates?.[0]?.content?.parts;
          let combined = '';
          if (Array.isArray(parts)) {
            for (const p of parts) {
              if (p?.text && !p?.thought) combined += p.text;
            }
          }
          if (combined) {
            sink.setPhase('Translating smoothly in Burmese...');
            sink.appendText(combined);
            return true;
          }
          return false;
        }

        let hasText = false;
        await iterateNodeStreamLines(
          upstream.stream,
          () => sink.isAborted(),
          (rawLine) => {
            const line = rawLine.trim();
            if (!line || !line.startsWith('data:')) return;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr || jsonStr === '[DONE]') return;
            try {
              const parsed = JSON.parse(jsonStr);
              const parts = parsed?.candidates?.[0]?.content?.parts;
              if (Array.isArray(parts)) {
                for (const p of parts) {
                  if (p?.text && !p?.thought) {
                    if (!hasText) {
                      hasText = true;
                      sink.setPhase('Translating smoothly in Burmese...');
                    }
                    sink.appendText(p.text);
                  }
                }
              }
            } catch {
              // ignore partial SSE chunks
            }
          }
        );
        return hasText;
      };

      try {
        if (!useStreaming) {
          sink.setPhase('Waiting for Gemini proxy response...');
          const full = await runGeminiProxyNonStream();
          if (full) {
            sink.replaceText(full);
            return;
          }
        } else {
          sink.setPhase('AI is reading context & thinking...');
          const got = await runGeminiProxyStream();
          if (got || sink.isAborted()) return;
          const fallback = await runGeminiProxyNonStream();
          if (fallback) {
            sink.replaceText(fallback);
            return;
          }
        }
      } catch (err) {
        if (sink.isAborted()) return;
        const status = err instanceof UpstreamStatusError ? err.status : 0;
        // If native Gemini route returned 404/405/400, try OpenAI-compatible format automatically
        if (status !== 404 && status !== 405 && status !== 400) {
          throw err;
        }
      }
    }

    // Fallback or direct routing to OpenAI-compatible /chat/completions
    await executeTranslation({ ...body, provider: 'openai-compatible' }, sink);
    return;
  }

  if (provider === 'anthropic') {
    const messagesUrl = normalizeAnthropicMessagesUrl(baseUrl);

    const runAnthropicNonStreaming = async (): Promise<string> => {
      let resp = await requestUpstream({
        url: messagesUrl,
        method: 'POST',
        signal: sink.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-api-key': trimmedKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(
          buildAnthropicPayload({
            model: trimmedModel,
            systemInstruction,
            userPrompt,
            thinkingLevel,
            stream: false,
            includeThinking: true,
          })
        ),
      });
      if (resp.status === 400 && thinkingLevel && thinkingLevel !== 'default') {
        await readStreamAsText(resp.stream);
        resp = await requestUpstream({
          url: messagesUrl,
          method: 'POST',
          signal: sink.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'x-api-key': trimmedKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(
            buildAnthropicPayload({
              model: trimmedModel,
              systemInstruction,
              userPrompt,
              thinkingLevel,
              stream: false,
              includeThinking: false,
            })
          ),
        });
      }
      const rawBody = await readStreamAsText(resp.stream);
      if (resp.status < 200 || resp.status >= 300) {
        throw new UpstreamStatusError(extractApiErrorMessage(rawBody, resp.status), resp.status);
      }
      const rawJson = JSON.parse(rawBody);
      const blocks = Array.isArray(rawJson?.content) ? rawJson.content : [];
      return blocks
        .filter(
          (b: { type?: string; text?: string }) =>
            b?.type === 'text' && typeof b?.text === 'string'
        )
        .map((b: { text: string }) => b.text)
        .join('');
    };

    const runAnthropicStreaming = async (): Promise<{
      sentAnyText: boolean;
      streamErrMsg: string;
    }> => {
      let upstream = await requestUpstream({
        url: messagesUrl,
        method: 'POST',
        signal: sink.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'x-api-key': trimmedKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(
          buildAnthropicPayload({
            model: trimmedModel,
            systemInstruction,
            userPrompt,
            thinkingLevel,
            stream: true,
            includeThinking: true,
          })
        ),
      });

      if (upstream.status === 400 && thinkingLevel && thinkingLevel !== 'default') {
        await readStreamAsText(upstream.stream);
        upstream = await requestUpstream({
          url: messagesUrl,
          method: 'POST',
          signal: sink.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'x-api-key': trimmedKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(
            buildAnthropicPayload({
              model: trimmedModel,
              systemInstruction,
              userPrompt,
              thinkingLevel,
              stream: true,
              includeThinking: false,
            })
          ),
        });
      }

      if (upstream.status < 200 || upstream.status >= 300) {
        const errText = await readStreamAsText(upstream.stream);
        throw new UpstreamStatusError(
          extractApiErrorMessage(errText, upstream.status),
          upstream.status
        );
      }

      const contentType = String(upstream.headers['content-type'] || '');
      if (contentType.includes('application/json')) {
        const rawJson = JSON.parse(await readStreamAsText(upstream.stream));
        const blocks = Array.isArray(rawJson?.content) ? rawJson.content : [];
        let textOut = '';
        for (const b of blocks) {
          if (b?.type === 'text' && typeof b?.text === 'string') {
            textOut += b.text;
          }
        }
        if (textOut) {
          sink.setPhase('Translating smoothly in Burmese...');
          sink.appendText(textOut);
        }
        return { sentAnyText: Boolean(textOut), streamErrMsg: '' };
      }

      let sentAnyText = false;
      let streamErrMsg = '';
      await iterateNodeStreamLines(
        upstream.stream,
        () => sink.isAborted() || Boolean(streamErrMsg),
        (rawLine) => {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) return;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') return;
          try {
            const parsed = JSON.parse(payload);
            if (parsed?.error?.message) {
              streamErrMsg = String(parsed.error.message);
            } else if (
              parsed?.type === 'content_block_delta' &&
              parsed?.delta?.type === 'text_delta' &&
              typeof parsed?.delta?.text === 'string'
            ) {
              if (!sentAnyText) {
                sentAnyText = true;
                sink.setPhase('Translating smoothly in Burmese...');
              }
              sink.appendText(parsed.delta.text);
            } else if (
              parsed?.type === 'content_block_delta' &&
              parsed?.delta?.type === 'thinking_delta'
            ) {
              sink.setPhase('AI is thinking deeply...');
            }
          } catch {
            // ignore incomplete line
          }
        }
      );
      return { sentAnyText, streamErrMsg };
    };

    if (!useStreaming) {
      sink.setPhase('Waiting for Claude response...');
      try {
        const fullText = await runAnthropicNonStreaming();
        if (!fullText) throw new Error('Model returned empty translation output.');
        sink.replaceText(fullText);
        return;
      } catch (nonStreamErr) {
        if (sink.isAborted() || isNonRetriableStatusError(nonStreamErr)) throw nonStreamErr;
        sink.setPhase('Backup non-streaming dropped — switching to streaming...');
        const streamRes = await runAnthropicStreaming();
        if (streamRes.sentAnyText && !streamRes.streamErrMsg) return;
        throw new Error(streamRes.streamErrMsg || formatDetailedError(nonStreamErr));
      }
    }

    let lastStreamErr = '';
    try {
      sink.setPhase('AI is reading context & thinking...');
      const streamRes = await runAnthropicStreaming();
      if (streamRes.sentAnyText && !streamRes.streamErrMsg) return;
      lastStreamErr = streamRes.streamErrMsg || 'Stream ended before finishing';
    } catch (err) {
      if (sink.isAborted() || isNonRetriableStatusError(err)) throw err;
      lastStreamErr = formatDetailedError(err);
    }

    if (!sink.isAborted()) {
      sink.setPhase('Switching to non-streaming backup request...');
      try {
        const fallbackText = await runAnthropicNonStreaming();
        if (fallbackText) {
          sink.replaceText(fallbackText);
          return;
        }
      } catch (fallbackErr) {
        throw new Error(lastStreamErr || formatDetailedError(fallbackErr));
      }
    }
    throw new Error(lastStreamErr || 'Model returned empty translation output.');
  }

  // openai-compatible (ChatGPT, DeepSeek, OpenRouter, Reseller Proxies)
  const chatUrl = normalizeOpenAIChatUrl(baseUrl);
  const thinkingTag = formatThinkingLabel(thinkingLevel);

  const callOpenAIWith400Compat = async (opts: {
    stream: boolean;
    promptOverride?: string;
  }): Promise<UpstreamHttpResponse> => {
    const attemptPayloads: Array<{
      thinking?: ThinkingOption;
      includeReasoning: boolean;
      includeTokenLimit: boolean;
      forceMaxTokensField: boolean;
    }> = [
      {
        thinking: thinkingLevel,
        includeReasoning: true,
        includeTokenLimit: true,
        forceMaxTokensField: false,
      },
    ];

    // If proxy rejects xhigh/max reasoning_effort with HTTP 400, step only to 'high' before dropping reasoning_effort
    if (thinkingLevel === 'xhigh' || thinkingLevel === 'max') {
      attemptPayloads.push({
        thinking: 'high',
        includeReasoning: true,
        includeTokenLimit: true,
        forceMaxTokensField: true,
      });
    } else if (isOpenAINativeModel(trimmedModel)) {
      // Some OpenAI proxies reject max_completion_tokens and want max_tokens
      attemptPayloads.push({
        thinking: thinkingLevel,
        includeReasoning: true,
        includeTokenLimit: true,
        forceMaxTokensField: true,
      });
    }

    // Only if proxy explicitly rejects reasoning parameters with HTTP 400, retry keeping max_tokens intact
    attemptPayloads.push({
      thinking: undefined,
      includeReasoning: false,
      includeTokenLimit: true,
      forceMaxTokensField: true,
    });

    // Final HTTP 400 fallback without token limit field
    attemptPayloads.push({
      thinking: undefined,
      includeReasoning: false,
      includeTokenLimit: false,
      forceMaxTokensField: true,
    });

    let lastResp: UpstreamHttpResponse | null = null;
    for (let i = 0; i < attemptPayloads.length; i++) {
      const cfg = attemptPayloads[i];
      const resp = await callOpenAICompatibleOnce({
        url: chatUrl,
        apiKey: trimmedKey,
        model: trimmedModel,
        systemInstruction,
        userPrompt: opts.promptOverride ?? userPrompt,
        thinkingLevel: cfg.thinking,
        stream: opts.stream,
        includeReasoningParams: cfg.includeReasoning,
        includeTokenLimit: cfg.includeTokenLimit,
        forceMaxTokensField: cfg.forceMaxTokensField,
        timeoutMs: 90_000,
        signal: sink.signal,
      });
      lastResp = resp;
      if (resp.status !== 400 || i === attemptPayloads.length - 1) {
        return resp;
      }
      await readStreamAsText(resp.stream);
    }
    return lastResp!;
  };

  const runOpenAINonStreaming = async (promptOverride?: string): Promise<string> => {
    const resp = await callOpenAIWith400Compat({
      stream: false,
      promptOverride,
    });
    const rawBody = await readStreamAsText(resp.stream);
    if (resp.status < 200 || resp.status >= 300) {
      throw new UpstreamStatusError(
        extractApiErrorMessage(rawBody, resp.status),
        resp.status,
        resp.headers['retry-after']
      );
    }
    const rawJson = JSON.parse(rawBody) as Record<string, unknown>;
    const extracted = extractOpenAIChunk(rawJson);
    if (extracted.error) throw new Error(extracted.error);
    return stripLeadingThinkBlock(extracted.text || '');
  };

  const runOpenAIStreaming = async (
    promptOverride?: string
  ): Promise<{
    textReceived: string;
    sawFinish: boolean;
    streamErrMsg: string;
  }> => {
    const upstream = await callOpenAIWith400Compat({
      stream: true,
      promptOverride,
    });

    if (upstream.status < 200 || upstream.status >= 300) {
      const errText = await readStreamAsText(upstream.stream);
      throw new UpstreamStatusError(
        extractApiErrorMessage(errText, upstream.status),
        upstream.status,
        upstream.headers['retry-after']
      );
    }

    const contentType = String(upstream.headers['content-type'] || '');
    if (contentType.includes('application/json')) {
      const rawJson = JSON.parse(await readStreamAsText(upstream.stream)) as Record<
        string,
        unknown
      >;
      const extracted = extractOpenAIChunk(rawJson);
      if (extracted.error) {
        return { textReceived: '', sawFinish: false, streamErrMsg: extracted.error };
      }
      const cleanText = stripLeadingThinkBlock(extracted.text || '');
      if (cleanText) {
        sink.setPhase(`Translating with ${trimmedModel} (${thinkingTag})...`);
        sink.appendText(cleanText);
        return { textReceived: cleanText, sawFinish: true, streamErrMsg: '' };
      }
      return { textReceived: '', sawFinish: false, streamErrMsg: '' };
    }

    let rawAccumulated = '';
    let visibleLength = 0;
    let sawFinish = false;
    let streamErrMsg = '';

    const handleTextDelta = (delta: string) => {
      rawAccumulated += delta;
      const clean = stripLeadingThinkBlock(rawAccumulated);
      if (!clean) {
        sink.setPhase(`Using ${trimmedModel} (${thinkingTag}) — thinking deeply...`);
        return;
      }
      if (visibleLength === 0) {
        sink.setPhase(`Translating with ${trimmedModel} (${thinkingTag})...`);
      }
      if (clean.length > visibleLength) {
        const nextChunk = clean.slice(visibleLength);
        visibleLength = clean.length;
        sink.appendText(nextChunk);
      }
    };

    await iterateNodeStreamLines(
      upstream.stream,
      () => sink.isAborted() || Boolean(streamErrMsg),
      (rawLine) => {
        const line = rawLine.trim();
        if (!line) return;
        if (!line.startsWith('data:')) {
          if (line.startsWith('{')) {
            try {
              const parsed = JSON.parse(line) as Record<string, unknown>;
              const extracted = extractOpenAIChunk(parsed);
              if (extracted.error) {
                streamErrMsg = extracted.error;
              } else if (extracted.text) {
                handleTextDelta(extracted.text);
              }
              if (extracted.finishReason) sawFinish = true;
            } catch {
              // ignore partial JSON
            }
          }
          return;
        }
        const payload = line.slice(5).trim();
        if (!payload) return;
        if (payload === '[DONE]') {
          sawFinish = true;
          return;
        }
        try {
          const parsed = JSON.parse(payload) as Record<string, unknown>;
          const extracted = extractOpenAIChunk(parsed);
          if (extracted.error) {
            streamErrMsg = extracted.error;
          } else if (extracted.text) {
            handleTextDelta(extracted.text);
          } else if (extracted.thinking) {
            sink.setPhase(`Using ${trimmedModel} (${thinkingTag}) — thinking deeply...`);
          }
          if (extracted.finishReason) sawFinish = true;
        } catch {
          // ignore incomplete JSON line
        }
      }
    );

    const finalClean = stripLeadingThinkBlock(rawAccumulated);
    return { textReceived: finalClean, sawFinish, streamErrMsg };
  };

  const tryOpenAIStreamLadder = async (): Promise<{
    completed: boolean;
    lastErr: string;
  }> => {
    const maxAttempts = 2;
    let lastErr = '';
    let lastStatus = 0;
    let nextWaitMs = 1500;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (sink.isAborted()) return { completed: false, lastErr };
      sink.setPhase(
        attempt === 0
          ? `Using ${trimmedModel} (Thinking: ${thinkingTag})...`
          : `Retrying ${trimmedModel} (Thinking: ${thinkingTag})...`
      );

      try {
        const res = await runOpenAIStreaming();
        if (res.textReceived && !res.streamErrMsg) {
          return { completed: true, lastErr: '' };
        }

        // If substantial Burmese text already streamed before proxy interrupted, continue seamlessly with the SAME model & thinking level!
        if (res.textReceived.trim().length >= 120 && res.streamErrMsg) {
          sink.setPhase(
            `Continuing ${trimmedModel} (${thinkingTag}) seamlessly...`
          );
          const tail = res.textReceived.slice(-1500);
          const contPrompt = `${userPrompt}\n\n[ALREADY TRANSLATED PARTIAL OUTPUT — DO NOT REPEAT THIS PART, CONTINUE SEAMLESSLY IN BURMESE IMMEDIATELY AFTER THE LAST SENTENCE]:\n${tail}`;
          try {
            const cont = await runOpenAIStreaming(contPrompt);
            if (!cont.streamErrMsg && cont.textReceived.trim().length > 0) {
              return { completed: true, lastErr: '' };
            }
          } catch {
            // Fall through if continuation fails
          }
        }

        lastErr = res.streamErrMsg || 'Stream ended with no content';
        lastStatus = 0;
        nextWaitMs = 1500;
        sink.replaceText('');
      } catch (err) {
        if (sink.isAborted()) return { completed: false, lastErr };
        if (isNonRetriableStatusError(err)) throw err;
        lastErr = formatDetailedError(err);
        lastStatus = err instanceof UpstreamStatusError ? err.status : 0;
        nextWaitMs =
          err instanceof UpstreamStatusError && err.retryAfterMs
            ? err.retryAfterMs
            : lastStatus === 503 || lastStatus === 429
            ? 4000
            : 1500;
        sink.replaceText('');
      }

      if (!sink.isAborted() && attempt < maxAttempts - 1) {
        if (lastStatus === 503 || lastStatus === 429) {
          sink.setPhase(
            `Proxy busy (HTTP ${lastStatus}) — waiting ${Math.round(nextWaitMs / 1000)}s to retry ${trimmedModel} (${thinkingTag})...`
          );
        }
        await new Promise((r) => setTimeout(r, nextWaitMs));
      }
    }

    return { completed: false, lastErr };
  };

  if (!useStreaming) {
    sink.setPhase(`Using ${trimmedModel} (Thinking: ${thinkingTag})...`);
    try {
      const fullText = await runOpenAINonStreaming();
      if (!fullText) throw new Error('Model returned empty translation output.');
      sink.replaceText(fullText);
      return;
    } catch (nonStreamErr) {
      if (sink.isAborted() || isNonRetriableStatusError(nonStreamErr)) throw nonStreamErr;
      sink.setPhase(`Retrying ${trimmedModel} (${thinkingTag}) via live stream...`);
      const ladder = await tryOpenAIStreamLadder();
      if (ladder.completed) return;
      const hint =
        'Tip: Turn ON "Live Streaming Output" in API Settings, or try another model from your proxy if this model pool is unavailable.';
      throw new Error(
        `[Upstream Proxy (${trimmedModel})] ${formatDetailedError(nonStreamErr)} · Fallback stream: ${ladder.lastErr || 'no output'}. ${hint}`
      );
    }
  }

  const ladder = await tryOpenAIStreamLadder();
  if (ladder.completed || sink.isAborted()) return;

  // Final backup: non-streaming request preserving user's exact model & thinking level
  if (ladder.lastErr.includes('503') || ladder.lastErr.includes('429')) {
    await new Promise((r) => setTimeout(r, 3500));
  }
  sink.setPhase(
    `Retrying ${trimmedModel} (${thinkingTag}) via non-streaming backup...`
  );
  try {
    const fallbackText = await runOpenAINonStreaming();
    if (fallbackText) {
      sink.replaceText(fallbackText);
      return;
    }
  } catch (fallbackErr) {
    if (isNonRetriableStatusError(fallbackErr)) throw fallbackErr;
    if (!ladder.lastErr) {
      ladder.lastErr = formatDetailedError(fallbackErr);
    }
  }

  const lowerErr = ladder.lastErr.toLowerCase();
  const extraHint = lowerErr.includes('503')
    ? ` Tip: Your API key & URL are working, but your proxy server has no available capacity for "${trimmedModel}" right now (HTTP 503). Try another model from your proxy or retry shortly.`
    : lowerErr.includes('interrupted')
    ? ' Tip: Your proxy channel interrupted the stream — retry or check your proxy model availability in API Settings.'
    : '';
  throw new Error(
    `[Upstream Proxy (${trimmedModel})] ${ladder.lastErr || 'Model returned empty translation output.'}${extraHint}`
  );
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  // Fetch available models from an OpenAI-compatible proxy (/v1/models)
  app.post('/api/list-models', async (req: Request, res: Response) => {
    try {
      const { apiKey, baseUrl } = req.body as { apiKey?: string; baseUrl?: string };
      if (!apiKey || !apiKey.trim()) {
        res.status(400).json({ ok: false, error: 'Please enter your API key first.', models: [] });
        return;
      }
      if (!baseUrl || !baseUrl.trim()) {
        res.status(400).json({ ok: false, error: 'Please enter your Proxy Base URL first.', models: [] });
        return;
      }
      const cleanBase = baseUrl.trim().replace(/\/+$/, '');
      const modelsUrl = cleanBase.endsWith('/models')
        ? cleanBase
        : cleanBase.endsWith('/v1') || /\/v\d+$/.test(cleanBase)
        ? `${cleanBase}/models`
        : `${cleanBase}/v1/models`;

      const upstream = await requestUpstream({
        url: modelsUrl,
        method: 'GET',
        timeoutMs: 15_000,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`,
          'x-api-key': apiKey.trim(),
        },
      });
      const raw = await readStreamAsText(upstream.stream);
      if (upstream.status < 200 || upstream.status >= 300) {
        res.status(upstream.status).json({
          ok: false,
          error: extractApiErrorMessage(raw, upstream.status),
          models: [],
        });
        return;
      }
      const parsed = JSON.parse(raw) as { data?: Array<{ id?: string }> };
      const models = Array.isArray(parsed?.data)
        ? parsed.data
            .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
            .filter(Boolean)
        : [];
      res.json({ ok: true, models });
    } catch (err) {
      res.status(500).json({ ok: false, error: formatDetailedError(err), models: [] });
    }
  });

  // Test API connection
  app.post('/api/test-connection', async (req: Request, res: Response) => {
    try {
      const { provider, apiKey, baseUrl, model, thinkingLevel } = req.body as ProxyRequestBody;
      if (!apiKey || !apiKey.trim()) {
        res.status(400).json({ ok: false, error: 'Please enter your API key first.' });
        return;
      }
      if (!model || !model.trim()) {
        res.status(400).json({ ok: false, error: 'Please select or enter a model name.' });
        return;
      }

      const trimmedKey = apiKey.trim();
      const trimmedModel = model.trim();

      if (provider === 'gemini') {
        const ai = new GoogleGenAI({
          apiKey: trimmedKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const thinkingConfig = mapGeminiThinkingConfig(trimmedModel, thinkingLevel);
        const response = await ai.models.generateContent({
          model: trimmedModel,
          contents: 'Reply with exactly: OK',
          config: thinkingConfig ? { thinkingConfig } : undefined,
        });
        res.json({ ok: true, reply: (response.text || 'OK').trim() });
        return;
      }

      if (provider === 'gemini-proxy') {
        if (!baseUrl || !baseUrl.trim()) {
          res.status(400).json({ ok: false, error: 'Please provide your proxy Base URL.' });
          return;
        }
        const trimmedBase = baseUrl.trim().replace(/\/+$/, '');
        const isLikelyOpenAIV1 = /\/v1$/i.test(trimmedBase) && !trimmedBase.includes('googleapis.com');

        if (!isLikelyOpenAIV1) {
          const endpoint = normalizeGeminiProxyUrl(baseUrl, trimmedModel, false);
          const separator = endpoint.includes('?') ? '&' : '?';
          const urlWithKey = `${endpoint}${separator}key=${encodeURIComponent(trimmedKey)}`;
          const thinkingConfig = mapGeminiThinkingConfig(trimmedModel, thinkingLevel);

          const upstream = await requestUpstream({
            url: urlWithKey,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': trimmedKey,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: OK' }] }],
              ...(thinkingConfig ? { generationConfig: { thinkingConfig } } : {}),
            }),
          });
          const text = await readStreamAsText(upstream.stream);
          if (upstream.status >= 200 && upstream.status < 300) {
            const parsed = JSON.parse(text);
            const reply = parsed?.candidates?.[0]?.content?.parts?.[0]?.text || 'OK';
            res.json({ ok: true, reply: String(reply).trim() });
            return;
          }
          if (upstream.status !== 404 && upstream.status !== 405 && upstream.status !== 400) {
            res.status(upstream.status).json({
              ok: false,
              error: extractApiErrorMessage(text, upstream.status),
            });
            return;
          }
        }
        // Fallback to OpenAI-compatible test below
      }

      if (provider === 'anthropic') {
        const messagesUrl = normalizeAnthropicMessagesUrl(baseUrl);
        let upstream = await requestUpstream({
          url: messagesUrl,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': trimmedKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(
            buildAnthropicPayload({
              model: trimmedModel,
              systemInstruction: 'You are a connection verifier.',
              userPrompt: 'Reply with exactly: OK',
              thinkingLevel,
              stream: false,
              includeThinking: true,
            })
          ),
        });

        if (upstream.status === 400 && thinkingLevel && thinkingLevel !== 'default') {
          await readStreamAsText(upstream.stream);
          upstream = await requestUpstream({
            url: messagesUrl,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': trimmedKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify(
              buildAnthropicPayload({
                model: trimmedModel,
                systemInstruction: 'You are a connection verifier.',
                userPrompt: 'Reply with exactly: OK',
                thinkingLevel,
                stream: false,
                includeThinking: false,
              })
            ),
          });
        }

        const raw = await readStreamAsText(upstream.stream);
        if (upstream.status < 200 || upstream.status >= 300) {
          res.status(upstream.status).json({
            ok: false,
            error: extractApiErrorMessage(raw, upstream.status),
          });
          return;
        }
        const parsed = JSON.parse(raw);
        const textBlock = Array.isArray(parsed?.content)
          ? parsed.content.find((b: { type?: string }) => b?.type === 'text')
          : null;
        res.json({ ok: true, reply: String(textBlock?.text || 'OK').trim() });
        return;
      }

      // openai-compatible
      const chatUrl = normalizeOpenAIChatUrl(baseUrl);
      let upstream = await callOpenAICompatibleOnce({
        url: chatUrl,
        apiKey: trimmedKey,
        model: trimmedModel,
        systemInstruction: 'You are a connection verifier.',
        userPrompt: 'Reply with exactly: OK',
        thinkingLevel,
        stream: false,
        includeReasoningParams: true,
      });

      if (upstream.status === 400) {
        await readStreamAsText(upstream.stream);
        upstream = await callOpenAICompatibleOnce({
          url: chatUrl,
          apiKey: trimmedKey,
          model: trimmedModel,
          systemInstruction: 'You are a connection verifier.',
          userPrompt: 'Reply with exactly: OK',
          thinkingLevel:
            thinkingLevel === 'xhigh' || thinkingLevel === 'max' ? 'high' : undefined,
          stream: false,
          includeReasoningParams: thinkingLevel === 'xhigh' || thinkingLevel === 'max',
          forceMaxTokensField: true,
        });
      }

      if (upstream.status === 400) {
        await readStreamAsText(upstream.stream);
        upstream = await callOpenAICompatibleOnce({
          url: chatUrl,
          apiKey: trimmedKey,
          model: trimmedModel,
          systemInstruction: 'You are a connection verifier.',
          userPrompt: 'Reply with exactly: OK',
          thinkingLevel: undefined,
          stream: false,
          includeReasoningParams: false,
          includeTokenLimit: false,
        });
      }

      const raw = await readStreamAsText(upstream.stream);
      if (upstream.status < 200 || upstream.status >= 300) {
        res.status(upstream.status).json({
          ok: false,
          error: extractApiErrorMessage(raw, upstream.status),
        });
        return;
      }
      const parsed = JSON.parse(raw);
      const reply = parsed?.choices?.[0]?.message?.content || 'OK';
      res.json({ ok: true, reply: `${String(reply).trim()} [${trimmedModel}]` });
    } catch (err) {
      res.status(500).json({ ok: false, error: formatDetailedError(err) });
    }
  });

  // Start resilient background translation job (immune to mobile VPN/4G SSE drops)
  app.post('/api/translate/start', (req: Request, res: Response) => {
    pruneExpiredJobs();
    const body = req.body as ProxyRequestBody;
    if (!body?.apiKey || !body.apiKey.trim()) {
      res.status(400).json({ error: 'API Key is required. Please add it in API Settings.' });
      return;
    }
    if (!body?.model || !body.model.trim()) {
      res.status(400).json({ error: 'Model is required. Please select a model in API Settings.' });
      return;
    }

    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const now = Date.now();
    const abortController = new AbortController();

    const job: TranslationJob = {
      id: jobId,
      status: 'running',
      text: '',
      phase: `Using ${body.model.trim()} (Thinking: ${formatThinkingLabel(body.thinkingLevel)})...`,
      createdAt: now,
      updatedAt: now,
      abortController,
    };
    translationJobs.set(jobId, job);

    void executeTranslation(body, {
      signal: abortController.signal,
      isAborted: () => abortController.signal.aborted,
      setPhase: (phase) => {
        job.phase = phase;
        job.updatedAt = Date.now();
      },
      appendText: (chunk) => {
        job.text += chunk;
        job.updatedAt = Date.now();
      },
      replaceText: (fullText) => {
        job.text = fullText;
        job.updatedAt = Date.now();
      },
    })
      .then(() => {
        if (abortController.signal.aborted) {
          job.status = 'error';
          job.error = 'Translation stopped.';
        } else if (!job.text.trim()) {
          job.status = 'error';
          job.error = 'Model returned empty translation output.';
        } else {
          job.status = 'done';
        }
        job.updatedAt = Date.now();
      })
      .catch((err) => {
        job.status = 'error';
        job.error = abortController.signal.aborted
          ? 'Translation stopped.'
          : formatDetailedError(err);
        job.updatedAt = Date.now();
      });

    res.json({ jobId });
  });

  // Poll translation job status (fast short-lived GETs)
  app.get('/api/translate/job/:jobId', (req: Request, res: Response) => {
    const job = translationJobs.get(String(req.params.jobId || ''));
    if (!job) {
      res.status(404).json({
        status: 'error',
        error: 'Translation session expired or server restarted. Please retry.',
      });
      return;
    }
    res.json({
      status: job.status,
      text: job.text,
      phase: job.phase,
      error: job.error,
    });
  });

  // Cancel translation job
  app.post('/api/translate/cancel/:jobId', (req: Request, res: Response) => {
    const job = translationJobs.get(String(req.params.jobId || ''));
    if (job && job.status === 'running') {
      job.abortController.abort();
      job.status = 'error';
      job.error = 'Translation stopped.';
      job.updatedAt = Date.now();
    }
    res.json({ ok: true });
  });

  // Legacy Streaming Translation Endpoint (SSE) backed by executeTranslation
  app.post('/api/translate/stream', async (req: Request, res: Response) => {
    const body = req.body as ProxyRequestBody;

    if (!body?.apiKey || !body.apiKey.trim()) {
      res.status(400).json({ error: 'API Key is required. Please add it in API Settings.' });
      return;
    }
    if (!body?.model || !body.model.trim()) {
      res.status(400).json({ error: 'Model is required. Please select a model in API Settings.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const upstreamAbort = new AbortController();
    let clientClosed = false;

    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        upstreamAbort.abort();
      }
    });

    sendSSE(res, { thinking: true });
    const heartbeat = setInterval(() => {
      if (!clientClosed && !res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 4000);

    try {
      let bufferedText = '';
      await executeTranslation(body, {
        signal: upstreamAbort.signal,
        isAborted: () => clientClosed,
        setPhase: () => {
          sendSSE(res, { thinking: true });
        },
        appendText: (chunk) => {
          bufferedText += chunk;
          sendSSE(res, { text: chunk });
        },
        replaceText: (fullText) => {
          if (fullText) {
            const delta = fullText.startsWith(bufferedText)
              ? fullText.slice(bufferedText.length)
              : fullText;
            bufferedText = fullText;
            if (delta) sendSSE(res, { text: delta });
          } else {
            bufferedText = '';
          }
        },
      });
      if (!clientClosed) {
        sendSSE(res, { done: true });
        res.end();
      }
    } catch (err) {
      if (!clientClosed && (err as Error)?.name !== 'AbortError') {
        sendSSE(res, { error: formatDetailedError(err) });
        res.end();
      }
    } finally {
      clearInterval(heartbeat);
    }
  });

  // Auto-extract new glossary entries after each chapter
  app.post('/api/translate/glossary', async (req: Request, res: Response) => {
    try {
      const {
        provider,
        apiKey,
        baseUrl,
        model,
        originalText,
        translatedText,
        existingGlossary,
      } = req.body as GlossaryExtractBody;

      if (!apiKey || !model) {
        res.status(400).json({ error: 'API key and model are required.' });
        return;
      }

      const trimmedKey = apiKey.trim();
      const trimmedModel = model.trim();

      const existingList = (existingGlossary || [])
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

      if (provider === 'gemini') {
        const ai = new GoogleGenAI({
          apiKey: trimmedKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const thinkingConfig = mapGeminiThinkingConfig(trimmedModel, 'low');
        const response = await ai.models.generateContent({
          model: trimmedModel,
          contents: userPrompt,
          config: {
            systemInstruction: systemPrompt,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                terms: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      source: { type: Type.STRING },
                      target: { type: Type.STRING },
                      category: { type: Type.STRING },
                      notes: { type: Type.STRING },
                    },
                    required: ['source', 'target', 'category'],
                  },
                },
              },
              required: ['terms'],
            },
            ...(thinkingConfig ? { thinkingConfig } : {}),
          },
        });
        const parsed = JSON.parse((response.text || '{"terms":[]}').trim());
        res.json({ terms: Array.isArray(parsed.terms) ? parsed.terms : [] });
        return;
      }

      if (provider === 'gemini-proxy') {
        if (!baseUrl) {
          res.status(400).json({ error: 'Base URL required' });
          return;
        }
        const trimmedBase = baseUrl.trim().replace(/\/+$/, '');
        const isLikelyOpenAIV1 = /\/v1$/i.test(trimmedBase) && !trimmedBase.includes('googleapis.com');
        if (!isLikelyOpenAIV1) {
          const endpoint = normalizeGeminiProxyUrl(baseUrl, trimmedModel, false);
          const separator = endpoint.includes('?') ? '&' : '?';
          const upstream = await requestUpstream({
            url: `${endpoint}${separator}key=${encodeURIComponent(trimmedKey)}`,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': trimmedKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
              generationConfig: { responseMimeType: 'application/json' },
            }),
          });
          const rawText = await readStreamAsText(upstream.stream);
          if (upstream.status >= 200 && upstream.status < 300) {
            const raw = JSON.parse(rawText);
            const text = raw?.candidates?.[0]?.content?.parts?.[0]?.text || '{"terms":[]}';
            const cleaned = String(text).replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
            const parsed = JSON.parse(cleaned);
            res.json({ terms: Array.isArray(parsed.terms) ? parsed.terms : [] });
            return;
          }
          if (upstream.status !== 404 && upstream.status !== 405 && upstream.status !== 400) {
            res.json({ terms: [] });
            return;
          }
        }
        // Fall through to openai-compatible glossary extraction
      }

      if (provider === 'anthropic') {
        const messagesUrl = normalizeAnthropicMessagesUrl(baseUrl);
        const upstream = await requestUpstream({
          url: messagesUrl,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': trimmedKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: trimmedModel,
            max_tokens: 4096,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          }),
        });
        const rawText = await readStreamAsText(upstream.stream);
        if (upstream.status < 200 || upstream.status >= 300) {
          res.json({ terms: [] });
          return;
        }
        const raw = JSON.parse(rawText);
        const textBlock = Array.isArray(raw?.content)
          ? raw.content.find((b: { type?: string }) => b?.type === 'text')
          : null;
        const content = String(textBlock?.text || '{"terms":[]}')
          .replace(/^```json\s*/i, '')
          .replace(/```$/i, '')
          .trim();
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : '{"terms":[]}');
        res.json({ terms: Array.isArray(parsed.terms) ? parsed.terms : [] });
        return;
      }

      // openai-compatible
      const chatUrl = normalizeOpenAIChatUrl(baseUrl);
      let upstream = await callOpenAICompatibleOnce({
        url: chatUrl,
        apiKey: trimmedKey,
        model: trimmedModel,
        systemInstruction: systemPrompt,
        userPrompt,
        stream: false,
        includeReasoningParams: false,
        responseFormatJson: true,
      });

      if (upstream.status === 400) {
        await readStreamAsText(upstream.stream);
        upstream = await callOpenAICompatibleOnce({
          url: chatUrl,
          apiKey: trimmedKey,
          model: trimmedModel,
          systemInstruction: systemPrompt,
          userPrompt,
          stream: false,
          includeReasoningParams: false,
          responseFormatJson: false,
        });
      }

      const rawText = await readStreamAsText(upstream.stream);
      if (upstream.status < 200 || upstream.status >= 300) {
        res.json({ terms: [] });
        return;
      }

      const raw = JSON.parse(rawText);
      const content = String(raw?.choices?.[0]?.message?.content || '{"terms":[]}')
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : '{"terms":[]}');
      res.json({ terms: Array.isArray(parsed.terms) ? parsed.terms : [] });
    } catch {
      res.json({ terms: [] });
    }
  });

  // Extract glossary terms & character address forms/pronouns from an uploaded translated reference file (.txt/.epub)
  app.post('/api/translate/glossary-reference', async (req: Request, res: Response) => {
    try {
      const {
        provider,
        apiKey,
        baseUrl,
        model,
        referenceText,
        existingGlossary,
      } = req.body as {
        provider?: string;
        apiKey?: string;
        baseUrl?: string;
        model?: string;
        referenceText?: string;
        existingGlossary?: Array<{ source: string; target: string; category: string }>;
      };

      if (!apiKey || !model) {
        res.status(400).json({ error: 'API key and model are required.' });
        return;
      }
      if (!referenceText || !referenceText.trim()) {
        res.status(400).json({ error: 'Reference text is empty.' });
        return;
      }

      const trimmedKey = apiKey.trim();
      const trimmedModel = model.trim();
      const existingList = (existingGlossary || [])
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

      if (provider === 'gemini') {
        const ai = new GoogleGenAI({
          apiKey: trimmedKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const thinkingConfig = mapGeminiThinkingConfig(trimmedModel, 'low');
        const response = await ai.models.generateContent({
          model: trimmedModel,
          contents: userPrompt,
          config: {
            systemInstruction: systemPrompt,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                terms: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      source: { type: Type.STRING },
                      target: { type: Type.STRING },
                      category: { type: Type.STRING },
                      notes: { type: Type.STRING },
                    },
                    required: ['source', 'target', 'category'],
                  },
                },
              },
              required: ['terms'],
            },
            ...(thinkingConfig ? { thinkingConfig } : {}),
          },
        });
        const parsed = JSON.parse((response.text || '{"terms":[]}').trim());
        res.json({ terms: Array.isArray(parsed.terms) ? parsed.terms : [] });
        return;
      }

      if (provider === 'gemini-proxy') {
        if (!baseUrl) {
          res.status(400).json({ error: 'Proxy Base URL is required.' });
          return;
        }
        const trimmedBase = baseUrl.trim().replace(/\/+$/, '');
        const isLikelyOpenAIV1 =
          /\/v1$/i.test(trimmedBase) && !trimmedBase.includes('googleapis.com');
        if (!isLikelyOpenAIV1) {
          const endpoint = normalizeGeminiProxyUrl(baseUrl, trimmedModel, false);
          const separator = endpoint.includes('?') ? '&' : '?';
          const upstream = await requestUpstream({
            url: `${endpoint}${separator}key=${encodeURIComponent(trimmedKey)}`,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': trimmedKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
              generationConfig: { responseMimeType: 'application/json' },
            }),
          });
          const rawText = await readStreamAsText(upstream.stream);
          if (upstream.status >= 200 && upstream.status < 300) {
            const raw = JSON.parse(rawText);
            const text = raw?.candidates?.[0]?.content?.parts?.[0]?.text || '{"terms":[]}';
            const cleaned = String(text)
              .replace(/^```json\s*/i, '')
              .replace(/```$/i, '')
              .trim();
            const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
            const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : '{"terms":[]}');
            res.json({ terms: Array.isArray(parsed.terms) ? parsed.terms : [] });
            return;
          }
          if (upstream.status !== 404 && upstream.status !== 405 && upstream.status !== 400) {
            res.status(upstream.status).json({ error: rawText.slice(0, 260) });
            return;
          }
        }
      }

      if (provider === 'anthropic') {
        const messagesUrl = normalizeAnthropicMessagesUrl(baseUrl);
        const upstream = await requestUpstream({
          url: messagesUrl,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': trimmedKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: trimmedModel,
            max_tokens: 4096,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          }),
        });
        const rawText = await readStreamAsText(upstream.stream);
        if (upstream.status < 200 || upstream.status >= 300) {
          res.status(upstream.status).json({ error: rawText.slice(0, 260) });
          return;
        }
        const raw = JSON.parse(rawText);
        const textBlock = Array.isArray(raw?.content)
          ? raw.content.find((b: { type?: string }) => b?.type === 'text')
          : null;
        const content = String(textBlock?.text || '{"terms":[]}')
          .replace(/^```json\s*/i, '')
          .replace(/```$/i, '')
          .trim();
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : '{"terms":[]}');
        res.json({ terms: Array.isArray(parsed.terms) ? parsed.terms : [] });
        return;
      }

      // openai-compatible
      const chatUrl = normalizeOpenAIChatUrl(baseUrl);
      let upstream = await callOpenAICompatibleOnce({
        url: chatUrl,
        apiKey: trimmedKey,
        model: trimmedModel,
        systemInstruction: systemPrompt,
        userPrompt,
        stream: false,
        includeReasoningParams: false,
        responseFormatJson: true,
      });

      if (upstream.status === 400) {
        await readStreamAsText(upstream.stream);
        upstream = await callOpenAICompatibleOnce({
          url: chatUrl,
          apiKey: trimmedKey,
          model: trimmedModel,
          systemInstruction: systemPrompt,
          userPrompt,
          stream: false,
          includeReasoningParams: false,
          responseFormatJson: false,
        });
      }

      const rawText = await readStreamAsText(upstream.stream);
      if (upstream.status < 200 || upstream.status >= 300) {
        res.status(upstream.status).json({ error: rawText.slice(0, 260) });
        return;
      }

      const raw = JSON.parse(rawText);
      const content = String(raw?.choices?.[0]?.message?.content || '{"terms":[]}')
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : '{"terms":[]}');
      res.json({ terms: Array.isArray(parsed.terms) ? parsed.terms : [] });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to extract glossary from reference file.',
      });
    }
  });

  const httpServer = http.createServer(app);

  // Vite dev middleware or static dist serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: { server: httpServer } },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const safeCode = result.code.replace(
          'ws.send(JSON.stringify(data));',
          'if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(data));'
        );
        res.setHeader('Content-Type', 'application/javascript');
        res.send(safeCode);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
