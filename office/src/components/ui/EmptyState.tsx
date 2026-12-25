import React from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * حالة فاضية مصممة: أيقونة + سطر شرح + زر الإجراء — بدل بلانك أبيض.
 * القاعدة (UI UX Pro Max / UX: Empty states): الشاشة الفاضية لازم تقول
 * إيه اللي ناقص وإيه الخطوة الجاية، مش تسيب المستخدم يخمّن.
 */
interface Props {
  icon: LucideIcon;
  title: string;
  hint?: string;
  actionLabel?: string;
  onAction?: () => void;
  compact?: boolean;
}

export const EmptyState: React.FC<Props> = ({ icon: Icon, title, hint, actionLabel, onAction, compact = false }) => (
  <div className={`empty-state${compact ? ' is-compact' : ''}`} dir="rtl">
    <span className="empty-state__icon">
      <Icon />
    </span>
    <p className="empty-state__title">{title}</p>
    {hint && <p className="empty-state__hint">{hint}</p>}
    {actionLabel && onAction && (
      <button type="button" onClick={onAction} className="empty-state__action">
        {actionLabel}
      </button>
    )}
  </div>
);

export default EmptyState;
