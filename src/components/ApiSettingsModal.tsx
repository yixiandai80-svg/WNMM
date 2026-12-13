import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ApiSettings,
  ModelFamily,
  ProviderMode,
  SavedApiProfile,
  ThinkingOption,
} from '../types/novel';
import {
  CUSTOM_MODEL_THINKING_LEVELS,
  MODEL_CATALOG,
  MODEL_FAMILIES,
  findModelSpec,
  inferFamilyFromModel,
  inferKnownFamilyFromModel,
} from '../constants/modelCatalog';
import { fetchProxyModels, testApiConnection } from '../services/translationClient';

interface ApiSettingsModalProps {
  isOpen: boolean;
  settings: ApiSettings;
  savedProfiles: SavedApiProfile[];
  onClose: () => void;
  onSave: (next: ApiSettings) => void;
  onSaveProfile: (profile: SavedApiProfile) => void;
  onDeleteProfile: (id: string) => void;
}

function maskApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) return 'No key';
  if (clean.length <= 8) return '••••' + clean.slice(-2);
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function shortHost(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return 'Default endpoint';
  try {
    const u = new URL(trimmed);
    return `${u.hostname}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return trimmed;
  }
}

export const ApiSettingsModal: React.FC<ApiSettingsModalProps> = ({
  isOpen,
  settings,
  savedProfiles,
  onClose,
  onSave,
  onSaveProfile,
  onDeleteProfile,
}) => {
  const [draft, setDraft] = useState<ApiSettings>(settings);
  const [family, setFamily] = useState<ModelFamily>(
    settings.family || inferFamilyFromModel(settings.model)
  );
  const [connectionMode, setConnectionMode] = useState<'direct' | 'proxy'>('direct');
  const [useCustomModel, setUseCustomModel] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [loadingProxyModels, setLoadingProxyModels] = useState(false);
  const [proxyModels, setProxyModels] = useState<string[]>([]);
  const [proxyModelsError, setProxyModelsError] = useState<string | null>(null);
  const [profileName, setProfileName] = useState('');
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const detectedFamily = settings.family || inferFamilyFromModel(settings.model);
    const familyMeta = MODEL_FAMILIES.find((f) => f.id === detectedFamily)!;
    const trimmedUrl = (settings.baseUrl || '').trim().replace(/\/+$/, '');
    const isDirect =
      settings.provider === familyMeta.directProvider &&
      (!trimmedUrl || trimmedUrl === familyMeta.directBaseUrl.replace(/\/+$/, ''));
    const normalizedProvider: ProviderMode =
      !isDirect &&
      settings.provider === 'gemini-proxy' &&
      (/\/v1$/i.test(trimmedUrl) || trimmedUrl.includes('openrouter'))
        ? 'openai-compatible'
        : settings.provider;
    const inCatalog = MODEL_CATALOG.some(
      (m) => m.family === detectedFamily && m.id === settings.model
    );

    setDraft({ ...settings, provider: normalizedProvider });
    setFamily(detectedFamily);
    setConnectionMode(isDirect ? 'direct' : 'proxy');
    setUseCustomModel(!inCatalog && Boolean(settings.model));
    setTestResult(null);
    setProxyModels([]);
    setProxyModelsError(null);
    setProfileName('');
    setProfileNotice(null);
  }, [isOpen, settings]);

  const familyModels = useMemo(
    () => MODEL_CATALOG.filter((m) => m.family === family),
    [family]
  );

  const selectedModelSpec = useMemo(() => findModelSpec(draft.model), [draft.model]);

  const availableThinkingLevels = useMemo(() => {
    if (!useCustomModel && selectedModelSpec) {
      return selectedModelSpec.thinkingLevels;
    }
    return CUSTOM_MODEL_THINKING_LEVELS;
  }, [useCustomModel, selectedModelSpec]);

  if (!isOpen) return null;

  const ensureValidThinkingLevel = (
    modelId: string,
    currentLevel: ThinkingOption,
    customMode: boolean
  ): ThinkingOption => {
    if (customMode) return currentLevel;
    const spec = findModelSpec(modelId);
    if (!spec) return 'default';
    const valid = spec.thinkingLevels.some((t) => t.value === currentLevel);
    return valid ? currentLevel : spec.thinkingLevels[0].value;
  };

  const handleFamilySelect = (nextFamily: ModelFamily) => {
    setTestResult(null);
    setFamily(nextFamily);
    const meta = MODEL_FAMILIES.find((f) => f.id === nextFamily)!;
    const nextModel = meta.defaultModel;
    setUseCustomModel(false);

    if (connectionMode === 'direct') {
      setDraft({
        ...draft,
        family: nextFamily,
        provider: meta.directProvider,
        baseUrl: meta.directBaseUrl,
        model: nextModel,
        thinkingLevel: ensureValidThinkingLevel(nextModel, 'default', false),
      });
    } else {
      setDraft({
        ...draft,
        family: nextFamily,
        model: nextModel,
        thinkingLevel: ensureValidThinkingLevel(nextModel, 'default', false),
      });
    }
  };

  const handleConnectionModeChange = (mode: 'direct' | 'proxy') => {
    setTestResult(null);
    setConnectionMode(mode);
    const meta = MODEL_FAMILIES.find((f) => f.id === family)!;
    if (mode === 'direct') {
      setDraft({
        ...draft,
        family,
        provider: meta.directProvider,
        baseUrl: meta.directBaseUrl,
        useStreaming: true,
      });
    } else {
      setDraft({
        ...draft,
        family,
        provider: 'openai-compatible',
        baseUrl:
          draft.baseUrl && draft.baseUrl !== meta.directBaseUrl
            ? draft.baseUrl
            : '',
        useStreaming: draft.useStreaming ?? true,
      });
    }
  };

  const handleModelSelect = (value: string) => {
    setTestResult(null);
    if (value === '__custom__') {
      setUseCustomModel(true);
      return;
    }
    setUseCustomModel(false);
    setDraft({
      ...draft,
      model: value,
      thinkingLevel: ensureValidThinkingLevel(value, draft.thinkingLevel, false),
    });
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testApiConnection({ ...draft, family });
      if (res.ok) {
        setTestResult({ ok: true, message: `Connected (${res.reply || 'OK'})` });
      } else {
        setTestResult({ ok: false, message: res.error || 'Connection failed' });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection failed',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleLoadProxyModels = async () => {
    setLoadingProxyModels(true);
    setProxyModelsError(null);
    try {
      const res = await fetchProxyModels(draft.apiKey, draft.baseUrl);
      if (res.ok && res.models.length > 0) {
        setProxyModels(res.models);
      } else {
        setProxyModels([]);
        setProxyModelsError(res.error || 'No models returned by this proxy.');
      }
    } catch (err) {
      setProxyModelsError(
        err instanceof Error ? err.message : 'Failed to fetch proxy models.'
      );
    } finally {
      setLoadingProxyModels(false);
    }
  };

  const handleApplyProfile = (profile: SavedApiProfile) => {
    const detectedFamily =
      profile.family ||
      inferKnownFamilyFromModel(profile.model || '') ||
      inferFamilyFromModel(profile.model || draft.model);
    const familyMeta = MODEL_FAMILIES.find((f) => f.id === detectedFamily)!;
    const trimmedUrl = (profile.baseUrl || '').trim().replace(/\/+$/, '');
    const isDirect =
      profile.provider === familyMeta.directProvider &&
      (!trimmedUrl || trimmedUrl === familyMeta.directBaseUrl.replace(/\/+$/, ''));
    const nextModel = profile.model?.trim() || draft.model;
    const inCatalog = MODEL_CATALOG.some(
      (m) => m.family === detectedFamily && m.id === nextModel
    );

    setFamily(detectedFamily);
    setConnectionMode(isDirect ? 'direct' : 'proxy');
    setUseCustomModel(!inCatalog && Boolean(nextModel));
    setDraft({
      ...draft,
      family: detectedFamily,
      provider: profile.provider,
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
      model: nextModel,
      thinkingLevel: profile.thinkingLevel || draft.thinkingLevel,
      useStreaming: profile.useStreaming ?? draft.useStreaming ?? true,
    });
    setProfileName(profile.name);
    setTestResult(null);
    setProxyModels([]);
    setProxyModelsError(null);
    setProfileNotice(`Loaded "${profile.name}". Tap Save Settings to use it.`);
  };

  const handleSaveCurrentAsProfile = () => {
    const trimmedName = profileName.trim();
    if (!trimmedName || !draft.apiKey.trim()) return;
    const existing = savedProfiles.find(
      (p) => p.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    const profile: SavedApiProfile = {
      id:
        existing?.id ||
        `prof_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      family,
      provider: draft.provider,
      baseUrl: draft.baseUrl.trim(),
      apiKey: draft.apiKey.trim(),
      model: draft.model.trim(),
      thinkingLevel: draft.thinkingLevel,
      useStreaming: draft.useStreaming ?? true,
      updatedAt: Date.now(),
    };
    onSaveProfile(profile);
    setProfileNotice(
      existing
        ? `Updated profile "${trimmedName}".`
        : `Saved profile "${trimmedName}" locally.`
    );
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({ ...draft, family });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-2xl border border-stone-200 dark:border-stone-800"
      >
        <div className="w-10 h-1.5 bg-stone-300 dark:bg-stone-700 rounded-full mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold">API Key, Model & Thinking Level</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          {/* 0. Locally Saved API Profiles (Name + Base URL + Key) */}
          <div className="p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 bg-stone-50/80 dark:bg-stone-800/40 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Saved API Profiles (Local)
              </span>
              {savedProfiles.length > 0 && (
                <span className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400">
                  {savedProfiles.length} saved
                </span>
              )}
            </div>

            {savedProfiles.length > 0 ? (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                {savedProfiles.map((p) => {
                  const isActive =
                    draft.apiKey.trim() === p.apiKey.trim() &&
                    draft.baseUrl.trim().replace(/\/+$/, '') ===
                      p.baseUrl.trim().replace(/\/+$/, '') &&
                    Boolean(p.apiKey.trim());
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center gap-1.5 rounded-xl border transition-colors ${
                        isActive
                          ? 'border-amber-600/70 bg-amber-50/80 dark:bg-amber-950/30 dark:border-amber-700/70'
                          : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleApplyProfile(p)}
                        className="flex-1 min-w-0 px-3 py-2 min-h-[42px] text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {p.name}
                          </span>
                          {isActive && (
                            <Check className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400 truncate">
                          {shortHost(p.baseUrl)} · {maskApiKey(p.apiKey)}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProfile(p.id)}
                        aria-label={`Delete profile ${p.name}`}
                        className="p-2 mr-1 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-stone-500 dark:text-stone-400">
                Save your current base URL &amp; API key under a name to switch quickly later.
              </p>
            )}

            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={profileName}
                onChange={(e) => {
                  setProfileName(e.target.value);
                  if (profileNotice) setProfileNotice(null);
                }}
                placeholder="Profile name (e.g. Proxy 1, Backup)"
                className="flex-1 min-w-0 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs sm:text-sm"
              />
              <button
                type="button"
                disabled={!profileName.trim() || !draft.apiKey.trim()}
                onClick={handleSaveCurrentAsProfile}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-semibold whitespace-nowrap disabled:opacity-40 cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>Save Profile</span>
              </button>
            </div>
            {profileNotice && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                {profileNotice}
              </p>
            )}
          </div>

          {/* 1. AI Family Selector */}
          <div>
            <label className="block text-xs font-medium text-stone-500 dark:text-stone-400 mb-1.5">
              AI Provider Family
            </label>
            <div className="grid grid-cols-4 gap-1.5 p-1 bg-stone-100 dark:bg-stone-800 rounded-xl">
              {MODEL_FAMILIES.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => handleFamilySelect(f.id)}
                  className={`py-2.5 min-h-[40px] px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    family === f.id
                      ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Connection Type: Direct vs Third-Party Proxy/Reseller */}
          <div>
            <label className="block text-xs font-medium text-stone-500 dark:text-stone-400 mb-1.5">
              Connection Source
            </label>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-stone-100 dark:bg-stone-800 rounded-xl">
              <button
                type="button"
                onClick={() => handleConnectionModeChange('direct')}
                className={`py-2 min-h-[38px] px-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  connectionMode === 'direct'
                    ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                    : 'text-stone-600 dark:text-stone-400'
                }`}
              >
                Direct Official API
              </button>
              <button
                type="button"
                onClick={() => handleConnectionModeChange('proxy')}
                className={`py-2 min-h-[38px] px-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  connectionMode === 'proxy'
                    ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs'
                    : 'text-stone-600 dark:text-stone-400'
                }`}
              >
                Third-Party Proxy / Reseller
              </button>
            </div>
          </div>

          {/* Proxy Base URL & Format (only shown in Proxy / Reseller mode) */}
          {connectionMode === 'proxy' && (
            <div className="space-y-3 p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-800">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-stone-600 dark:text-stone-400">
                    Proxy / Reseller Base URL
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        provider: 'openai-compatible',
                        baseUrl: 'https://openrouter.ai/api/v1',
                      })
                    }
                    className="text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    Use OpenRouter URL
                  </button>
                </div>
                <input
                  type="url"
                  required
                  value={draft.baseUrl}
                  onChange={(e) => {
                    const nextUrl = e.target.value;
                    const trimmed = nextUrl.trim().replace(/\/+$/, '');
                    const shouldSwitchOpenAI =
                      draft.provider === 'gemini-proxy' &&
                      (/\/v1$/i.test(trimmed) || trimmed.includes('openrouter'));
                    setDraft({
                      ...draft,
                      baseUrl: nextUrl,
                      ...(shouldSwitchOpenAI ? { provider: 'openai-compatible' } : {}),
                    });
                  }}
                  placeholder="https://your-api-site.com/v1"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono text-xs sm:text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                  Proxy Protocol Format
                </label>
                <select
                  value={draft.provider}
                  onChange={(e) =>
                    setDraft({ ...draft, provider: e.target.value as ProviderMode })
                  }
                  className="w-full px-3.5 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs sm:text-sm"
                >
                  <option value="openai-compatible">
                    OpenAI-Compatible (/v1/chat/completions — OneAPI / NewAPI / OpenRouter)
                  </option>
                  <option value="gemini-proxy">
                    Gemini Native Proxy (/v1beta/models/...:streamGenerateContent)
                  </option>
                  <option value="anthropic">
                    Anthropic Claude Native Proxy (/v1/messages)
                  </option>
                </select>
              </div>
            </div>
          )}

          {/* 3. User API Key */}
          <div>
            <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
              Your API Key (saved locally on your device)
            </label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                placeholder={`Paste your ${MODEL_FAMILIES.find((f) => f.id === family)?.label} or reseller key...`}
                className="w-full pl-3.5 pr-11 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 font-mono text-sm"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* 4. Curated Model Dropdown + Optional Custom Model ID */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                Model
              </label>
              {connectionMode === 'proxy' && (
                <button
                  type="button"
                  disabled={loadingProxyModels || !draft.apiKey.trim() || !draft.baseUrl.trim()}
                  onClick={handleLoadProxyModels}
                  className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline disabled:opacity-40 cursor-pointer"
                >
                  {loadingProxyModels ? 'Loading proxy models...' : 'Load Available Models from Proxy'}
                </button>
              )}
            </div>
            <select
              value={useCustomModel ? '__custom__' : draft.model}
              onChange={(e) => handleModelSelect(e.target.value)}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm font-medium"
            >
              {familyModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({m.id})
                </option>
              ))}
              <option value="__custom__">Custom Model ID (enter manually)...</option>
            </select>

            {proxyModelsError && (
              <p className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400">
                {proxyModelsError}
              </p>
            )}

            {proxyModels.length > 0 && (
              <div className="mt-2 p-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/50 space-y-1.5">
                <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                  Live models on your proxy (tap to select):
                </p>
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                  {proxyModels.map((id) => {
                    const selected = draft.model === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          const known = inferKnownFamilyFromModel(id);
                          const exactInFamily = known
                            ? MODEL_CATALOG.some((m) => m.family === known && m.id === id)
                            : false;
                          if (known) setFamily(known);
                          setUseCustomModel(!exactInFamily);
                          setDraft({
                            ...draft,
                            family: known ?? draft.family,
                            model: id,
                            thinkingLevel: ensureValidThinkingLevel(
                              id,
                              draft.thinkingLevel,
                              !exactInFamily
                            ),
                          });
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-amber-800 text-white border-amber-800'
                            : 'bg-white dark:bg-stone-900 border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300'
                        }`}
                      >
                        {id}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {useCustomModel && (
              <input
                type="text"
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                placeholder="e.g. qwen4-max, claude-opus-5.5, claude-fable-5.2"
                className="mt-2 w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 font-mono text-sm"
              />
            )}
          </div>

          {/* 5. Model-Specific Verified Thinking Level Selector */}
          <div>
            <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
              Thinking Level
            </label>
            <select
              value={draft.thinkingLevel}
              disabled={availableThinkingLevels.length <= 1}
              onChange={(e) =>
                setDraft({ ...draft, thinkingLevel: e.target.value as ThinkingOption })
              }
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 text-sm disabled:opacity-70"
            >
              {availableThinkingLevels.map((lvl) => (
                <option key={lvl.value} value={lvl.value}>
                  {lvl.label}
                </option>
              ))}
            </select>
            {selectedModelSpec && !useCustomModel ? (
              <p className="mt-1.5 text-[11px] leading-relaxed text-stone-500 dark:text-stone-400">
                {selectedModelSpec.thinkingNote}
              </p>
            ) : connectionMode === 'proxy' && draft.thinkingLevel === 'default' ? (
              <p className="mt-1.5 text-[11px] leading-relaxed text-stone-500 dark:text-stone-400">
                Default lets your proxy decide; choose Medium, High, or XHigh if you want explicit deep reasoning sent to the proxy.
              </p>
            ) : null}
          </div>

          {/* Streaming vs Non-Streaming */}
          <div className="p-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-800/30 space-y-2">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <span className="block text-xs font-semibold text-stone-800 dark:text-stone-200">
                  Live Streaming Output
                </span>
                <span className="block text-[11px] text-stone-500 dark:text-stone-400">
                  Keep ON for reasoning models (auto-retries if interrupted). Turn OFF only if your proxy rejects streaming.
                </span>
              </div>
              <input
                type="checkbox"
                checked={draft.useStreaming ?? true}
                onChange={(e) =>
                  setDraft({ ...draft, useStreaming: e.target.checked })
                }
                className="w-4 h-4 accent-amber-700 rounded shrink-0"
              />
            </label>
            {draft.useStreaming === false && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                Live Streaming is currently OFF — reasoning models (like gpt-6.2-astra) may time out waiting for full-chapter output. Recommended: ON.
              </p>
            )}
          </div>

          {/* Batch Delay */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-medium text-stone-600 dark:text-stone-400">
                Delay between batch chapters (rate-limit safety)
              </span>
              <span className="font-mono tabular-nums">{draft.delayBetweenBatchMs} ms</span>
            </div>
            <input
              type="range"
              min={0}
              max={4000}
              step={200}
              value={draft.delayBetweenBatchMs}
              onChange={(e) =>
                setDraft({ ...draft, delayBetweenBatchMs: Number(e.target.value) })
              }
              className="w-full accent-amber-700"
            />
          </div>

          {/* Test Connection Result */}
          {testResult && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                testResult.ok
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                  : 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          {/* Exact Active Request Preview */}
          <div className="px-3 py-2 rounded-xl bg-stone-100/80 dark:bg-stone-800/60 text-[11px] text-stone-600 dark:text-stone-300 font-mono break-all">
            Active: <span className="font-semibold text-stone-900 dark:text-stone-100">{draft.model || '(none)'}</span> · Thinking: <span className="font-semibold">{draft.thinkingLevel}</span> · Mode: {draft.provider}
          </div>

          {/* Actions */}
          <div className="pt-1 flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={testing || !draft.apiKey.trim()}
              onClick={handleTest}
              className="flex-1 py-3 min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 text-sm font-medium flex items-center justify-center gap-2 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-40 cursor-pointer"
            >
              {testing && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Test Connection</span>
            </button>
            <button
              type="submit"
              className="flex-1 py-3 min-h-[44px] rounded-xl bg-amber-800 hover:bg-amber-900 dark:bg-amber-600 text-white text-sm font-semibold cursor-pointer"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
