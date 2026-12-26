/** نسخة الأندرويد: مفيش نسخ احتياطي — ولا معرّف ولا اسم ولا سطر في اللوحة. */
export const BACKUP_TAB_ID = '' as const;
export const BACKUP_NAV_TEXT = { label: '', shortLabel: '', purpose: '', steps: [] as string[] };
export const BACKUP_SETTINGS_PURPOSE_SUFFIX = '.';
export const BACKUP_DASHBOARD_ROW_LABEL = '';

/** نسخة الأندرويد: مفيش خصائص نسخ احتياطي خالص — نفس التنفيذ الفاضي للاتنين. */
export { emptyProps } from './empty-surface';
import { emptyProps } from './empty-surface';
export const makeBackupPanelProps = emptyProps;
export const makeBackupScreenProps = emptyProps;

/** نسخة الأندرويد: مفيش نسخ احتياطي — البانر بيقول اللي حصل من غير ما يحيل لشاشة مش موجودة. */
export const RECOVERY_BANNER_TITLE = 'المكتب قام من آخر نسخة سليمة.';
export const RECOVERY_BANNER_ADVICE = 'راجع آخر التعديلات قبل ما تعتمد عليها.';
