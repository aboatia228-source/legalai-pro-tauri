import { UI } from '../lib/uiText';
import React, { useState, useEffect } from 'react';
import { formatNumber } from '../lib/format';
import { formatDateAr } from '../lib/dateFormat';
import { findCaseForSession } from '../lib/sessionUtils';
import { 
  Users, 
  CalendarClock, 
  FolderGit2, 
  Stamp, 
  HandHelping, 
  Scale, 
  BellRing, 
  ArrowUpLeft,
  Calendar,
  Coins,
  Printer,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { LawyerProfile, Session, ExecutionItem, Client, CaseItem } from '../types';
import { printLawyerProfilePdf, printSessionsRollPdf } from '../lib/printPdfUtils';
import { useCountUp } from '../hooks/useCountUp';
import { DEMO_DASH } from '../demo/dashboardFixture';
import { readOfficeCache, writeOfficeCache } from '../renderer/core/officeCache';
import { isDemoMode } from '../demo/demoMode';
import {
  getTodayDateStr,
  getTomorrowDateStr,
  isSessionEndedOrArchived,
} from '../lib/sessionUtils';

interface Props {
  profile: LawyerProfile;
  clients: Client[];
  cases: CaseItem[];
  sessions: Session[];
  executions: ExecutionItem[];
  borrowingsCount: number;
  welcomeUser: string;
  welcomeRole: string;
  financeIncome?: number;
  financeRemaining?: number;
  onNavigateTab: (tabId: any) => void;
  onOpenSessionModal: () => void;
  onOpenClientDossier: (client: Client) => void;
  onNotify?: (msg: string) => void;
  /** Shared permission matrix; cards the role cannot open are not rendered. */
  canAccess?: (module: string) => boolean;
  /** حالة الاتصال بالمكتب كما تظهر في الشريط العلوي. */
  connectionLabel?: string;
  /** آخر مزامنة ناجحة (نص جاهز من الشريط العلوي). */
  lastSyncLabel?: string;
  /** كتابة حالة الجلسة على سجل الجلسة نفسه (نفس حقل status المتزامن). */
  onSetSessionStatus?: (sessionId: string, status: string) => void;
}

export const DashboardTab: React.FC<Props> = ({
  profile,
  clients,
  cases,
  sessions,
  executions,
  borrowingsCount,
  welcomeUser,
  welcomeRole,
  financeIncome = 0,
  financeRemaining = 0,
  onNavigateTab,
  onOpenSessionModal,
  onOpenClientDossier,
  onNotify,
  canAccess = (_module: string) => true,
  connectionLabel = '',
  lastSyncLabel = '',
  onSetSessionStatus,
}) => {
  const [isAgendaFullscreen, setIsAgendaFullscreen] = useState(false);
  // مواعيد حرجة بإدخال يدوي — بتتخزن على الجهاز لحد ما يبقى ليها مكان في المكتب.
  const [manualCritical, setManualCritical] = React.useState<{ id: string; title: string; date: string; source: string }[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('legalai_critical_dates_v1') || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  });
  const [newCriticalOpen, setNewCriticalOpen] = React.useState(false);
  const [newCriticalTitle, setNewCriticalTitle] = React.useState('');
  const [newCriticalDate, setNewCriticalDate] = React.useState('');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isAgendaFullscreen) {
        setIsAgendaFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAgendaFullscreen]);

  const todayStr = getTodayDateStr();
  const tomorrowStr = getTomorrowDateStr();
  const tomorrowSessions = sessions.filter((s) => s.date === tomorrowStr);
  const tomorrowExecutions = executions.filter((e) => e.date === tomorrowStr);
  const totalTomorrow = tomorrowSessions.length + tomorrowExecutions.length;

  const upcomingSessions = sessions
    .filter((s) => !isSessionEndedOrArchived(s, todayStr))
    .sort((a, b) => {
      const dA = String(a.date || '');
      const dB = String(b.date || '');
      return dA.localeCompare(dB);
    });

  // تنبيه رول الغد: الضغط على «عرض رول الجلسات» بيخفيه فورًا، وبيرجع تاني بعد 5 ساعات
  // لو لسه فيه جلسات بكرة. وقت آخر إخفاء مخزّن محليًا فالدورة بتكمل بعد إعادة التشغيل،
  // واليوم الجديد بيبدأ من الأول.
  // علامة «مقروء» بتتخزن في نفس طبقة حفظ المكتب، ومربوطة بهوية التنبيه نفسه
  // (معرّف الجلسة/الإجراء) مش بترتيبه في القايمة — عشان لو السجل اتغيّر أو
  // القايمة اتحركت التنبيه ما يرجعش تاني. وبتفضل بعد إغلاق البرنامج وفتحه.
  const ROLL_READS_KEY = 'pro_roll_notice_reads_v1';
  const [readNoticeIds, setReadNoticeIds] = React.useState<string[]>(() => {
    try {
      const raw = readOfficeCache(ROLL_READS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch { return []; }
  });
  const [rollPopupOpen, setRollPopupOpen] = React.useState(false);
  const markNoticesRead = (ids: string[]) => {
    const next = Array.from(new Set([...readNoticeIds, ...ids]));
    setReadNoticeIds(next);
    try { writeOfficeCache(ROLL_READS_KEY, JSON.stringify(next)); } catch {}
  };
  const ROLL_ALERT_KEY = 'legalai_roll_alert_snoozed_at';
  const ROLL_ALERT_SNOOZE_MS = 5 * 60 * 60 * 1000;
  const [snoozedAt, setSnoozedAt] = React.useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem(ROLL_ALERT_KEY) || 0);
      return Number.isFinite(raw) ? raw : 0;
    } catch {
      return 0;
    }
  });
  // زر طباعة واحد لكل الشاشة، والقايمة بتفتح مخرجات الشاشة دي بس.
  const [printMenuOpen, setPrintMenuOpen] = React.useState(false);
  // الرول بيتطبع لمدى (يوم/أسبوع/شهر) والمدى بيتحسب وقت الطباعة نفسها.
  // الأسبوع من السبت للخميس زي باقي الشاشات، والجمعة مش جزء منه.
  const printRollRange = (range: 'day' | 'week' | 'month') => {
    const pad = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const base = new Date(`${todayStr}T00:00:00`);
    let start = todayStr;
    let end = todayStr;
    if (range === 'week') {
      const back = (base.getDay() + 1) % 7; // السبت = 0
      const s1 = new Date(base); s1.setDate(s1.getDate() - back);
      const e1 = new Date(s1); e1.setDate(s1.getDate() + 5); // الخميس
      start = pad(s1); end = pad(e1);
    } else if (range === 'month') {
      start = pad(new Date(base.getFullYear(), base.getMonth(), 1));
      end = pad(new Date(base.getFullYear(), base.getMonth() + 1, 0));
    }
    const inRange = (d?: string) => Boolean(d) && String(d) >= start && String(d) <= end;
    const label = range === 'day' ? `رول جلسات اليوم (${start})` : range === 'week' ? `رول الأسبوع (${start} ← ${end})` : `رول الشهر (${start} ← ${end})`;
    printSessionsRollPdf({
      title: label,
      targetDateLabel: range === 'day' ? start : `${start} ← ${end}`,
      sessions: sessions.filter((x) => inRange(x.date)),
      executions: executions.filter((x) => inRange((x as any).date)),
      cases,
      profile,
      fileName: `رول_${start}_${end}`,
      onNotify,
    });
  };

  const [nowTick, setNowTick] = React.useState<number>(() => Date.now());
  // عدّادات متحركة: الرقم بيوصل لقيمته في ~0.65 ثانية — حركة بتقول «الرقم ده اتحدّث».
  const kpiClients = useCountUp(clients.length);
  const kpiTomorrow = useCountUp(tomorrowSessions.length);
  const kpiCases = useCountUp(cases.length);
  const kpiExecutions = useCountUp(executions.length);
  const kpiBorrowings = useCountUp(borrowingsCount);
  const kpiIncome = useCountUp(Number(financeIncome || 0));
  React.useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const rollAlertSnoozed = snoozedAt > 0 && nowTick - snoozedAt < ROLL_ALERT_SNOOZE_MS;
  const dismissRollAlert = React.useCallback(() => {
    const at = Date.now();
    setSnoozedAt(at);
    setNowTick(at);
    try {
      localStorage.setItem(ROLL_ALERT_KEY, String(at));
    } catch {
      /* التخزين مش متاح: يختفي في الجلسة دي بس */
    }
  }, []);


  // ===== لوحة المعلومات (تصميم المرجع المعتمد، 23 ديسمبر) =====
  // مؤشرات علوية: القيمة + سطر فرق تحتها.
  const monthKey = todayStr.slice(0, 7);
  const newCasesThisMonth = cases.filter((c) => String(c.created_at || c.updated_at || '').startsWith(monthKey)).length;
  const newClientsThisMonth = clients.filter((c) => String(c.created_at || c.updated_at || '').startsWith(monthKey)).length;
  const todaySessions = sessions.filter((s) => s.date === todayStr && !s.isDeleted);
  const todayCourts = new Set(todaySessions.map((s) => s.court).filter(Boolean)).size;
  const todayAppeals = todaySessions.filter((s) => s.litigationDegree === 'استئناف' || /استئناف/.test(String(s.court || ''))).length;

  const kpis = [
    { key: 'cases', label: 'إجمالي القضايا', value: formatNumber(cases.filter((c) => !c.isDeleted && !c.isArchived).length), delta: `+${formatNumber(newCasesThisMonth)} هذا الشهر`, go: () => onNavigateTab('cases') },
    { key: 'today', label: 'جلسات اليوم', value: formatNumber(todaySessions.length), delta: `${formatNumber(todayCourts)} محاكم · ${formatNumber(todayAppeals)} استئناف`, go: () => onNavigateTab('calendar-sessions') },
    { key: 'clients', label: 'الموكلون', value: formatNumber(clients.filter((c) => !c.isDeleted).length), delta: `+${formatNumber(newClientsThisMonth)} جديد`, go: () => onNavigateTab('clients') },
    { key: 'treasury', label: 'خزينة الأتعاب', value: `${formatNumber(kpiIncome)} ج.م`, delta: lastSyncLabel ? `آخر تحديث ${lastSyncLabel}` : 'المحصّل المسجّل', go: () => onNavigateTab('finance') },
  ];

  // ===== المواعيد الحرجة =====
  // المحسوب: جلسة قادمة مسجّلة على القضية، وميعاد الطعن بالاستئناف (40 يومًا من
  // تاريخ قيد الطعن — ميعاد قانوني ثابت). الباقي إدخال يدوي من نفس الكارت.
  const MANUAL_DATES_KEY = 'legalai_critical_dates_v1';
  const dayMs = 86400000;
  const daysUntil = (dateStr: string) => {
    const d = new Date(`${dateStr}T00:00:00`);
    const t = new Date(`${todayStr}T00:00:00`);
    if (Number.isNaN(d.getTime())) return null;
    return Math.round((d.getTime() - t.getTime()) / dayMs);
  };
  const relLabel = (n: number | null) => {
    if (n === null) return '';
    if (n === 0) return 'اليوم';
    if (n === 1) return 'غداً';
    if (n < 0) return `فات ${Math.abs(n)} يوم`;
    return `بعد ${n} ${n === 2 ? 'يومين' : n <= 10 ? 'أيام' : 'يومًا'}`;
  };
  const computedCritical = [
    ...cases
      .filter((c) => !c.isDeleted && !c.isArchived && c.next_session_date)
      .map((c) => ({ id: `s-${c.id}`, title: `جلسة ${c.no || 'قضية'}`, date: String(c.next_session_date), source: 'جلسة قادمة' })),
    ...cases
      .filter((c) => !c.isDeleted && !c.isArchived && c.appealDate)
      .map((c) => {
        const d = new Date(`${c.appealDate}T00:00:00`);
        d.setDate(d.getDate() + 40);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return { id: `a-${c.id}`, title: `ميعاد طعن — ${c.no || 'قضية'}`, date: iso, source: '40 يومًا من قيد الطعن' };
      }),
  ];
  const criticalDates = [...computedCritical, ...manualCritical]
    .map((item) => ({ ...item, days: daysUntil(item.date) }))
    .filter((item) => item.days !== null && item.days >= 0 && item.days <= 30)
    .sort((a, b) => (a.days as number) - (b.days as number))
    .slice(0, 4);

  // ===== توزيع القضايا =====
  const caseKinds: { key: string; label: string; match: RegExp }[] = [
    { key: 'civil', label: 'مدني', match: /مدني|تعويض|عقد|إيجار|ملكية/ },
    { key: 'criminal', label: 'جنائي', match: /جنائي|جنايات|جنح|مخالفات/ },
    { key: 'family', label: 'أسرة', match: /أسرة|نفقة|حضانة|طلاق|ميراث|وصية/ },
    { key: 'admin', label: 'إداري', match: /إداري|مجلس الدولة|قضاء إداري/ },
    { key: 'commercial', label: 'تجاري', match: /تجاري|شركات|شيك|إفلاس/ },
  ];
  const activeCases = cases.filter((c) => !c.isDeleted && !c.isArchived);
  const distribution = caseKinds
    .map((k) => ({ label: k.label, count: activeCases.filter((c) => k.match.test(`${c.sub || ''} ${c.court || ''}`)).length }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);
  const distributionMax = Math.max(1, ...distribution.map((r) => r.count));

  // قايمة تنبيهات رول الغد: الهوية من السجل نفسه، والمقروء بيتفلتر بالهوية.
  const rollNotices = [
    ...tomorrowSessions.map((x) => ({ id: `roll-session-${x.id}`, text: `جلسة ${x.no || ''} — ${x.client || ''} (${x.court || ''})`.trim() })),
    ...tomorrowExecutions.map((x) => ({ id: `roll-exec-${x.id}`, text: `إجراء تنفيذي/خبير — ${(x as any).client || (x as any).no || ''}`.trim() })),
  ].filter((n) => !readNoticeIds.includes(n.id));

  // وضع العرض: عيّنة المواصفة (7 صفوف + أرقام المرجع) — مفيش بيانات وهمية في الإنتاج.
  const DEMO_BUILD = String((import.meta as any).env?.VITE_DEMO_MODE || '') === '1';
  const demoDash = DEMO_BUILD && isDemoMode() ? DEMO_DASH : null;
  const kpiCards = demoDash ? demoDash.kpis : kpis;
  // شريحة الحالة: القيمة المخزّنة زي ما هي، والعرض بيترجم «تأجيل» إلى «مؤجلة»
  const chipLabel = (st: string) => (st === 'تأجيل' ? 'مؤجلة' : st);
  const chipTone = (st: string) => {
    const v = String(st || '').trim();
    if (['مؤكدة', 'قادمة', 'محجوزة للحكم', 'متداولة'].includes(v)) return 'ok';
    if (['تأجيل', 'مؤجلة', 'ملغاة', 'مُلغاة'].includes(v)) return 'late';
    return 'wait';
  };
  const [chipPicker, setChipPicker] = React.useState<string | null>(null);
  // تبديل مقطعي فوق الجدول: الكل / اليوم / غدًا (المواصفة طلبت اليوم·غدًا،
  // وزدنا «الكل» عشان مفيش جلسات تختفي افتراضيًا)
  const [dayFilter, setDayFilter] = React.useState<'all' | 'today' | 'tomorrow'>('all');
  const CHIP_OPTIONS: { value: string; label: string }[] = [
    { value: 'مؤكدة', label: 'مؤكدة' },
    { value: 'بانتظار مذكرة', label: 'بانتظار مذكرة' },
    { value: 'تأجيل', label: 'مؤجلة' },
  ];

  return (
    <div className="gap-3 sm:gap-4 flex flex-col flex-1 min-h-0">
      {/* بطاقة الترحيب: الاسم والدور — رجعت بعد ما باتش التصميم شالها. */}
      <div className="shrink-0 dash-welcome liquid-glass liquid-glass-card app-card text-right p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <span className="dash-kpi__label block mb-0.5">نظام إدارة مكاتب المحاماة الرقمي</span>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100 break-words [overflow-wrap:anywhere]">
            {welcomeUser || profile.name ? `مرحباً بك، ${welcomeUser || profile.name}` : 'مرحباً بك في نظام إدارة المكتب الرقمي'}
          </h2>
          <p className="text-[11.5px] text-slate-700 dark:text-slate-300/80 font-medium mt-0.5 leading-relaxed break-words">
            {welcomeRole || 'المحامي'}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenSessionModal}
          className="shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-bold border border-[color:var(--app-accent-border)] bg-gradient-to-r from-[color:var(--app-accent)] to-[color:var(--app-accent-strong)] hover:from-[color:var(--app-accent)] hover:to-[color:var(--app-accent-strong)] text-slate-950 transition-all cursor-pointer"
        >
          + قيد جلسة بالرول
        </button>
      </div>

      {/* بطاقة بيانات المحامي كاملة بزرار طباعتها — مخرج واحد = زرار واحد. */}
      <div
        className="shrink-0 liquid-glass liquid-glass-card app-card text-right p-3.5 sm:p-4"
        onClick={() => { if (!profile.name) onNavigateTab('settings'); }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-slate-100 break-words [overflow-wrap:anywhere]">
              {profile.name || 'بطاقة هوية المحامي والرقم النقابي'}
            </h3>
            {!profile.name && (
              <span className="mt-1 inline-flex w-fit max-w-full items-center rounded-full px-2 py-0.5 text-[10px] font-bold border border-[color:var(--app-accent-border)] bg-[color:var(--app-accent-soft)] text-[color:var(--app-accent-text)]">
                بانتظار إدخال البيانات
              </span>
            )}
            <p className="text-[11.5px] font-semibold text-[color:var(--app-accent-text)] mt-0.5 break-words">
              {profile.title || 'انقر لتسجيل اللقب القضائي وبيانات القيد بالنقابة وعنوان المكتب في الإعدادات'}
            </p>
          </div>
          <button
            type="button"
            data-print-trigger="dashboard:lawyer-card"
            onClick={(e) => { e.stopPropagation(); void printLawyerProfilePdf({ profile, onNotify }); }}
            title="طباعة بطاقة بيانات المحامي PDF"
            aria-label="طباعة بطاقة بيانات المحامي"
            className="shrink-0 flex items-center gap-1.5 rounded-xl border border-[color:var(--app-accent-border)] bg-[color:var(--app-accent-soft)] px-2.5 py-2 text-[color:var(--app-accent-text)] transition-all hover:bg-[color:var(--app-accent-strong)] hover:text-slate-950 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span className="text-[11px] font-bold">طباعة</span>
          </button>
        </div>
        <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          {[
            ['رقم القيد بالنقابة', profile.union],
            ['الرقم القومي', profile.national],
            ['رقم الهاتف / واتساب', profile.phone],
            ['عنوان المكتب الرئيسي', profile.address],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg liquid-glass liquid-glass-card app-card border border-slate-200/50 dark:border-white/10 px-2 py-1.5">
              <div className="dash-kpi__label">{label}</div>
              <div className="font-bold text-slate-800 dark:text-slate-100 truncate" title={String(value || '')}>{value || '— غير مسجل —'}</div>
            </div>
          ))}
        </div>
      </div>

      {/* مؤشرات علوية: أربع كروت، القيمة وتحتها سطر الفرق */}
      <div className="shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-2.5 md:gap-3">
        {kpiCards.map((k) => (
          <button
            key={k.key}
            type="button"
            onClick={() => (k as { go?: () => void }).go?.()}
            className="dash-kpi liquid-glass liquid-glass-card app-card text-right cursor-pointer"
          >
            <span className="dash-kpi__label">{k.label}</span>
            <span className="dash-kpi__value tabular-nums">{k.value}</span>
            <span className="dash-kpi__delta">{k.delta}</span>
          </button>
        ))}
      </div>

      <div className="dash-split">
        <div className="dash-main">
      {/* Upcoming Court & Expert Agenda Quick Preview with Liquid Glass Table */}
      <div
        className={
          isAgendaFullscreen
            ? 'fixed inset-0 z-[100] p-3 sm:p-5 overflow-hidden bg-slate-50/98 dark:bg-slate-950/98 flex flex-col animate-in fade-in duration-150'
            : 'dash-panel p-4 sm:p-5 liquid-glass liquid-glass-card app-card rounded-2xl gap-3 border border-slate-200/70 dark:border-white/10 shadow-xl flex flex-col'
        }
      >
        <div className={isAgendaFullscreen ? 'liquid-glass liquid-glass-card app-card rounded-2xl p-4 sm:p-6 border border-slate-200/80 dark:border-white/10 shadow-xl flex-1 flex flex-col min-h-0 gap-3 overflow-hidden' : 'flex flex-col gap-3'}>
        <div className="dash-agenda-head shrink-0 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[color:var(--app-accent-text)]" />
            <span>مواعيد الجلسات والإعلانات القادمة ({upcomingSessions.length})</span>
            {isAgendaFullscreen && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[color:var(--app-accent-soft)] text-[color:var(--app-accent-text)] dark:text-[color:var(--app-accent-text)] border border-[color:var(--app-accent-border)]">
                العرض الكامل<span className="hidden sm:inline"> • Esc للخروج</span>
              </span>
            )}
          </h3>
          <div className="dash-agenda-ctl flex items-center gap-2 flex-wrap">
            {/* تنبيه رول الغد جوه كارت الرول نفسه، جنب التبديل المقطعي — مش عايم فوق المحتوى */}
      {rollNotices.length > 0 && (
        <div className="dash-roll">
          {!rollPopupOpen ? (
            <button
              type="button"
              className="dash-roll__btn"
              onClick={() => setRollPopupOpen(true)}
              aria-expanded={false}
              title="تنبيه رول الغد"
            >
              <BellRing className="w-4 h-4" />
              <span>تنبيه رول الغد</span>
              <span className="dash-roll__count">{rollNotices.length}</span>
            </button>
          ) : (
            <div className="dash-roll__pop" role="dialog" aria-label="تنبيهات رول الغد">
              <div className="dash-roll__head">
                <strong>تنبيهات رول الغد</strong>
                <button type="button" className="dash-roll__x" onClick={() => setRollPopupOpen(false)} aria-label="إغلاق">×</button>
              </div>
              <ul className="dash-roll__list">
                {rollNotices.map((n) => (
                  <li key={n.id} className="dash-roll__item">
                    <span>{n.text}</span>
                    <button type="button" className="dash-roll__one" onClick={() => markNoticesRead([n.id])}>تم</button>
                  </li>
                ))}
              </ul>
              <div className="dash-roll__actions">
                <button
                  type="button"
                  className="dash-roll__go"
                  onClick={() => { onNavigateTab('calendar-sessions'); setRollPopupOpen(false); }}
                >
                  عرض رول الجلسات
                </button>
                <button type="button" className="dash-roll__read" onClick={() => { markNoticesRead(rollNotices.map((n) => n.id)); setRollPopupOpen(false); }}>
                  تم، مقروء
                </button>
              </div>
            </div>
          )}
        </div>
      )}

            <div className="dash-seg" role="group" aria-label="تصفية الجلسات">
              {([['all', 'الكل'], ['today', 'اليوم'], ['tomorrow', 'غدًا']] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDayFilter(key)}
                  aria-pressed={dayFilter === key}
                  className={`dash-seg__btn${dayFilter === key ? ' is-on' : ''}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative">
              <button
                type="button"
                data-print-trigger="dashboard:roll"
                onClick={() => setPrintMenuOpen((prev) => !prev)}
                aria-expanded={printMenuOpen}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[color:var(--app-accent-soft)] hover:bg-[color:var(--app-accent-strong)] text-[color:var(--app-accent-text)] hover:text-slate-950 border border-[color:var(--app-accent-border)] text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0"
                title="طباعة الرول"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة</span>
              </button>
              {printMenuOpen && (
                <div data-print-menu="dashboard:roll" className="absolute z-50 mt-1 right-0 min-w-[190px] rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shadow-2xl p-1.5 space-y-1">
                  {[
                    { key: 'day', label: 'رول اليوم' },
                    { key: 'week', label: 'رول الأسبوع (السبت ← الخميس)' },
                    { key: 'month', label: 'رول الشهر' },
                  ].map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => {
                        setPrintMenuOpen(false);
                        printRollRange(option.key as 'day' | 'week' | 'month');
                      }}
                      className="w-full text-right px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-[color:var(--app-accent-soft)]"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIsAgendaFullscreen((prev) => !prev)}
              className={`dash-agenda-fs flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all border cursor-pointer whitespace-nowrap shrink-0 ${
                isAgendaFullscreen
                  ? 'bg-[color:var(--app-accent)] text-[var(--accent-contrast)] border-[color:var(--app-accent-border)]'
                  : 'liquid-glass-btn bg-white/[0.04] hover:bg-white/[0.1] text-[color:var(--app-accent-text)] hover:text-[color:var(--app-accent-text)] border-slate-200/70 dark:border-white/10'
              }`}
              title={isAgendaFullscreen ? 'إنهاء العرض الكامل (Esc)' : UI.t19}
            >
              {isAgendaFullscreen ? <Minimize2 className="w-3.5 h-3.5 text-slate-950" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{isAgendaFullscreen ? 'تصغير السجل' : 'عرض السجل الكامل'}</span>
            </button>
            <button
              onClick={() => {
                setIsAgendaFullscreen(false);
                onNavigateTab('calendar-sessions');
              }}
              className="dash-agenda-cal text-xs text-slate-500 dark:text-slate-300 hover:text-[color:var(--app-accent-text)] flex items-center gap-1 font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>التقويم والرول</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className={isAgendaFullscreen ? 'overflow-x-auto overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10 flex-1 min-h-0 flex flex-col' : 'overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10'}>
          <ul className="sm:hidden p-1.5 space-y-1.5 text-slate-800 dark:text-slate-100" aria-label="الجلسات القادمة">
            {upcomingSessions.length === 0 ? (
              <li className="p-4 text-center text-xs text-slate-600 dark:text-slate-300">لا توجد جلسات قادمة في الرول الحالي.</li>
            ) : upcomingSessions.map((s) => {
              const client = clients.find((item) => item.name === s.client);
              const linkedCase = findCaseForSession(s, cases);
              const caseType = s.caseType?.trim() || 'غير مسجّل';
              const caseSubject = linkedCase?.sub?.trim() || '';
              return <li key={s.id} className="space-y-0.5 rounded-lg border border-slate-200/90 bg-white/70 px-2 py-1 text-[11px] leading-[1.35] dark:border-white/10 dark:bg-slate-900/70">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 border-b border-slate-200 pb-0.5 dark:border-white/10">
                  <span className="font-bold text-slate-700 dark:text-slate-200 tabular-nums">{formatDateAr(s.date)}</span>
                  {s.date === todayStr && <span className="rounded bg-[color:var(--app-accent)] px-1 text-[9.5px] font-bold text-[color:var(--app-accent-text)]">اليوم</span>}
                  {s.date === tomorrowStr && <span className="rounded bg-sky-100 px-1 text-[9.5px] font-bold text-sky-900">غداً</span>}
                  <span className="ms-auto min-w-0 rounded bg-indigo-50 px-1.5 py-0.5 text-[10.5px] font-bold text-indigo-900 dark:bg-indigo-500/15 dark:text-indigo-200 [overflow-wrap:anywhere]">
                    <span className="font-normal text-indigo-700/80 dark:text-indigo-300/80">نوع القضية: </span>{caseType}
                    {caseSubject && <span className="font-normal text-slate-600 dark:text-slate-300"> · {caseSubject}</span>}
                  </span>
                </div>
                <div className="min-w-0 [overflow-wrap:anywhere]"><span className="me-1 text-[9.5px] text-slate-500 dark:text-slate-400">رقم الدعوى:</span><span className="font-bold">{s.no || '—'}</span></div>
                <div className="min-w-0 [overflow-wrap:anywhere]"><span className="me-1 text-[9.5px] text-slate-500 dark:text-slate-400">الموكل:</span>{client ? <button className="text-start underline underline-offset-2" type="button" onClick={() => onOpenClientDossier(client)}>{s.client}</button> : (s.client || '—')}</div>
                <div className="min-w-0 [overflow-wrap:anywhere]"><span className="me-1 text-[9.5px] text-slate-500 dark:text-slate-400">المحكمة:</span>{s.court || '—'}</div>
                <div className="min-w-0 [overflow-wrap:anywhere]"><span className="me-1 text-[9.5px] text-slate-500 dark:text-slate-400">المطلوب / القرار:</span>{s.action || '—'}</div>
              </li>;
            })}
          </ul>
          <table className={`hidden sm:table w-full table-fixed text-right text-[11.5px] ${upcomingSessions.length === 0 ? 'h-full' : ''}`}>
            <colgroup>
              <col style={{ width: '15%' }} />
              <col style={{ width: '20%' }} />
              <col style={{ width: '19%' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '15%' }} />
              <col style={{ width: '13%' }} />
            </colgroup>
            <thead className="bg-slate-100/95 dark:bg-slate-900/90 text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-white/10 sticky top-0 z-10 text-[11px]">
              <tr>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">التاريخ</th>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">رقم الدعوى</th>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">اسم الموكل</th>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">المحكمة / الجهة</th>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">المطلوب / القرار</th>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {demoDash ? demoDash.rows.filter((r) => dayFilter === 'all' || (dayFilter === 'today' ? r.when.startsWith('اليوم') : r.when.startsWith('غدًا'))).map((r) => (
                <tr key={r.no} className="hover:bg-white/[0.05] transition-colors">
                  <td className="px-1.5 sm:px-2.5 py-2 font-semibold tabular-nums align-top text-[var(--app-text)]">{r.when}</td>
                  <td className="px-1.5 sm:px-2 py-2 align-top font-semibold tabular-nums text-[var(--app-text)]">{r.no}</td>
                  <td className="px-1.5 sm:px-2.5 py-2 align-top text-[var(--app-muted)]">{r.client}</td>
                  <td className="px-1.5 sm:px-2.5 py-2 align-top text-[var(--app-muted)]">{r.court}</td>
                  <td className="px-1.5 sm:px-2.5 py-2 align-top text-[var(--app-muted)]">—</td>
                  <td className="px-1.5 sm:px-2 py-2 align-top">
                    <span className={`dash-chip is-${chipTone(r.status)}`}>{chipLabel(r.status)}</span>
                  </td>
                </tr>
              )) : null}
              {!demoDash && upcomingSessions.length === 0 ? (
                <tr className="h-full">
                  <td colSpan={6} className="p-6 text-center text-slate-500 dark:text-slate-400 align-middle">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Calendar className="w-8 h-8 opacity-40 text-[color:var(--app-accent-text)]" />
                      <span className="text-xs">لا توجد جلسات قادمة في الرول الحالي. جميع الجلسات السابقة محفوظة في التقويم والأرشيف.</span>
                    </div>
                  </td>
                </tr>
              ) : demoDash ? null : (
                upcomingSessions.map((s) => (
                  <tr key={s.id} className="hover:bg-white/[0.05] transition-colors">
                    <td className="px-1.5 sm:px-2.5 py-2 font-semibold text-[color:var(--app-accent-text)] dark:text-[color:var(--app-accent-text)] tabular-nums align-top">
                      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 min-w-0">
                        <span className="max-w-full [overflow-wrap:anywhere] leading-snug">{formatDateAr(s.date)}</span>
                        {s.date === todayStr && (
                          <span className="px-1 py-0.2 rounded bg-[color:var(--app-accent)] text-[var(--accent-contrast)] text-[9px] font-extrabold">
                            اليوم
                          </span>
                        )}
                        {s.date === tomorrowStr && (
                          <span className="px-1 py-0.2 rounded bg-sky-400 text-slate-950 text-[9px] font-extrabold">
                            غداً
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-1.5 sm:px-2 py-2 align-top font-semibold text-slate-700 dark:text-slate-200 tabular-nums whitespace-normal [overflow-wrap:anywhere] leading-snug">{s.no}</td>
                    <td className="px-1.5 sm:px-2.5 py-2 align-top">
                      <div className="max-w-[12rem] whitespace-normal [overflow-wrap:anywhere] leading-snug" title={s.client}>
                        <span 
                          onClick={() => {
                            const cl = clients.find(c => c.name === s.client);
                            if (cl) onOpenClientDossier(cl);
                          }}
                          className="text-slate-500 dark:text-slate-300 hover:text-[color:var(--app-accent-text)] cursor-pointer underline underline-offset-2"
                        >
                          {s.client}
                        </span>
                      </div>
                    </td>
                    <td className="px-1.5 sm:px-2.5 py-2 align-top">
                      <div className="max-w-[12rem] whitespace-normal [overflow-wrap:anywhere] leading-snug text-slate-500 dark:text-slate-400" title={s.court}>{s.court}</div>
                    </td>
                    <td className="px-1.5 sm:px-2.5 py-2 align-top">
                      <div className="max-w-[14rem] whitespace-normal [overflow-wrap:anywhere] leading-snug text-slate-500 dark:text-slate-300" title={s.action}>{s.action}</div>
                    </td>
                    <td className="px-1.5 sm:px-2 py-2 align-top relative">
                      <button
                        type="button"
                        onClick={() => setChipPicker((cur) => (cur === s.id ? null : s.id))}
                        className={`dash-chip is-${chipTone(s.status || 'مؤكدة')}`}
                        title="اختَر حالة الجلسة"
                      >
                        {chipLabel(s.status || 'مؤكدة')}
                      </button>
                      {chipPicker === s.id && (
                        <div className="dash-chip__menu">
                          {CHIP_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              className="dash-chip__opt"
                              onClick={() => { onSetSessionStatus?.(s.id, opt.value); setChipPicker(null); }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        </div>
      </div>
        </div>{/* /dash-main */}

        <div className="dash-side">
          {/* المواعيد الحرجة */}
          <section className="liquid-glass liquid-glass-card app-card dash-card">
            <div className="dash-card__head">
              <h3 className="dash-card__title">
                <CalendarClock className="w-4 h-4 text-[var(--app-accent-text)]" />
                <span>المواعيد الحرجة</span>
              </h3>
              <button
                type="button"
                onClick={() => setNewCriticalOpen((v) => !v)}
                aria-expanded={newCriticalOpen}
                className="dash-card__add"
                title="إضافة ميعاد يدوي"
              >
                +
              </button>
            </div>

            {newCriticalOpen && (
              <form
                className="dash-date-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newCriticalTitle.trim() || !newCriticalDate) return;
                  const item = { id: `m-${Date.now()}`, title: newCriticalTitle.trim(), date: newCriticalDate, source: 'إدخال يدوي' };
                  const next = [...manualCritical, item];
                  setManualCritical(next);
                  try { localStorage.setItem(MANUAL_DATES_KEY, JSON.stringify(next)); } catch {}
                  setNewCriticalTitle('');
                  setNewCriticalDate('');
                  setNewCriticalOpen(false);
                }}
              >
                <input
                  type="text"
                  value={newCriticalTitle}
                  onChange={(e) => setNewCriticalTitle(e.target.value)}
                  placeholder="اسم الميعاد"
                  className="liquid-glass-input rounded-lg px-2 py-1 text-[12px] w-full"
                />
                <input
                  type="date"
                  value={newCriticalDate}
                  onChange={(e) => setNewCriticalDate(e.target.value)}
                  className="liquid-glass-input rounded-lg px-2 py-1 text-[12px] w-full"
                />
                <button type="submit" className="dash-date-form__save">حفظ</button>
              </form>
            )}

            <ul className="dash-dates">
              {demoDash ? demoDash.critical.map((c) => (
                <li key={c.title} className="dash-dates__row">
                  <div className="min-w-0">
                    <span className="dash-dates__title">{c.title}</span>
                  </div>
                  <span className={`dash-dates__pill${c.soon ? ' is-now' : ''}`}>{c.rel}</span>
                </li>
              )) : null}
              {!demoDash && criticalDates.length === 0 && (
                <li className="dash-dates__empty">مفيش مواعيد حرجة في الـ30 يوم القادمة.</li>
              )}
              {!demoDash && criticalDates.map((item) => (
                <li key={item.id} className="dash-dates__row">
                  <div className="min-w-0">
                    <span className="dash-dates__title" title={item.title}>{item.title}</span>
                    <span className="dash-dates__src">{item.source}</span>
                  </div>
                  <span className={`dash-dates__pill${(item.days as number) <= 1 ? ' is-now' : ''}`}>{relLabel(item.days)}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* حالة المزامنة */}
          <section className="liquid-glass liquid-glass-card app-card dash-card">
            <div className="dash-card__head">
              <h3 className="dash-card__title">
                <FolderGit2 className="w-4 h-4 text-[var(--app-accent-text)]" />
                <span>حالة المزامنة</span>
              </h3>
              <span className={`dash-sync__badge${connectionLabel && !/غير/.test(connectionLabel) ? ' is-ok' : ''}`}>
                {connectionLabel || 'غير معروف'}
              </span>
            </div>
            <div className="dash-sync__rows">
              <div className="dash-sync__row"><span>الأجهزة</span><b>{demoDash ? demoDash.sync.devices : '—'}</b></div>
              <div className="dash-sync__row"><span>آخر مزامنة</span><b>{demoDash ? demoDash.sync.lastSync : (lastSyncLabel || '—')}</b></div>
              <div className="dash-sync__row"><span>النسخ الاحتياطي</span><b>{demoDash ? demoDash.sync.backup : 'تلقائي يوميًا'}</b></div>
            </div>
          </section>

          {/* توزيع القضايا */}
          <section className="liquid-glass liquid-glass-card app-card dash-card">
            <div className="dash-card__head">
              <h3 className="dash-card__title">
                <Scale className="w-4 h-4 text-[var(--app-accent-text)]" />
                <span>توزيع القضايا</span>
              </h3>
              <span className="dash-card__count tabular-nums">{formatNumber(activeCases.length)}</span>
            </div>
            <ul className="dash-bars">
              {demoDash ? demoDash.distribution.map((row) => (
                <li key={row.label} className="dash-bars__row">
                  <span className="dash-bars__label">{row.label}</span>
                  <span className="dash-bars__track">
                    <span className={`dash-bars__fill tone-${row.tone}`} style={{ width: `${row.pct}%` }} />
                  </span>
                  <span className="dash-bars__num tabular-nums">{row.count}</span>
                </li>
              )) : null}
              {!demoDash && distribution.length === 0 && <li className="dash-dates__empty">مفيش قضايا مسجّلة لسه.</li>}
              {!demoDash && distribution.map((row) => (
                <li key={row.label} className="dash-bars__row">
                  <span className="dash-bars__label">{row.label}</span>
                  <span className="dash-bars__track">
                    <span className="dash-bars__fill" style={{ width: `${Math.round((row.count / distributionMax) * 100)}%` }} />
                  </span>
                  <span className="dash-bars__num tabular-nums">{formatNumber(row.count)}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>{/* /dash-split */}
    </div>
  );
};
