/**
 * سطح النسخ الاحتياطي الفاضي — نسخة الأندرويد.
 *
 * الحزمة على التليفون مالهاش نسخ احتياطي خالص، فالسطح بيرجّع {} أو مفيش حاجة.
 * الدوال دي مكتوبة مرة واحدة هنا، والملفات اللي بتستبدل السطح (constants.stub /
 * actions.stub / stub) بتصدّرها باسمها — عشان مايبقاش فيه نسختين من نفس الدالة
 * في ملفين (بوابة التكرار بتمنع ده، وكانت واقفة بسببه).
 */
export function emptyProps(): Record<string, unknown> {
  return {};
}

export function useNoBackup(): undefined {
  return undefined;
}
