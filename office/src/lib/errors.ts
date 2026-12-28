/**
 * رسالة خطأ للعرض: نص الرسالة مقصوص، ولو فاضي يرجع البديل.
 * (نسخة node-services/backupService.cjs اسمها arabicErrorText لأنها بتشترط عربي وسطر واحد.)
 */
export function errorText(error: unknown, fallback: string): string {
  const message = String((error as Error)?.message || error || '').trim();
  return message || fallback;
}
