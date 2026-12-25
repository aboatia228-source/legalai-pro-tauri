import { useEffect, useRef, useState } from 'react';
import { Cpu, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react';

/**
 * بانل تنزيل موديل الذكاء المحلي: الحالة بالعربي، النسبة، الميجا/الإجمالي،
 * السرعة، عدّاد إعادة المحاولة، وزرّي «إعادة المحاولة» و«تحقق من الملف».
 * البيانات من /api/ai/status اللي بيقرا ai-runtime-state.json اللي المحرك بيكتبه.
 */
type RuntimeState = {
  state?: string;
  progress?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  bytesPerSec?: number;
  attempt?: number;
  maxAttempts?: number;
  nextRetryAt?: string;
  detail?: string;
  code?: string;
  model?: string;
};

const MB = (b: number) => Math.round(b / 1048576);
const speedText = (bps?: number) => {
  const v = Number(bps || 0);
  if (!v) return '—';
  return v > 1048576 ? `${(v / 1048576).toFixed(1)} ميجا/ث` : `${Math.round(v / 1024)} ك.ب/ث`;
};

const LABELS: Record<string, string> = {
  starting: 'بيجهّز المحرك',
  downloading: 'بيتنزّل',
  retrying: 'مستني إعادة المحاولة',
  verifying: 'بيتحقق من الملف',
  loading: 'بيجهّز الموديل في الذاكرة',
  ready: 'جاهز',
  error: 'فشل',
};

export function AiModelPanel() {
  const [runtime, setRuntime] = useState<RuntimeState | null>(null);
  const [busy, setBusy] = useState<'retry' | 'verify' | ''>('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const poll = async () => {
      try {
        const res = await fetch('/api/ai/status', { headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const body = await res.json();
        if (!mounted.current) return;
        setRuntime((body?.runtime as RuntimeState) || null);
      } catch {
        /* الهب لسه بيقوم — المحاولة الجاية */
      }
    };
    poll();
    const timer = setInterval(poll, 3000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      clearInterval(tick);
    };
  }, []);

  const state = String(runtime?.state || 'idle');
  const total = Number(runtime?.totalBytes || 0);
  const done = Number(runtime?.downloadedBytes || 0);
  const percent = Math.max(0, Math.min(100, Number(runtime?.progress || 0)));
  const failed = state === 'error';
  const retryAt = runtime?.nextRetryAt ? Date.parse(runtime.nextRetryAt) : 0;
  const secondsLeft = retryAt ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : 0;

  const post = async (kind: 'retry' | 'verify') => {
    setBusy(kind);
    setNotice('');
    try {
      const res = await fetch(`/api/ai/${kind}`, { method: 'POST', headers: { Accept: 'application/json' } });
      const body = await res.json().catch(() => null);
      setNotice(
        res.ok
          ? kind === 'retry'
            ? 'تم إرسال طلب إعادة المحاولة — المحرك هيكمل من مكانه.'
            : 'تم إرسال طلب التحقق — المحرك هيعيد حساب البصمة ويقول النتيجة.'
          : `تعذر إرسال الطلب: ${body?.message || body?.error || `HTTP ${res.status}`}`
      );
    } catch (err) {
      setNotice(`تعذر إرسال الطلب: ${String((err as Error)?.message || err)}`);
    } finally {
      setBusy('');
    }
  };

  return (
    <section
      id="ai-model-panel"
      data-ai-model-panel="1"
      className="liquid-glass liquid-glass-card app-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-3 text-right"
      dir="rtl"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <Cpu className="w-4 h-4 text-[color:var(--app-accent-text)]" />
          موديل الذكاء المحلي (Jais-3-3.7B)
        </h3>
        <span
          data-ai-model-state={state}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
            failed
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              : state === 'ready'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-[color:var(--app-accent-soft)] border-[color:var(--app-accent-border)] text-[color:var(--app-accent-text)]'
          }`}
        >
          {LABELS[state] || 'بيبدأ'}
        </span>
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-300 leading-relaxed">
        الموديل بينزل أوتوماتيك من أول تشغيل، ولو الاتصال قطع بيكمل من نفس المكان — مش محتاج تنزّله من الأول تاني.
      </p>

      <div className="space-y-1.5">
        <div className="h-2 rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full rounded-full bg-[color:var(--app-accent)] transition-all"
            style={{ width: `${percent}%` }}
            data-ai-model-progress={percent}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
          <span>
            {total ? `${MB(done)} من ${MB(total)} ميجا (${(total / 1073741824).toFixed(2)} جيجا)` : 'بيحسب الحجم…'}
          </span>
          <span>{percent}%</span>
          <span>السرعة: {speedText(runtime?.bytesPerSec)}</span>
          {runtime?.attempt && state !== 'ready' ? (
            <span>
              محاولة {runtime.attempt} من {runtime.maxAttempts || 6}
            </span>
          ) : null}
        </div>
      </div>

      {state === 'retrying' && secondsLeft > 0 && (
        <p className="text-[11px] font-bold text-[color:var(--app-accent-text)] bg-[color:var(--app-accent-soft)] border border-[color:var(--app-accent-border)] rounded-lg px-3 py-2">
          هيكمل بعد {secondsLeft} ثانية (محاولة {runtime?.attempt} من {runtime?.maxAttempts || 6})
        </p>
      )}

      {failed && (
        <p className="text-[11px] font-bold text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2 leading-relaxed">
          <TriangleAlert className="w-3.5 h-3.5 inline-block ml-1" />
          {runtime?.detail || 'التنزيل فشل'}
          {runtime?.code ? ` — كود: ${runtime.code}` : ''}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (state === 'ready') {
              // الموديل جاهز: إعادة التنزيل فعل كبير (٣ جيجا)، فبنسأل الأول.
              const ok = window.confirm('الموديل جاهز ومتحقق منه. إعادة التنزيل هتمسح الملف الحالي وتنزّله من الأول. تكمل؟');
              if (!ok) return;
            }
            void post('retry');
          }}
          disabled={busy !== ''}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[color:var(--app-accent)] text-slate-950 text-[11px] font-bold cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy === 'retry' ? 'animate-spin' : ''}`} />
          {state === 'ready' ? 'إعادة التنزيل' : 'إعادة المحاولة'}
        </button>
        <button
          type="button"
          onClick={() => void post('verify')}
          disabled={busy !== ''}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 text-[11px] font-semibold cursor-pointer disabled:opacity-60"
        >
          <ShieldCheck className={`w-3.5 h-3.5 ${busy === 'verify' ? 'animate-pulse' : ''}`} />
          تحقق من الملف
        </button>
      </div>

      {notice && <p className="text-[11px] text-slate-300">{notice}</p>}
    </section>
  );
}
