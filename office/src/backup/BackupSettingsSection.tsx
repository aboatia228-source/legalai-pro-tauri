/**
 * قسم النسخ الاحتياطي داخل شاشة الربط/الإعدادات — سطح النسخ الاحتياطي.
 * على الأندرويد المكوّن ده مش موجود (stub بيرجّع null)، فالقسم ونصوصه
 * ما بيدخلوش حزمة الهاتف. على الكمبيوتر هو نفس القسم اللي كان جوه الشاشة.
 */
import { useEffect, useState } from 'react';
import { DatabaseBackup, Maximize2, Minimize2 } from 'lucide-react';
import { listLocalBackups } from '../lib/meshLinkClient';
import type { LocalBackupInfo } from '../types';

export function BackupSettingsSection({ onOpenBackupScreen }: { onOpenBackupScreen?: () => void }) {
  const [backups, setBackups] = useState<LocalBackupInfo[]>([]);
  const [isBackupsExpanded, setIsBackupsExpanded] = useState(true);

  useEffect(() => {
    let alive = true;
    listLocalBackups()
      .then((list) => { if (alive) setBackups(Array.isArray(list) ? list : []); })
      .catch(() => { if (alive) setBackups([]); });
    return () => { alive = false; };
  }, []);

  return (
      <div className={`liquid-glass liquid-glass-card app-card rounded-xl border border-slate-200/70 dark:border-white/10 p-5 ${isBackupsExpanded ? 'space-y-4' : ''}`}>
        <div
          className={`flex flex-wrap items-center justify-between gap-3 ${
            isBackupsExpanded ? 'pb-3 border-b border-slate-200/70 dark:border-white/10' : ''
          }`}
        >
          <div className="flex items-center gap-2.5">
            <DatabaseBackup className="w-4 h-4 text-amber-400 shrink-0" />
            <h3 className="text-sm font-bold text-slate-100">
              4. النسخ الاحتياطي المحلي واستعادة قاعدة البيانات (Local Backups)
            </h3>
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/[0.05] border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300 font-mono tabular-nums">
              {backups.length} نسخة
            </span>
          </div>
    
          <button
            type="button"
            onClick={() => setIsBackupsExpanded((prev) => !prev)}
            aria-expanded={isBackupsExpanded}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 font-semibold text-xs cursor-pointer transition"
            title={isBackupsExpanded ? 'ضم البطاقة وإخفاء المحتوى' : 'تكبير وعرض النسخ الاحتياطي المحلي'}
          >
            {isBackupsExpanded ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
                <span>ضم البطاقة</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-amber-400" />
                <span>تكبير</span>
              </>
            )}
          </button>
        </div>
    
        {isBackupsExpanded && (
          <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/[0.03] p-4 text-xs text-slate-500 dark:text-slate-300">
            <p className="font-semibold text-slate-200">النسخ الاحتياطي بقى في مكان واحد</p>
            <p className="mt-1">النسخة السريعة (JSON) والنسخة الكاملة المشفرة اللي فيها مستندات السكانر، مع آخر نسخة وامتى وحجمها والاستعادة، كلهم في شاشة «النسخ الاحتياطي» اللي في القائمة الجانبية.</p>
            <button type="button" onClick={() => onOpenBackupScreen?.()} className="mt-2 rounded-lg border border-slate-200/70 dark:border-white/10 bg-white/[0.06] hover:bg-white/[0.12] px-3.5 py-2 font-semibold text-slate-200 cursor-pointer">افتح شاشة النسخ الاحتياطي</button>
          </div>
        )}
      </div>
  );
}
