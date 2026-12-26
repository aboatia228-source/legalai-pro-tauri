/**
 * سطح الذكاء القضائي — نسخة الكمبيوتر.
 *
 * كل ما يخصّ الذكاء القضائي (الاستوديو، تحليل القضايا، المواعيد والسبوابق،
 * شريط النموذج، الروبوت المساعد، قسم التنقل) بيتصدّر من هنا. بناء الأندرويد
 * بيستبدل الملف ده بـstub.ts وقت البناء (vite.config.ts)، فالكود ده ما بيدخلش
 * حزمة الهاتف أصلًا — مش بيتقفل بشرط وقت التشغيل.
 */
import React from 'react';
export { AIAssistantTab } from '../components/AIAssistantTab';
export { AiRuntimeBanner } from '../components/AiRuntimeBanner';
export { FloatingLegalRobot } from '../components/FloatingLegalRobot';
export const JUDICIAL_AI_TAB_ID = 'ai-assistant' as const;
export const JUDICIAL_AI_BAR = { label: 'الذكاء القضائي' } as const;
export const JUDICIAL_AI_NAV_ITEM = {
  id: 'ai-assistant',
  label: 'الذكاء القضائي والاستوديو',
  shortLabel: 'الذكاء القضائي',
  purpose: 'صياغة العرائض وتحليل القضايا والمواعيد والسبوابق.',
  steps: ['«الذكاء القضائي» ← اختر الأداة.'],
} as const;

/** زرار الذكاء القضائي في البار العلوي — على الكمبيوتر بس. */
export const JUDICIAL_AI_TOPBAR_BUTTON: React.FC<{ onOpen?: () => void }> | null = ({ onOpen }) => (
  <button
    onClick={onOpen}
    className="topbar-ai hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border bg-gradient-to-r from-amber-500/15 to-amber-600/15 border-amber-500/35 text-amber-300 hover:text-white hover:bg-amber-500/25 transition cursor-pointer shadow-sm"
    title="فتح نظام الذكاء الاصطناعي القضائي المتطور لصياغة العرائض والدعاوى"
  >
    <span className="text-[11px] font-bold">الذكاء القضائي</span>
  </button>
);
