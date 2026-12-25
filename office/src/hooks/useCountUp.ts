import React from 'react';

/**
 * عدّاد متحرك: الرقم بيوصل لقيمته في ~0.6 ثانية بدل ما ينط.
 * مبني من الصفر (مش منسوخ من مكتبة): requestAnimationFrame + easing،
 * وبيحترم prefers-reduced-motion — اللي مفعّل عنده تقليل الحركة بيشوف الرقم فورًا.
 */
export function useCountUp(target: number, duration = 650): number {
  const safe = Number.isFinite(target) ? target : 0;
  const [value, setValue] = React.useState<number>(safe);
  const fromRef = React.useRef<number>(safe);

  React.useEffect(() => {
    let reduce = false;
    try {
      reduce = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
      reduce = false;
    }
    const from = fromRef.current;
    if (reduce || from === safe) {
      fromRef.current = safe;
      setValue(safe);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(Math.round(from + (safe - from) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = safe;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [safe, duration]);

  return value;
}
