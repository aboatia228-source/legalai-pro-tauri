/**
 * إشعارات تراخيص الذكاء القضائي — مصدر واحد.
 *
 * كانت مكتوبة باليد في أربع ملفات (constants.ts للواجهة، constants.server.ts
 * للسيرفر، server.ts كنسخة تانية، وstub.tsx فاضية). أي تعديل في الترخيص كان
 * لازم يتعمل في تلات أماكن، وواحد ينسى = إشعار غلط في شاشة التراخيص.
 */
export const JUDICIAL_AI_NOTICES = [
  { name: 'llama.cpp (llama-server)', license: 'MIT License', url: 'https://github.com/ggml-org/llama.cpp', copyright: 'Copyright (c) 2023-2026 The ggml authors' },
  { name: 'Qwen3-4B (Q4_K_M)', license: 'Apache License 2.0', url: 'https://huggingface.co/Qwen/Qwen3-4B', copyright: 'Alibaba Cloud — Qwen team' },
] as const;
