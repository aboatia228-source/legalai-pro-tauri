import { JUDICIAL_AI_TAB_ID } from 'virtual:legalai-judicial-ai';
import { BACKUP_TAB_ID } from 'virtual:legalai-backup';
import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { TabId } from '../types';
import { canAccessModule, type RoleProfile } from '../auth/roles';
import { announceSheetOpen, onOtherSheetOpen } from '../lib/sheetBus';
import { NAV_ITEMS } from '../config/navigation';
import { isNativeShell } from '../lib/hubEndpoint';
import { bottomBarIds } from './BottomBar';

/**
 * «المزيد»: باقي الشاشات مجمّعة في خمس مجموعات بدل 18 عنصر مفرودين.
 * كل شاشة في NAV_ITEMS ليها مجموعة هنا؛ أي شاشة مش في الشريط السفلي لازم
 * تظهر في مجموعة — مفيش شاشة بتضيع من التنقل.
 */
type GroupTitle = 'القضايا' | 'الجلسات' | 'المالية' | 'المكتب' | 'إعدادات';

const GROUP_ORDER: GroupTitle[] = ['القضايا', 'الجلسات', 'المالية', 'المكتب', 'إعدادات'];

const CATEGORY: Record<string, GroupTitle> = {
  dashboard: 'القضايا',
  clients: 'القضايا',
  cases: 'القضايا',
  'folder-tree': 'القضايا',
  'case-document-scanner': 'القضايا',
  'review-cases': 'القضايا',
  experts: 'القضايا',
  approvals: 'القضايا',
  'calendar-sessions': 'الجلسات',
  'execution-notices': 'الجلسات',
  finance: 'المالية',
  'field-expenses': 'المالية',
  borrowing: 'المالية',
  notes: 'المكتب',
  ...(JUDICIAL_AI_TAB_ID ? { [JUDICIAL_AI_TAB_ID]: 'المكتب' } : {}),
  'gov-browser': 'المكتب',
  encyclopedia: 'المكتب',
  settings: 'إعدادات',
  'users-sync': 'إعدادات',
  'users-permissions': 'إعدادات',
  'mesh-sync': 'إعدادات',
  ...(BACKUP_TAB_ID ? { [BACKUP_TAB_ID]: 'إعدادات' } : {}),
};

interface Props {
  open: boolean;
  /** موضع زر «المزيد» — القايمة بتتفتح ملزوقة فيه، مش في نص الشاشة. */
  anchor?: { left: number; top: number; width: number } | null;
  onClose: () => void;
  onSelectTab: (tab: TabId) => void;
  profile?: RoleProfile | null;
  reviewCasesCount?: number;
  pendingApprovalsCount?: number;
  hidePcOnly?: boolean;
}

export const MoreMenuSheet: React.FC<Props> = ({
  open,
  anchor = null,
  onClose,
  onSelectTab,
  profile = null,
  reviewCasesCount = 0,
  pendingApprovalsCount = 0,
}) => {
  useEffect(() => {
    if (!open) return;
    announceSheetOpen('more');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const unsubscribe = onOtherSheetOpen('more', onClose);
    return () => {
      window.removeEventListener('keydown', onKey);
      unsubscribe();
    };
  }, [open, onClose]);

  if (!open) return null;

  const inBar = new Set(bottomBarIds(profile));
  const rest = NAV_ITEMS.filter((item) => {
    if (inBar.has(item.id)) return false;
    if (!canAccessModule(profile, item.id)) return false;
    return true;
  });

  const groups = GROUP_ORDER.map((title) => ({
    title,
    items: rest.filter((item) => (CATEGORY[item.id] || 'المكتب') === title),
  })).filter((group) => group.items.length > 0);

  const badgeFor = (id: TabId) => (id === 'review-cases' ? reviewCasesCount : id === 'approvals' ? pendingApprovalsCount : 0);

  // الفتحة بتطلع من ناحية الزرار: حرفها الشمال على حرف الزر الشمال، وفوقه بشوية.
  // العرض بيتحدد بالشاشة، والارتفاع بيسيب الشريط السفلي ظاهر.
  const panelStyle = (() => {
    if (!anchor || typeof window === 'undefined') return undefined;
    const width = Math.min(430, window.innerWidth - 16);
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
    const bottom = Math.max(8, window.innerHeight - anchor.top + 10);
    const maxHeight = Math.max(180, anchor.top - 16);
    return { position: 'fixed' as const, left: `${left}px`, bottom: `${bottom}px`, width: `${width}px`, maxHeight: `${maxHeight}px`, borderRadius: '18px' };
  })();

  return (
    <div className={`more-groups${panelStyle ? ' is-anchored' : ''}`} dir="rtl" role="dialog" aria-modal="true" aria-label="المزيد من الشاشات">
      <div className="more-groups__backdrop" onClick={onClose} />
      <div className="more-groups__panel" style={panelStyle}>
        <div className="more-groups__head">
          <span>كل الشاشات</span>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="more-groups__close">
            <X />
          </button>
        </div>
        <div className="more-groups__body">
          {groups.map((group) => (
            <section key={group.title} className="more-groups__section">
              <h3>{group.title}</h3>
              <div className="more-groups__grid">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const badge = badgeFor(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectTab(item.id);
                        onClose();
                      }}
                      className="more-groups__item"
                    >
                      <Icon />
                      <span>{item.shortLabel}</span>
                      {badge > 0 && <span className="more-groups__badge">{badge}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};

export default MoreMenuSheet;
