import { useEffect, useState } from 'react';
import { withCeiling } from '../lib/withCeiling';
import { formatFileSize as size, formatWhen as when, formatNumber } from '../lib/format';
import { Archive, FolderOpen, ShieldAlert } from 'lucide-react';

export type BackupCounts = { clients: number; cases: number; sessions: number; finance: number };
type CopyStatus = { lastOkAt: string; lastRunAt: string; sizeBytes: number; counts: BackupCounts | null; error: string };
type ArchiveStatus = CopyStatus & { documents?: number };
export type BackupState = {
  config: { localFolder: string; offsiteFolder: string; offsiteEnabled: boolean; passphraseSet: boolean; passphraseWarningSeen: boolean };
  status: { local: CopyStatus; offsite: CopyStatus; portable: ArchiveStatus };
  busy: boolean; driveSuggestion: string; sameVolume: boolean;
  localUnavailable: boolean; offsiteUnavailable: boolean; oldLocalCopy: boolean; oldExternalCopy: boolean;
  cleanupWarnings?: string[];
  destination?: { folder: string; chosen: boolean; unavailable: boolean };
  /** المكتب عدّل حاجة والمحرك شغّال: النسخة سليمة، بس ممكن تكون مش شايلة آخر تعديل. */
  lastStoreChanged?: boolean;
  restore: null | { ok: boolean; setAside?: string; message?: string };
};
type RestorePreview = { ticket: string; createdAt: string; file: string; sealed?: boolean; documents?: number; editions: { name: string; counts: BackupCounts | null }[] };
/// حالة الجدول: النسخة التلقائية كل يوم الساعة ١٢ بالليل.
export type BackupSchedule = { enabled: boolean; lastDate: string; passphraseSaved: boolean; today: string };
export type FullBackupAPI = {
  state(): Promise<BackupState>;
  chooseFolder(payload: { kind: 'local' | 'offsite'; suggested?: boolean }): Promise<BackupState>;
  externalEnabled(enabled: boolean): Promise<BackupState>;
  passphrase(payload: { passphrase: string; acknowledge: boolean }): Promise<BackupState>;
  runNow(): Promise<BackupState>;
  runPortable(payload: { passphrase: string; save?: boolean }): Promise<BackupState>;
  inspect(payload?: { passphrase?: string; retry?: boolean }): Promise<RestorePreview | null>;
  restore(payload: { ticket: string }): Promise<{ queued: boolean }>;
  // النسخة التلقائية: موجودة في المحرك الجديد بس، فالقديم بيسيبها فاضية.
  schedule?(): Promise<BackupSchedule>;
  setSchedule?(enabled: boolean): Promise<BackupSchedule>;
  forgetPassphrase?(): Promise<BackupState>;
};

const cta = 'rounded-lg border border-amber-400/60 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-200 disabled:opacity-50 dark:bg-amber-500/15 dark:text-amber-100';
const quiet = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/20 dark:bg-slate-800 dark:text-slate-100';
const card = 'rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 dark:border-white/10 dark:bg-slate-900';
const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-950';
const detail = 'text-xs text-slate-600 dark:text-slate-300';
const HOURS_48 = 48 * 3600000;
// نفس حد node-services/tauriBackup.cjs (checkPassword): أقل من كده النسخة مش بتتعمل،
// فالزرار ما يتفعّلش قبل ما الشاشة تقول السبب مكتوب.
const MIN_PASSPHRASE = 12;


