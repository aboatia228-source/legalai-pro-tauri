import SHARED from '../shared/ui-strings.json';
import { UI } from './lib/uiText';
import { getOfficeCacheReadFailure } from './renderer/core/officeCache';
import { getSecureStoreInitError } from './lib/secureStore';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CaseItem, TabId, DEFAULT_UI_ZOOM } from './types';
import type { ExecutionItem, NoteItem, Session } from './types';
import { TopNavbar } from './components/TopNavbar';
import { StorageHealthBanner } from './components/StorageHealthBanner';
import { OfficeIdentityBanner } from './components/OfficeIdentityBanner';
import { PushNotificationSystem } from './components/PushNotificationSystem';
import { DashboardTab } from './components/DashboardTab';
import { ClientsTab } from './components/ClientsTab';
import { CalendarSessionsTab } from './components/CalendarSessionsTab';
import { CasesTab } from './components/CasesTab';
import { CaseFolderTreeTab } from './components/CaseFolderTreeTab';
import { ReviewCasesTab } from './components/ReviewCasesTab';
import { ExecutionNoticesTab } from './components/ExecutionNoticesTab';
import { BorrowingTab } from './components/BorrowingTab';
import { NotesTab } from './components/NotesTab';
import { FinanceTab } from './components/FinanceTab';
import { GovBrowserTab } from './components/GovBrowserTab';
import { EncyclopediaTab } from './components/EncyclopediaTab';
import { SettingsTab } from './components/SettingsTab';
import { BackupScreen, BackupBanner, useBackupState } from 'virtual:legalai-backup-ui';
import { BACKUP_TAB_ID, makeBackupPanelProps, makeBackupScreenProps } from 'virtual:legalai-backup';
import { P2pSettingsPanel } from './components/P2pSettingsPanel';
import { OfficeServerStatus } from './components/OfficeServerStatus';
import { TailscalePeersCard } from './components/TailscalePeersCard';
import { HubConnectionCard } from './components/HubConnectionCard';
import { useOfficeSelfStatus } from './lib/officeSelfStatus';
import { ApprovalListTab } from './components/ApprovalListTab';
import { ExpertsTab } from './components/ExpertsTab';
import { RecoveredStoreBanner } from './components/RecoveredStoreBanner';
import { ClientModal } from './components/Modals/ClientModal';
import { SessionModal } from './components/Modals/SessionModal';
import { CaseModal } from './components/Modals/CaseModal';
import { ExecutionModal } from './components/Modals/ExecutionModal';
import { BorrowModal } from './components/Modals/BorrowModal';
import { NoteModal } from './components/Modals/NoteModal';
import { ClientDossierModal } from './components/Modals/ClientDossierModal';
import { readLiveProfile } from './auth/session';
import { clearLocalAgenda, syncSessionReminders } from './lib/sessionReminders';
import { useOfficeNotices, clearNativeNoticeIdentity } from './lib/officeNotices';
import { getHubBaseUrlResult, validateStoredHubAddress } from './lib/hubEndpoint';
import { CaseDetailsModal } from './components/Modals/CaseDetailsModal';
import { TransactionModal } from './components/Modals/TransactionModal';
import { ClientStatementModal } from './components/Modals/ClientStatementModal';
import { BottomBar } from './components/BottomBar';
import { isDemoMode } from './demo/demoMode';
import { MoreMenuSheet } from './components/MoreMenuSheet';
import { InputContextMenu } from './components/InputContextMenu';
import { PhoneFilesModal } from './components/PhoneFilesModal';
import { CaseDocumentScanner } from './components/CaseDocumentScanner';
import { PullToRefresh } from './components/ui/PullToRefresh';
import { useBackLayer, useBackRoot } from './hooks/useBackNav';
import { BACK_ORDER, BACK_EXIT_HINT, BACK_EXIT_WINDOW_MS, decideRootBack } from './lib/backNav';
import { useThemeAndSettings } from './hooks/useThemeAndSettings';
import { useOfficeDataStore, SnapshotOverride } from './hooks/useOfficeDataStore';
import { useOfficeSyncEngine } from './hooks/useOfficeSyncEngine';
import { StartupPrepScreen } from './components/StartupPrepScreen';
import { isSecureStoreReady, whenSecureStoreReady } from './lib/secureStore';
import { useAppModals } from './hooks/useAppModals';
import { useApprovalInboxCount } from './hooks/useApprovalInbox';
import type { JudicialDraftSeed } from './lib/judicialAiClient';
import { useSession } from './auth/session';
import { filterRowsByOwnership, pruneClosedModuleCaches } from './auth/syncScope';
import { runFieldExpenseSweep } from './lib/fieldExpenseRetention';
import {
  branchStamp,
  canAccessModule,
  canViewClientAccounts,
  isActiveProfile,
  isFullAccessRole,
  scopeToBranch,
  type RoleProfile,
} from './auth/roles';
import { SessionGate } from './components/SessionGate';
import { getHubBaseUrl, isNativeShell, isOfficeHostEdition } from './lib/hubEndpoint';
import { PALETTE_CONFIGS } from './config/themePalettes';
import { clearDeviceToken, getDeviceIdReadFailure, hubUnbindDevice, readHubIdentity } from './auth/hubClient';
import { UsersPermissionsTab } from './components/UsersPermissionsTab';
import { FieldExpensesTab } from './components/FieldExpensesTab';
import { listUsers } from './auth/usersRepo';
import { readHubReachability } from './lib/hubReachability';
import { JUDICIAL_AI_TAB_ID } from 'virtual:legalai-judicial-ai';
import { AIAssistantTab, FloatingLegalRobot } from 'virtual:legalai-judicial-ai-ui';

