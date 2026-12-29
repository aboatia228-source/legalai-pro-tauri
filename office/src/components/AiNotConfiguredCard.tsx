import { useEffect, useState } from 'react';
import { Cloud, Settings2 } from 'lucide-react';
import { fetchWithDeadline } from '../lib/hubEndpoint';

/**
 * كارت «الذكاء محتاج مفتاح» جوه شاشات الذكاء.
 *
 * مفيش موديل محلي يرجعله البرنامج، فلو المستخدم ما حطش مفتاح OpenAI، الشاشة
 * بتفتح عادي وتقول السبب صريح مع زرار يوديه على إعداد الذكاء — مش صندوق
 * فاضي ومش شاشة مقفولة.
 */
export function AiNotConfiguredCard({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const [missing, setMissing] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetchWithDeadline('/api/ai/status', { headers: { Accept: 'application/json' } });
        const body = await res.json().catch(() => null);
        if (!live || !res.ok) return;
        const provider = body?.provider || {};
        setMissing(provider.configured !== true);
        setReason(String(provider.keyError || ''));
      } catch {
        /* الهب لسه بيقوم — مش هنقول للمستخدم حاجة غلط */
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  if (!missing) return null;

  return (
    <section
      data-ai-no-key-card="1"
      className="liquid-glass liquid-glass-card app-card rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2 text-right"
      dir="rtl"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-amber-100 flex items-center gap-2">
          <Cloud className="w-4 h-4 text-amber-300" />
          الذكاء محتاج مفتاح OpenAI
        </h3>
        {onOpenSettings ? (
          <button
            type="button"
            onClick={onOpenSettings}
            data-ai-no-key-open-settings="1"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-bold cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" />
            افتح إعدادات الذكاء
          </button>
        ) : null}
      </div>
      <p className="text-[11.5px] leading-relaxed text-amber-100/90">
        الذكاء في البرنامج شغال على OpenAI، وكل مستخدم بيستخدم مفتاحه. مفيش مفتاح محفوظ لحسابك على الجهاز ده،
        فالتوليد مش هيشتغل. حط المفتاح من الإعدادات ← الذكاء الأونلاين.
      </p>
      {reason ? <p className="text-[10.5px] text-amber-200/80">{reason}</p> : null}
    </section>
  );
}
