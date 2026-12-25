import { useEffect, useRef, useState } from 'react';

/**
 * بناء متقطّع للصفوف — جدولة واحدة مشتركة لكل الجداول.
 *
 * ليه جدولة مشتركة: لو كل جدول عمل جدوله الخاص، الجدولين بيبعتوا دفعاتهم في
 * نفس اللحظة على الخيط الرئيسي فبيتنافسوا على الإطارات (ده اللي حصل في
 * المالية: 3310 عنصر و275ms long task). الطابور هنا واحد، وكل دورة بتخدم
 * مهمة واحدة بالتبادل.
 *
 * البحث والفلترة بيشتغلوا على المصفوفة الكاملة قبل التقطيع؛ الهوك بيتحكم في
 * الرسم بس. ولما المستخدم يغيّر الفلتر/الترتيب أو يخرج من الشاشة، الدفعات
 * القديمة بتتلغي فورًا (مش بتتبني فوق النتيجة الجديدة).
 */
type Step = () => boolean; // true = لسه فيه شغل

const queue: Step[] = [];
let scheduled = false;

function scheduleNext() {
  if (scheduled || queue.length === 0) return;
  scheduled = true;
  const run = () => {
    scheduled = false;
    const step = queue.shift();
    if (step) {
      try {
        if (step()) queue.unshift(step);
      } catch {
        /* مهمة فشلت ما توقفش الطابور */
      }
    }
    if (queue.length) scheduleNext();
  };
  const ric = (window as any).requestIdleCallback;
  if (typeof ric === 'function') ric(run, { timeout: 250 });
  else window.setTimeout(run, 16);
}

export function useChunkedRows<T>(rows: T[], firstBatch = 12, batch = 40): { visible: T[]; pending: number } {
  const [count, setCount] = useState(() => Math.min(firstBatch, rows.length));
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // مفتاح مستقر: طول القائمة + أول عنصر. تغييره = فلتر/ترتيب جديد = ابدأ من الأول.
  const firstKey = (rows[0] as any)?.id ?? '';
  const resetKey = `${rows.length}:${firstKey}`;

  useEffect(() => {
    let cancelled = false;
    setCount(Math.min(firstBatch, rows.length));
    if (rows.length <= firstBatch) return undefined;
    const step: Step = () => {
      if (cancelled) return false;
      const total = rowsRef.current.length;
      let remaining = true;
      setCount((current) => {
        if (current >= total) { remaining = false; return current; }
        const next = Math.min(current + batch, total);
        if (next >= total) remaining = false;
        return next;
      });
      return remaining;
    };
    queue.push(step);
    scheduleNext();
    return () => {
      cancelled = true;
      const i = queue.indexOf(step);
      if (i >= 0) queue.splice(i, 1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, firstBatch, batch]);

  return { visible: rows.slice(0, count), pending: Math.max(0, rows.length - count) };
}
