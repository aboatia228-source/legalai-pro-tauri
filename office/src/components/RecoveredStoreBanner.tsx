import React from 'react';
import { ShieldAlert } from 'lucide-react';

/**
 * بانر إن المكتب قام من نسخة احتياطية (.bak) لأن الملف الأساسي ما اتحمّلش.
 * المكتب بيقول الحقيقة دي في /api/health (store.recoveredFromBackup)، والبانر
 * بيقراها من هناك — مفيش تخمين على الواجهة. البانر ما بيختفيش لوحده: المكتب
 * لازم يعرف إن في كتابات ممكن تكون ضاعت، والقرار للمستخدم.
 */
export const RecoveredStoreBanner: React.FC = () => {
  const [recovered, setRecovered] = React.useState(false);
  const [hidden, setHidden] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    fetch('/api/health', { headers: { 'Cache-Control': 'no-store' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!alive) return;
        setRecovered(Boolean(body?.store?.recoveredFromBackup));
      })
      .catch(() => { /* الهيلث مش متاح: مفيش بانر */ });
    return () => { alive = false; };
  }, []);

  if (!recovered || hidden) return null;

  return (
    <div
      data-recovered-store-banner="1"
      role="status"
      className="mx-1 mb-2 flex items-start gap-2 rounded-xl border border-[color:var(--app-accent-border)] bg-[color:var(--app-accent-soft)] px-3 py-2 text-[11.5px] leading-5 text-[color:var(--app-accent-text)] dark:text-[color:var(--app-accent-text)]"
    >
      <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-[color:var(--app-accent-text)]" />
      <div className="flex-1">
        <b>المكتب قام من نسخة احتياطية.</b> ملف البيانات الأساسي ما اتحمّلش، والبرنامج فتح آخر نسخة سليمة (‎.bak‎).
        راجع آخر التعديلات قبل ما تعتمد عليها، وخد نسخة احتياطية جديدة من الإعدادات.
      </div>
      <button
        type="button"
        onClick={() => setHidden(true)}
        className="px-2 py-0.5 rounded-lg border border-[color:var(--app-accent-border)] text-[color:var(--app-accent-text)] dark:text-[color:var(--app-accent-text)] text-[11px] font-bold"
      >
        إخفاء
      </button>
    </div>
  );
};

export default RecoveredStoreBanner;
