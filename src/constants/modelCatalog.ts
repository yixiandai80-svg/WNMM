import type { ModelFamily, ProviderMode, ThinkingOption } from '../types/novel';

export interface ThinkingLevelChoice {
  value: ThinkingOption;
  label: string;
}

export interface ModelSpec {
  id: string;
  label: string;
  family: ModelFamily;
  thinkingLevels: ThinkingLevelChoice[];
  thinkingNote: string;
}

export interface FamilyMetadata {
  id: ModelFamily;
  label: string;
  directProvider: ProviderMode;
  directBaseUrl: string;
  defaultModel: string;
}

export const MODEL_FAMILIES: FamilyMetadata[] = [
  {
    id: 'gemini',
    label: 'Gemini',
    directProvider: 'gemini',
    directBaseUrl: '',
    defaultModel: 'gemini-4-hydrogen',
  },
  {
    id: 'claude',
    label: 'Claude',
    directProvider: 'anthropic',
    directBaseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-5-5',
  },
  {
    id: 'openai',
    label: 'ChatGPT',
    directProvider: 'openai-compatible',
    directBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-5.4',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    directProvider: 'openai-compatible',
    directBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-flash',
  },
];

export const MODEL_CATALOG: ModelSpec[] = [
  // ================= GEMINI =================
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    family: 'gemini',
    thinkingLevels: [
      { value: 'default', label: 'Default (High)' },
      { value: 'low', label: 'Low (Fastest supported)' },
      { value: 'medium', label: 'Medium (Balanced)' },
      { value: 'high', label: 'High (Default)' },
      { value: 'xhigh', label: 'XHigh (Max depth)' },
    ],
    thinkingNote: 'Supports Low, Medium, High, and XHigh (Minimal is not supported on Gemini 4 Hydrogen).',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    family: 'gemini',
    thinkingLevels: [
      { value: 'default', label: 'Default (High)' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High (Default)' },
      { value: 'xhigh', label: 'XHigh (Max depth)' },
    ],
    thinkingNote: 'Supports Low, Medium, High, and XHigh.',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    family: 'gemini',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High (Max depth)' },
    ],
    thinkingNote: 'Supports Low, Medium, and High.',
  },
  {
    id: 'gemini-4-argon',
    label: 'Gemini 4 Argon',
    family: 'gemini',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High (Max depth)' },
    ],
    thinkingNote: 'Supports Low, Medium, and High.',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    family: 'gemini',
    thinkingLevels: [
      { value: 'default', label: 'Default (Minimal)' },
      { value: 'minimal', label: 'Minimal (No thinking)' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
    thinkingNote: 'Supports Minimal (default), Low, Medium, and High.',
  },
  {
    id: 'gemini-3.1-pro-preview',
    label: 'Gemini 3.1 Pro Preview',
    family: 'gemini',
    thinkingLevels: [
      { value: 'default', label: 'Default (High)' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
    thinkingNote: 'Supports Low, Medium, and High.',
  },
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash Preview',
    family: 'gemini',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'minimal', label: 'Minimal' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
    thinkingNote: 'Supports Minimal, Low, Medium, and High.',
  },
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    family: 'gemini',
    thinkingLevels: [
      { value: 'default', label: 'Default (Dynamic Budget)' },
      { value: 'low', label: 'Low Budget (2,048 tokens)' },
      { value: 'medium', label: 'Medium Budget (8,192 tokens)' },
      { value: 'high', label: 'High Budget (24,576 tokens)' },
    ],
    thinkingNote: 'Gemini 2.5 Pro always thinks; uses thinkingBudget (cannot be turned off).',
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    family: 'gemini',
    thinkingLevels: [
      { value: 'default', label: 'Default (Dynamic Budget)' },
      { value: 'none', label: 'Off (Budget: 0)' },
      { value: 'low', label: 'Low Budget (2,048 tokens)' },
      { value: 'medium', label: 'Medium Budget (8,192 tokens)' },
      { value: 'high', label: 'High Budget (24,576 tokens)' },
    ],
    thinkingNote: 'Gemini 2.5 Flash uses thinkingBudget (0 to disable thinking, up to 24,576).',
  },

  // ================= CLAUDE =================
  {
    id: 'claude-fable-5.2',
    label: 'Claude Fable 5.2',
    family: 'claude',
    thinkingLevels: [
      { value: 'default', label: 'Default (Adaptive: Medium)' },
      { value: 'low', label: 'Low Effort' },
      { value: 'medium', label: 'Medium Effort (Default)' },
      { value: 'high', label: 'High Effort' },
      { value: 'xhigh', label: 'XHigh Effort' },
      { value: 'max', label: 'Max Effort' },
    ],
    thinkingNote: 'Supports Adaptive Thinking / reasoning effort (Low, Medium, High, XHigh, Max).',
  },
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    family: 'claude',
    thinkingLevels: [
      { value: 'default', label: 'Default (Adaptive: Medium)' },
      { value: 'low', label: 'Low Effort' },
      { value: 'medium', label: 'Medium Effort (Default)' },
      { value: 'high', label: 'High Effort' },
      { value: 'xhigh', label: 'XHigh Effort' },
      { value: 'max', label: 'Max Effort' },
    ],
    thinkingNote: 'Uses Adaptive Thinking + output_config.effort (Low, Medium, High, XHigh, Max).',
  },
  {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    family: 'claude',
    thinkingLevels: [
      { value: 'default', label: 'Default (Adaptive: High)' },
      { value: 'low', label: 'Low Effort' },
      { value: 'medium', label: 'Medium Effort' },
      { value: 'high', label: 'High Effort (Default)' },
      { value: 'xhigh', label: 'XHigh Effort' },
      { value: 'max', label: 'Max Effort' },
    ],
    thinkingNote: 'Uses Adaptive Thinking + output_config.effort (Low, Medium, High, XHigh, Max).',
  },
  {
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    family: 'claude',
    thinkingLevels: [
      { value: 'default', label: 'Default (Adaptive: Medium)' },
      { value: 'low', label: 'Low Effort' },
      { value: 'medium', label: 'Medium Effort (Default)' },
      { value: 'high', label: 'High Effort' },
    ],
    thinkingNote: 'Uses Adaptive Thinking + output_config.effort (Low, Medium, High).',
  },
  {
    id: 'claude-opus-4-6',
    label: 'Claude Opus 4.6',
    family: 'claude',
    thinkingLevels: [
      { value: 'default', label: 'Default (Adaptive: High)' },
      { value: 'low', label: 'Low Effort' },
      { value: 'medium', label: 'Medium Effort' },
      { value: 'high', label: 'High Effort (Default)' },
      { value: 'max', label: 'Max Effort' },
    ],
    thinkingNote: 'Uses Adaptive Thinking + output_config.effort (Low, Medium, High, Max).',
  },
  {
    id: 'claude-sonnet-4-6',
    label: 'Claude Sonnet 4.6',
    family: 'claude',
    thinkingLevels: [
      { value: 'default', label: 'Default (Adaptive: High)' },
      { value: 'low', label: 'Low Effort' },
      { value: 'medium', label: 'Medium Effort' },
      { value: 'high', label: 'High Effort (Default)' },
      { value: 'max', label: 'Max Effort' },
    ],
    thinkingNote: 'Uses Adaptive Thinking + output_config.effort (Low, Medium, High, Max).',
  },
  {
    id: 'claude-sonnet-4-5',
    label: 'Claude Sonnet 4.5',
    family: 'claude',
    thinkingLevels: [
      { value: 'none', label: 'Off (Standard Mode)' },
      { value: 'low', label: 'Low Budget (2,048 tokens)' },
      { value: 'medium', label: 'Medium Budget (8,192 tokens)' },
      { value: 'high', label: 'High Budget (16,384 tokens)' },
    ],
    thinkingNote: 'Claude 4.5 uses manual Extended Thinking budget_tokens (Off, Low, Medium, High).',
  },
  {
    id: 'claude-haiku-4-5',
    label: 'Claude Haiku 4.5',
    family: 'claude',
    thinkingLevels: [
      { value: 'none', label: 'Off (Standard Mode)' },
      { value: 'low', label: 'Low Budget (2,048 tokens)' },
      { value: 'medium', label: 'Medium Budget (8,192 tokens)' },
      { value: 'high', label: 'High Budget (16,384 tokens)' },
    ],
    thinkingNote: 'Claude 4.5 uses manual Extended Thinking budget_tokens (Off, Low, Medium, High).',
  },

  // ================= CHATGPT (OPENAI) =================
  {
    id: 'gpt-6.2-astra',
    label: 'GPT-6.2 Astra',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'none', label: 'None (No reasoning)' },
      { value: 'minimal', label: 'Minimal' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'XHigh' },
      { value: 'max', label: 'Max' },
    ],
    thinkingNote: 'Supports reasoning_effort: None, Minimal, Low, Medium, High, XHigh, and Max.',
  },
  {
    id: 'gpt-6.2-sol',
    label: 'GPT-6.2 Sol',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'none', label: 'None' },
      { value: 'minimal', label: 'Minimal' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'XHigh' },
    ],
    thinkingNote: 'Supports reasoning_effort: None, Minimal, Low, Medium, High, and XHigh.',
  },
  {
    id: 'gpt-6.2-luna',
    label: 'GPT-6.2 Luna',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'none', label: 'None' },
      { value: 'minimal', label: 'Minimal' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
    ],
    thinkingNote: 'Supports reasoning_effort: None, Minimal, Low, Medium, and High.',
  },
  {
    id: 'gpt-5.4',
    label: 'GPT-5.4',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'none', label: 'None' },
      { value: 'minimal', label: 'Minimal' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'XHigh' },
    ],
    thinkingNote: 'Supports reasoning_effort: None, Minimal, Low, Medium, High, and XHigh.',
  },
  {
    id: 'gpt-5.4-pro',
    label: 'GPT-5.4 Pro',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'XHigh' },
      { value: 'max', label: 'Max' },
    ],
    thinkingNote: 'Pro tier always reasons; supports Low, Medium, High, XHigh, and Max.',
  },
  {
    id: 'gpt-5.2',
    label: 'GPT-5.2',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'none', label: 'None' },
      { value: 'minimal', label: 'Minimal' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'XHigh' },
    ],
    thinkingNote: 'Supports reasoning_effort: None, Minimal, Low, Medium, High, and XHigh.',
  },
  {
    id: 'gpt-5',
    label: 'GPT-5',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'minimal', label: 'Minimal' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
    ],
    thinkingNote: 'Supports reasoning_effort: Minimal, Low, Medium, and High.',
  },
  {
    id: 'gpt-5-mini',
    label: 'GPT-5 Mini',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'minimal', label: 'Minimal' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
    ],
    thinkingNote: 'Supports reasoning_effort: Minimal, Low, Medium, and High.',
  },
  {
    id: 'o3',
    label: 'OpenAI o3',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
    ],
    thinkingNote: 'Reasoning planner model; supports Low, Medium, and High.',
  },
  {
    id: 'o4-mini',
    label: 'OpenAI o4-mini',
    family: 'openai',
    thinkingLevels: [
      { value: 'default', label: 'Default (Medium)' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' },
    ],
    thinkingNote: 'Fast reasoning model; supports Low, Medium, and High.',
  },
  {
    id: 'gpt-4.1',
    label: 'GPT-4.1 (Non-Reasoning)',
    family: 'openai',
    thinkingLevels: [{ value: 'default', label: 'Standard (No Thinking Mode)' }],
    thinkingNote: 'GPT-4.1 is a standard non-reasoning model without thinking levels.',
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o (Non-Reasoning)',
    family: 'openai',
    thinkingLevels: [{ value: 'default', label: 'Standard (No Thinking Mode)' }],
    thinkingNote: 'GPT-4o is a standard non-reasoning model without thinking levels.',
  },

  // ================= DEEPSEEK =================
  {
    id: 'deepseek-v4.1-flash-1017',
    label: 'DeepSeek V4.1 Flash (1017)',
    family: 'deepseek',
    thinkingLevels: [
      { value: 'default', label: 'Default (Thinking Enabled: High)' },
      { value: 'none', label: 'Off (Thinking Disabled)' },
      { value: 'low', label: 'Low Effort' },
      { value: 'high', label: 'High Effort (Default)' },
      { value: 'max', label: 'Max Effort' },
    ],
    thinkingNote: 'Supports thinking disabled (Off) or enabled with Low, High (default), and Max.',
  },
  {
    id: 'deepseek-flash',
    label: 'DeepSeek Flash (V4.1)',
    family: 'deepseek',
    thinkingLevels: [
      { value: 'default', label: 'Default (Thinking Enabled: High)' },
      { value: 'none', label: 'Off (Thinking Disabled)' },
      { value: 'low', label: 'Low Effort' },
      { value: 'high', label: 'High Effort (Default)' },
      { value: 'max', label: 'Max Effort' },
    ],
    thinkingNote: 'Supports thinking disabled (Off) or enabled with Low, High (default), and Max.',
  },
  {
    id: 'deepseek-v4-pro',
    label: 'DeepSeek V4 Pro',
    family: 'deepseek',
    thinkingLevels: [
      { value: 'default', label: 'Default (Thinking Enabled: High)' },
      { value: 'none', label: 'Off (Thinking Disabled)' },
      { value: 'low', label: 'Low Effort' },
      { value: 'high', label: 'High Effort (Default)' },
      { value: 'max', label: 'Max Effort' },
    ],
    thinkingNote: 'Supports thinking disabled (Off) or enabled with Low, High (default), and Max.',
  },
  {
    id: 'deepseek-reasoner',
    label: 'DeepSeek Reasoner (Proxy Legacy Alias)',
    family: 'deepseek',
    thinkingLevels: [{ value: 'default', label: 'Always On (Fixed Reasoning)' }],
    thinkingNote: 'Legacy alias used by older proxies; always runs fixed reasoning.',
  },
  {
    id: 'deepseek-chat',
    label: 'DeepSeek Chat (Proxy Legacy Alias)',
    family: 'deepseek',
    thinkingLevels: [{ value: 'default', label: 'Standard (No Thinking Mode)' }],
    thinkingNote: 'Legacy alias used by older proxies; standard non-thinking mode.',
  },
];