export default function App() {
  // Role & permission session: nothing renders until a role is known.
  const session = useSession();
  const roleProfile: RoleProfile | null = session.state.profile;
  // نقطة قائمة الاعتماد في البار العلوي: رقم المكتب (مش عدّاد محلي)، وبيتوقف
  // خالص لدور مش من حقه القائمة.
  const approvalsCount = useApprovalInboxCount(roleProfile);
  // مرجع جاي من رد المستشار القضائي: بنفتح شاشة الموسوعة على نتيجة البحث عنه.
  const [encyclopediaQuery, setEncyclopediaQuery] = React.useState('');
  const [folderTreeContext, setFolderTreeContext] = useState<{ clientName?: string; caseNo?: string }>({});
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    if (isDemoMode()) {
      const wanted = new URLSearchParams(window.location.search).get('tab');
      if (wanted) return wanted as TabId;
    }
    return 'dashboard';
  });
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  // زر «المزيد» بيدي موضعه، والقايمة بتتفتح ملزوقة فيه (قرار المستخدم 26 ديسمبر).
  const [moreAnchor, setMoreAnchor] = useState<{ left: number; top: number; width: number } | null>(null);
  const { state: desktopBackup } = useBackupState(window.electronAPI?.platform === 'win32' && canAccessModule(roleProfile, 'settings') ? window.electronAPI.backup : undefined);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  // على جهاز المكتب نفسه: عدد الأجهزة المربوطة فعلاً، عشان الشريط يقول
  // «المكتب الرئيسي» وحالة الربط، مش «متصل بالمكتب» كأنه جهاز بيتصل بنفسه.
  const [officePairedDevices, setOfficePairedDevices] = useState<number | null>(null);
  const officeStatus = useOfficeSelfStatus(isOfficeHostEdition());
  // جهاز المكتب بيدخل بهوية «جهاز المكتب» (uid=office). لما يسجّل مصروف
  // ميداني من الكمبيوتر، لازم يتنسب للمستخدم اللي على الجهاز نفسه — مش لكيان
  // «المكتب» — عشان يتحسب في مصروفاته هو وفي إجمالي المحامي الصح.
  const [deskUserProfile, setDeskUserProfile] = useState<RoleProfile | null>(null);
  // جهاز المكتب بيتعرف من هويته اللي الهب رجّعها، مش من معرّف مستخدم ثابت.
  const officeDeviceIdentity = session.state.officeIdentity || null;
  useEffect(() => {
    if (!officeDeviceIdentity) {
      setDeskUserProfile(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        let localDeviceId = '';
        try { localDeviceId = localStorage.getItem('legalai_device_id') || ''; } catch { /* مش متاح */ }
        const rows = await listUsers();
        if (cancelled || !rows.length) return;
        const byDevice = localDeviceId
          ? rows.find((u) => Array.isArray(u.deviceIds) && u.deviceIds.includes(localDeviceId))
          : undefined;
        // لو الجهاز مش مربوط بحساب صراحة: أول حساب شغّال على المكتب هو المستخدم
        // اللي على الجهاز (مدير عام أو مدير فرع)، وبعدها هوية جهاز المكتب.
        const match = byDevice || rows.find((u) => !u.disabled) || null;
        if (!match) return;
        setDeskUserProfile({
          uid: match.uid,
          email: match.email,
          displayName: match.displayName || match.username || 'مستخدم المكتب',
          role: match.role,
          branchId: match.branchId,
        });
      } catch {
        /* القائمة مش متاحة: نكمل بهوية جهاز المكتب زي الأول */
      }
    })();
    return () => { cancelled = true; };
  }, [roleProfile]);

  const [aiDraftSeed, setAiDraftSeed] = useState<JudicialDraftSeed | null>(null);
  // «المستخدمون والمزامنة» عنصر واحد في الشريط بمعرّف واحد وتبويبين جوّاه.
  const [usersSyncTab, setUsersSyncTab] = useState<'users' | 'sync'>('users');

  const demoMode = isDemoMode();
  const showToast = React.useCallback((msg: string) => {
    // وضع العرض: مفيش تنبيهات مزامنة في اللقطات.
    if (demoMode) return;
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  }, [demoMode]);

  const settings = useThemeAndSettings(showToast);

  const onSnapshotPushRef = React.useRef<
    ((override?: SnapshotOverride, options?: { strict?: boolean }) => Promise<void>) | null
  >(null);
  const onCaseUpdatedRef = React.useRef<((updatedCase: CaseItem) => void) | null>(null);

  const store = useOfficeDataStore({
    viewerRole: roleProfile?.role || null,
    basePath: settings.basePath,
    clientsBasePath: settings.clientsBasePath,
    welcomeUser: settings.welcomeUser,
    welcomeRole: settings.welcomeRole,
    profile: settings.profile,
    themeMode: settings.themeMode,
    palette: settings.palette,
    opacity: settings.opacity,
    uiZoom: settings.uiZoom,
    clientAgreedFees: settings.clientAgreedFees,
    clientSettlements: settings.clientSettlements,
    rendererSettingsRef: settings.rendererSettingsRef,
    desktopStorageHydratedRef: settings.desktopStorageHydratedRef,
    onSnapshotPushRef,
    onCaseUpdatedRef,
    onApplyImportedSettings: (data) => {
      if (data.clientAgreedFees) settings.setClientAgreedFees(data.clientAgreedFees);
      if (data.clientSettlements) settings.setClientSettlements(data.clientSettlements);
      if (data.profile) settings.setProfile(data.profile);
      if (typeof data.welcomeUser === 'string') settings.setWelcomeUser(data.welcomeUser);
      if (typeof data.welcomeRole === 'string') settings.setWelcomeRole(data.welcomeRole);
      if (data.basePath) settings.setBasePath(data.basePath);
      if (data.clientsBasePath) settings.setClientsBasePath(data.clientsBasePath);
      // الوضع الفاتح اتشال: setThemeMode بتثبّت الغامق دايمًا، فالنسخة الاحتياطية
      // اللي فيها «light» بتتحوّل لغامق هنا زي أي قراءة تانية (مصدر واحد للحقيقة).
      if (data.themeMode === 'light' || data.themeMode === 'dark') settings.setThemeMode();
      // إعدادات المظهر الرقمية: النسخة الاحتياطية بتحملها، فلازم تتطبق عند
      // الاستيراد — قبل كده كانت بتتحفظ في الملف وتتجاهل عند الرجوع.
      if (Number.isFinite(Number(data.cardBlur))) settings.setCardBlur(Number(data.cardBlur));
      if (Number.isFinite(Number(data.opacity))) settings.setOpacity(Math.max(0.05, Math.min(1, Number(data.opacity))));
      if (['rgold', 'lgreen', 'cblue', 'rburgundy'].includes(data.palette)) settings.setPalette(data.palette);
      if (Number.isFinite(Number(data.uiZoom))) {
        settings.handleUpdateUiZoom(Number(data.uiZoom), { silent: true });
      }
    },
    branchId: roleProfile?.branchId,
    actorUid: roleProfile?.uid,
    onResetProfileAndWelcome: () => {
      settings.setProfile({ name: '', title: '', union: '', national: '', phone: '', address: '' });
      settings.setWelcomeUser('');
    },
    showToast,
  });

  // التخزين المشفّر بقى بيتحمّل بعد أول رسم: الشاشة بتقول إنها بتفتحه بدل ما
  // تقرر هوية الجهاز على نص فاضي وتفتح شاشة الربط بالغلط.
  const [secureReady, setSecureReady] = React.useState(() => isSecureStoreReady());
  React.useEffect(() => {
    if (secureReady) return;
    let alive = true;
    void whenSecureStoreReady().then(() => { if (alive) setSecureReady(true); });
    return () => { alive = false; };
  }, [secureReady]);

  const sync = useOfficeSyncEngine({
    clientsBasePath: settings.clientsBasePath,
    applyRendererSettings: settings.applyRendererSettings,
    desktopStorageHydratedRef: settings.desktopStorageHydratedRef,
    rendererSettingsRef: settings.rendererSettingsRef,
    casesRef: store.casesRef,
    clientsRef: store.clientsRef,
    sessionsRef: store.sessionsRef,
    executionsRef: store.executionsRef,
    borrowingsRef: store.borrowingsRef,
    notesRef: store.notesRef,
    audioNotesRef: store.audioNotesRef,
    reviewCasesRef: store.reviewCasesRef,
    expertsRef: store.expertsRef,
    financeRef: store.financeRef,
    phoneDocumentsRef: store.phoneDocumentsRef,
    scannedCaseDocumentsRef: store.scannedCaseDocumentsRef,
    setCases: store.setCases,
    setClients: store.setClients,
    setSessions: store.setSessions,
    setExecutions: store.setExecutions,
    setBorrowings: store.setBorrowings,
    setNotes: store.setNotes,
    setAudioNotes: store.setAudioNotes,
    setReviewCases: store.setReviewCases,
    setExperts: store.setExperts,
    setFinanceTransactions: store.setFinanceTransactions,
    setPhoneDocuments: store.setPhoneDocuments,
    setScannedCaseDocuments: store.setScannedCaseDocuments,
    setActiveTab,
    onSnapshotPushRef,
    showToast,
  });

  const modals = useAppModals({
    activeTab,
    setActiveTab,
    profile: settings.profile,
    clients: store.clients,
    cases: store.cases,
    sessions: store.sessions,
    executions: store.executions,
    borrowings: store.borrowings,
    notes: store.notes,
    reviewCasesRef: store.reviewCasesRef,
    financeTransactions: store.financeTransactions,
    clientAgreedFees: settings.clientAgreedFees,
    clientSettlements: settings.clientSettlements,
    phoneDocuments: store.phoneDocuments,
    scannedCaseDocuments: store.scannedCaseDocuments,
    showToast,
  });

  const androidNotices = useOfficeNotices(isActiveProfile(roleProfile), (target) => {
    if (target.kind === 'session' && canAccessModule(roleProfile, 'calendar-sessions')) {
      modals.handleNavigateToSession(target.date, target.sessionId);
    } else if (target.kind === 'approvals' && roleProfile?.role === 'general_manager' && canAccessModule(roleProfile, 'mesh-sync')) {
      sync.handleNavigateToApprovals();
    }
  });
  useEffect(() => {
    if (session.state.revoked || session.state.localOnly) void clearNativeNoticeIdentity();
  }, [session.state.revoked, session.state.localOnly]);

  onCaseUpdatedRef.current = (updatedCase: CaseItem) => {
    modals.setSelectedCaseForDetails((prev) =>
      prev && prev.id === updatedCase.id ? updatedCase : prev
    );
  };

  // Arabic Clock for Footer
  useEffect(() => {
    if (!isOfficeHostEdition()) return;
    const api = (window as any).electronAPI;
    if (!api?.p2p?.getDevices) return;
    let cancelled = false;
    const read = () => {
      Promise.resolve(api.p2p.getDevices())
        .then((res: any) => {
          if (cancelled) return;
          const list = Array.isArray(res) ? res : res?.devices || res?.data?.devices || res?.data || null;
          if (!Array.isArray(list)) return;
          const active = list.filter((d: any) => d && d.isActive !== false && d.status !== 'revoked' && d.revokedAt == null);
          setOfficePairedDevices(active.length);
        })
        .catch(() => {});
    };
    read();
    const timer = setInterval(read, 60000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  // -------------------------------------------------------------------------
  // Role & branch scoping. Every list the UI renders is filtered here first, so
  // a branch manager never sees another branch's rows and the assistant build
  // never receives finance. The hub enforces the same matrix on the server.
  // -------------------------------------------------------------------------
  // قسم الذكاء القضائي موجود على نسخة الكمبيوتر بس؛ على الأندرويد المعرّف فاضي
  // (constants.stub.ts). كل نداء بيعدّي من هنا: معرّف فاضي = مفيش تنقّل، بدل ما
  // المستخدم يقعد على شاشة فاضية مالوش طريق منها.
  const openJudicialAi = React.useCallback(() => {
    if (!JUDICIAL_AI_TAB_ID) return;
    setActiveTab(JUDICIAL_AI_TAB_ID as TabId);
  }, []);

  const canAccess = React.useCallback(
    (module: string) => canAccessModule(roleProfile, module),
    [roleProfile]
  );

  const visibleClients = React.useMemo(() => scopeToBranch(store.clients, roleProfile), [store.clients, roleProfile]);
  const visibleCases = React.useMemo(() => scopeToBranch(store.cases, roleProfile), [store.cases, roleProfile]);
  const visibleSessions = React.useMemo(() => scopeToBranch(store.sessions, roleProfile), [store.sessions, roleProfile]);
  const visibleExecutions = React.useMemo(() => scopeToBranch(store.executions, roleProfile), [store.executions, roleProfile]);
  const visibleBorrowings = React.useMemo(() => scopeToBranch(store.borrowings, roleProfile), [store.borrowings, roleProfile]);
  const visibleNotes = React.useMemo(() => scopeToBranch(store.notes, roleProfile), [store.notes, roleProfile]);

  // آخر ما تمت مزامنته: أحدث السجلات من كل نوع، لعرضها في شاشة المزامنة على التليفون.
  const recentSyncItems = React.useMemo(() => {
    const stamp = (r: any): number => {
      const raw = r?.updatedAt ?? r?.updated_at ?? r?.lastModified ?? r?.last_modified ?? r?.createdAt ?? r?.created_at ?? r?.deletedAt;
      if (typeof raw === 'number') return raw;
      const t = raw ? Date.parse(String(raw)) : NaN;
      if (Number.isFinite(t)) return t;
      const d = Date.parse(String(r?.date || ''));
      return Number.isFinite(d) ? d : 0;
    };
    const docs = [...(store.scannedCaseDocuments || []), ...(store.phoneDocuments || [])];
    const rows: Array<{ type: string; title: string; sub?: string; ts: number; source?: string }> = [];
    for (const c of visibleClients || []) rows.push({ type: 'موكل', title: (c as any).name || 'بدون اسم', sub: (c as any).phone || '', ts: stamp(c), source: (c as any).device_type });
    for (const c of visibleCases || []) rows.push({ type: 'قضية', title: `قضية ${(c as any).no || 'بدون رقم'}`, sub: (c as any).client || (c as any).court || '', ts: stamp(c), source: (c as any).device_type });
    for (const c of visibleSessions || []) rows.push({ type: 'جلسة', title: `جلسة ${(c as any).date || ''}`.trim(), sub: (c as any).court || (c as any).caseNo || '', ts: stamp(c), source: (c as any).device_type });
    for (const c of visibleExecutions || []) rows.push({ type: 'إعلان/تنفيذ', title: `${(c as any).type || 'إجراء'} ${(c as any).caseNo || ''}`.trim(), sub: (c as any).client || '', ts: stamp(c), source: (c as any).device_type });
    for (const c of visibleNotes || []) rows.push({ type: 'ملاحظة', title: (c as any).title || 'ملاحظة', sub: (c as any).caseNo || (c as any).clientName || '', ts: stamp(c), source: (c as any).device_type });
    for (const d of docs) rows.push({ type: 'مستند', title: (d as any).fileName || (d as any).name || 'مستند', sub: (d as any).caseNo || '', ts: stamp(d), source: (d as any).device_type });
    return rows.filter((r) => r.ts > 0).sort((a, b) => b.ts - a.ts).slice(0, 8);
  }, [visibleClients, visibleCases, visibleSessions, visibleExecutions, visibleNotes, store.scannedCaseDocuments, store.phoneDocuments]);
  const visibleFinance = React.useMemo(
    () => scopeToBranch(store.financeTransactions, roleProfile),
    [store.financeTransactions, roleProfile]
  );

  React.useEffect(() => {
    if (!roleProfile) return;
    if (!canAccessModule(roleProfile, activeTab)) setActiveTab('dashboard');
  }, [activeTab, roleProfile]);

  // مسحة أسبوعية للمصروفات الميدانية على التليفون بس: المكتب بيحتفظ بنسخته.
  React.useEffect(() => {
    if (!isNativeShell()) return;
    const run = () => {
      const result = runFieldExpenseSweep(store.financeTransactions || []);
      if (result.ran && result.purged.length > 0) {
        store.setFinanceTransactions((prev) => (prev || []).filter((row: any) => !result.purged.includes(String(row?.id || ''))));
      }
    };
    run();
    const onVisible = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [store.financeTransactions?.length]);

  // وحدة اتقفلت لحساب = بياناتها تتشال من الجهاز نفسه، مش تختفي من الشاشة بس.
  const moduleSignature = `${roleProfile?.uid || ''}|${roleProfile?.role || ''}|${(roleProfile?.modules || []).join(',')}`;
  React.useEffect(() => {
    if (!roleProfile) return;
    const cleared = pruneClosedModuleCaches(roleProfile);
    if (cleared.length === 0) return;
    if (cleared.includes('clients')) store.setClients([]);
    if (cleared.includes('cases')) store.setCases([]);
    if (cleared.includes('calendar-sessions')) store.setSessions([]);
    if (cleared.includes('execution-notices')) store.setExecutions([]);
    if (cleared.includes('borrowing')) store.setBorrowings([]);
    if (cleared.includes('notes')) { store.setNotes([]); store.setAudioNotes([]); }
    if (cleared.includes('review-cases')) store.setReviewCases([]);
    if (cleared.includes('case-document-scanner')) { store.setPhoneDocuments([]); store.setScannedCaseDocuments([]); }
    if (cleared.includes('finance')) {
      // المالية مقفولة: صفوف المكتب بتتشال، وصفوف المصروفات الميدانية بتفضل
      store.setFinanceTransactions((prev) => filterRowsByOwnership('pro_finance_transactions', prev || [], roleProfile).kept);
    }
    else if (cleared.includes('field-expenses')) {
      store.setFinanceTransactions((prev) => (prev || []).filter((t: any) => !String(t?.scope || '').toLowerCase().includes('field')));
    }
  }, [moduleSignature]);

  // مزامنة عند الفتح: كل شاشة قوائم بتسحب آخر نسخة من المكتب أول ما تتفتح،
  // وكذلك نوافذ ملف الموكل وملف القضية. فيه حاجز 4 ثواني عشان التنقل السريع
  // بين الشاشات ما يضربش المكتب بطلبات متكررة.
  const openSyncLastRunRef = React.useRef<number>(0);
  // مرجع حيّ لأحدث قيم المزامنة، عشان دالة المزامنة عند الفتح تفضل ثابتة
  // وما تتكررش مع كل رسمة (وإلا الحاجز الزمني يبلع فتح النوافذ).
  const syncEnvRef = React.useRef<any>(null);
  syncEnvRef.current = { roleProfile, session, runSyncCycle: sync.runSyncCycle };

  const logOpenSync = React.useCallback((reason: string, extra?: Record<string, any>) => {
    if (typeof window === 'undefined') return;
    const w = window as any;
    w.__legalaiLastOpenSync = { reason, at: new Date().toISOString(), ...(extra || {}) };
    w.__legalaiOpenSyncLog = Array.isArray(w.__legalaiOpenSyncLog) ? [...w.__legalaiOpenSyncLog, reason] : [reason];
  }, []);

  const syncOnOpen = React.useCallback(
    async (reason: string, moduleId?: string) => {
      const env = syncEnvRef.current || {};
      const now = Date.now();
      if (now - openSyncLastRunRef.current < 4000) return;
      openSyncLastRunRef.current = now;

      // الصلاحية تُقرأ من المكتب لحظة الفتح، مش من نسخة محفوظة وقت تشغيل التطبيق.
      let liveProfile = env.roleProfile;
      try {
        await env.session?.refresh?.();
        liveProfile = readLiveProfile() || liveProfile;
      } catch {
        /* المكتب مش متاح: نستخدم آخر صلاحيات معروفة */
      }

      // شاشة صلاحيتها مقفولة: مفيش سحب ومفيش دفع.
      if (moduleId && !canAccessModule(liveProfile, moduleId)) {
        logOpenSync(`${reason}#blocked`, { blockedByPermission: moduleId });
        return;
      }

      try {
        await env.runSyncCycle?.({ isManual: false });
      } catch {
        /* المكتب مش متاح: الشغل يكمل محلياً زي ما هو */
      }
      logOpenSync(reason);
    },
    [logOpenSync]
  );

  const LIST_TABS: TabId[] = [
    'dashboard',
    'clients',
    'calendar-sessions',
    'cases',
    'folder-tree',
    'case-document-scanner',
    'review-cases',
    'execution-notices',
    'borrowing',
    'notes',
    'finance',
    'encyclopedia',
    'field-expenses',
    'users-sync',
  ];

  // نعيد المزامنة عند تغيّر الصلاحيات كذلك: أول ما تتفتح صلاحية شاشة،
  // الشاشة بتبدأ تزامن من غير ما التطبيق يتقفل ويتفتح.
  const permissionSignature = React.useMemo(
    () => `${roleProfile?.role || ''}|${(roleProfile?.modules || []).join(',')}`,
    [roleProfile]
  );

  React.useEffect(() => {
    if (!LIST_TABS.includes(activeTab)) return;
    void syncOnOpen(`tab:${activeTab}`, activeTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, permissionSignature, syncOnOpen]);

  // تحقق العنوان لا يلغي الربط لو جهاز المكتب مش متاح مؤقتاً.
  React.useEffect(() => {
    let cancelled = false;
    void validateStoredHubAddress().then((result) => {
      if (cancelled) return;
      if (result.cleared) {
        try {
          (window as any).__legalaiHubAddressCheck = { at: new Date().toISOString(), cleared: result.base || 'stale' };
        } catch {}
        void session.refresh();
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // تنبيهات الجلسات: تتجدول على الجهاز (تليفون) أو كتنبيه نظام (كمبيوتر)،
  // وبتتحدث مع أي تغيير في الجلسات أو في إعدادات التوقيت.
  const [reminderSettingsVersion, setReminderSettingsVersion] = React.useState(0);
  React.useEffect(() => {
    const bump = () => setReminderSettingsVersion((v) => v + 1);
    window.addEventListener('legalai-reminders-updated', bump);
    return () => window.removeEventListener('legalai-reminders-updated', bump);
  }, []);
  React.useEffect(() => {
    const run = () => {
      if (isNativeShell() && (session.state.revoked || session.state.status === 'disabled')) {
        void clearLocalAgenda().catch(() => {});
        return;
      }
      if (isNativeShell() && !isActiveProfile(roleProfile)) return;
      void syncSessionReminders((isNativeShell() ? visibleSessions : store.sessions) || [], {
        diag: {
          deviceId: (() => { try { return readHubIdentity()?.deviceId || ''; } catch { return ''; } })(),
          hasToken: (() => { try { return Boolean(readHubIdentity()?.token); } catch { return false; } })(),
          storeSessions: (store.sessions || []).length,
          visibleSessions: (visibleSessions || []).length,
          role: roleProfile?.role || '',
          hubRole: session.state.profile?.role || '',
          hubSource: session.state.profile ? 'hub-profile' : 'none',
          branch: roleProfile?.branchId || '',
        },
      }).catch(() => {
        /* Unlike the live feed, scheduled local reminders do not need a hub. */
      });
    };
    run();
    const onVisible = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [store.sessions, visibleSessions, roleProfile, reminderSettingsVersion, session.state.revoked, session.state.status]);

  // الطباعة: خلفية الورق أبيض دايمًا. لون خلفية body بيتحط inline بـ!important
  // من إعدادات الثيم، وأي قاعدة CSS بتخسر قصاده — فبنحفظه ونبدّله وقت الطباعة
  // ونرجّعه بعده، عشان الورق ما يطلعش غامق والنص الغامق يبان.
  React.useEffect(() => {
    let saved = '';
    const toPaper = () => {
      try {
        saved = document.body.style.getPropertyValue('background-color');
        document.body.style.setProperty('background-color', '#ffffff', 'important'); // color-gate-allow: ورق الطباعة أبيض مش لون واجهة
        document.body.style.setProperty('background-image', 'none', 'important');
      } catch { /* ignore */ }
    };
    const backToScreen = () => {
      try {
        if (saved) document.body.style.setProperty('background-color', saved, 'important');
        else document.body.style.removeProperty('background-color');
        // صورة الأرضية بقت على body نفسها (طبقة واحدة للشاشة كلها). القاعدة دي
        // بتحط background-image:none وقت الطباعة، فلازم تتشال بعده — قبل كده
        // كانت بتفضل inline وتمنع الأرضية إنها ترجع بعد أول طباعة.
        document.body.style.removeProperty('background-image');
      } catch { /* ignore */ }
    };
    window.addEventListener('beforeprint', toPaper);
    window.addEventListener('afterprint', backToScreen);
    // مش كل المسارات بتطلق beforeprint (معاينة داخلية/محاكاة طباعة)، فبنراقب
    // تغيّر الوسيط نفسه كمان.
    const mq = window.matchMedia('print');
    const onMedia = (e: MediaQueryListEvent) => (e.matches ? toPaper() : backToScreen());
    try { mq.addEventListener('change', onMedia); } catch { /* متصفح قديم */ }
    if (mq.matches) toPaper();
    return () => {
      window.removeEventListener('beforeprint', toPaper);
      window.removeEventListener('afterprint', backToScreen);
      try { mq.removeEventListener('change', onMedia); } catch { /* ignore */ }
    };
  }, []);

  React.useEffect(() => {
    if (!modals.selectedDossierClient && !modals.selectedCaseForDetails) return;
    void syncOnOpen(
      modals.selectedCaseForDetails ? 'modal:case-file' : 'modal:client-dossier',
      modals.selectedCaseForDetails ? 'cases' : 'clients'
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modals.selectedDossierClient, modals.selectedCaseForDetails, syncOnOpen]);

  // -------------------------------------------------------------------------
  // زرار الرجوع في أندرويد: طبقة طبقة، وبعدها التبويب ← الرئيسية، وبعدها تنبيه
  // الخروج. كل طبقة مفتوحة (مودال/شيت/قايمة/لوحة) بتتسجّل هنا، واللي فوق على
  // الشاشة بيتقفل الأول — فالرجوع بيمشي في نفس تسلسل الشاشات اللي المستخدم دخل
  // منه بدل ما يطلع من التطبيق.
  // -------------------------------------------------------------------------
  // فورم اتفتح من قضية أو موكل بيرجّع صاحبه بعد ما يتقفل بالرجوع، عشان التسلسل
  // يبقى: تبويب ← قضية ← تعديل قضية، والرجوع بنفس الترتيب.
  const formReturnRef = React.useRef<(() => void) | null>(null);
  const [backHint, setBackHint] = React.useState<{ text: string; at: number } | null>(null);
  const backExitArmedAt = React.useRef(0);

  const closeClientModal = () => {
    modals.setIsClientModalOpen(false);
    modals.setEditingClient(null);
  };
  const closeSessionModal = () => {
    modals.setIsSessionModalOpen(false);
    modals.setEditingSession(null);
    modals.setSessionInitialDate(undefined);
    modals.setSessionInitialCaseNo(undefined);
    modals.setSessionInitialClient(undefined);
    modals.setSessionInitialCourt(undefined);
    modals.setSessionInitialChamber(undefined);
    modals.setSessionInitialDegree(undefined);
    modals.setSessionInitialCaseId(undefined);
  };
  const closeCaseModal = () => {
    modals.setIsCaseModalOpen(false);
    modals.setEditingCase(null);
  };
  const closeExecutionModal = () => {
    modals.setIsExecutionModalOpen(false);
    modals.setEditingExecution(null);
  };
  const closeBorrowModal = () => {
    modals.setIsBorrowModalOpen(false);
    modals.setEditingBorrow(null);
  };
  const closeNoteModal = () => {
    modals.setIsNoteModalOpen(false);
    modals.setEditingNote(null);
    modals.setNoteInitialCaseId(undefined);
  };
  const closeTransactionModal = () => {
    modals.setIsTransactionModalOpen(false);
    modals.setEditingTransaction(null);
    modals.setTransactionInitialClientId(undefined);
  };
  const closeStatementModal = () => {
    modals.setIsStatementModalOpen(false);
    modals.setStatementClient(null);
    modals.setStatementReceiptTx(null);
  };
  const closePhoneFiles = () => modals.setIsPhoneFilesOpen(false);
  const closeCaseDetails = () => modals.setSelectedCaseForDetails(null);
  const closeDossier = () => modals.setSelectedDossierClient(null);
  const closeMoreMenu = () => setIsMoreMenuOpen(false);
  const closeDesignerSignature = () => modals.setShowDesignerSignature(false);

  /** الفورم بيتقفل بالرجوع، وبيرجّع الشاشة اللي اتفتح منها لو كان جاي من قضية/موكل. */
  const closeFormByBack = (close: () => void) => () => {
    const back = formReturnRef.current;
    formReturnRef.current = null;
    close();
    if (back) back();
  };

  useBackLayer(Boolean(modals.selectedDossierClient), BACK_ORDER.dossier, closeDossier, 'dossier');
  useBackLayer(Boolean(modals.selectedCaseForDetails), BACK_ORDER.caseDetails, closeCaseDetails, 'case-details');
  useBackLayer(modals.isPhoneFilesOpen, BACK_ORDER.phoneFiles, closePhoneFiles, 'phone-files');
  useBackLayer(modals.isClientModalOpen, BACK_ORDER.formModal, closeFormByBack(closeClientModal), 'client-form');
  useBackLayer(modals.isSessionModalOpen, BACK_ORDER.formModal, closeFormByBack(closeSessionModal), 'session-form');
  useBackLayer(modals.isCaseModalOpen, BACK_ORDER.formModal, closeFormByBack(closeCaseModal), 'case-form');
  useBackLayer(modals.isExecutionModalOpen, BACK_ORDER.formModal, closeFormByBack(closeExecutionModal), 'execution-form');
  useBackLayer(modals.isBorrowModalOpen, BACK_ORDER.formModal, closeFormByBack(closeBorrowModal), 'borrow-form');
  useBackLayer(modals.isNoteModalOpen, BACK_ORDER.formModal, closeFormByBack(closeNoteModal), 'note-form');
  useBackLayer(modals.isTransactionModalOpen, BACK_ORDER.formModal, closeFormByBack(closeTransactionModal), 'transaction-form');
  useBackLayer(modals.isStatementModalOpen, BACK_ORDER.formModal, closeFormByBack(closeStatementModal), 'statement-form');
  useBackLayer(isMoreMenuOpen, BACK_ORDER.moreMenu, closeMoreMenu, 'more-menu');
  useBackLayer(modals.showDesignerSignature, BACK_ORDER.designer, closeDesignerSignature, 'designer');

  // الفورمات كلها مقفولة: مفيش شاشة ترجع ليها بعد كده.
  const anyFormOpen = modals.isClientModalOpen || modals.isSessionModalOpen || modals.isCaseModalOpen
    || modals.isExecutionModalOpen || modals.isBorrowModalOpen || modals.isNoteModalOpen
    || modals.isTransactionModalOpen || modals.isStatementModalOpen;
  React.useEffect(() => {
    if (!anyFormOpen) formReturnRef.current = null;
  }, [anyFormOpen]);

  // مفيش طبقة مفتوحة: تبويب ← الرئيسية، وفي الرئيسية أول ضغطة بتنبه والتانية بتنزّل التطبيق.
  useBackRoot(() => {
    const now = Date.now();
    const decision = decideRootBack({ onTab: activeTab !== 'dashboard', now, armedAt: backExitArmedAt.current });
    backExitArmedAt.current = decision.armedAt;
    if (decision.action === 'tab') {
      setActiveTab('dashboard');
      return 'handled';
    }
    if (decision.action === 'exit') {
      setBackHint(null);
      return 'exit';
    }
    setBackHint({ text: BACK_EXIT_HINT, at: now });
    return 'handled';
  });

  React.useEffect(() => {
    if (!backHint) return;
    const timer = setTimeout(() => {
      setBackHint(null);
      backExitArmedAt.current = 0;
    }, BACK_EXIT_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [backHint]);

  if (!isActiveProfile(roleProfile)) {
    return <SessionGate session={session} />;
  }

  // حالة الاتصال — مصدر واحد: حبّة نص في البار العلوي + زرار أيقونة واحد
  // بيفتح السب وإعادة المحاولة. نفس منطق السطر القديم، بس محسوب مرة واحدة.
  const connState = (() => {
    const localOnly = Boolean(session.state.localOnly);
    const problem = sync.syncStatus === 'error';
    const offline = !problem && (localOnly || Boolean(session.state.offline) || sync.syncStatus === 'offline');
    const causeText = (() => {
      switch (sync.syncErrorKind) {
        case 'offline': return 'لا يوجد إنترنت — شغّال محلي';
        case 'unreachable': return readHubReachability()?.reason || 'المكتب غير متاح — بمحاولة تلقائية';
        case 'auth': return 'الربط مرفوض — أعد الربط';
        case 'server': return 'المكتب رد بخطأ';
        case 'endpoint': return 'راجع عنوان المكتب والمنفذ';
        case 'permissions': return 'المكتب رفض الصلاحية';
        case 'payload': return 'طلب المزامنة كبير';
        default: return 'المكتب مش متاح — بنحاول تلقائياً';
      }
    })();
    const lastUpload = sync.lastSuccessfulUploadAt
      ? `آخر رفع ناجح: ${new Date(sync.lastSuccessfulUploadAt).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' })}`
      : 'لسه مفيش رفع ناجح';
    const pendingCount = Number((sync as any).pendingSyncCount) || 0;
    const officeHost = isOfficeHostEdition();
    if (officeHost) {
      // تلات حالات مفهومة على جهاز المكتب، مش اتنين:
      //  شغال · شغال بس شبكة المكتب (Tailscale) واقفة · فيه مشكلة.
      // «غير متصل» على مكتب شغال بتتقري كأنها عطل، والمكتب فعلاً بيكتب
      // ويقرا من مخزنه — اللي واقف هو وصول الأجهزة التانية.
      if (problem) {
        return { tone: 'bad' as const, label: 'فيه مشكلة', title: sync.syncErrorDetail || 'آخر محاولة مزامنة فشلت.', detail: causeText, lastUpload };
      }
      if (officeStatus !== 'active') {
        return {
          tone: 'ok' as const,
          label: 'المكتب شغال',
          title: 'شبكة المكتب (Tailscale) واقفة.',
          detail: 'البرنامج شغال على بيانات المكتب على الجهاز ده؛ الأجهزة التانية مش هتوصل لحد ما شبكة المكتب ترجع.',
          lastUpload,
        };
      }
      return { tone: 'ok' as const, label: 'متصل', title: 'الإنترنت وشبكة المكتب شغالين.', detail: 'البرنامج شغال على بيانات المكتب على الجهاز ده.', lastUpload };
    }
    if (problem) {
      return { tone: 'bad' as const, label: 'غير متصل', title: sync.syncErrorDetail || 'آخر محاولة مزامنة فشلت.', detail: causeText, lastUpload };
    }
    if (offline) {
      return {
        tone: 'bad' as const,
        label: 'غير متصل',
        title: localOnly ? 'الجهاز ده غير مربوط بالمكتب بعد.' : 'المكتب مش متاح دلوقتي.',
        detail: sync.syncErrorKind === 'auth' ? causeText : pendingCount > 0 ? `فيه ${pendingCount} سجل مستني المزامنة` : 'شغّال على البيانات المحلية، وهيزامن لوحده أول ما المكتب يرجع.',
        lastUpload,
      };
    }
    return {
      tone: 'ok' as const,
      label: 'متصل',
      title: sync.lastSyncTime ? `آخر مزامنة: ${sync.lastSyncTime}` : 'متصل بالمكتب',
      detail: sync.syncStatus === 'syncing' ? 'بيزامن دلوقتي…' : 'البيانات متزامنة مع المكتب.',
      lastUpload,
    };
  })();

  // خصائص شاشة الذكاء القضائي: نفس الشاشة بتفتح من عنصرين في الشريط
  // («الذكاء القضائي» بوضع الاستوديو، و«طلباتي» بوضع الطلبات).
  const aiAssistantProps = {
    onNavigateTab: setActiveTab,
    initialCategory: modals.aiStudioInitialCategory,
    initialType: modals.aiStudioInitialType,
    draftSeed: aiDraftSeed,
    profile: settings.profile,
    onSaveProfile: settings.handleSaveProfile,
    cases: visibleCases,
    clients: visibleClients,
    sessions: visibleSessions,
    executions: visibleExecutions,
    notes: visibleNotes,
    documents: [...store.scannedCaseDocuments, ...store.phoneDocuments],
    onAddCase: store.handleAddCaseFromAI,
    onAddNotice: (newNotice: Partial<ExecutionItem>) => {
      store.handleSaveExecution({
        type: newNotice.type || 'إعلان قضائي',
        caseNo: newNotice.caseNo || '',
        client: newNotice.client || 'الموكل الطالب',
        caseType: newNotice.caseType || 'صحيفة دعوى',
        date: newNotice.date || new Date().toISOString().split('T')[0],
        court: newNotice.court,
        action: newNotice.action || 'إعلان على يد محضر',
      });
    },
    onAddSession: (sessionData: Omit<Session, 'id'>) => store.handleSaveSession(sessionData),
    onAddNote: (noteData: Omit<NoteItem, 'id'>) => store.handleSaveNote(noteData),
    onNotify: showToast,
    officeName: settings.profile?.name || SHARED.t01,
  };

  return (
    <div
      /* ارتفاع الهيكل بيقصّر بارتفاع شريط التنقل وشريط التوقيع: الأرضية
         بتنتهي عندهم بدل ما تمتد تحتهم. */
      /* الارتفاع من #root (عنده height:100% وبديل dvh)، مش من dvh هنا:
         التعريف بـdvh على عنصر واحد مالوش بديل — WebView أقدم بيرميه كله
         فيبقى الجذر بلا ارتفاع والشريطين بره الشاشة (عيب الأندرويد 25 ديسمبر). */
      /* النسبة المئوية بتتحسب بوحدات الـlayout قبل الـzoom، والشريطان
         بيتقاسوا بالبكسل الحقيقي — فبنقسم ارتفاعهم على الـzoom بدل ما نقسم
         الارتفاع كله. القسمة القديمة كانت بتخلي الجذر أطول من الشاشة
         (قياس 390×844: الجذر 903 والمحتوى بينزل تحت الشريط). */
      style={{ height: 'calc(100% - (var(--app-bottombar-h) + var(--bottom-strip-h, 0px)) / var(--ui-zoom, 1))' }}
      className={`app-zoom-root relative overflow-hidden flex flex-col antialiased text-right theme-dark palette-${settings.palette} bg-[var(--app-bg)] text-slate-100`}
    >
      {/* Liquid Glass Dynamic Ambient Background Orbs */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div
          className={`absolute -top-32 -right-32 w-[32rem] h-[32rem] rounded-full blur-3xl opacity-25 liquid-orb-1 transition-all duration-700`}
          style={{ background: settings.orbBackgrounds.orb1 }}
        />
        <div
          className={`absolute top-1/3 -left-32 w-[34rem] h-[34rem] rounded-full blur-3xl opacity-25 liquid-orb-2 transition-all duration-700`}
          style={{ background: settings.orbBackgrounds.orb2 }}
        />
        <div
          className={`absolute -bottom-32 right-1/4 w-[32rem] h-[32rem] rounded-full blur-3xl opacity-20 liquid-orb-3 transition-all duration-700`}
          style={{ background: settings.orbBackgrounds.orb3 }}
        />
      </div>

      {/* شاشة تحضير مسمّاة: المكتب ما يبانش فاضي ولا نصّه فاضي وهو بيجهّز */}
      {(sync.firstLoadPending || !secureReady) && (
        <StartupPrepScreen
          step={
            !secureReady
              ? 'بنفتح التخزين المشفّر على الجهاز…'
              : isOfficeHostEdition()
              ? 'بنجهّز بيانات المكتب على الجهاز ده…'
              : sync.syncStatus === 'syncing'
              ? 'بنوصل بالمكتب…'
              : 'بنفتح على بياناتك المحلية…'
          }
          detail={sync.syncErrorDetail || undefined}
          onRetry={sync.handleManualSync}
        />
      )}

      {/* المكتب مش واصل: الشل بيفتح محليًا، ولازم يقولها صريح — مش يسيب
          المستخدم فاكر إن شغله وصل المكتب. (قاعدة مصفوفة القواعد بتقيس العنصر
          ده بالاسم: data-offline-local-mode.) */}
      {!isOfficeHostEdition() && !sync.firstLoadPending && secureReady && (sync.syncStatus === 'offline' || sync.syncStatus === 'error') && (
        <button
          type="button"
          data-offline-local-mode="1"
          role="status"
          onClick={() => setActiveTab('settings')}
          title="افتح الربط والمزامنة"
          className="relative z-20 mx-2 mt-1 w-[calc(100%-1rem)] rounded-xl border border-amber-400/50 bg-amber-400/10 px-3 py-1.5 text-right text-[11.5px] leading-5 text-amber-900 dark:text-amber-200"
        >
          <b>المكتب مش واصل — شغال على البيانات المحلية.</b> كل تعديل بيتسجل على الجهاز ده،
          وأول ما المكتب يرجع هيتزامن تلقائيًا. آخر مزامنة ناجحة: {sync.lastSyncTime || 'لسه مفيش'}.
          <span className="font-bold underline"> اضغط هنا للربط والمزامنة والتقرير.</span>
        </button>
      )}

      {/* Main App Wrapper */}
      <div className={`relative z-10 flex flex-1 min-h-0 overflow-hidden${sync.firstLoadPending ? ' invisible' : ''}`}>
        {/* Main Content Area */}
        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          {/* Top Navbar */}
          <TopNavbar
            signedIn={{ displayName: roleProfile?.displayName, role: roleProfile?.role }}
            clients={visibleClients}
            cases={visibleCases}
            documents={[...store.phoneDocuments, ...store.scannedCaseDocuments]}
            sessions={visibleSessions}
            executions={visibleExecutions}
            profile={settings.profile}
            themeMode={settings.themeMode}
            isSidebarCollapsed={settings.isSidebarCollapsed}
            onToggleSidebarCollapse={settings.handleToggleSidebar}
            onOpenClientModal={() => {
              modals.setEditingClient(null);
              modals.setIsClientModalOpen(true);
            }}
            onOpenCaseModal={() => {
              modals.setEditingCase(null);
              modals.setIsCaseModalOpen(true);
            }}
            onOpenSessionModal={() => {
              modals.setEditingSession(null);
              modals.setSessionInitialDate(undefined);
              modals.setIsSessionModalOpen(true);
            }}
            onOpenExecutionModal={() => {
              modals.setEditingExecution(null);
              modals.setExecutionInitialDate(undefined);
              modals.setIsExecutionModalOpen(true);
            }}
            onOpenBorrowModal={() => {
              modals.setEditingBorrow(null);
              modals.setIsBorrowModalOpen(true);
            }}
            onOpenNoteModal={() => {
              modals.setEditingNote(null);
              modals.setNoteInitialCaseId(undefined);
              modals.setIsNoteModalOpen(true);
            }}
            onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
            onSendWhatsAppSummary={modals.handleSendWhatsAppSummary}
            onOpenTransactionModal={() => {
              modals.setEditingTransaction(null);
              modals.setTransactionInitialType('income');
              modals.setTransactionInitialClientId(undefined);
              modals.setIsTransactionModalOpen(true);
            }}
            approachingSessions={store.approachingSessions}
            androidNotices={androidNotices}
            onSimulatePushNotification={androidNotices ? undefined : () => modals.triggerSimulationRef.current?.()}
            onNavigateToSession={modals.handleNavigateToSession}
            syncStatus={sync.syncStatus}
            pushPending={sync.pushPending}
            pushPendingMessage={sync.pushPendingMessage}
            lastSyncTime={sync.lastSyncTime}
            lastSuccessfulUploadAt={sync.lastSuccessfulUploadAt}
            onTriggerSync={sync.handleManualSync}
            onOpenPhoneFiles={() => modals.setIsPhoneFilesOpen(true)}
            onOpenAIAssistant={JUDICIAL_AI_TAB_ID ? openJudicialAi : undefined}
            pendingApprovals={sync.pendingApprovals}
            onNavigateToApprovals={sync.handleNavigateToApprovals}
            approvalsCount={approvalsCount}
            onOpenApprovalList={() => setActiveTab('approvals')}
            roleProfile={roleProfile}
            connState={connState}
            onRetrySync={() => void sync.handleManualSync()}
            onOpenDesignerSignature={() => modals.setShowDesignerSignature(true)}
            onOpenMenu={() => setIsMoreMenuOpen(true)}
          />

          {/* سطر الاعتماد على التليفون: الشريط ضيق فاسم المصمم بينزل تحته
              بعرض الشاشة بخط صغير — نفس سطر الاعتماد اللي في النسخ الموزّعة. */}
          <button
            type="button"
            onClick={() => modals.setShowDesignerSignature(true)}
            className="app-credit-strip"
            title="توقيع المصمم"
          >
            <img src="/mohamoun-logo.png" alt="شعار Mohamoun" />
            <span><b>Mohamed Atia</b> · <span dir="ltr" className="font-mono">01003341936</span></span>
          </button>

          {/* مفيش سطر إشعارات تحت الهيدر: التنبيهات بقت قايمة منبثقة (تنبيه رول
              الغد جوه كارت الجلسات، والباقي في قايمة الجرس). أول حاجة تحت
              الهيدر هي الكروت، على الكمبيوتر والتليفون. */}
          <StorageHealthBanner />
          <OfficeIdentityBanner />
          {/* شريط حالة الذكاء المحلي: كان مكتوب بس مش متحمّل في أي شاشة،
              فالمستخدم ما كانش بيشوف لا نسبة ولا رسالة خطأ أثناء التنزيل. */}

          {/* شريط تنبيه النسخ الاحتياطي للمكتب بس: التليفون مش بيعمل نسخ. */}
          {/* «إعدادات النسخ» كانت بتفتح تبويب الإعدادات العام (إعدادات المستخدم)
              بدل شاشة النسخ الاحتياطي نفسها. */}
          <BackupBanner state={desktopBackup} onSettings={() => setActiveTab((BACKUP_TAB_ID || 'settings') as TabId)} />

          {/* Tab Views Container */}
          <main
            id="app-main"
            className={`order-5 flex-1 min-h-0 w-full max-w-full p-2 sm:p-3 md:p-4 pb-2 sm:pb-3 md:pb-4 bg-[var(--app-bg)] ${
              activeTab === 'gov-browser'
                ? 'flex flex-col overflow-hidden'
                : 'overflow-y-auto overflow-x-hidden'
            }`}
          >
            <PullToRefresh onRefresh={() => void sync.handleManualSync()} />
            {activeTab === 'dashboard' && (
              <DashboardTab
                profile={settings.profile}
                clients={visibleClients}
                cases={visibleCases}
                sessions={visibleSessions}
                executions={visibleExecutions}
                borrowingsCount={store.borrowings.filter((b) => b.status !== 'تم الاسترداد' && b.loan_status !== 'تم الاسترداد').length}
                welcomeUser={settings.welcomeUser}
                welcomeRole={settings.welcomeRole}
                financeIncome={store.totalFinanceIncome}
                financeRemaining={store.totalFinanceOutstanding}
                onNavigateTab={setActiveTab}
                onOpenSessionModal={() => {
                  modals.setEditingSession(null);
                  modals.setSessionInitialDate(undefined);
                  modals.setIsSessionModalOpen(true);
                }}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onNotify={showToast}
                canAccess={canAccess}
                connectionLabel={connState.label}
                lastSyncLabel={sync.lastSyncTime || ''}
                onSetSessionStatus={(sessionId, status) => {
                  // الاختيار اليدوي بيتكتب على سجل الجلسة نفسه (نفس حقل status
                  // المتزامن)، فيغلب أي استنتاج تلقائي في شاشة الجلسات.
                  const target = store.sessions.find((item) => item.id === sessionId);
                  if (!target) return;
                  const { id: _sessionId, ...rest } = target;
                  store.handleSaveSession({ ...rest, status }, sessionId);
                  showToast(`✅ حالة الجلسة اتسجلت: ${status === 'تأجيل' ? 'مؤجلة' : status}`);
                }}
              />
            )}

            {activeTab === 'clients' && canAccess('clients') && (
              <ClientsTab
                clients={visibleClients}
                cases={visibleCases}
                onOpenAddModal={() => {
                  modals.setEditingClient(null);
                  modals.setIsClientModalOpen(true);
                }}
                onEditClient={(cl) => {
                  modals.setEditingClient(cl);
                  modals.setIsClientModalOpen(true);
                }}
                onOpenDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `موكل: ${title}`)}
                onDeleteClient={store.handleDeleteClient}
                canManageRecords={isFullAccessRole(roleProfile?.role)}
              />
            )}

            {activeTab === 'calendar-sessions' && canAccess('calendar-sessions') && (
              <CalendarSessionsTab
                sessions={visibleSessions}
                executions={visibleExecutions}
                clients={visibleClients}
                cases={visibleCases}
                profile={settings.profile}
                initialSelectedDate={modals.calendarTargetDate}
                initialSessionId={modals.calendarTargetSessionId}
                onOpenAddModal={(date) => {
                  modals.setEditingSession(null);
                  modals.setSessionInitialDate(date);
                  modals.setSessionInitialCaseNo(undefined);
                  modals.setSessionInitialClient(undefined);
                  modals.setSessionInitialCourt(undefined);
                  modals.setIsSessionModalOpen(true);
                }}
                onEditSession={(s) => {
                  modals.setEditingSession(s);
                  modals.setIsSessionModalOpen(true);
                }}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `جلسة: ${title}`)}
                onDeleteSession={store.handleDeleteSession}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenCaseDetails={modals.handleOpenCaseDetails}
                onNotify={showToast}
              />
            )}

            {activeTab === 'cases' && canAccess('cases') && (
              <CasesTab
                onOpenCaseFolder={(cs) => void modals.openCaseFolder({ id: cs.id, no: cs.no, client: cs.client })}
                onOpenFolderTree={(ctx) => {
                  setFolderTreeContext(ctx || {});
                  setActiveTab('folder-tree');
                }}
                cases={visibleCases}
                clients={visibleClients}
                sessions={visibleSessions}
                notes={visibleNotes}
                onOpenAddModal={() => {
                  modals.setEditingCase(null);
                  modals.setIsCaseModalOpen(true);
                }}
                onEditCase={(cs) => {
                  modals.setEditingCase(cs);
                  modals.setIsCaseModalOpen(true);
                }}
                onDeleteCase={store.handleDeleteCase}
                canManageRecords={isFullAccessRole(roleProfile?.role)}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenCaseDetails={modals.handleOpenCaseDetails}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `قضية: ${title}`)}
                onOpenNoteForCase={modals.handleOpenAddNoteForCase}
              />
            )}

            {activeTab === 'folder-tree' && canAccess('folder-tree') && (
              <CaseFolderTreeTab
                clients={visibleClients}
                clientsBasePath={settings.clientsBasePath}
                initialClient={folderTreeContext.clientName}
                initialCaseNo={folderTreeContext.caseNo}
                onBack={() => setActiveTab('cases')}
                onNotify={showToast}
              />
            )}

            {activeTab === 'case-document-scanner' && canAccess('case-document-scanner') && (
              <CaseDocumentScanner
                clients={visibleClients}
                cases={visibleCases}
                documents={store.scannedCaseDocuments}
                initialCase={modals.scannerInitialCase}
                initialClient={modals.scannerInitialClient}
                clientsBasePath={settings.clientsBasePath}
                isDark={settings.themeMode === 'dark'}
                onSaveDocument={store.handleSaveScannedCaseDocument}
                onDeleteDocument={store.handleDeleteScannedCaseDocument}
                onNotify={showToast}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, title)}
                onExitScanner={() => setActiveTab('cases')}
              />
            )}

            {activeTab === 'review-cases' && canAccess('review-cases') && (
              <ReviewCasesTab
                items={store.reviewCases}
                cases={visibleCases}
                clients={visibleClients}
                sessions={visibleSessions}
                profile={settings.profile}
                onAddCases={store.handleAddReviewCases}
                onUpdateItem={store.handleUpdateReviewCase}
                onDeleteItem={store.handleDeleteReviewCase}
                onClearAll={store.handleClearReviewCases}
                onOpenCaseDetails={modals.handleOpenCaseDetails}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onNotify={showToast}
                canDelete={roleProfile?.role === 'general_manager' || !roleProfile}
                canAssign={
                  // 'branch_manager' مش في اتحاد الأدوار على القاعدة 681c469 — الشرط بقى
                  // المدير العام أو من غير بروفايل (زي الفرع قبل التطبيق).
                  !roleProfile || roleProfile.role === 'general_manager'
                }
              />
            )}

            {activeTab === 'experts' && canAccess('experts') && (
              <ExpertsTab
                experts={store.experts}
                onSave={store.handleSaveExpert}
                onDelete={store.handleDeleteExpert}
                onNotify={showToast}
              />
            )}

            {activeTab === 'execution-notices' && canAccess('execution-notices') && (
              <ExecutionNoticesTab
                executions={visibleExecutions}
                clients={visibleClients}
                onOpenAddModal={() => {
                  modals.setEditingExecution(null);
                  modals.setExecutionInitialDate(undefined);
                  modals.setIsExecutionModalOpen(true);
                }}
                onEditExecution={(e) => {
                  modals.setEditingExecution(e);
                  modals.setIsExecutionModalOpen(true);
                }}
                onDeleteExecution={store.handleDeleteExecution}
                canManageRecords={isFullAccessRole(roleProfile?.role)}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `إجراء: ${title}`)}
                noticesBasePath={settings.clientsBasePath || undefined}
                profile={roleProfile}
                onNotify={showToast}
              />
            )}

            {activeTab === 'borrowing' && canAccess('borrowing') && (
              <BorrowingTab
                borrowings={visibleBorrowings}
                clients={visibleClients}
                onOpenAddModal={() => {
                  modals.setEditingBorrow(null);
                  modals.setIsBorrowModalOpen(true);
                }}
                onEditBorrow={(b) => {
                  modals.setEditingBorrow(b);
                  modals.setIsBorrowModalOpen(true);
                }}
                onToggleStatus={store.handleToggleBorrowStatus}
                onDeleteBorrow={store.handleDeleteBorrow}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `إعارة: ${title}`)}
              />
            )}

            {activeTab === 'notes' && canAccess('notes') && (
              <NotesTab
                notes={visibleNotes}
                cases={visibleCases}
                clients={visibleClients}
                profile={settings.profile}
                onOpenAddModal={(caseId) => {
                  modals.setEditingNote(null);
                  modals.setNoteInitialCaseId(caseId);
                  modals.setIsNoteModalOpen(true);
                }}
                onEditNote={(note) => {
                  modals.setEditingNote(note);
                  modals.setNoteInitialCaseId(note.caseId);
                  modals.setIsNoteModalOpen(true);
                }}
                onDeleteNote={store.handleDeleteNote}
                onTogglePin={store.handleTogglePinNote}
                onSelectCase={() => {
                  setActiveTab('cases');
                }}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onNotify={showToast}
              />
            )}

            {activeTab === 'finance' && canAccess('finance') && (
              <FinanceTab
                transactions={visibleFinance}
                clients={visibleClients}
                cases={visibleCases}
                clientAgreedFees={settings.clientAgreedFees}
                clientSettlements={settings.clientSettlements}
                agreedFees={settings.clientAgreedFees}
                settlements={settings.clientSettlements}
                onOpenTransactionModal={(type, clientId, editing) => {
                  modals.setEditingTransaction(editing || null);
                  modals.setTransactionInitialType(type || 'income');
                  modals.setTransactionInitialClientId(clientId);
                  modals.setIsTransactionModalOpen(true);
                }}
                onOpenAddTransaction={(type, clientId) => {
                  modals.setEditingTransaction(null);
                  modals.setTransactionInitialType(type);
                  modals.setTransactionInitialClientId(clientId);
                  modals.setIsTransactionModalOpen(true);
                }}
                canManageRecords={isFullAccessRole(roleProfile?.role)}
                onEditTransaction={(tx) => {
                  modals.setEditingTransaction(tx);
                  modals.setTransactionInitialType(tx.type);
                  modals.setTransactionInitialClientId(tx.clientId);
                  modals.setIsTransactionModalOpen(true);
                }}
                onDeleteTransaction={store.handleDeleteTransaction}
                onUpdateAgreedFee={settings.handleUpdateAgreedFee}
                onToggleSettlement={settings.handleToggleSettlement}
                onOpenStatementModal={(client, receiptTx) => {
                  modals.setStatementClient(client);
                  modals.setStatementReceiptTx(receiptTx || null);
                  modals.setIsStatementModalOpen(true);
                }}
                onPrintStatement={(client) => {
                  modals.setStatementClient(client);
                  modals.setStatementReceiptTx(null);
                  modals.setIsStatementModalOpen(true);
                }}
                onPrintReceipt={(tx) => {
                  const client = store.clients.find((c) => c.id === tx.clientId || c.name === tx.clientName) || null;
                  modals.setStatementClient(client);
                  modals.setStatementReceiptTx(tx);
                  modals.setIsStatementModalOpen(true);
                }}
                onNotify={showToast}
              />
            )}

            {activeTab === JUDICIAL_AI_TAB_ID && canAccess(JUDICIAL_AI_TAB_ID) && (
              <AIAssistantTab {...aiAssistantProps} />
            )}

            {activeTab === 'gov-browser' && canAccess('gov-browser') && (
              <GovBrowserTab
                appUiZoom={settings.uiZoom ?? DEFAULT_UI_ZOOM}
                onNotify={showToast}
              />
            )}

            {activeTab === 'encyclopedia' && canAccess('encyclopedia') && (
              <EncyclopediaTab
                initialQuery={encyclopediaQuery}
                basePath={settings.basePath}
                clientsBasePath={settings.clientsBasePath}
                profile={settings.profile}
                onNavigateSettings={() => setActiveTab('settings')}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `موسوعة: ${title}`)}
                onOpenAddNoticeModal={() => {
                  modals.setEditingExecution(null);
                  modals.setExecutionInitialDate(undefined);
                  modals.setIsExecutionModalOpen(true);
                }}
                onNavigateNotices={() => setActiveTab('execution-notices')}
                onNavigateCases={() => setActiveTab('cases')}
                onNavigateClients={() => setActiveTab('clients')}
                onOpenAIStudio={(cat, title) => {
                  // على الجهاز مفيش ذكاء قضائي: الطلب ده ما بيعملش حاجة.
                  modals.setAiStudioInitialCategory(cat || 'civil');
                  modals.setAiStudioInitialType(title || '');
                  openJudicialAi();
                }}
                onAddCase={store.handleAddCaseFromAI}
                onAddNotice={(newNotice) => {
                  store.handleSaveExecution({
                    type: newNotice.type || 'إعلان قضائي',
                    caseNo: newNotice.caseNo || '',
                    client: newNotice.client || 'الموكل الطالب',
                    caseType: newNotice.caseType || 'صحيفة دعوى',
                    date: newNotice.date || new Date().toISOString().split('T')[0],
                    court: newNotice.court,
                    action: newNotice.action || 'إعلان على يد محضر',
                  });
                }}
                onNotify={showToast}
              />
            )}

            {activeTab === 'field-expenses' && canAccess('field-expenses') && (
              <FieldExpensesTab
                actor={deskUserProfile || roleProfile}
                readOnly={Boolean(officeDeviceIdentity)}
                transactions={visibleFinance}
                cases={visibleCases}
                onSave={store.handleSaveTransaction}
                onDelete={store.handleDeleteTransaction}
                onNotify={showToast}
              />
            )}

            {activeTab === 'users-sync' && (
              <div role="tablist" dir="rtl" className="mx-1 mb-1 flex items-end gap-1 border-b border-slate-200/70 dark:border-white/10">
                <button
                  type="button" role="tab" aria-selected={usersSyncTab === 'users'}
                  onClick={() => { setUsersSyncTab('users'); setActiveTab('users-sync'); }}
                  className={`rounded-t-lg px-4 py-2 text-xs font-bold cursor-pointer transition ${usersSyncTab === 'users' ? 'bg-white/10 text-amber-300 ring-1 ring-amber-400/40' : 'text-slate-400 hover:text-slate-200'}`}
                >المستخدمون والصلاحيات</button>
                <button
                  type="button" role="tab" aria-selected={usersSyncTab === 'sync'}
                  onClick={() => { setUsersSyncTab('sync'); setActiveTab('users-sync'); }}
                  className={`rounded-t-lg px-4 py-2 text-xs font-bold cursor-pointer transition ${usersSyncTab === 'sync' ? 'bg-white/10 text-amber-300 ring-1 ring-amber-400/40' : 'text-slate-400 hover:text-slate-200'}`}
                >الربط والمزامنة</button>
              </div>
            )}

            {/* حالة سيرفر المكتب: مكان واحد بس — أول شاشة «المستخدمون والمزامنة»
                على أي إصدار. كان فيه تركيبين تانيين (واحد لجهاز المكتب هنا
                وواحد جوّه P2pSettingsPanel)، فالكارت كان بيطلع مرتين على نفس
                الشاشة. */}
            {activeTab === 'users-sync' && (
              <div className="mx-1 mb-2">
                <OfficeServerStatus />
              </div>
            )}

            {/* جهاز المكتب: الشاشة بتعرض التلاتة بنفسها — الحالة، شبكة المكتب
                (Tailscale) بحالتها وأجهزتها، ومنفذ الربط اللي الـQR بيحمله.
                قبل كده كانت بتعرض الحالة بس، والاتنين التانيين كانوا جوّه
                P2pSettingsPanel المشروط بـ!isOfficeHostEdition() فما كانوش
                بيظهروا على المكتب خالص. */}
            {activeTab === 'users-sync' && usersSyncTab === 'sync' && isOfficeHostEdition() && (
              <div className="mx-1 mb-2 grid gap-2 lg:grid-cols-2">
                {/* min-w-0 على كل عمود: نص إنجليزي طويل جوّه الكارت (رابط
                    تنزيل Tailscale) كان بيوسّع عموده ويعمل تراكب على الكارت
                    اللي جنبه. الاتنين بيقعدوا في عمودهم بالظبط. */}
                <div className="min-w-0"><TailscalePeersCard /></div>
                <div className="min-w-0"><HubConnectionCard onNotify={showToast} officeMode /></div>
              </div>
            )}

            <RecoveredStoreBanner />

            {getOfficeCacheReadFailure() !== '' && (
              <div
                data-office-cache-read-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-[11.5px] leading-5 text-rose-800 dark:text-rose-200"
              >
                <b>مقدرناش نقرأ بيانات المكتب من التخزين.</b> مفيش حاجة اتمسحت، بس البرنامج مش شايف السجلات
                دلوقتي. البرنامج بيرفض أي محاولة حفظ على البيانات دي لحد ما تقفله وتفتحه تاني، عشان ما نكتبش فوق بياناتك. لو المشكلة فضلت قول للمكتب.
              </div>
            )}

            {!isOfficeHostEdition() && getHubBaseUrlResult().ok === false && (
              <div
                data-hub-url-read-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-[11.5px] leading-5 text-amber-900 dark:text-amber-200"
              >
                <b>مقدرناش نقرأ عنوان المكتب من التخزين.</b> البرنامج مش عارف يروح للمكتب، فممكن تلاقيه
                بيقول «مش مربوط» وهو مربوط. جرّب تقفله وتفتحه تاني، ولو المشكلة فضلت اكتب العنوان من شاشة الربط.
              </div>
            )}

            {!isOfficeHostEdition() && getSecureStoreInitError() !== '' && (
              <div
                data-secure-store-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-[11.5px] leading-5 text-amber-900 dark:text-amber-200"
              >
                <b>مقدرناش نحمّل بيانات الربط المشفّرة عند فتح البرنامج.</b> المكتب شغال وبياناتك في مكانها،
                لكن المزامنة مع المكتب ممكن تكون واقفة لحد ما تقفل البرنامج وتفتحه تاني. لو فضلت، قول للمكتب.
              </div>
            )}

            {!isOfficeHostEdition() && getDeviceIdReadFailure() !== '' && (
              <div
                data-device-id-read-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-[11.5px] leading-5 text-rose-800 dark:text-rose-200"
              >
                <b>مش عارفين هوية الجهاز على التخزين.</b> يعني البرنامج مش قادر يقول للمكتب مين الجهاز،
                فالمزامنة مع المكتب واقفة والبيانات بتتحفظ على الجهاز بس. جرّب تقفل البرنامج وتفتحه تاني،
                ولو المشكلة فضلت قول للمكتب.
              </div>
            )}

            {settings.preferencesReadable === false && (
              <div
                data-preferences-read-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-[11.5px] leading-5 text-rose-800 dark:text-rose-200"
              >
                <b>مقدرناش نقرأ إعداداتك المحفوظة من التخزين.</b> الثيم واللوحة والتكبير شغالين بالقيم الافتراضية،
                ومش بنحفظ أي تغيير فوق إعداداتك القديمة لحد ما التخزين يرجع. جرّب تقفل البرنامج وتفتحه تاني، ولو المشكلة فضلت قول للمكتب.
              </div>
            )}

            {activeTab === 'approvals' && canAccess('approvals') && (
              <ApprovalListTab onNotify={showToast} profile={roleProfile} />
            )}

            {activeTab === 'users-sync' && usersSyncTab === 'users' && canAccess('users-permissions') && (
              <UsersPermissionsTab actor={roleProfile} onNotify={showToast} />
            )}

            {/* النسخ الاحتياطي: الشاشة من سطح النسخ — على الأندرويد السطح stub
                فالمكوّن نفسه مش في الحزمة، والمعرّف فاضي فالشاشة ما بتتفتحش. */}
            {BACKUP_TAB_ID !== '' && activeTab === BACKUP_TAB_ID && canAccess('settings') && (
              <div className="p-1">
                <BackupScreen onNotify={showToast} jsonBackup={makeBackupScreenProps({ beforeCreate: sync.syncFullSnapshotToDesktopDb, actions: store.backup })} />
              </div>
            )}

            {activeTab === 'settings' && canAccess('settings') && (
              <SettingsTab
                officeSyncReport={isOfficeHostEdition() ? sync.officeSyncReport : undefined}
                themeMode={settings.themeMode}
                opacity={settings.opacity}
                cardBlur={settings.cardBlur}
                onUpdateCardBlur={settings.setCardBlur}
                uiZoom={settings.uiZoom}
                welcomeUser={settings.welcomeUser}
                welcomeRole={settings.welcomeRole}
                basePath={settings.basePath}
                clientsBasePath={settings.clientsBasePath}
                profile={settings.profile}
                onUpdateThemeMode={settings.handleUpdateThemeMode}
                onUpdateOpacity={settings.handleUpdateOpacity}
                onUpdateUiZoom={settings.handleUpdateUiZoom}
                onResetUiZoom={settings.handleResetUiZoom}
                onSaveWelcome={settings.handleSaveWelcome}
                onSaveBasePath={settings.handleSaveBasePath}
                onSaveClientsBasePath={settings.handleSaveClientsBasePath}
                onSaveProfile={settings.handleSaveProfile}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, title)}
                onResetAllData={store.handleResetAllData}
                onNotify={showToast}
                pairing={{
                  paired: Boolean(session.state.profile && !session.state.localOnly),
                  hubUrl: getHubBaseUrl(),
                  canManageMesh: canAccess('mesh-sync'),
                  onPaired: () => {
                    void session.refresh();
                  },
                  onOpenMeshPanel: () => { setUsersSyncTab('sync'); setActiveTab('users-sync'); },
                }}
                clients={visibleClients}
                cases={visibleCases}
                sessions={visibleSessions}
                executions={visibleExecutions}
                borrowings={visibleBorrowings}
                notes={visibleNotes}
              />
            )}

            {activeTab === 'users-sync' && usersSyncTab === 'sync' && canAccess('mesh-sync') && !isOfficeHostEdition() && (
              <P2pSettingsPanel
                isPhone={isNativeShell()}
                phoneApprovals={sync.pendingApprovals}
                onQuickApprove={sync.handleQuickApproveApproval}
                onQuickReject={sync.handleQuickRejectApproval}
                phonePairing={{
                  paired: Boolean(session.state.profile && !session.state.localOnly),
                  deviceLabel: session.state.profile?.displayName || '',
                  roleLabel: roleProfile?.role || '',
                  lastSyncLabel: sync.lastSyncTime || '',
                  recentSync: recentSyncItems,
                  onUnpair: () => {
                    // فصل الربط لازم يشيل الجهاز من المكتب كمان، ويقول الحقيقة
                    // لو المكتب مش متاح أو رفض، بدل ما يبان كأنه نجح.
                    void (async () => {
                      const deviceId = readHubIdentity()?.deviceId || '';
                      let hubNote = '';
                      if (deviceId) {
                        try {
                          const ok = await hubUnbindDevice(deviceId);
                          if (!ok) {
                            hubNote =
                              'الفصل تم على التليفون بس. المكتب ما أكدش الفصل — امسح الجهاز من شاشة «المستخدمون والصلاحيات» على جهاز المكتب كمان.';
                          }
                        } catch {
                          hubNote =
                            'المكتب مش متاح دلوقتي، فالفصل تم على التليفون بس. امسح الجهاز من شاشة «المستخدمون والصلاحيات» على المكتب أول ما يرجع.';
                        }
                      }
                      clearDeviceToken();
                      void clearNativeNoticeIdentity();
                      try {
                        localStorage.removeItem('app_role_profile_cache');
                      } catch {
                        /* ignore */
                      }
                      void session.refresh();
                      if (hubNote) showToast(hubNote);
                    })();
                  },
                }}
                viewerRole={roleProfile?.role || 'general_manager'}
                viewerBranchId={roleProfile?.branchId || 'main'}
                onNotify={showToast}
                officeName={settings.profile.title || settings.profile.name || 'مكتب المحامي الرقمي'}
                onIngestMeshRecords={sync.handleIngestMeshRecords}
                onOpenUsersPermissions={() => { setUsersSyncTab('users'); setActiveTab('users-sync'); }}
                backupProps={makeBackupPanelProps({ openBackup: () => setActiveTab(BACKUP_TAB_ID as TabId) })}
                onApprovalsListChange={sync.syncPendingApprovalsState}
                onTriggerSync={sync.handleManualSync}
                syncStatus={sync.syncStatus}
                lastSyncTime={sync.lastSyncTime}
              />
            )}
          </main>
        </div>
      </div>

      {/* Desktop Workstation Bottom Status Bar */}

      {/* Designer signature */}
      {modals.showDesignerSignature && (
        <div
          className="fixed inset-0 z-[300] flex items-center justify-center bg-black/70 p-4"
          onClick={closeDesignerSignature}
          role="dialog"
          aria-label="توقيع المصمم"
        >
          <div
            className="max-h-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src="/designer-signature.jpg"
              alt="شعار المصمم محمد عطية المحامي"
              className="block max-h-[78vh] w-auto"
            />
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm" dir="rtl">
              <span className="font-bold text-amber-700"><b>Mohamed Atia</b> · <span dir="ltr" className="font-mono">01003341936</span></span>
              <button
                type="button"
                onClick={closeDesignerSignature}
                className="rounded-lg bg-slate-100 px-3 py-1 text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* شريط حالة رفيع تحت الشريط السفلي: الاتصال في طرف، والتوقيع في الطرف التاني. */}
      {/* الشريطان السفليان بره .app-zoom-root: الطبقة دي عليها zoom وoverflow
          فالشريط كان بيتأثر بالاتنين (يطلع بره الشاشة على DPI 125%، ويتقصّ).
          الـportal على body بيخليهم في إحداثيات الشاشة الحقيقية في كل الشاشات. */}
      {createPortal(
        <div
          className={`theme-${settings.themeMode} palette-${settings.palette}`}
          dir="rtl"
          /* الحاوية كانت div عادي في تدفّق body: الشريط السفلي (position
             relative) كان بيتحط بعد #root اللي ارتفاعه 100٪، فبيقع تحت
             الشاشة (قياس 412×915: top=915 في شاشة 915 — البار مش موجود).
             الحاوية بقت مثبّتة على قاع الشاشة الحقيقي وعمود flex، فالشريطين
             فوق بعض جوه الشاشة على أي WebView. الـportal نفسه سايب زي ما هو
             لأن الجذر عليه zoom، وأي عنصر جوّه بيتصغّر معاه. */
          style={{
            position: 'fixed',
            insetInline: 0,
            bottom: 0,
            /* 40 مش 60: المودالات z-50، والحاوية المثبّتة كانت بتغطي زر
               «حفظ» في فورم الموكل على التليفون فالضغط بيعدي عليها. */
            zIndex: 40,
            display: 'flex',
            flexDirection: 'column-reverse',
            ...(() => {
            // الشريطان بره .app-zoom-root، فقواعد CSS بتاعة الثيم بتتغلب على
            // المتغيرات اللي على :root — بنحطها هنا صريح عشان ألوان الليلي
            // (الباهت/السطح/الحدود) توصل للشريطين في كل بلِت.
            const cfg: any = PALETTE_CONFIGS[settings.palette as keyof typeof PALETTE_CONFIGS] || PALETTE_CONFIGS.cblue;
            const d = settings.themeMode === 'dark' ? cfg?.dark : null;
            const vars: Record<string, string | undefined> = d
              ? { '--app-bg': d.bg, '--app-surface': d.surface, '--app-text': d.text, '--app-muted': d.muted, '--app-border': d.border }
              : { '--app-bg': cfg?.appBg, '--app-surface': cfg?.appSurface, '--app-text': cfg?.appText, '--app-muted': cfg?.appMuted, '--app-border': cfg?.appBorder };
            // الشريطان زجاج: نفس سطح الثيم بشفافية + نفس حد الزجاج اللمّاع
            // بتاع الكروت، فاللوح امتداد بصري للأرضية مش لون لوحده.
            const surface = (d ? d.surface : cfg?.appSurface) || '#171D2B'; // color-gate-allow: آخر بديل لو ملف الثيم ناقص
            vars['--app-bar-glass'] = `color-mix(in srgb, ${surface} 78%, transparent)`;
            vars['--app-glass-edge'] = d ? 'rgba(255,255,255,0.14)' : (cfg?.glassEdge || 'rgba(255,255,255,0.60)'); // color-gate-allow: حد الزجاج جاي من الثيم وفوقه بديل
            vars['--app-glass-inset'] = cfg?.glassInset || 'inset 0 1px 0 rgba(255,255,255,0.10)'; // color-gate-allow: نفس السبب
            const clean: Record<string, string> = {};
            for (const [k, v] of Object.entries(vars)) if (v) clean[k] = v;
            return Object.keys(clean).length ? (clean as React.CSSProperties) : undefined;
          })(),
          }}
        >
          <div className="app-status-strip" dir="rtl" role="status">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${connState.tone === 'ok' ? 'bg-emerald-400' : 'bg-rose-400'}`} />
              <span className="truncate" title={connState.title}>{connState.label}</span>
              {connState.tone !== 'ok' && (
                <button type="button" onClick={() => void sync.handleManualSync()} className="shrink-0 underline decoration-dotted" title="إعادة المحاولة الآن">↻ حاول تاني</button>
              )}
            </div>
            <button type="button" onClick={() => modals.setShowDesignerSignature(true)} className="app-status-strip__credit flex items-center gap-1.5 min-w-0" title="توقيع المصمم">
              <img src="/mohamoun-logo.png" alt="شعار Mohamoun" className="h-4 w-4 rounded-[4px] object-contain shrink-0" />
              <span className="truncate"><b>Mohamed Atia</b> · <span dir="ltr" className="font-mono">01003341936</span></span>
            </button>
          </div>

          {/* شريط التنقل السفلي: الشريط الوحيد للتنقل (كمبيوتر وتليفون) */}
          <BottomBar
            profile={roleProfile}
            activeTab={activeTab}
            onSelectTab={(tab) => { setActiveTab(tab); setIsMoreMenuOpen(false); }}
            tomorrowSessionCount={store.tomorrowCount}
            pendingApprovalsCount={sync.pendingMeshApprovalsCount}
            onOpenMore={(anchor) => {
              setMoreAnchor(anchor || null);
              setIsMoreMenuOpen((v) => !v);
            }}
            isMoreOpen={isMoreMenuOpen}
          />
        </div>,
        document.body,
      )}

      {/* لوحة «المزيد»: كل الأقسام اللي مش في الشريط السفلي */}
      <MoreMenuSheet
        open={isMoreMenuOpen}
        anchor={moreAnchor}
        onClose={closeMoreMenu}
        onSelectTab={setActiveTab}
        profile={roleProfile}
        reviewCasesCount={store.reviewCases.length}
        pendingApprovalsCount={sync.pendingMeshApprovalsCount}
        hidePcOnly={isNativeShell()}
      />

      {/* نظام الإشعارات ده مربوط للنغمة والتنبيه بس، ومخفي تماماً: مفيش نافذة
          منبثقة ولا مودال بيغطي الشاشة. */}
      {!demoMode && !androidNotices && (
        <div className="hidden" aria-hidden="true">
          <PushNotificationSystem
            sessions={visibleSessions}
            onNavigateToSession={modals.handleNavigateToSession}
            onNotifyToast={showToast}
            triggerSimulationRef={modals.triggerSimulationRef}
            pendingApprovals={sync.pendingApprovals}
            onNavigateToApprovals={sync.handleNavigateToApprovals}
            onQuickApprove={sync.handleQuickApproveApproval}
            onQuickReject={sync.handleQuickRejectApproval}
          />
        </div>
      )}

      {/* Toast Notification — تنبيه الخروج بيستخدم نفس الشكل والمكان */}
      {(toastMessage || backHint) && (
        <div
          data-back-exit-hint={backHint ? '1' : undefined}
          className="fixed bottom-24 sm:bottom-10 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] px-4 py-2 liquid-glass border border-amber-400/40 text-amber-300 text-xs font-bold rounded-xl shadow-2xl animate-fade-in flex items-center gap-2 leading-relaxed"
        >
          <span>{backHint?.text || toastMessage}</span>
        </div>
      )}

      {/* Modals */}
      <ClientModal
        isOpen={modals.isClientModalOpen}
        onClose={closeClientModal}
        clientToEdit={modals.editingClient}
        clientsBasePath={settings.clientsBasePath}
        onSave={store.handleSaveClient}
      />

      <SessionModal
        isOpen={modals.isSessionModalOpen}
        onClose={closeSessionModal}
        clients={visibleClients}
        cases={visibleCases}
        initialDate={modals.sessionInitialDate}
        initialCaseNo={modals.sessionInitialCaseNo}
        initialClient={modals.sessionInitialClient}
        initialCourt={modals.sessionInitialCourt}
        initialChamber={modals.sessionInitialChamber}
        initialDegree={modals.sessionInitialDegree}
        initialCaseId={modals.sessionInitialCaseId}
        sessionToEdit={modals.editingSession}
        onSave={store.handleSaveSession}
      />

      <CaseModal
        isOpen={modals.isCaseModalOpen}
        onClose={closeCaseModal}
        clients={visibleClients}
        cases={visibleCases}
        caseToEdit={modals.editingCase}
        basePath={settings.basePath}
        clientsBasePath={settings.clientsBasePath}
        onSave={store.handleSaveCase}
      />

      <ExecutionModal
        isOpen={modals.isExecutionModalOpen}
        onClose={closeExecutionModal}
        clients={visibleClients}
        cases={visibleCases}
        initialDate={modals.executionInitialDate}
        executionToEdit={modals.editingExecution}
        onSave={store.handleSaveExecution}
      />

      <BorrowModal
        isOpen={modals.isBorrowModalOpen}
        onClose={closeBorrowModal}
        clients={visibleClients}
        cases={visibleCases}
        borrowToEdit={modals.editingBorrow}
        onSave={store.handleSaveBorrow}
      />

      <NoteModal
        isOpen={modals.isNoteModalOpen}
        onClose={closeNoteModal}
        cases={visibleCases}
        clients={visibleClients}
        initialCaseId={modals.noteInitialCaseId}
        noteToEdit={modals.editingNote}
        onSave={store.handleSaveNote}
      />

      {modals.selectedDossierClient && (
        <ClientDossierModal
          client={modals.selectedDossierClient}
          onClose={closeDossier}
          cases={visibleCases}
          sessions={visibleSessions}
          executions={visibleExecutions}
          borrowings={visibleBorrowings}
          notes={visibleNotes}
          documents={[...store.phoneDocuments, ...store.scannedCaseDocuments]}
          financeTransactions={store.financeRef.current}
          profile={settings.profile}
          clientsBasePath={settings.clientsBasePath}
          onOpenFolder={modals.handleOpenFolder}
          onSelectCase={modals.handleOpenCaseDetails}
          onScanDocuments={modals.handleStartClientDocumentScan}
          onNotify={showToast}
        />
      )}

      {modals.selectedCaseForDetails && (
        <CaseDetailsModal
          caseItem={modals.selectedCaseForDetails}
          onOpenCaseFolder={(cs) => void modals.openCaseFolder({ id: cs.id, no: cs.no, client: cs.client })}
          onClose={closeCaseDetails}
          sessions={visibleSessions}
          clients={visibleClients}
          notes={visibleNotes}
          audioNotes={store.audioNotes}
          documents={[
            ...store.phoneDocuments,
            ...store.scannedCaseDocuments.filter((d) => !store.phoneDocuments.some((p) => p.id === d.id)),
          ]}
          executions={visibleExecutions}
          financeTransactions={store.financeRef.current}
          profile={settings.profile}
          canEditCase={isFullAccessRole(roleProfile?.role)}
          clientsBasePath={settings.clientsBasePath}
          onOpenFolder={modals.handleOpenFolder}
          onDeleteAudioNote={store.handleDeleteAudioNote}
          onDeleteDocument={store.handleDeleteScannedCaseDocument}
          onOpenClientDossier={(cl) => {
            modals.setSelectedCaseForDetails(null);
            modals.setSelectedDossierClient(cl);
          }}
          onScanDocuments={modals.handleStartCaseDocumentScan}
          onEditCase={(cs) => {
            // الرجوع من «تعديل القضية» بيرجع لملف القضية مش لقايمة القضايا.
            formReturnRef.current = () => modals.setSelectedCaseForDetails(cs);
            modals.setSelectedCaseForDetails(null);
            modals.setEditingCase(cs);
            modals.setIsCaseModalOpen(true);
          }}
          onUpdateCase={(caseId, updates) => {
            const existing = store.casesRef.current.find((c) => c.id === caseId);
            if (!existing) return;
            const { id: _ignored, ...rest } = existing;
            store.handleSaveCase({ ...rest, ...updates }, caseId);
          }}
          onAddSessionForCase={(cs, preferredDegree) => {
            formReturnRef.current = () => modals.setSelectedCaseForDetails(cs);
            modals.setSelectedCaseForDetails(null);
            modals.setEditingSession(null);
            const useAppeal = preferredDegree === 'appeal' && Boolean(cs?.appealNo?.trim());
            modals.setSessionInitialDate(new Date().toISOString().split('T')[0]);
            modals.setSessionInitialCaseNo(useAppeal ? String(cs.appealNo) : (cs?.no ? String(cs.no) : ''));
            modals.setSessionInitialClient(cs?.client ? String(cs.client) : '');
            modals.setSessionInitialCourt(
              useAppeal
                ? String(cs?.appealCourt || cs?.court || '')
                : (cs?.court ? String(cs.court) : '')
            );
            modals.setSessionInitialChamber(
              useAppeal
                ? String(cs?.appealChamber || '')
                : String(cs?.chamber || '')
            );
            modals.setSessionInitialDegree(useAppeal ? 'appeal' : 'first_instance');
            modals.setSessionInitialCaseId(cs?.id);
            modals.setIsSessionModalOpen(true);
          }}
          onEditSession={(sess) => {
            const backToCase = modals.selectedCaseForDetails;
            formReturnRef.current = backToCase ? () => modals.setSelectedCaseForDetails(backToCase) : null;
            modals.setSelectedCaseForDetails(null);
            modals.setEditingSession(sess);
            modals.setSessionInitialDate(undefined);
            modals.setSessionInitialCaseNo(undefined);
            modals.setSessionInitialClient(undefined);
            modals.setSessionInitialCourt(undefined);
            modals.setSessionInitialChamber(undefined);
            modals.setSessionInitialDegree(undefined);
            modals.setSessionInitialCaseId(undefined);
            modals.setIsSessionModalOpen(true);
          }}
          onDeleteSession={store.handleDeleteSession}
          onOpenAddNote={(cs) => {
            formReturnRef.current = () => modals.setSelectedCaseForDetails(cs);
            modals.setSelectedCaseForDetails(null);
            modals.handleOpenAddNoteForCase(cs);
          }}
          onNotify={showToast}
        />
      )}

      <TransactionModal
        isOpen={modals.isTransactionModalOpen}
        onClose={closeTransactionModal}
        onSave={store.handleSaveTransaction}
        clients={visibleClients}
        cases={visibleCases}
        editingTransaction={modals.editingTransaction}
        initialClientId={modals.transactionInitialClientId}
        initialType={modals.transactionInitialType}
      />

      <ClientStatementModal
        isOpen={modals.isStatementModalOpen}
        onClose={closeStatementModal}
        client={modals.statementClient}
        profile={settings.profile}
        transactions={visibleFinance}
        agreedFees={modals.statementClient ? (settings.clientAgreedFees[modals.statementClient.id] || 0) : 0}
        settlement={modals.statementClient ? settings.clientSettlements[modals.statementClient.id] : undefined}
        cases={visibleCases}
        receiptTransaction={modals.statementReceiptTx}
      />

      <PhoneFilesModal
        isOpen={modals.isPhoneFilesOpen}
        onClose={closePhoneFiles}
        documents={[
          ...store.phoneDocuments,
          ...store.scannedCaseDocuments.filter((d) => !store.phoneDocuments.some((p) => p.id === d.id)),
        ]}
        audioNotes={store.audioNotes}
        onDeleteDocument={store.handleDeleteScannedCaseDocument}
        onDeleteAudioNote={store.handleDeleteAudioNote}
        autoPullSecondsLeft={sync.autoPullSecondsLeft}
        isPullingNow={sync.isPullingNow}
        onTriggerManualPull={() => {
          void sync.runSyncCycle({ isManual: true });
        }}
        lastPullTime={sync.lastSyncTime || undefined}
      />

      <FloatingLegalRobot
        onNavigateTab={(tab) => setActiveTab(tab)}
        onOpenCitation={(citation) => { setEncyclopediaQuery(citation); setActiveTab('encyclopedia'); }}
        onOpenCaseModal={() => {
          modals.setEditingCase(null);
          modals.setIsCaseModalOpen(true);
        }}
        onOpenClientModal={() => {
          modals.setEditingClient(null);
          modals.setIsClientModalOpen(true);
        }}
        onOpenSessionModal={() => {
          modals.setEditingSession(null);
          modals.setIsSessionModalOpen(true);
        }}
        onOpenTransactionModal={() => {
          modals.setEditingTransaction(null);
          modals.setIsTransactionModalOpen(true);
        }}
        onOpenJudicialDraft={(seed) => {
          setAiDraftSeed({ ...seed, id: Date.now() });
          openJudicialAi();
        }}
        onSaveNote={(noteData) => store.handleSaveNote(noteData)}
        clients={visibleClients}
        cases={visibleCases}
        sessions={visibleSessions}
        executions={visibleExecutions}
        notes={visibleNotes}
        documents={[...store.scannedCaseDocuments, ...store.phoneDocuments]}
        financeTransactions={store.financeTransactions}
        activeTab={activeTab}
        officeName={settings.welcomeUser || 'المكتب الرئيسي'}
        userName={settings.welcomeUser}
        onNotify={showToast}
      />

      <InputContextMenu
        themeMode={settings.themeMode}
        onNotify={showToast}
      />
    </div>
  );
}
