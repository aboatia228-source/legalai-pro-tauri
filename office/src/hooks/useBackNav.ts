import { useEffect, useRef } from 'react';
import { registerBackLayer, setRootBackHandler, type BackResult } from '../lib/backNav';

/**
 * طبقة واحدة في تسلسل الرجوع: بتتسجّل وهي مفتوحة، وبتتشال أول ما تقفل.
 * الترتيب بين الطبقات من `order` في BACK_ORDER — الأعلى بيتقفل الأول.
 */
export function useBackLayer(active: boolean, order: number, onBack: () => void, label = ''): void {
  const handler = useRef(onBack);
  handler.current = onBack;
  useEffect(() => {
    if (!active) return;
    return registerBackLayer(order, () => handler.current(), label);
  }, [active, order, label]);
}

/**
 * المعالج الأخير لما مفيش طبقة مفتوحة: التبويب ← الرئيسية، وبعدها تنبيه الخروج.
 * بيرجع 'handled' أو 'exit' — و'exit' معناها إن الشل ينزّل التطبيق.
 */
export function useBackRoot(onBack: () => BackResult): void {
  const handler = useRef(onBack);
  handler.current = onBack;
  useEffect(() => setRootBackHandler(() => handler.current()), []);
}
