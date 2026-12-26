/**
 * نسخة الأندرويد: مفيش نسخ احتياطي — مفيش دوال تصدير/استيراد خالص.
 * اللي بينادي عليها بيلاقي undefined، ومفيش واجهة بتنادي عليها أصلًا على الهاتف.
 */
import { useEmptyBackupActions } from './empty-surface';
export const useBackupJsonActions = useEmptyBackupActions;
