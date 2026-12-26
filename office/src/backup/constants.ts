/**
 * سطح النسخ الاحتياطي — ثوابت الكمبيوتر.
 * وحدة ورقية من غير أي استيراد، عشان التنقل والصلاحيات يقراوا منها
 * من غير دورة استيراد مع المكوّنات (نفس طريقة سطح الذكاء القضائي).
 */
export const BACKUP_TAB_ID = 'backup' as const;
export const BACKUP_NAV_TEXT = {
  label: 'النسخ الاحتياطي',
  shortLabel: 'النسخ الاحتياطي',
  purpose: 'النسخة الاحتياطية الكاملة والمشفرة، واستعادتها، ومتابعة آخر نسخة.',
  steps: ['«النسخ الاحتياطي» ← اختر مجلد النسخ أول مرة.', '«نسخة جديدة» لعمل نسخة، و«استعادة» لاختيار نسخة ورجوع البيانات.'],
} as const;
export const BACKUP_SETTINGS_PURPOSE_SUFFIX = ' والنسخ الاحتياطي.';
export const BACKUP_DASHBOARD_ROW_LABEL = 'النسخ الاحتياطي';

/**
 * حوامل خصائص لوحات النسخ الاحتياطي: الأسماء دي (onExportJsonBackup…) بتفضل
 * في الحزمة كأسماء خصائص، فمكانها هنا — سطح الكمبيوتر. نسخة الأندرويد بترجّع {}.
 */
export function makeBackupPanelProps(input: { openBackup?: () => void }) {
  // اللي بتقراه الشاشة فعلاً: onOpenBackupScreen بس (BackupSettingsSection).
  // onExportJsonBackup/onImportJsonBackup/onBeforeCreateBackup كانوا بيتولدوا
  // ومحدش بيقراهم — تصدير واستيراد JSON مكانهم JsonBackupCard في شاشة النسخ.
  return {
    onOpenBackupScreen: input.openBackup,
  };
}

export function makeBackupScreenProps(input: { beforeCreate?: any; actions?: any }) {
  return {
    onBeforeCreateBackup: input.beforeCreate,
    onExport: input.actions?.handleExportBackup,
    onImport: input.actions?.handleImportBackup,
  };
}

/** نص بانر «المكتب قام من نسخة احتياطية» — على الكمبيوتر بيقول الحقيقة كاملة. */
export const RECOVERY_BANNER_TITLE = 'المكتب قام من نسخة احتياطية.';
export const RECOVERY_BANNER_ADVICE = 'راجع آخر التعديلات قبل ما تعتمد عليها، وخد نسخة احتياطية جديدة من الإعدادات.';