function stale(iso?: string) {
  const time = Date.parse(iso || '');
  return !Number.isFinite(time) || Date.now() - time >= HOURS_48;
}
function Counts({ counts }: { counts: BackupCounts }) {
  const items = [['الموكلين', counts.clients], ['القضايا', counts.cases], ['الجلسات', counts.sessions], ['الحركات المالية', counts.finance]] as const;
  return <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{items.map(([label, count]) => <div key={label} className="rounded-md bg-slate-100 p-2 text-xs dark:bg-slate-800"><dt>{label}</dt><dd className="mt-1 font-semibold">{formatNumber(count)}</dd></div>)}</dl>;
}
export function useBackupState(api?: FullBackupAPI) {
  const [state, setState] = useState<BackupState | null>(null);
  // قراءة الحالة ممكن تترفض (صلاحية/غلاف مش جاهز). قبل كده كان الـcatch فاضي،
  // فالشاشة كانت تقعد على «بنقرأ حالة النسخ» للأبد والمستخدم مش عارف ليه.
  const [error, setError] = useState('');
  useEffect(() => {
    if (!api) return;
    let disposed = false;
    const refresh = () => void api.state()
      .then((result) => {
        if (disposed) return;
        // الغلاف ممكن يرجّع حالة ناقصة (من غير config/status). قبل كده كانت
        // بتتخزن زي ما هي والشاشة تقع على `state.config.localFolder`.
        if (!result || !(result as BackupState).config || !(result as BackupState).status) {
          setState(null);
          setError('الغلاف رجّع حالة نسخ ناقصة (مفيش config/status)');
          return;
        }
        setState(result);
        setError('');
      })
      .catch((e) => {
        if (disposed) return;
        const raw = String((e as Error)?.message || e || '').replace(/^Error invoking remote method [^:]*: (Error: )?/, '');
        setError(raw || 'الغلاف ما ردّش على طلب حالة النسخ');
      });
    refresh();
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener('legalai-backup-state-changed', refresh);
    return () => { disposed = true; window.clearInterval(interval); window.removeEventListener('legalai-backup-state-changed', refresh); };
  }, [api]);
  return { state, setState, error };
}
const notifyBackupChange = () => window.dispatchEvent(new Event('legalai-backup-state-changed'));
export function BackupBanner({ state, onSettings }: { state: BackupState | null; onSettings: () => void }) {
  if (!state) return null;
  const folder = state.destination?.folder ?? state.config?.localFolder ?? '';
  const folderMissing = !folder;
  const folderGone = Boolean(folder) && (state.destination?.unavailable ?? state.localUnavailable);
  const noArchive = !folderMissing && !folderGone && stale(state.status?.portable?.lastOkAt);
  if (!folderMissing && !folderGone && !noArchive) return null;
  const reason = folderMissing ? 'مفيش مجلد للنسخ الاحتياطي. اختار المجلد الأول: مفيش نسخة بتتعمل لحد ما تختار.'
    : folderGone ? 'مجلد النسخ مش متاح (اتحذف أو القرص مش موصول). مفيش نسخة بتتعمل لحد ما يرجع أو تختار مجلد تاني.'
    : 'مفيش نسخة كاملة مشفرة في آخر 48 ساعة.';
  return <div aria-label="حالة النسخ الاحتياطي" className="app-status-banner mx-2 mt-2 flex flex-wrap items-center gap-2 p-2.5 text-xs"><ShieldAlert className="app-status-banner__icon size-4" aria-hidden="true" /><span className="flex-1">{reason}</span><button type="button" onClick={onSettings} className="app-status-banner__action">إعدادات النسخ</button></div>;
}
export function FullBackupPanel({ api, initialState }: { api: FullBackupAPI; initialState?: BackupState }) {
  const { state: fetched, setState, error: stateError } = useBackupState(api);
  const state = fetched || initialState;
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [archivePass, setArchivePass] = useState('');
  const [archiveAgain, setArchiveAgain] = useState('');
  const [archiveAck, setArchiveAck] = useState(false);
  const [restorePass, setRestorePass] = useState('');
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  // «احفظ العبارة للنسخة التلقائية» و«الجدول» — للمحرك الجديد بس.
  const [savePass, setSavePass] = useState(false);
  const [schedule, setSchedule] = useState<BackupSchedule | null>(null);
  useEffect(() => {
    if (!api.schedule) return;
    let disposed = false;
    void api.schedule()
      .then((value) => { if (!disposed) setSchedule(value); })
      .catch(() => { if (!disposed) setSchedule(null); });
    return () => { disposed = true; };
  }, [api]);
  const enabled = !(busy || state?.busy);
  // سقف لكل عملية: لو النسخة اتأخرت، الشاشة تفك وحدها وتقول إنها لسه شغالة.
  const run = async (fn: () => Promise<BackupState>) => {
    setBusy(true); setFeedback('');
    try { setState(await withCeiling(fn(), 45000, 'عملية النسخ الاحتياطي')); notifyBackupChange(); return true; }
    catch (e) { setFeedback(String((e as Error).message).replace(/^Error invoking remote method [^:]*: (Error: )?/, '')); return false; }
    finally { setBusy(false); }
  };
  const inspect = async (retry = false) => {
    setBusy(true); setFeedback(''); setPreview(null);
    try { setPreview(await api.inspect(retry ? { retry, passphrase: restorePass } : {})); }
    catch (e) { setFeedback(String((e as Error).message).replace(/^Error invoking remote method [^:]*: (Error: )?/, '')); }
    finally { setRestorePass(''); setBusy(false); }
  };
  if (!state) return <section className={card}><h3 className="font-bold">النسخة الكاملة المشفرة</h3>
    {stateError
      ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-2 text-xs text-red-900 dark:border-red-400/40 dark:bg-red-500/10 dark:text-red-200">مش قادر أقرا حالة النسخ من ويندوز. السبب: <span dir="ltr" className="font-mono">{stateError}</span> — النسخة الكاملة مش هتشتغل لحد ما السبب ده يتصلّح.</p>
      : <p className={detail}>بنقرأ حالة النسخ من ويندوز…</p>}
  </section>;
  const { config, status } = state;
  const archive = status?.portable;
  // وجهة واحدة: المجلد اللي اختاره بنفسه. مفيش مسار افتراضي ومفيش كتابة في أي
  // مكان تاني، فطالما مفيش مجلد مفيش نسخة، والشاشة بتقول كده بصراحة.
  const folder = state.destination?.folder ?? config?.localFolder ?? '';
  const folderChosen = state.destination?.chosen ?? Boolean(folder);
  const folderGone = Boolean(folder) && (state.destination?.unavailable ?? state.localUnavailable);
  // شرط التفعيل مكتوب جنب الزرار، مش مخفي جوّاه: كل شرط ناقص ليه سطر بالعربي.
  const folderReady = Boolean(folder) && folderChosen && !folderGone;
  const passTooShort = archivePass.length < MIN_PASSPHRASE;
  const passMismatch = !passTooShort && archivePass !== archiveAgain;
  const blockers = [
    folderGone
      ? 'المجلد المختار مش متاح (اتحذف أو القرص مش موصول) — اختار مجلد تاني.'
      : !folderReady ? 'اختار مجلد النسخة الأول.' : '',
    passTooShort
      ? (archivePass
        ? `عبارة المرور ناقصة ${MIN_PASSPHRASE - archivePass.length} حرف (الحد الأدنى ${MIN_PASSPHRASE}).`
        : `اكتب عبارة المرور (${MIN_PASSPHRASE} حرف على الأقل).`)
      : '',
    passMismatch ? 'العبارة والتكرار مش زي بعض.' : '',
    !archiveAck ? 'علّم على إنك فاهم إن العبارة مش هتتحفظ ولا هتترجع.' : '',
  ].filter(Boolean);
  return <div id="full-backup-settings" className="space-y-3 text-slate-900 dark:text-slate-100" dir="rtl">
    {feedback && <p role="status" className="rounded-lg bg-amber-100 p-2 text-xs text-amber-950">{feedback}</p>}

    <section className={card}>
      <header className="space-y-1">
        <h4 className="flex items-center gap-2 font-bold"><Archive className="size-4 text-amber-600" />النسخة الكاملة المشفرة</h4>
        <p className={detail}>فيها كل حاجة: الموكلين والقضايا والجلسات والحركات المالية وإعدادات المكتب، ومستندات السكانر كمان. ملف واحد مشفر بعبارة المرور.</p>
        <p className={detail}>بتروح المجلد اللي بتخلّي Google Drive يزامنه؛ الملف جوّاه مشفر، فآمن إنه يترفع زي ما هو. البرنامج ما بيرفعش بنفسه، Drive للكمبيوتر هو اللي بيرفع. والنسخة دي هي اللي بتفتح على جهاز تاني أو حساب ويندوز تاني بعبارة المرور وحدها.</p>
      </header>
      {folder
        ? <p className="break-all text-xs" dir="ltr">{folder}</p>
        : <p className="rounded-lg border border-amber-400/70 bg-amber-50 p-2 text-xs font-semibold text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">مفيش مجلد مختار، فمفيش أي نسخة بتتعمل لحد ما تختار. اختار المجلد اللي بتزامنه مع Google Drive.</p>}
      <button type="button" className={folder ? quiet : cta} disabled={!enabled} onClick={() => void run(() => api.chooseFolder({ kind: 'local' }))}><FolderOpen className="ms-1 inline size-4" /> {folder ? 'تغيير المجلد' : 'اختار مجلد النسخ'}</button>
      {folderGone && <p className="text-xs text-red-700 dark:text-red-300">المجلد مش متاح (اتحذف أو القرص مش موصول). مفيش نسخة بتتعمل لحد ما يرجع أو تختار مجلد تاني.</p>}
      <label className="block text-xs">عبارة المرور<input className={field} type="password" autoComplete="new-password" value={archivePass} onChange={(e) => setArchivePass(e.target.value)} /></label>
      <label className="block text-xs">كرر عبارة المرور<input className={field} type="password" autoComplete="new-password" value={archiveAgain} onChange={(e) => setArchiveAgain(e.target.value)} /></label>
      <label className="flex gap-2 text-xs"><input type="checkbox" checked={archiveAck} onChange={(e) => setArchiveAck(e.target.checked)} /> فاهم إن النسخة دي لو ضاعت عبارتها مش هتفتح، لا عندي ولا عند أي حد، والبرنامج ما بيحتفظش بيها.</label>
      {api.schedule && <label className="flex gap-2 text-xs"><input type="checkbox" checked={savePass} onChange={(e) => setSavePass(e.target.checked)} /> احفظ العبارة على الجهاز للنسخة التلقائية (مقفولة بحساب ويندوز ده، وما بتنفعش على جهاز تاني)</label>}
      <button type="button" className={cta} disabled={!enabled || blockers.length > 0}
        onClick={async () => { if (await run(() => api.runPortable({ passphrase: archivePass, save: savePass }))) { setArchivePass(''); setArchiveAgain(''); setArchiveAck(false); } }}>اعمل النسخة الكاملة دلوقتي</button>
      {blockers.length > 0 && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">الزرار بيتفعّل لما تخلص: {blockers.join(' · ')}</p>}
      {api.schedule && <div className="space-y-1 rounded-lg border border-slate-200 p-2 dark:border-white/10">
        <label className="flex gap-2 text-xs">
          <input type="checkbox" checked={Boolean(schedule?.enabled)} disabled={!schedule?.passphraseSaved && !savePass}
            onChange={async (e) => {
              setFeedback('');
              try { setSchedule(await api.setSchedule!(e.target.checked)); }
              catch (err) { setFeedback(String((err as Error)?.message || err)); }
            }} />
          نسخة تلقائية كل يوم الساعة ١٢ بالليل
        </label>
        <p className={detail}>
          {schedule?.passphraseSaved || savePass
            ? (schedule?.lastDate ? `آخر نسخة مجدولة: ${schedule.lastDate}` : 'لسه ما اتعملتش نسخة مجدولة.')
            : 'محتاجة عبارة المرور محفوظة على الجهاز الأول (الخانة اللي فوق).'}
        </p>
      </div>}
      <p className={detail}>آخر نسخة كاملة: {when(archive?.lastOkAt)}{archive?.sizeBytes ? ` · ${size(archive.sizeBytes)} بعد الضغط والتشفير` : ''}{archive?.documents ? ` · ${formatNumber(archive.documents)} ملف مستندات` : ''}</p>
      {state.lastStoreChanged && <p className="text-xs text-amber-800 dark:text-amber-300">اتعدّل حاجة أثناء آخر نسخة: النسخة اللي فوق سليمة ومتسقة، بس ممكن تكون مش شايلة آخر تعديل — اعمل نسخة تانية لو محتاج أحدث نسخة.</p>}
      {archive?.counts && <Counts counts={archive.counts} />}
      {archive?.lastOkAt && stale(archive.lastOkAt) && <p className="text-xs text-amber-800 dark:text-amber-300">آخر نسخة كاملة بقالها أكتر من 48 ساعة. لو المجلد اتغير أو Drive وقف، ده بيبان من التاريخ ده.</p>}
      {archive?.error && <p className="text-xs text-red-700 dark:text-red-300">{archive.error}</p>}
      <p className={detail}>بنحتفظ بآخر 3 نسخ كاملة في المجلد، والأقدم بيتحذف تلقائيًا.</p>
    </section>

    <section className={card}>
      <header className="space-y-1">
        <h4 className="font-bold">استعادة</h4>
        <p className={detail}>من النسخة الكاملة (بعبارة المرور) أو من نسخة سريعة. البرنامج بيركن البيانات الحالية في مجلد منفصل قبل الاستعادة، مش بيمسحها.</p>
      </header>
      <button type="button" className={cta} disabled={!enabled} onClick={() => void inspect()}>اختار نسخة للاستعادة</button>
      {state.restore && <p className="text-xs" role="status">{state.restore.ok ? <>تمت الاستعادة. البيانات السابقة موجودة في: <bdi>{state.restore.setAside}</bdi></> : state.restore.message}</p>}
      {feedback && !preview && <div className="max-w-sm space-y-2"><label className="block text-xs">عبارة المرور لو الملف مشفر بيها<input className={field} type="password" autoComplete="off" value={restorePass} onChange={(e) => setRestorePass(e.target.value)} /></label><button type="button" className={cta} disabled={!enabled || !restorePass} onClick={() => void inspect(true)}>افتح نفس النسخة بالعبارة</button></div>}
      {preview && <div className="space-y-2 rounded-lg border border-slate-300 p-3 dark:border-white/20">
        <p className="break-all text-xs"><bdi>{preview.file}</bdi> · {when(preview.createdAt)}</p>
        <p className={detail}>{preview.sealed ? 'نسخة كاملة مشفرة: فيها البيانات والمستندات، ومحتاجة عبارة المرور اللي عملتها بيها.' : 'نسخة سريعة: فيها البيانات، ومستندات السكانر مش جوّاها.'}</p>
        {preview.editions.map((item) => <div key={item.name}><p className={detail}>{item.name === 'LegalAIPro_MasterStorage' ? 'قاعدة المكتب' : 'بيانات المكتب'}</p>{item.counts && <Counts counts={item.counts} />}</div>)}
        <p className={detail}>اقفل النسخة التانية الأول. البرنامج هيركن البيانات الحالية في مجلد منفصل، وبعدها يستعيد النسخة ويعيد التشغيل.</p>
        <button type="button" className={cta} disabled={!enabled} onClick={async () => { setBusy(true); try { await api.restore({ ticket: preview.ticket }); } catch (e) { setFeedback(String((e as Error).message).replace(/^Error invoking remote method [^:]*: (Error: )?/, '')); } finally { setBusy(false); } }}>استعادة النسخة دي</button>
      </div>}
    </section>
  </div>;
}
