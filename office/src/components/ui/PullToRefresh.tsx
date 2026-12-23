import React from 'react';
import { RefreshCw } from 'lucide-react';

/**
 * اسحب لأسفل للتحديث — على منطقة المحتوى نفسها (شاشة المزامنة/البيانات).
 * مبني من الصفر بـpointer/touch events، وما بيشتغلش إلا لما تكون الصفحة في أولها،
 * فما بيعطّلش السكرول العادي.
 */
interface Props {
  targetId?: string;
  onRefresh: () => void | Promise<void>;
  label?: string;
}

const TRIGGER = 64;
const MAX = 92;

export const PullToRefresh: React.FC<Props> = ({ targetId = 'app-main', onRefresh, label = 'اسحب للتحديث' }) => {
  const [pull, setPull] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const startY = React.useRef(0);
  const active = React.useRef(false);
  const pullRef = React.useRef(0);

  React.useEffect(() => {
    const el = document.getElementById(targetId);
    if (!el) return;

    const onStart = (e: TouchEvent) => {
      if (busy || el.scrollTop > 0 || e.touches.length !== 1) return;
      startY.current = e.touches[0].clientY;
      active.current = true;
    };
    const onMove = (e: TouchEvent) => {
      if (!active.current) return;
      const dy = e.touches[0].clientY - startY.current;
      if (dy <= 0) {
        pullRef.current = 0;
        setPull(0);
        return;
      }
      const damped = Math.min(MAX, dy * 0.5);
      pullRef.current = damped;
      setPull(damped);
      if (damped > 8 && e.cancelable) e.preventDefault();
    };
    const onEnd = () => {
      if (!active.current) return;
      active.current = false;
      const reached = pullRef.current >= TRIGGER * 0.8;
      pullRef.current = 0;
      setPull(0);
      if (!reached) return;
      setBusy(true);
      Promise.resolve(onRefresh())
        .catch(() => undefined)
        .finally(() => window.setTimeout(() => setBusy(false), 400));
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [targetId, onRefresh, busy]);

  const visible = busy || pull > 0;
  const ready = pull >= TRIGGER * 0.8;

  return (
    <div
      className={`pull-refresh${visible ? ' is-visible' : ''}${ready ? ' is-ready' : ''}`}
      style={{ height: busy ? 36 : pull, opacity: visible ? 1 : 0 }}
      aria-live="polite"
      dir="rtl"
    >
      <RefreshCw className={busy ? 'is-spinning' : ''} />
      <span>{busy ? 'بحدّث من المكتب…' : ready ? 'سيب لتحديث' : label}</span>
    </div>
  );
};

export default PullToRefresh;
