/**
 * النسخ الاحتياطي بصيغة JSON (تصدير/استيراد) — سطح النسخ الاحتياطي.
 *
 * الملف ده نسخة الكمبيوتر. نسخة الأندرويد (actions.stub.ts) بترجّع {} فالدالتين
 * مش موجودتين في حزمة الهاتف أصلًا — مش مخفيين وقت التشغيل، مش موجودين.
 * الكود نفسه هو اللي كان في useOfficeDataStore (اتنقل زي ما هو، مفيش نسخة تانية).
 */
import React, { useCallback } from 'react';
import { THEME_ORDER, LEGACY_PALETTE_MAP } from '../config/themePalettes';
import { MIN_UI_ZOOM, MAX_UI_ZOOM, type Palette } from '../types';

export function useBackupJsonActions(deps: any) {
  const {
    audioNotes,
    audioNotesRef,
    basePath,
    borrowings,
    borrowingsRef,
    cases,
    casesRef,
    clientAgreedFees,
    clientSettlements,
    clients,
    clientsBasePath,
    clientsRef,
    clearLocalTombstonesForIds,
    collectSyncedDocumentsList,
    executions,
    executionsRef,
    financeRef,
    financeTransactions,
    getLocalTombstones,
    notes,
    notesRef,
    onApplyImportedSettings,
    onSnapshotPushRef,
    opacity,
    palette,
    phoneDocuments,
    phoneDocumentsRef,
    profile,
    rendererSettingsRef,
    reviewCases,
    reviewCasesRef,
    scannedCaseDocuments,
    scannedCaseDocumentsRef,
    sessions,
    sessionsRef,
    setAudioNotes,
    setBorrowings,
    setCases,
    setClients,
    setExecutions,
    setFinanceTransactions,
    setNotes,
    setPhoneDocuments,
    setReviewCases,
    setScannedCaseDocuments,
    setSessions,
    showToast,
    themeMode,
    toEpochMs,
    uiZoom,
    welcomeRole,
    welcomeUser,
  } = deps;

  const handleExportBackup = useCallback(() => {
    const backupData = {
      app: 'LegalAIPro',
      exported_at: new Date().toISOString(),
      welcomeUser,
      welcomeRole,
      profile,
      clients,
      sessions,
      cases,
      executions,
      borrowings,
      notes,
      audioNotes,
      documents: collectSyncedDocumentsList(scannedCaseDocuments, phoneDocuments),
      reviewCases,
      financeTransactions,
      clientAgreedFees,
      clientSettlements,
      basePath,
      clientsBasePath,
      themeMode,
      palette,
      opacity,
      cardBlur: rendererSettingsRef.current.cardBlur,
      uiZoom,
    };

    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Legal_Office_Backup_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('✅ تم تصدير النسخة الاحتياطية بنجاح');
  }, [
    audioNotes,
    basePath,
    borrowings,
    cases,
    clientAgreedFees,
    clientSettlements,
    clients,
    clientsBasePath,
    collectSyncedDocumentsList,
    executions,
    financeTransactions,
    notes,
    opacity,
    palette,
    phoneDocuments,
    profile,
    reviewCases,
    scannedCaseDocuments,
    sessions,
    showToast,
    themeMode,
    uiZoom,
    welcomeRole,
    welcomeUser,
  ]);

  const handleImportBackup = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = JSON.parse(event.target?.result as string);
        if (!data || typeof data !== 'object' || Array.isArray(data) || (data.app && data.app !== 'LegalAIPro')) {
          throw new Error('INVALID_BACKUP_HEADER');
        }
        for (const key of ['clients', 'sessions', 'cases', 'executions', 'borrowings', 'notes', 'audioNotes', 'documents', 'reviewCases', 'financeTransactions']) {
          if (data[key] !== undefined && !Array.isArray(data[key])) throw new Error(`INVALID_BACKUP_COLLECTION:${key}`);
        }
        for (const key of ['profile', 'clientAgreedFees', 'clientSettlements']) {
          if (data[key] !== undefined && (!data[key] || typeof data[key] !== 'object' || Array.isArray(data[key]))) {
            throw new Error(`INVALID_BACKUP_COLLECTION:${key}`);
          }
        }
        if (data.basePath !== undefined && typeof data.basePath !== 'string') throw new Error('INVALID_BACKUP_PATH');
        if (data.clientsBasePath !== undefined && typeof data.clientsBasePath !== 'string') throw new Error('INVALID_BACKUP_PATH');

        const desktopApi = typeof window !== 'undefined' ? (window as any).hostApi : null;

        // Create a non-pruning safety snapshot in desktop mode before replacing live data
        if (desktopApi?.mesh?.createBackup) {
          try {
            await desktopApi.mesh.createBackup('pre_restore');
          } catch {}
        }

        const nowMs = Date.now();
        const existingTombstones = getLocalTombstones();
        const restoredIds: string[] = [];

        const prepareImportedList = <T extends Record<string, any>>(items: T[] | undefined): T[] | undefined => {
          if (!Array.isArray(items)) return undefined;
          return items
            .filter((item) => item && typeof item === 'object' && item.id)
            .map((item) => {
              const id = String(item.id);
              restoredIds.push(id);
              const tomb = existingTombstones[id];
              const tombMs = tomb ? toEpochMs(tomb.deletedAt, 0) : 0;
              const recMs = toEpochMs(item.updatedAt ?? item.updated_at, 0);
              const safeMs = Math.max(recMs, nowMs, tombMs + 1);
              return {
                ...item,
                isDeleted: false,
                is_deleted: false,
                updatedAt: safeMs,
                updated_at: new Date(safeMs).toISOString(),
              };
            });
        };

        const nextClients = prepareImportedList(data.clients);
        const nextSessions = prepareImportedList(data.sessions);
        const nextCases = prepareImportedList(data.cases);
        const nextExecutions = prepareImportedList(data.executions);
        const nextBorrowings = prepareImportedList(data.borrowings);
        const nextNotes = prepareImportedList(data.notes);
        const nextAudioNotes = prepareImportedList(data.audioNotes);
        const nextDocuments = prepareImportedList(data.documents);
        const nextReviewCases = prepareImportedList(data.reviewCases);
        const nextFinanceTransactions = prepareImportedList(data.financeTransactions);

        const remainingTombstones = clearLocalTombstonesForIds(restoredIds);

        if (nextClients) { clientsRef.current = nextClients; setClients(nextClients); }
        if (nextSessions) { sessionsRef.current = nextSessions; setSessions(nextSessions); }
        if (nextCases) { casesRef.current = nextCases; setCases(nextCases); }
        if (nextExecutions) { executionsRef.current = nextExecutions; setExecutions(nextExecutions); }
        if (nextBorrowings) { borrowingsRef.current = nextBorrowings; setBorrowings(nextBorrowings); }
        if (nextNotes) { notesRef.current = nextNotes; setNotes(nextNotes); }
        if (nextAudioNotes) { audioNotesRef.current = nextAudioNotes; setAudioNotes(nextAudioNotes); }
        if (nextDocuments) {
          const importedDocIds = new Set(nextDocuments.map((d: any) => String(d.id)));
          const remainingScanned = scannedCaseDocumentsRef.current.filter((d) => !importedDocIds.has(String(d.id)));
          scannedCaseDocumentsRef.current = remainingScanned;
          setScannedCaseDocuments(remainingScanned);
          phoneDocumentsRef.current = nextDocuments;
          setPhoneDocuments(nextDocuments);
        }
        if (nextReviewCases) { reviewCasesRef.current = nextReviewCases; setReviewCases(nextReviewCases); }
        if (nextFinanceTransactions) { financeRef.current = nextFinanceTransactions; setFinanceTransactions(nextFinanceTransactions); }

        const importedSettings = {
          ...rendererSettingsRef.current,
          profile: data.profile || rendererSettingsRef.current.profile,
          clientAgreedFees: data.clientAgreedFees || rendererSettingsRef.current.clientAgreedFees,
          clientSettlements: data.clientSettlements || rendererSettingsRef.current.clientSettlements,
          basePath: typeof data.basePath === 'string' && data.basePath ? data.basePath : rendererSettingsRef.current.basePath,
          clientsBasePath:
            typeof data.clientsBasePath === 'string' && data.clientsBasePath
              ? data.clientsBasePath
              : rendererSettingsRef.current.clientsBasePath,
          themeMode: data.themeMode === 'light' || data.themeMode === 'dark' ? data.themeMode : rendererSettingsRef.current.themeMode,
          // أسماء اللوحات القديمة (gold/blue/emerald/crimson) بقت أسماء تانية،
          // والقايمة القديمة كانت بترمي أي لوحة جديدة وترجع للافتراضي — يعني
          // الاختيار بيضيع عند أي استيراد إعدادات. بنمرّر بالخريطة الرسمية.
          palette: (() => {
            // التفضيل المحلي هو صاحب القرار: القيمة الجاية من المكتب لو هي
            // مجرد الافتراضي (cblue) ما بتلغيش لوحة المستخدم المختارة.
            const localPref = (() => {
              try { return String(localStorage.getItem('app_system_palette') || ''); } catch { return ''; }
            })();
            const raw = String(data.palette || '');
            const mapped = THEME_ORDER.includes(raw as Palette) ? (raw as Palette) : LEGACY_PALETTE_MAP[raw];
            if (!mapped) return rendererSettingsRef.current.palette;
            if (localPref && THEME_ORDER.includes(localPref as Palette) && mapped === 'cblue' && localPref !== 'cblue') {
              return localPref as Palette;
            }
            return mapped;
          })(),
          opacity: Number.isFinite(Number(data.opacity))
            ? Math.max(0, Math.min(1, Number(data.opacity)))
            : rendererSettingsRef.current.opacity,
          cardBlur: Number.isFinite(Number(data.cardBlur))
            ? Math.max(0, Math.min(12, Math.round(Number(data.cardBlur))))
            : rendererSettingsRef.current.cardBlur,
          uiZoom: Number.isFinite(Number(data.uiZoom))
            ? Math.max(MIN_UI_ZOOM, Math.min(MAX_UI_ZOOM, Math.round(Number(data.uiZoom) * 100) / 100))
            : rendererSettingsRef.current.uiZoom,
          welcomeUser: typeof data.welcomeUser === 'string' ? data.welcomeUser : rendererSettingsRef.current.welcomeUser,
          welcomeRole: typeof data.welcomeRole === 'string' ? data.welcomeRole : rendererSettingsRef.current.welcomeRole,
          updatedAt: nowMs,
        };
        // Keep synchronous ref aligned before DB save & sync push to prevent stale settings overwrite
        rendererSettingsRef.current = importedSettings;
        onApplyImportedSettings(data);

        const mergedDocuments = collectSyncedDocumentsList(
          scannedCaseDocumentsRef.current,
          nextDocuments ?? phoneDocumentsRef.current
        );

        if (desktopApi?.saveAllData) {
          await desktopApi.saveAllData({
            clients: nextClients ?? clientsRef.current,
            sessions: nextSessions ?? sessionsRef.current,
            cases: nextCases ?? casesRef.current,
            executions: nextExecutions ?? executionsRef.current,
            borrowings: nextBorrowings ?? borrowingsRef.current,
            notes: nextNotes ?? notesRef.current,
            audioNotes: nextAudioNotes ?? audioNotesRef.current,
            documents: mergedDocuments,
            reviewCases: nextReviewCases ?? reviewCasesRef.current,
            financeTransactions: nextFinanceTransactions ?? financeRef.current,
            applicationSettings: importedSettings,
            deletedIds: remainingTombstones,
          }).catch(() => {});
        }
        await onSnapshotPushRef.current?.({
          clients: nextClients ?? clientsRef.current,
          sessions: nextSessions ?? sessionsRef.current,
          cases: nextCases ?? casesRef.current,
          executions: nextExecutions ?? executionsRef.current,
          borrowings: nextBorrowings ?? borrowingsRef.current,
          notes: nextNotes ?? notesRef.current,
          audioNotes: nextAudioNotes ?? audioNotesRef.current,
          documents: mergedDocuments,
          reviewCases: nextReviewCases ?? reviewCasesRef.current,
          financeTransactions: nextFinanceTransactions ?? financeRef.current,
        });
        showToast('✅ تم استرجاع النسخة الاحتياطية بنجاح');
      } catch {
        showToast('❌ حدث خطأ أثناء قراءة ملف النسخة الاحتياطية.');
      }
    };
    reader.readAsText(file);
  }, [collectSyncedDocumentsList, onApplyImportedSettings, onSnapshotPushRef, rendererSettingsRef, showToast]);
  return { handleExportBackup, handleImportBackup };
}
