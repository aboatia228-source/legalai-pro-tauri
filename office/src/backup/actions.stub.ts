/**
 * نسخة الأندرويد: مفيش نسخ احتياطي — مفيش دوال تصدير/استيراد خالص.
 * اللي بينادي عليها بيلاقي undefined، ومفيش واجهة بتنادي عليها أصلًا على الهاتف.
 */
import { useNoBackup } from './empty-surface';
export const useBackupJsonActions = useNoBackup;
