/**
 * خريطة التطبيق للمساعد القضائي.
 *
 * المساعد العائم لازم يعرف برنامج المكتب نفسه: الشاشات، صلاحياتها، وخطوات
 * العمل في كل واحدة — مش معلومات عامة عن المحاماة. الخريطة دي مصدر واحد
 * مبني على مفاتيح الوحدات المستخدمة فعلاً في التنقل (TabId / ModuleKey)،
 * فلو شاشة اتغير اسمها أو اتقفلت بصلاحية، الجواب بيتغير معاها.
 */
import { PERMISSION_MATRIX, ROLE_LABELS, type ModuleKey, type RoleProfile, canAccessModule, USER_ROLES } from '../auth/roles';
import { NAV_ITEMS } from '../config/navigation';

export interface AppModuleGuide {
  id: ModuleKey;
  label: string;
  purpose: string;
  steps: string[];
}

// خريطة الشاشات من قائمة التنقل الواحدة: نفس الاسم ونفس الشرح ونفس الخطوات.
export const APP_MODULE_GUIDE: AppModuleGuide[] = NAV_ITEMS.map(({ id, label, purpose, steps }) => ({
  id,
  label,
  purpose,
  steps,
}));

const ROLE_NAMES = ROLE_LABELS;

/** نص مختصر يدخل في تعليمات المساعد: الشاشات المسموحة لهذا الحساب وخطواتها. */


/** عدد الشاشات لكل دور — يستخدمه الاختبار والتشخيص. */

