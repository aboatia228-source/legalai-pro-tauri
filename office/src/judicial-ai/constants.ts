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
export { JUDICIAL_AI_NOTICES } from './notices';
