/**
 * حدث تغيّر حالة النسخة الاحتياطية: الاسم والإنطلاق في مكان واحد.
 * الشاشات بتسمع الحدث ده، وأي اختيار مجلد أو عملية نسخ بتطلقه.
 */
export const BACKUP_STATE_CHANGED_EVENT = 'legalai-backup-state-changed';

export const notifyBackupChange = (): void => {
  window.dispatchEvent(new Event(BACKUP_STATE_CHANGED_EVENT));
};
