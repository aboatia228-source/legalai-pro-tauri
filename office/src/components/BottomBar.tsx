import React from 'react';
import { BrainCircuit, CalendarDays, Coins, Eye, FolderTree, Home, Landmark, Menu, Users, Wallet } from 'lucide-react';
import type { TabId } from '../types';
import { isJudicialAiAvailable } from '../lib/judicialAiAvailability';
import { canAccessModule, type RoleProfile } from '../auth/roles';
import { navById } from '../config/navigation';

/**
 * شريط التنقل السفلي — الشريط الوحيد للتنقل في البرنامج (كمبيوتر وتليفون).
 * قرار المستخدم: شريط سفلي، مش قائمة جانبية. خمسة أقسام أساسية + «المزيد»
 * اللي فيه باقي الشاشات مجمّعة (شوف MoreMenuSheet) — مفيش شاشة بتضيع.
 */
interface Props {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  tomorrowSessionCount?: number;
  pendingApprovalsCount?: number;
  profile?: RoleProfile | null;
  onOpenMore: () => void;
  isMoreOpen?: boolean;
}

interface BarItem {
  id: TabId;
  label: string;
  icon: React.ElementType;
}

const PRIMARY_IDS: TabId[] = ['dashboard', 'clients', 'cases', 'calendar-sessions', 'finance', 'review-cases', 'gov-browser', 'ai-assistant'];

/** أسماء قصيرة للشريط نفسه: «الموكلون» مش «الموكلون والملفات الشاملة». */
const BAR_LABELS: Partial<Record<TabId, string>> = {
  dashboard: 'الرئيسية',
  clients: 'الموكلون',
  'calendar-sessions': 'الرول',
  cases: 'القضايا',
  finance: 'المالية',
  'field-expenses': 'مصروفاتي',
  'review-cases': 'قيد الاطلاع',
  'gov-browser': 'المتصفح',
  'ai-assistant': 'الذكاء القضائي',
};

const ICONS: Partial<Record<TabId, React.ElementType>> = {
  dashboard: Home,
  clients: Users,
  'calendar-sessions': CalendarDays,
  cases: FolderTree,
  finance: Coins,
  'field-expenses': Wallet,
  'review-cases': Eye,
  'gov-browser': Landmark,
  'ai-assistant': BrainCircuit,
};

/** الأقسام اللي بتقعد في الشريط نفسه — مصدر واحد للشريط ولقائمة «المزيد». */
export function bottomBarIds(profile: RoleProfile | null): TabId[] {
  const wanted = PRIMARY_IDS.filter((id) => canAccessModule(profile, id) && (id !== 'ai-assistant' || isJudicialAiAvailable()));
  const withFallback = wanted.includes('finance') ? wanted : [...wanted, 'field-expenses' as TabId];
  // تمانية أقسام + «المزيد»: الشريط بيتضيّق بالـCSS مش بالقص.
  return withFallback.slice(0, 8);
}

export const BottomBar: React.FC<Props> = ({
  activeTab,
  onSelectTab,
  tomorrowSessionCount = 0,
  pendingApprovalsCount = 0,
  profile = null,
  onOpenMore,
  isMoreOpen = false,
}) => {
  const items: BarItem[] = bottomBarIds(profile).map((id) => {
    const entry = navById(id);
    return {
      id,
      label: BAR_LABELS[id] || (entry ? entry.shortLabel : id),
      icon: ICONS[id] || Menu,
    };
  });

  return (
    <nav className="app-bottombar" dir="rtl" aria-label="التنقل الرئيسي">
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeTab === item.id;
        const badge = item.id === 'calendar-sessions' ? tomorrowSessionCount : 0;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectTab(item.id)}
            aria-current={isActive ? 'page' : undefined}
            className={`app-bottombar__item${isActive ? ' is-active' : ''}`}
          >
            <span className="app-bottombar__icon">
              <Icon />
              {badge > 0 && <span className="app-count-badge" aria-label={`${badge} جلسة`}>{badge > 99 ? '+99' : badge}</span>}
            </span>
            <span className="app-bottombar__label">{item.label}</span>
          </button>
        );
      })}

      <button
        type="button"
        onClick={onOpenMore}
        aria-expanded={isMoreOpen}
        className={`app-bottombar__item${isMoreOpen ? ' is-active' : ''}`}
      >
        <span className="app-bottombar__icon">
          <Menu />
          {pendingApprovalsCount > 0 && <span className="app-count-badge" aria-label={`${pendingApprovalsCount} اعتماد`}>{pendingApprovalsCount > 99 ? '+99' : pendingApprovalsCount}</span>}
        </span>
        <span className="app-bottombar__label">المزيد</span>
      </button>
    </nav>
  );
};

export default BottomBar;