export const CUSTOM_MODEL_THINKING_LEVELS: ThinkingLevelChoice[] = [
  { value: 'default', label: 'Default (Model Auto)' },
  { value: 'none', label: 'None / Off' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'XHigh' },
  { value: 'max', label: 'Max' },
];

export function findModelSpec(modelId: string): ModelSpec | undefined {
  const clean = modelId.trim().toLowerCase();
  const noPrefix = clean.includes('/') ? clean.split('/').pop()! : clean;
  const exact = MODEL_CATALOG.find(
    (m) => m.id.toLowerCase() === clean || m.id.toLowerCase() === noPrefix
  );
  if (exact) return exact;
  const normalized = noPrefix.replace(/(\d)\.(\d)/g, '$1-$2');
  return MODEL_CATALOG.find(
    (m) => m.id.toLowerCase().replace(/(\d)\.(\d)/g, '$1-$2') === normalized
  );
}

export function inferKnownFamilyFromModel(modelId: string): ModelFamily | null {
  const spec = findModelSpec(modelId);
  if (spec) return spec.family;
  const m = modelId.toLowerCase();
  if (m.includes('gemini')) return 'gemini';
  if (m.includes('claude')) return 'claude';
  if (m.includes('deepseek')) return 'deepseek';
  if (m.includes('gpt') || /^o[134]($|[-.])/.test(m)) return 'openai';
  return null;
}

export function inferFamilyFromModel(modelId: string): ModelFamily {
  return inferKnownFamilyFromModel(modelId) || 'gemini';
}
