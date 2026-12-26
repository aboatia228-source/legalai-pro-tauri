import { ROLE_LABELS } from '../auth/roles';
import { isDemoMode } from '../demo/demoMode';
import { UI } from '../lib/uiText';
import { AndroidNoticeDrawer } from './AndroidNoticeDrawer';
import type { OfficeNoticesUI } from '../lib/officeNotices';
import React, { useState, useRef, useEffect } from 'react';
import { Search, Zap, ChevronDown, UserPlus, FolderPlus, CalendarPlus, Stamp, HandHelping, MessageSquare, Sun, Moon, StickyNote, Coins, Bell, BellRing, Clock, PlayCircle, Cloud, RefreshCw, Smartphone, BrainCircuit, ClipboardCheck, Menu } from 'lucide-react';
import { Client, CaseItem, Session, ExecutionItem, LawyerProfile, ThemeMode, PendingApprovalItem, DocumentItem } from '../types';
import { ApproachingSessionInfo } from './PushNotificationSystem';
import { SyncStatusMenu } from './SyncStatusMenu';
import { announceSheetOpen, onOtherSheetOpen } from '../lib/sheetBus';
import { canAccessModule, type RoleProfile } from '../auth/roles';
import { doesCaseBelongToClient, getCaseClientsList, getCaseOpponentsList } from '../lib/folderUtils';
import { isOfficeHostEdition } from '../lib/hubEndpoint';

const ENTITY_LABELS: Record<string, string> = {
  client: 'موكل',
  case: 'قضية',
  session: 'جلسة',
  document: 'مستند',
  archive: 'أرشيف',
  execution: UI.t05,
  borrow: 'إعارة مستند',
  note: 'ملاحظة',
  audio_note: 'تسجيل صوتي',
};

interface Props {
  clients: Client[];
  cases: CaseItem[];
  documents?: DocumentItem[];
  sessions: Session[];
  executions: ExecutionItem[];
  profile: LawyerProfile;
  /** الحساب اللي داخل فعلاً على الجهاز (من المكتب) — بيظهر على التليفون. */
  signedIn?: { displayName?: string; role?: string } | null;
  themeMode: ThemeMode;
  onToggleTheme: () => void;
  onOpenClientModal: () => void;
  onOpenCaseModal: () => void;
  onOpenSessionModal: () => void;
  onOpenExecutionModal: () => void;
  onOpenBorrowModal: () => void;
  onOpenNoteModal?: () => void;
  onOpenClientDossier: (client: Client) => void;
  onSendWhatsAppSummary: () => void;
  onOpenTransactionModal?: () => void;
  approachingSessions?: ApproachingSessionInfo[];
  onSimulatePushNotification?: () => void;
  onNavigateToSession?: (date: string, sessionId?: string) => void;
  isSidebarCollapsed?: boolean;
  onToggleSidebarCollapse?: () => void;
  syncStatus?: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
  pushPending?: boolean;
  pushPendingMessage?: string;
  lastSyncTime?: string | null;
  lastSuccessfulUploadAt?: string | null;
  onTriggerSync?: () => void;
  onOpenPhoneFiles?: () => void;
  onOpenAIAssistant?: () => void;
  roleProfile?: RoleProfile | null;
  pendingApprovals?: PendingApprovalItem[];
  /** حالة الاتصال محسوبة في App — مصدر واحد للحبّة والزرار. */
  connState?: { tone: 'ok' | 'bad'; label: string; title: string; detail: string; lastUpload: string };
  onRetrySync?: () => void;
  onOpenDesignerSignature?: () => void;
  /** زر القائمة (drawer) في الهيدر — بيفتح نفس لوحة «المزيد». */
  onOpenMenu?: () => void;
  androidNotices?: OfficeNoticesUI;
  onNavigateToApprovals?: () => void;
}

