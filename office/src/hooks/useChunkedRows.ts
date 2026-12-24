import { useEffect, useRef, useState } from 'react';

/**
 * بناء متقطّع للصفوف: أول `firstBatch` صف بيتبنوا فورًا (ودي الصفوف اللي في
 * الشاشة عند الفتح)، والباقي بيتبني على دفعات في وقت الخمول. البحث والفلترة
 * بيشتغلوا على المصفوفة الكاملة — الدالة دي بتتحكم في الرسم بس.
 * لو المستخدم سكرول أو ضغط زرار، الباقي بيتبني فورًا بدل ما يستنى idle.
 */
export function useChunkedRows<T>(rows: T[], firstBatch = 12, batch = 40): {
  visible: T[];
  pending: number;
  flush: () => void;
} {
  const [count, setCount] = useState(() => Math.min(firstBatch, rows.length));
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  useEffect(() => {
    setCount(Math.min(firstBatch, rows.length));
    if (rows.length <= firstBatch) return;
    let cancelled = false;
    let timer: number | undefined;
    const schedule = (cb: () => void) => {
      const ric = (window as any).requestIdleCallback;
      if (typeof ric === 'function') return ric(cb, { timeout: 300 });
      return window.setTimeout(cb, 0);
    };
    const step = () => {
      if (cancelled) return;
      setCount((current) => {
        const next = Math.min(current + batch, rowsRef.current.length);
        if (next < rowsRef.current.length) timer = schedule(step) as unknown as number;
        return next;
      });
    };
    timer = schedule(step) as unknown as number;
    return () => {
      cancelled = true;
      const cic = (window as any).cancelIdleCallback;
      if (typeof cic === 'function' && timer) cic(timer); else if (timer) window.clearTimeout(timer);
    };
  }, [rows, firstBatch, batch]);

  const flush = () => setCount(rows.length);
  return { visible: rows.slice(0, count), pending: Math.max(0, rows.length - count), flush };
}
