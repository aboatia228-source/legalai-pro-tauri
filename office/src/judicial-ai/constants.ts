/** ثوابت الذكاء القضائي — وحدة ورقية من غير أي استيراد (مفيش دورات). */
export const JUDICIAL_AI_TAB_ID = 'ai-assistant' as const;
export const JUDICIAL_AI_BAR = { label: 'الذكاء القضائي' } as const;
export const JUDICIAL_AI_NAV_ITEM = {
  id: 'ai-assistant',
  label: 'الذكاء القضائي والاستوديو',
  shortLabel: 'الذكاء القضائي',
  purpose: 'صياغة العرائض وتحليل القضايا والمواعيد والسبوابق.',
  steps: ['«الذكاء القضائي» ← اختر الأداة.'],
} as const;
export const JUDICIAL_AI_NOTICES = [
  { name: 'llama.cpp (llama-server)', license: 'MIT License', url: 'https://github.com/ggml-org/llama.cpp', copyright: 'Copyright (c) 2023-2026 The ggml authors' },
  { name: 'Qwen3-4B (Q4_K_M)', license: 'Apache License 2.0', url: 'https://huggingface.co/Qwen/Qwen3-4B', copyright: 'Alibaba Cloud — Qwen team' },
] as const;