export const TopNavbar: React.FC<Props> = ({
  clients,
  cases,
  documents = [],
  sessions,
  themeMode,
  onToggleTheme,
  onOpenClientModal,
  onOpenCaseModal,
  onOpenSessionModal,
  onOpenExecutionModal,
  onOpenBorrowModal,
  onOpenNoteModal,
  onOpenTransactionModal,
  onOpenClientDossier,
  onSendWhatsAppSummary,
  approachingSessions = [],
  onSimulatePushNotification,
  onNavigateToSession,
  syncStatus = 'synced',
  pushPending = false,
  pushPendingMessage = '',
  lastSyncTime,
  lastSuccessfulUploadAt,
  onTriggerSync,
  onOpenPhoneFiles,
  onOpenAIAssistant,
  roleProfile = null,
  pendingApprovals = [],
  onNavigateToApprovals,
  androidNotices,
  signedIn,
  connState,
  onRetrySync,
  onOpenDesignerSignature,
  onOpenMenu,
}) => {
  // الديمو بس: طابور الاعتماد الحقيقي فاضي (مفيش سيرفر) وشاشة الاعتماد بتقرا من
  // fixture، فبنضيف عدده للعدّاد هنا. الإنتاج مايشوفهوش: الشرط بيتحوّل false وقت
  // البناء، والملف نفسه مايدخلش الحزمة.
  const DEMO_BUILD = String((import.meta as any).env?.VITE_DEMO_MODE || '') === '1';
  const [demoPendingCount, setDemoPendingCount] = useState(0);
  useEffect(() => {
    if (!DEMO_BUILD || !isDemoMode()) return;
    let alive = true;
    void import('../demo/approvalFixture').then((mod) => {
      if (alive) setDemoPendingCount((mod.DEMO_REVIEWS as unknown[]).length);
    });
    return () => { alive = false; };
  }, []);

  // سحب زر المزامنة لأسفل = تحديث فوري (pull to refresh)، في النسختين.
  const [pullStartY, setPullStartY] = React.useState<number | null>(null);
  const [pullOffset, setPullOffset] = React.useState(0);
  // لوحة حالة الاتصال: السب + آخر رفع ناجح + إعادة المحاولة — كلها جوّه الزرار.
  const [isConnOpen, setIsConnOpen] = React.useState(false);
  const connRef = React.useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!isConnOpen) return;
    const onDown = (e: MouseEvent) => {
      if (connRef.current && !connRef.current.contains(e.target as Node)) setIsConnOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [isConnOpen]);
  const beginPull = (y: number) => {
    setPullStartY(y);
    setPullOffset(0);
  };
  const movePull = (y: number) => {
    if (pullStartY == null) return;
    const dy = Math.max(0, Math.min(60, y - pullStartY));
    setPullOffset(dy);
  };
  const endPull = () => {
    const fired = pullOffset >= 40;
    setPullStartY(null);
    setPullOffset(0);
    if (fired) onTriggerSync?.();
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [isQuickOpen, setIsQuickOpen] = useState(false);
  const [isNotificationOpen, setIsNotificationOpen] = useState(false);

  // شيت واحد بس: أي شيت تاني يتفتح يقفل شيتات الشريط العلوي.
  useEffect(() => onOtherSheetOpen(['notifications', 'quick'], () => {
    setIsQuickOpen(false);
    setIsNotificationOpen(false);
  }), []);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const notificationDropdownRef = useRef<HTMLDivElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsQuickOpen(false);
      }
      if (notificationDropdownRef.current && !notificationDropdownRef.current.contains(e.target as Node)) {
        setIsNotificationOpen(false);
      }
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setShowSearchResults(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const trimmed = searchQuery.trim().toLowerCase();
  const matchedClients = trimmed
    ? clients.filter(
        (c) =>
          c.name.toLowerCase().includes(trimmed) ||
          c.phone.includes(trimmed) ||
          c.national.includes(trimmed) ||
          c.poa.toLowerCase().includes(trimmed)
      )
    : [];

  const matchedCases = trimmed
    ? cases.filter(
        (cs) =>
          (cs.no || '').toLowerCase().includes(trimmed) ||
          (cs.client || '').toLowerCase().includes(trimmed) ||
          (cs.clientRole || '').toLowerCase().includes(trimmed) ||
          (cs.opp || '').toLowerCase().includes(trimmed) ||
          (cs.opponentRole || '').toLowerCase().includes(trimmed) ||
          (cs.sub || '').toLowerCase().includes(trimmed) ||
          getCaseClientsList(cs).some((p) => p.name.toLowerCase().includes(trimmed) || (p.role || '').toLowerCase().includes(trimmed)) ||
          getCaseOpponentsList(cs).some((p) => p.name.toLowerCase().includes(trimmed) || (p.role || '').toLowerCase().includes(trimmed))
      )
    : [];
  const matchedDocuments = trimmed
    ? documents.filter((doc) => !doc.isDeleted && [doc.title, doc.file_type, doc.document_category, doc.case_no, doc.client_name, String(doc.extracted_text || '').slice(0, 2000)]
        .some((value) => String(value || '').toLowerCase().includes(trimmed)))
    : [];

  return (
    <header className="app-topbar liquid-glass border-b border-slate-200/70 dark:border-white/10 px-3 sm:px-4 flex items-center justify-between gap-3 sm:gap-4 select-none z-30 fast-gpu">
      {/* Search Input Box */}
      <div className="topbar-search relative flex-1 max-w-md hidden md:block" ref={searchContainerRef}>
        <Search className="w-4 h-4 text-amber-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setShowSearchResults(true);
          }}
          onFocus={() => setShowSearchResults(true)}
          placeholder="بحث سريع: اسم الموكل، الهاتف، التوكيل، أو رقم القضية..."
          className="w-full liquid-glass-input rounded-full pr-9 pl-4 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 dark:text-slate-400 focus:outline-none transition-all"
        />

        {/* Floating Fast Search Results with Clean Surface */}
        {showSearchResults && trimmed && (
          <div className="absolute top-full right-0 left-0 mt-2 dropdown-surface-clean rounded-2xl shadow-2xl overflow-hidden z-50 max-h-80 overflow-y-auto fast-gpu">
            {matchedClients.length === 0 && matchedCases.length === 0 && matchedDocuments.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                لا توجد نتائج مطابقة لـ "{trimmed}"
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-white/10 text-xs">
                {matchedClients.slice(0, 4).map((c) => (
                  <div
                    key={c.id}
                    onClick={() => {
                      onOpenClientDossier(c);
                      setShowSearchResults(false);
                    }}
                    className="p-3 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer flex items-center justify-between transition-colors"
                  >
                    <div>
                      <span className="font-bold text-amber-600 dark:text-amber-400 block">{c.name}</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-300">
                        هاتف: {c.phone} | توكيل: {c.poa || 'غير مدخل'}
                      </span>
                    </div>
                    <span className="px-2 py-1 bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-400/30 rounded-lg text-[10px] font-semibold">
                      ملف الموكل
                    </span>
                  </div>
                ))}
                {matchedCases.slice(0, 4).map((cs) => {
                  const primaryClient = getCaseClientsList(cs)[0]?.name || cs.client;
                  const linkedClient = clients.find((c) => doesCaseBelongToClient(cs, c.name)) || {
                    id: 'temp-' + cs.id,
                    name: primaryClient,
                    phone: '',
                    national: '',
                    poa: '',
                    address: '',
                  };
                  return (
                    <div
                      key={cs.id}
                      onClick={() => {
                        onOpenClientDossier(linkedClient);
                        setShowSearchResults(false);
                      }}
                      className="p-3 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer flex items-center justify-between transition-colors"
                    >
                      <div>
                        <span className="font-bold text-sky-600 dark:text-sky-400 block">دعوى: {cs.no}</span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-300">
                          الموكل: {cs.client} | الخصم: {cs.opp}
                        </span>
                      </div>
                      <span className="px-2 py-1 bg-sky-500/15 text-sky-600 dark:text-sky-300 border border-sky-400/30 rounded-lg text-[10px] font-semibold">
                        عرض الملف
                      </span>
                    </div>
                  );
                })}
                {matchedDocuments.slice(0, 5).map((doc) => {
                  const linkedCase = cases.find((cs) => cs.id === doc.case_id || (doc.case_no && cs.no === doc.case_no));
                  const linkedClient = clients.find((client) => client.id === doc.client_id || (doc.client_name && client.name === doc.client_name)) ||
                    (linkedCase ? clients.find((client) => doesCaseBelongToClient(linkedCase, client.name)) : undefined);
                  return (
                    <div key={`doc-${doc.id}`} onClick={() => {
                      if (linkedClient) onOpenClientDossier(linkedClient);
                      setShowSearchResults(false);
                    }} className={`p-3 flex items-center justify-between gap-3 transition-colors ${linkedClient ? 'cursor-pointer hover:bg-slate-100 dark:hover:bg-white/[0.08]' : ''}`}>
                      <div className="min-w-0">
                        <span className="block truncate font-bold text-violet-600 dark:text-violet-300">مستند: {doc.title || doc.file_type || 'مستند'}</span>
                        <span className="block truncate text-[11px] text-slate-500 dark:text-slate-300">{doc.client_name || 'موكل غير محدد'}{doc.case_no ? ` • قضية ${doc.case_no}` : ''}</span>
                      </div>
                      <span className="shrink-0 rounded-lg border border-violet-400/30 bg-violet-500/10 px-2 py-1 text-[10px] font-semibold text-violet-600 dark:text-violet-300">{linkedClient ? 'فتح ملف الموكل' : doc.document_scope === 'client' ? 'مستند موكل' : 'مستند قضية'}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Action Buttons */}
      <div className="flex items-center gap-2">
        {/* Local office and device sync */}
        <button
          onClick={onTriggerSync}
          onTouchStart={(e) => beginPull(e.touches[0].clientY)}
          onTouchMove={(e) => movePull(e.touches[0].clientY)}
          onTouchEnd={endPull}
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse') beginPull(e.clientY);
          }}
          onPointerMove={(e) => {
            if (e.pointerType === 'mouse' && pullStartY != null) movePull(e.clientY);
          }}
          onPointerUp={() => {
            if (pullStartY != null) endPull();
          }}
          style={{ transform: pullOffset ? `translateY(${Math.min(14, pullOffset / 3)}px)` : undefined }}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
            syncStatus === 'syncing'
              ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
              : syncStatus === 'offline'
              ? 'bg-rose-500/20 border-rose-400/40 text-rose-300'
              : syncStatus === 'error'
              ? 'bg-rose-500/20 border-rose-400/40 text-rose-300'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/20'
          }`}
          title={
            syncStatus === 'syncing'
              ? 'جارِ تحديث مزامنة المكتب والأجهزة...'
              : syncStatus === 'error'
              ? `تعذر إكمال المزامنة${lastSyncTime ? `؛ آخر نجاح ${lastSyncTime}` : ''} - انقر لإعادة المحاولة`
              : `مزامنة المكتب والأجهزة المحلية ${lastSyncTime ? `(آخر تحديث: ${lastSyncTime})` : ''} - انقر للتحديث الفوري`
          }
        >
          {syncStatus === 'syncing' ? (
            <RefreshCw className="w-3.5 h-3.5 text-sky-400 animate-spin" />
          ) : (
            <Cloud className={`w-3.5 h-3.5 ${syncStatus === 'error' || syncStatus === 'offline' ? 'text-rose-400' : 'text-emerald-400'}`} />
          )}
          {pullOffset > 8 && (
            <span className="text-[10px] font-bold text-amber-300" dir="rtl">
              {pullOffset >= 40 ? 'اترك للتحديث' : 'اسحب للتحديث'}
            </span>
          )}
          {/* لمبة الحالة جوّه زرار المزامنة نفسه: الحالة تتقري من الزرار،
              مش من شريحة لوحدها في البار. النص واحد من تلات حالات بالظبط:
              «متصل» · «المكتب شغال» (شبكة المكتب واقفة) · «فيه مشكلة». */}
          {connState && (
            <span
              data-office-store-state={
                connState.tone !== 'ok' ? 'problem' : connState.label === 'متصل' ? 'active' : 'office-only'
              }
              className="flex items-center gap-1 shrink-0"
              title={connState.title}
            >
              {/* اللمبة نقطة زخرفية: مش نص، فمش داخلة في قياس التباين. */}
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  connState.tone !== 'ok' ? 'bg-rose-400' : connState.label === 'متصل' ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {/* النص بلون مقروء على خلفية الزرار في الوضعين — القياس بياخده بالظبط. */}
              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                {connState.label}
              </span>
            </span>
          )}
          <span className="sr-only">مزامنة المكتب</span>
        </button>

        {/* Advanced Judicial AI Quick Access Button */}
        {onOpenAIAssistant && (
          <button
            onClick={onOpenAIAssistant}
            className="topbar-ai hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border bg-gradient-to-r from-amber-500/15 to-amber-600/15 border-amber-500/35 text-amber-300 hover:text-white hover:bg-amber-500/25 transition cursor-pointer shadow-sm"
            title="فتح نظام الذكاء الاصطناعي القضائي المتطور لصياغة العرائض والدعاوى"
          >
            <BrainCircuit className="w-3.5 h-3.5 text-amber-400" />
            <span className="text-[11px] font-bold">الذكاء القضائي</span>
          </button>
        )}

        {/* حالة الاتصال والمزامنة (بديل قائمة «إجراءاتي») */}
        <SyncStatusMenu
          syncStatus={syncStatus}
          pushPending={pushPending}
          pushPendingMessage={pushPendingMessage}
          lastSyncTime={lastSyncTime}
          lastSuccessfulUploadAt={lastSuccessfulUploadAt}
          onTriggerSync={onTriggerSync}
          onOpenPhoneFiles={onOpenPhoneFiles}
          pendingApprovalsCount={pendingApprovals.length}
          counts={{
            clients: clients.length,
            cases: cases.length,
            sessions: sessions.length,
            documents: documents.length,
          }}
        />

        {/* Push Notification System Bell & Drawer */}
        <div className="relative" ref={notificationDropdownRef}>
          {(() => {
            const totalNotifications = androidNotices ? androidNotices.feed.items.length : approachingSessions.length + pendingApprovals.length + demoPendingCount;
            return (
              <>
              <button
                onClick={() => { const next = !isNotificationOpen; setIsNotificationOpen(next); setIsQuickOpen(false); if (next) { announceSheetOpen('notifications'); void androidNotices?.sync(true); } }}
                aria-pressed={isNotificationOpen}
                className={`relative p-2 liquid-glass-btn rounded-xl text-xs transition-all cursor-pointer ${
                  totalNotifications > 0
                    ? 'bg-amber-500/20 text-amber-300 border-amber-400/50 shadow-[0_0_12px_var(--accent-glow)]'
                    : 'bg-white/[0.06] hover:bg-white/[0.12] text-slate-500 dark:text-slate-300 hover:text-amber-400 border-slate-200/70 dark:border-white/10'
                }`}
                title="الإشعارات التلقائية (بيانات بانتظار الاعتماد وجلسات الـ 24 ساعة القادمة)"
              >
                {totalNotifications > 0 ? (
                  <BellRing className="w-4 h-4 text-amber-400" />
                ) : (
                  <Bell className="w-4 h-4" />
                )}

              </button>
              {/* العدّاد بره زرار الجرس: الزرار عليه liquid-glass-btn وده بيقص
                  أي حاجة خارجة بره حدوده، فالرقم كان بيتقطع نص دايرة. */}
              {totalNotifications > 0 && (
                <span
                  className="app-count-badge app-count-badge--bell"
                  aria-label={`${totalNotifications} إشعار`}
                  title={`${totalNotifications} إشعار`}
                >
                  {totalNotifications > 99 ? '+99' : totalNotifications}
                </span>
              )}
              </>
            );
          })()}

          {isNotificationOpen && (
            <div
              className="notification-panel notice-sheet absolute left-auto right-0 top-full mt-2 w-[22rem] max-w-[calc(100vw-1.5rem)] max-h-[70vh] overflow-hidden flex flex-col rounded-2xl border border-slate-200 dark:border-white/12 shadow-[0_24px_60px_-12px_rgba(15,23,42,0.45)] z-[70] text-slate-800 dark:text-slate-100 animate-fade-in text-right max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.75rem] max-sm:w-auto max-sm:max-w-none max-sm:max-h-[72vh] max-sm:z-[90]"
              dir="rtl"
            >
              {androidNotices ? <AndroidNoticeDrawer notices={androidNotices} close={() => setIsNotificationOpen(false)} /> : <>
              {/* Dropdown Header */}
              <div className="flex items-start justify-between gap-2 px-3.5 py-3 border-b border-slate-200 dark:border-white/10 shrink-0">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-amber-500/20 text-amber-500 border border-amber-500/30">
                    <BellRing className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-slate-900 dark:text-slate-100">
                      مركز الإشعارات والاعتمادات
                    </h4>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      مزامنة دورية وفحص تلقائي للجلسات والاعتمادات
                    </p>
                  </div>
                </div>

                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 whitespace-nowrap shrink-0">
                  فحص تلقائي نشط
                </span>
              </div>

              {/* Pending Approvals Section */}
              {pendingApprovals.length > 0 && (
                <div className="mx-3.5 mt-3 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2 shrink-0">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-black text-emerald-700 dark:text-emerald-200">
                      <ClipboardCheck className="w-4 h-4" />
                      <span>بيانات تحتاج إلى اعتماد ({pendingApprovals.length})</span>
                    </div>
                    {onNavigateToApprovals && (
                      <button
                        onClick={() => {
                          setIsNotificationOpen(false);
                          onNavigateToApprovals();
                        }}
                        className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-white cursor-pointer transition"
                      >
                        مراجعة الكل ←
                      </button>
                    )}
                  </div>
                  <div className="max-h-40 overflow-y-auto overscroll-contain space-y-1.5">
                    {pendingApprovals.slice(0, 5).map((item) => (
                      <div
                        key={item.id}
                        onClick={() => {
                          setIsNotificationOpen(false);
                          onNavigateToApprovals?.();
                        }}
                        className="p-2 rounded-lg bg-white/75 dark:bg-white/[0.05] hover:bg-emerald-50 dark:hover:bg-emerald-500/15 border border-slate-200 dark:border-white/10 transition cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-slate-900 dark:text-slate-100 break-words leading-relaxed">
                            {item.summary}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold shrink-0">
                            {ENTITY_LABELS[item.entityType] || item.entityType}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 flex items-center justify-between">
                          <span>المرسل: {item.lawyerName || 'أحد المحامين'}</span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">اعتماد ←</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Instant Simulation Action Button */}
              {onSimulatePushNotification && (
                <button
                  onClick={() => {
                    setIsNotificationOpen(false);
                    onSimulatePushNotification();
                  }}
                  className="mx-3.5 mt-3 w-[calc(100%-1.75rem)] flex items-center justify-center gap-2 py-2 px-3 bg-gradient-to-r from-amber-500/20 via-amber-500/30 to-amber-600/20 hover:from-amber-500/30 hover:to-amber-600/30 text-amber-700 dark:text-amber-300 font-bold rounded-xl text-xs border border-amber-500/40 transition cursor-pointer shadow-sm"
                >
                  <PlayCircle className="w-4 h-4 text-amber-500" />
                  <span>⚡ محاكاة إشعار فوري (جلسة خلال 24 ساعة)</span>
                </button>
              )}

              {/* Sessions List or Empty State */}
              <div className="overflow-y-auto overscroll-contain px-3.5 py-3 space-y-2 min-h-0">
                {approachingSessions.length > 0 ? (
                  approachingSessions.map((info) => (
                    <div
                      key={info.session.id}
                      onClick={() => {
                        setIsNotificationOpen(false);
                        if (onNavigateToSession) {
                          onNavigateToSession(info.session.date, info.session.id);
                        }
                      }}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.04] hover:bg-amber-50 dark:hover:bg-amber-500/10 border border-slate-200 dark:border-white/10 hover:border-amber-400/40 transition cursor-pointer group"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-extrabold text-amber-700 dark:text-amber-200 font-mono">
                          {info.session.no}
                        </span>
                        <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/20">
                          {info.isToday ? 'اليوم' : 'غدا'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-700 dark:text-slate-200 break-words">
                        الموكل: {info.session.client || 'غير محدد'}
                      </div>
                      <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 flex items-center justify-between gap-2 flex-wrap">
                        <span>{info.session.court}</span>
                        <span className="text-amber-700 dark:text-amber-200 font-medium group-hover:underline">
                          عرض الجلسة ←
                        </span>
                      </div>
                    </div>
                  ))
                ) : pendingApprovals.length === 0 ? (
                  <div className="py-6 px-3 text-center rounded-xl bg-slate-50/50 dark:bg-white/[0.02] border border-slate-200/60 dark:border-white/5">
                    <Clock className="w-8 h-8 text-slate-400 dark:text-slate-600 mx-auto mb-1.5" />
                    <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                      لا توجد إشعارات أو جلسات خلال الـ 24 ساعة القادمة
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      النظام يحدّث المزامنة ويفحص التعديلات بانتظام في الخلفية من أي شاشة.
                    </p>
                  </div>
                ) : null}
              </div>
              </>}
            </div>
          )}
        </div>

        {/* WhatsApp Tomorrow Roll Button */}
        <button
          onClick={onSendWhatsAppSummary}
          className="flex items-center gap-1.5 px-3 py-1.5 liquid-glass-btn bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold cursor-pointer transition-all border-emerald-400/30 shadow-[0_0_12px_rgba(16,185,129,0.2)]"
          title="إرسال جدول ورول مواعيد الغد على الواتساب"
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span className="topbar-label hidden sm:inline">واتساب جدول الغد</span>
        </button>

        {/* حالة الاتصال: نص على قد الكلمة + زرار واحد فيه السب وإعادة المحاولة.
            على جهاز المكتب مفيش شريحة اتصال ولا لوحة «الاتصال بالمكتب»: الحالة
            كلها في اللمبة اللي جوّه زرار المزامنة — مفيش مسار اتصال أصلًا. */}
        {connState && !isOfficeHostEdition() && (
          <div className="relative flex items-center gap-1.5" ref={connRef}>
            <button
              type="button"
              onClick={() => setIsConnOpen((v) => !v)}
              className={`app-conn-pill ${connState.tone === 'ok' ? 'is-ok' : 'is-bad'}`}
              title={connState.title}
              aria-expanded={isConnOpen}
            >
              {connState.label}
            </button>
            <button
              type="button"
              onClick={() => setIsConnOpen((v) => !v)}
              className={`app-conn-btn${connState.tone === 'ok' ? '' : ' has-flag'}`}
              title="حالة الاتصال — التفاصيل وإعادة المحاولة"
              aria-label="حالة الاتصال"
              aria-expanded={isConnOpen}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8.2v5" />
                <circle cx="12" cy="16.6" r=".7" fill="currentColor" stroke="none" />
              </svg>
            </button>
            {isConnOpen && (
              <div className="app-conn-panel" dir="rtl">
                <div className="app-conn-panel__head">
                  <strong>الاتصال بالمكتب</strong>
                  <span className={`app-conn-pill ${connState.tone === 'ok' ? 'is-ok' : 'is-bad'}`}>{connState.label}</span>
                </div>
                <p className="app-conn-panel__detail">{connState.detail}</p>
                <p className="app-conn-panel__upload">{connState.lastUpload}</p>
                <div className="app-conn-panel__actions">
                  <button type="button" className="is-primary" onClick={() => { onRetrySync?.(); setIsConnOpen(false); }}>
                    ↻ حاول تاني
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(`${connState.title} — ${connState.detail} — ${connState.lastUpload}`);
                      setIsConnOpen(false);
                    }}
                  >
                    نسخ التفاصيل
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* سطر «تصميم: المحامي محمد عطية» اتشال من البار العلوي (طلب المستخدم
            24 ديسمبر 2026). التوقيع باقي في الشريط السفلي — قرار 18 ديسمبر
            «سيبهم زي ما هما» للنسخ اللي بتتوزع على مكاتب تانية. */}

        {/* زر القائمة (drawer) — نفس لوحة «المزيد» اللي في الشريط السفلي */}
        <button
          type="button"
          onClick={() => onOpenMenu?.()}
          className="p-2 app-icon-btn rounded-xl transition-all cursor-pointer"
          title="القائمة"
          aria-label="فتح القائمة"
        >
          <Menu className="w-4 h-4" />
        </button>

        {/* Theme Toggle Button */}
        <button
          onClick={onToggleTheme}
          className="p-2 app-icon-btn rounded-xl text-xs transition-all cursor-pointer"
          title={themeMode === 'dark' ? 'التحويل للوضع الفاتح' : 'التحويل للوضع الداكن'}
        >
          {themeMode === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-sky-400" />}
        </button>
      </div>
    </header>
  );
};
