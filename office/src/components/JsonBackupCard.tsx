import { useEffect, useState, type ChangeEvent } from 'react';
import { Download, HardDriveDownload, FolderOpen, Upload } from 'lucide-react';
import { formatFileSize as size, formatWhen as when, formatNumber } from '../lib/format';
import { createLocalBackup, fetchMeshConfig, listLocalBackups, openBackupDirectory, pickBackupFolder, saveMeshConfig } from '../lib/meshLinkClient';
import type { LocalBackupInfo } from '../types';

/**
 * النسخة السريعة (JSON) على شاشة النسخ الاحتياطي نفسها.
 *
 * دي النسخة اللي بتتعمل في ثانية وبتشتغل من زمان: فيها بيانات المكتب كلها
 * (الموكلين، القضايا، الجلسات، المالية) ومستندات السكانر مش جوّاها. النسخة
 * الكاملة المشفرة اللي تحت هي اللي بتحمل المستندات.
 */
const box = 'rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 dark:border-white/10 dark:bg-slate-900';
const cta = 'rounded-lg border border-amber-400/60 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-200 disabled:opacity-50 dark:bg-amber-500/15 dark:text-amber-100';
const quiet = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/20 dark:bg-slate-800 dark:text-slate-100';
const detail = 'text-xs text-slate-600 dark:text-slate-300';


// التاريخ بيتنسّق بـ formatDateTime، مش formatNumber: formatNumber بياخد رقم،
// ولو ادّيته Date بيقرا أرقام نص التاريخ ويطلع رقم ملخبط.
// رسالة الخطأ بتيجي أحيانًا ومعاها كود إنجليزي في أولها؛ الشاشة بتعرض الكلام بس.
function clean(message: string) {
  return message.replace(/^[A-Z][A-Z_]+:\s*/, '').replace(/^Error invoking remote method [^:]*: (Error: )?/, '');
}

// الحالة في الشاشة نص دايمًا. الغلاف بيرجّع حالة نسخة كاملة من اختيار المجلد،
// ولو دخلت زي ما هي في الحالة بتترسم كنص، React بيشيل الشاشة كلها.
const asText = (value: unknown) => (typeof value === 'string' ? value : '');

// سطح النسخة الكاملة تحت بيقرا نفس الحدث ده، فأي اختيار مجلد يوصله فورًا.
const notifyBackupChange = () => window.dispatchEvent(new Event('legalai-backup-state-changed'));


