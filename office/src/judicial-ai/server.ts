/**
 * سطح الذكاء القضائي لبناء السيرفر (esbuild) — من غير React.
 *
 * السيرفر بيستورد `roles.ts` و`thirdPartyNotices.ts` اللي بيستوردوا السطح،
 * والسيرفر بيشتغل على جهاز المكتب دايمًا، فبياخد القيم الحقيقية من غير أي
 * مكوّنات واجهة.
 */
export const JUDICIAL_AI_TAB_ID = 'ai-assistant' as const;
export const AIAssistantTab = null;
export const AiRuntimeBanner = null;
export const FloatingLegalRobot = null;
export const JUDICIAL_AI_TOPBAR_BUTTON = null;
export const JUDICIAL_AI_BAR = { label: 'الذكاء القضائي' } as const;
export const JUDICIAL_AI_NAV_ITEM = null;
export const JUDICIAL_AI_NOTICES = [
  {
    name: 'llama.cpp (llama-server)',
    license: 'MIT License',
    url: 'https://github.com/ggml-org/llama.cpp',
    copyright: 'Copyright (c) 2023-2026 The ggml authors',
  },
  {
    name: 'Qwen3-4B (Q4_K_M)',
    license: 'Apache License 2.0',
    url: 'https://huggingface.co/Qwen/Qwen3-4B',
    copyright: 'Alibaba Cloud — Qwen team',
  },
] as const;
