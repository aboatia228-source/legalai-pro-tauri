/**
 * سطح النسخ الاحتياطي الفاضي — نسخة الأندرويد.
 *
 * الحزمة على التليفون مالهاش نسخ احتياطي، فالسطح بيرجّع نفس **شكل** اللي
 * الكمبيوتر بيرجّعه بقيم فاضية — مش undefined. الفرق مش شكلي: App بيفكّ
 * `{ state } = useBackupState(...)`، فلو الدالة رجّعت undefined الحزمة تقع على
 * التليفون قبل أي رسم (شاشة بيضا) — وtsc مش شايفها لأن الـalias بيروح للنسخة
 * الحقيقية.
 *
 * الدوال دي مكتوبة مرة واحدة هنا، وملفات السطح بتصدّرها باسمها — عشان مايبقاش
 * فيه نسختين من نفس الدالة في ملفين (بوابة التكرار بتمنع ده).
 */

/** نفس شكل makeBackupPanelProps/makeBackupScreenProps على الكمبيوتر: كائن. */
export function emptyProps(): Record<string, unknown> {
  return {};
}

/** نفس شكل useBackupState: { state, setState, error }. */
export function useEmptyBackupState(): {
  state: null;
  setState: (next: null) => void;
  error: string;
} {
  return { state: null, setState: () => undefined, error: '' };
}

/**
 * نفس شكل useBackupJsonActions: الخاصيتين اختياريتين في النوع (والمستدعي بياخد
 * undefined عادي)، فبنرجّع كائن فاضي. الأسماء نفسها ممنوعة تظهر في حزمة
 * التليفون — بوابة الحزمة بتعدّ 43 اسم من سطح النسخ الاحتياطي ولازم يكونوا صفر.
 */
export function useEmptyBackupActions(): {
  handleExportBackup?: undefined;
  handleImportBackup?: undefined;
} {
  return {};
}
