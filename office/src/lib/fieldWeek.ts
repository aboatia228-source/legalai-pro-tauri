/**
 * أسبوع المصروف الميداني: من السبت 00:00 إلى الجمعة 23:59 بالتوقيت المحلي
 * لجهاز المكتب. القاعدة من محمد: المسحة الأسبوعية بتبدأ السبت.
 *
 * الدالة هنا بتحسب بداية الأسبوع اللي التاريخ واقع فيه. مفيش أي اعتماد على
 * toISOString: ده بيرجّع UTC، وبداية الأسبوع بالتوقيت المحلي — الفرق ساعة
 * كان بيخلّي الصف اللي اتسجل السبت الصبح يقع في الأسبوع اللي قبله.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** تاريخ محلي على شكل YYYY-MM-DD (مش UTC). */
export function localIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** بداية الأسبوع (السبت) اللي التاريخ واقع فيه، كـYYYY-MM-DD محلي. */
export function weekStartOf(date: Date): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  // getDay(): الأحد 0 … السبت 6. الأيام اللي فاتت من السبت = (day + 1) % 7.
  const daysSinceSaturday = (d.getDay() + 1) % 7;
  d.setDate(d.getDate() - daysSinceSaturday);
  return localIsoDate(d);
}

/** هل تاريخ الصف قبل بداية الأسبوع الحالي؟ (ناقص = يخص أسبوعًا سابقًا) */
export function isBeforeWeek(rowDate: string, weekStart: string): boolean {
  const row = String(rowDate || '').trim();
  if (!row || !weekStart) return false;
  return row < weekStart;
}

/** بداية الأسبوع اللي بعد بداية معيّنة — للمقارنة بين علامتين. */
export function weekStartAfter(weekStart: string, days = 7): string {
  const [y, m, d] = String(weekStart).split('-').map(Number);
  if (!y || !m || !d) return weekStart;
  const next = new Date(y, m - 1, d + days);
  return localIsoDate(next);
}

/** هل العلامة الجديدة أحدث من المحفوظة؟ (فاضية = مفيش علامة) */
export function isNewerWeek(next: string, current: string): boolean {
  const a = String(next || '').trim();
  const b = String(current || '').trim();
  if (!a) return false;
  if (!b) return true;
  return a > b;
}
