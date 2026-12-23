import React from 'react';
import { Check, ChevronsLeft } from 'lucide-react';

/**
 * اسحب للتأكيد — للقرارات اللي مينفعش تتغلط فيها (اعتماد/رفض تعديل).
 * مبني من الصفر. في RTL السحب بيتعمل من اليمين للشمال (اتجاه القراءة)،
 * والحساب بالبكسل الفيزيائي فما بيفرقش مع اتجاه الصفحة.
 * الكيبورد: Tab على المقبض + Enter/Space = تأكيد (Accessibility / Focus).
 */
interface Props {
  label: string;
  onConfirm: () => void;
  disabled?: boolean;
  /** نص بعد اكتمال السحب */
  doneLabel?: string;
  ariaLabel?: string;
  className?: string;
}

export const SwipeToConfirm: React.FC<Props> = ({
  label,
  onConfirm,
  disabled = false,
  doneLabel = 'تم',
  ariaLabel,
  className = '',
}) => {
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const [offset, setOffset] = React.useState(0);
  const [done, setDone] = React.useState(false);
  const startX = React.useRef(0);
  const limit = React.useRef(160);
  const dragging = React.useRef(false);

  // مسافة السحب محدودة (٢٦٠px كحد أقصى) عشان السحب ما يبقاش بعرض الشاشة كلها
  // على الديسكتوب، وما يبقاش قصير أوي على التليفون.
  const maxOffset = () => Math.min(260, Math.max(56, (trackRef.current?.clientWidth || 220) - 48));

  const reset = React.useCallback(() => {
    setOffset(0);
    setDone(false);
  }, []);

  const finish = () => {
    if (disabled) return;
    setDone(true);
    setOffset(limit.current);
    onConfirm();
    window.setTimeout(reset, 1200);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || done) return;
    dragging.current = true;
    startX.current = e.clientX;
    limit.current = maxOffset();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* المتصفح مش بيدعم الإمساك بالمؤشر */
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragging.current || disabled || done) return;
    const travelled = startX.current - e.clientX; // موجب لما تسحب لليسار (RTL)
    setOffset(Math.max(0, Math.min(limit.current, travelled)));
  };

  const onPointerUp = () => {
    if (!dragging.current) return;
    dragging.current = false;
    if (offset >= limit.current * 0.9) finish();
    else setOffset(0);
  };

  const progress = limit.current ? Math.min(1, offset / limit.current) : 0;

  return (
    <div
      ref={trackRef}
      className={`swipe-confirm${done ? ' is-done' : ''}${disabled ? ' is-disabled' : ''} ${className}`}
      dir="rtl"
      style={{ ['--swipe-progress' as string]: progress }}
    >
      <span className="swipe-confirm__label">{done ? doneLabel : label}</span>
      <span className="swipe-confirm__fill" style={{ width: offset + 44 }} aria-hidden="true" />
      <button
        type="button"
        className="swipe-confirm__handle"
        style={{ transform: `translateX(${-offset}px)` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            finish();
          }
        }}
        disabled={disabled}
        aria-label={ariaLabel || `اسحب لتأكيد: ${label}`}
        aria-valuetext={done ? doneLabel : label}
        title={ariaLabel || label}
      >
        {done ? <Check /> : <ChevronsLeft />}
      </button>
    </div>
  );
};

export default SwipeToConfirm;