export function JsonBackupCard({ onBeforeCreateBackup, onExport, onImport, onNotify, initialBackups, initialFolder }: {
  onBeforeCreateBackup?: () => Promise<unknown> | unknown;
  onExport?: () => void;
  onImport?: (event: ChangeEvent<HTMLInputElement>) => void;
  onNotify?: (message: string) => void;
  initialBackups?: LocalBackupInfo[];
  initialFolder?: string;
}) {
  const [backups, setBackups] = useState<LocalBackupInfo[]>(initialBackups || []);
  const [folder, setFolder] = useState<string>(() => asText(initialFolder));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = () => {
    void listLocalBackups().then((rows) => setBackups(rows)).catch(() => setBackups([]));
    void fetchMeshConfig().then((result) => setFolder(asText(result.config?.backupDirectory))).catch(() => {});
  };
  useEffect(refresh, []);
  const latest = backups[0];

  const create = async () => {
    setBusy(true); setError('');
    try {
      await onBeforeCreateBackup?.();
      const result = await createLocalBackup('manual');
      if (!result.success) throw new Error(result.error || 'تعذر إنشاء النسخة السريعة');
      onNotify?.(`تم إنشاء النسخة السريعة: ${result.fileName}`);
      refresh();
    } catch (e) { setError(clean(String((e as Error).message))); }
    finally { setBusy(false); }
  };
  const pickFolder = async () => {
    setBusy(true); setError('');
    try {
      // نداء واحد للشكلين: في Tauri الحوار في hostApi.backup.chooseFolder
      // وبيرجّع حالة نسخة كاملة، وفي إلكترون بيرجّع مسار. pickBackupFolder
      // بتوحّد الاتنين لمسار نص أو سبب مكتوب — مش كائن بيروح للرسم.
      const picked = await pickBackupFolder(folder);
      if (picked.error) { setError(clean(picked.error)); return; }
      if (!picked.folder) return; // المستخدم قفل نافذة الاختيار
      const chosen = picked.folder;
      setFolder(chosen);
      // المجلد بيتحفظ في إعداد الهب كمان، وإلا النسخة السريعة تفضل بلا مجلد.
      try {
        const saved = await saveMeshConfig({ backupDirectory: chosen } as any);
        if (saved && saved.success === false) {
          setError(clean(String(saved.error || '')) || 'المجلد اتختار بس مش قادر أحفظه في إعداد المكتب.');
        }
      } catch (e) {
        setError(clean(String((e as Error)?.message || e || '')) || 'المجلد اتختار بس مش قادر أحفظه في إعداد المكتب.');
      }
      notifyBackupChange();
      onNotify?.(`تم اختيار مجلد النسخ: ${chosen}`);
      refresh();
    } finally { setBusy(false); }
  };
  const open = async () => {
    setError('');
    try {
      const result = await openBackupDirectory(folder);
      if (!result?.success) setError(clean(String(result?.error || '')) || 'مش قادر أفتح المجلد.');
    } catch (e) {
      setError(clean(String((e as Error)?.message || e || '')) || 'مش قادر أفتح المجلد.');
    }
  };
  return <section className={`${box} text-slate-900 dark:text-slate-100`} dir="rtl">
    <header className="space-y-1">
      <h4 className="flex items-center gap-2 font-bold"><HardDriveDownload className="size-4 text-emerald-600" />النسخة السريعة (JSON)</h4>
      <p className={detail}>بتتعمل في ثانية، وبتشمل بيانات المكتب: الموكلين والقضايا والجلسات والحركات المالية وإعدادات المكتب. مستندات السكانر مش جوّاها؛ دي بتيجي من النسخة الكاملة المشفرة تحت.</p>
    </header>
    {folder
      ? <p className="break-all text-xs" dir="ltr">{folder}</p>
      : <p className="rounded-lg border border-amber-400/70 bg-amber-50 p-2 text-xs font-semibold text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">مفيش مجلد مختار، فمفيش نسخة سريعة بتتعمل. اختار نفس مجلد النسخة الكاملة، أو مجلد تاني لو عايزهم منفصلين.</p>}
    <p className={detail}>آخر نسخة سريعة: {when(latest?.createdAt)}{latest?.sizeBytes ? ` · ${size(latest.sizeBytes)}` : ''}</p>
    {latest?.counts && <p className={detail}>{formatNumber(latest.counts.clients)} موكل · {formatNumber(latest.counts.cases)} قضية · {formatNumber(latest.counts.sessions)} جلسة</p>}
    <p className={detail}>بنحتفظ بآخر نسختين، والأقدم بيتحذف تلقائيًا.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={cta} disabled={busy || !folder} onClick={() => void create()}>اعمل نسخة سريعة دلوقتي</button>
      <button type="button" className={folder ? quiet : cta} disabled={busy} onClick={() => void pickFolder()}><FolderOpen className="ms-1 inline size-4" /> {folder ? 'تغيير المجلد' : 'اختار مجلد النسخة السريعة'}</button>
      <button type="button" className={quiet} disabled={busy || !folder} onClick={() => void open()}>فتح المجلد</button>
      {onExport && <button type="button" className={quiet} disabled={busy} onClick={onExport}><Download className="ms-1 inline size-4" /> تصدير JSON</button>}
      {onImport && <label className={`${quiet} cursor-pointer`}><Upload className="ms-1 inline size-4" /> استيراد JSON<input type="file" accept=".json,application/json" className="hidden" onChange={onImport} /></label>}
    </div>
    {error && <p className="text-xs text-red-700 dark:text-red-300" role="status">{error}</p>}
  </section>;
}
