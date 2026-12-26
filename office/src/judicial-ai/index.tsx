/**
 * سطح الذكاء القضائي — نسخة الكمبيوتر (مكوّنات).
 * الثوابت في constants.ts عشان مفيش دورة استيراد مع roles/navigation.
 */
import React from 'react';
export * from './constants';
export { AIAssistantTab } from '../components/AIAssistantTab';
export { AiRuntimeBanner } from '../components/AiRuntimeBanner';
export { FloatingLegalRobot } from '../components/FloatingLegalRobot';
export const JUDICIAL_AI_TOPBAR_BUTTON: React.FC<{ onOpen?: () => void }> | null = ({ onOpen }) => (
  <button
    onClick={onOpen}
    className="topbar-ai hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border bg-gradient-to-r from-amber-500/15 to-amber-600/15 border-amber-500/35 text-amber-300 hover:text-white hover:bg-amber-500/25 transition cursor-pointer shadow-sm"
    title="فتح نظام الذكاء الاصطناعي القضائي المتطور لصياغة العرائض والدعاوى"
  >
    <span className="text-[11px] font-bold">الذكاء القضائي</span>
  </button>
);
