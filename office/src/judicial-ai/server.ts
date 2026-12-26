/**
 * سطح الذكاء القضائي لبناء السيرفر (esbuild) — من غير React.
 *
 * السيرفر بيستورد `roles.ts` و`thirdPartyNotices.ts` اللي بيستوردوا السطح،
 * والسيرفر بيشتغل على جهاز المكتب دايمًا، فبياخد القيم الحقيقية من غير أي
 * مكوّنات واجهة.
 */
export {
  JUDICIAL_AI_TAB_ID,
  JUDICIAL_AI_BAR,
  JUDICIAL_AI_NAV_ITEM,
  JUDICIAL_AI_NOTICES,
} from './constants.server';
export const AIAssistantTab = null;
export const AiRuntimeBanner = null;
export const FloatingLegalRobot = null;
