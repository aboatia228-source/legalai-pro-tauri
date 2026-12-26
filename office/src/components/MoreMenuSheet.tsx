import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { TabId } from '../types';
import { canAccessModule, type RoleProfile } from '../auth/roles';
import { announceSheetOpen, onOtherSheetOpen } from '../lib/sheetBus';
import { NAV_ITEMS } from '../config/navigation';
import { isJudicialAiAvailable } from '../lib/judicialAiAvailability';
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
  approvals: 'القضايا',
  'calendar-sessions': 'الجلسات',
  'execution-notices': 'الجلسات',
  finance: 'المالية',
  'field-expenses': 'المالية',
  borrowing: 'المالية',
  notes: 'المكتب',
  'ai-assistant': 'المكتب',
  'gov-browser': 'المكتب',
  encyclopedia: 'المكتب',
  settings: 'إعدادات',
  'users-sync': 'إعدادات',
  'users-permissions': 'إعدادات',
  'mesh-sync': 'إعدادات',
  backup: 'إعدادات',
};

interface Props {
  open: boolean;
  onClose: () => void;
  onSelectTab: (tab: TabId) => void;
  profile?: RoleProfile | null;
  reviewCasesCount?: number;
  pendingApprovalsCount?: number;
  hidePcOnly?: boolean;
}

export const MoreMenuSheet: React.FC<Props> = ({
  open,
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
    // شاشات النسخ الاحتياطي مكانها المكتب مش التليفون.
    if (isNativeShell() && item.id === 'backup') return false;
    // الذكاء القضائي على نسخة الكمبيوتر بس (الوثيقة الهندسية، بند ٦).
    if (item.id === 'ai-assistant' && !isJudicialAiAvailable()) return false;
    return true;
  });

  const groups = GROUP_ORDER.map((title) => ({
    title,
    items: rest.filter((item) => (CATEGORY[item.id] || 'المكتب') === title),
  })).filter((group) => group.items.length > 0);

  const badgeFor = (id: TabId) => (id === 'review-cases' ? reviewCasesCount : id === 'approvals' ? pendingApprovalsCount : 0);

  return (
    <div className="more-groups" dir="rtl" role="dialog" aria-modal="true" aria-label="المزيد من الشاشات">
      <div className="more-groups__backdrop" onClick={onClose} />
      <div className="more-groups__panel">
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
