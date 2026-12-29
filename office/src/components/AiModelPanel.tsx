import { useEffect, useRef, useState } from 'react';
import { Cpu, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react';
import { fetchWithDeadline } from '../lib/hubEndpoint';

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
  /** حقائق الملف على القرص — من المحرك، عشان الشاشة تعرضها بدل ما تخمّن. */
  modelBytes?: number;
  expectedSha256?: string;
  actualSha256?: string;
  verifiedAt?: string;
};

type Health = { ok?: boolean; detail?: string; model?: string | null; baseUrl?: string };

/** آخر توليد: مين رد (المدمج / على الجهاز / أونلاين) وإيه اللي فشل قبله. */
type LastAnswer = {
  engine?: 'builtin' | 'local-provider' | 'online';
  ok?: boolean;
  model?: string;
  at?: string;
  fallbackReason?: string;
};

const ENGINE_TEXT: Record<string, string> = {
  builtin: 'الموديل المدمج (على الجهاز)',
  'local-provider': 'مزوّد على الجهاز',
  online: 'مزوّد أونلاين',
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
  'engine-down': 'المحرك مش بيرد',
};

export function AiModelPanel() {
  const [runtime, setRuntime] = useState<RuntimeState | null>(null);
  const [lastAnswer, setLastAnswer] = useState<LastAnswer | null>(null);
  // فحص المحرك الحقيقي من نفس الرد. قبل كده الشاشة كانت بتقرا ملف الحالة بس،
  // فبتقول «جاهز» والمحرك ميت (الملف بيفضل «جاهز» لو العملية اللي كتبته ماتت).
  const [health, setHealth] = useState<Health | null>(null);
  const [busy, setBusy] = useState<'retry' | 'verify' | ''>('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const poll = async () => {
      try {
        const res = await fetchWithDeadline('/api/ai/status', { headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const body = await res.json();
        if (!mounted.current) return;
        setRuntime((body?.runtime as RuntimeState) || null);
        setHealth((body?.health as Health) || null);
        setLastAnswer((body?.lastAnswer as LastAnswer) || null);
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

  const fileState = String(runtime?.state || 'idle');
  // «جاهز» لازم تكون حقيقتين: الملف مكتمل ومتحقق منه (ملف الحالة) + المحرك
  // بيرد فعلاً (فحص /v1/models). لو الملف جاهز والمحرك مش بيرد، دي مش «جاهز».
  const engineOk = health ? Boolean(health.ok) : null;
  const state = fileState === 'ready' && engineOk === false ? 'engine-down' : fileState;
  const total = Number(runtime?.totalBytes || 0);
  // العدد اللي جاي من التنزيل ممكن يعدّي الحجم المعلن لو ملف الجزء اتخرّب —
  // فبيطلع رقم زي «3.78 من 2.94 جيجا» ويبهّت المستخدم. بنقصّه عند الحجم.
  const done = total > 0 ? Math.min(Number(runtime?.downloadedBytes || 0), total) : Number(runtime?.downloadedBytes || 0);
  const percent = Math.max(0, Math.min(100, Number(runtime?.progress || 0)));
  const failed = state === 'error' || state === 'engine-down';
  const modelBytes = Number(runtime?.modelBytes || 0);
  const actualHash = String(runtime?.actualSha256 || '');
  const expectedHash = String(runtime?.expectedSha256 || '');
  const hashText = actualHash
    ? `${actualHash.slice(0, 12)}… ${expectedHash && actualHash !== expectedHash ? '✘ مش مطابقة' : '✔ مطابقة'}`
    : '—';
  const verifiedText = runtime?.verifiedAt
    ? new Date(runtime.verifiedAt).toLocaleString('ar-EG', { hour12: false })
    : '—';
  const diskText = modelBytes ? `${MB(modelBytes)} ميجا (${(modelBytes / 1073741824).toFixed(2)} جيجا)` : '—';
  const failedText = state === 'engine-down'
    ? `المحرك مش بيرد على ${health?.baseUrl || '127.0.0.1:11435'}${health?.detail ? ` — ${health.detail}` : ''}. الملف على القرص موجود، بس الرد مش جاي منه.`
    : runtime?.detail || 'التنزيل فشل';
  const retryAt = runtime?.nextRetryAt ? Date.parse(runtime.nextRetryAt) : 0;
  const secondsLeft = retryAt ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : 0;
  // «جاهز» بالمعنى الحقيقي: الملف متحقق منه على القرص + المحرك بيرد فعلاً على
  // /v1/models. مش مجرد إن التنزيل وصل 100٪ — الشكل ما بيتغيّرش قبل كده.
  const ready = state === 'ready' && engineOk === true;

  // سطر واحد بيقول مين رد فعلاً في آخر توليد. لو المزوّد فشل ورجع للمدمج،
  // السبب بيظهر جنبه — المستخدم بيعرف على طول مين اللي كتب الرد.
  const lastAnswerLine = lastAnswer ? (
    <p
      data-ai-last-answer={lastAnswer.engine || 'none'}
      className="text-[11px] text-slate-300 leading-relaxed rounded-lg bg-white/[0.04] border border-slate-200/60 dark:border-white/10 px-2.5 py-1.5"
    >
      <span className="font-bold">آخر رد: </span>
      {lastAnswer.ok === false ? 'مفيش رد — ' : ''}
      {ENGINE_TEXT[String(lastAnswer.engine || '')] || '—'}
      {lastAnswer.model ? ` (${lastAnswer.model})` : ''}
      {lastAnswer.fallbackReason ? ` — اللي قبله فشل: ${lastAnswer.fallbackReason}` : ''}
    </p>
  ) : null;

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

  if (ready) {
    return (
      <section
        id="ai-model-panel"
        data-ai-model-panel="1"
        data-ai-model-welcome="1"
        className="liquid-glass liquid-glass-card app-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-3 text-right"
        dir="rtl"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[var(--accent-text)]" />
            مرحبًا بك في الذكاء القضائي
          </h3>
          <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold border bg-emerald-500/15 border-emerald-500/30 text-emerald-300">
            جاهز
          </span>
        </div>

        <p className="text-[11.5px] leading-relaxed text-slate-300">
          الموديل ({runtime?.model || 'Jais-3-3.7B'}) متحقق منه على القرص ومحمّل في المحرك — الذكاء القضائي شغال أوفلاين من غير إنترنت.
        </p>
        <p className="text-[11px] text-[var(--app-muted)]">
          آخر فحص: {verifiedText}{actualHash ? ` · البصمة ${hashText}` : ''}
        </p>

        {lastAnswerLine}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void post('verify')}
            disabled={busy !== ''}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 text-[11px] font-semibold cursor-pointer disabled:opacity-60"
          >
            <ShieldCheck className={`w-3.5 h-3.5 ${busy === 'verify' ? 'animate-pulse' : ''}`} />
            تحقق من الملف
          </button>
          <button
            type="button"
            onClick={() => {
              const ok = window.confirm('الموديل جاهز ومتحقق منه. إعادة التنزيل هتمسح الملف الحالي وتنزّله من الأول. تكمل؟');
              if (!ok) return;
              void post('retry');
            }}
            disabled={busy !== ''}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.10] border border-slate-200/70 dark:border-white/10 text-slate-300 text-[11px] font-semibold cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy === 'retry' ? 'animate-spin' : ''}`} />
            إعادة التنزيل
          </button>
        </div>

        {notice && <p className="text-[11px] text-slate-300">{notice}</p>}
      </section>
    );
  }

  return (
    <section
      id="ai-model-panel"
      data-ai-model-panel="1"
      className="liquid-glass liquid-glass-card app-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-3 text-right"
      dir="rtl"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <Cpu className="w-4 h-4 text-amber-400" />
          موديل الذكاء المحلي (Jais-3-3.7B)
        </h3>
        <span
          data-ai-model-state={state}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
            failed
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              : state === 'ready'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/15 border-amber-500/30 text-amber-200'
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
            className="h-full rounded-full bg-amber-500 transition-all"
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
        <p className="text-[11px] font-bold text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
          هيكمل بعد {secondsLeft} ثانية (محاولة {runtime?.attempt} من {runtime?.maxAttempts || 6})
        </p>
      )}

      {failed && (
        <p className="text-[11px] font-bold text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2 leading-relaxed">
          <TriangleAlert className="w-3.5 h-3.5 inline-block ml-1" />
          {failedText}
          {runtime?.code ? ` — كود: ${runtime.code}` : ''}
        </p>
      )}

      {/* حقائق الملف: البصمة وآخر تحقق والحجم على القرص. قبل كده كانت بتظهر
          فاضية («—») لأن الشاشة ماكانتش بتقراها أصلاً. */}
      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px] text-slate-400">
        <div className="rounded-lg bg-white/[0.04] border border-slate-200/60 dark:border-white/10 px-2 py-1.5">
          <dt className="text-[10px] opacity-70">البصمة</dt>
          <dd className="font-mono tabular-nums" data-ai-model-hash={actualHash ? (actualHash === expectedHash ? 'ok' : 'mismatch') : 'none'} dir="ltr">{hashText}</dd>
        </div>
        <div className="rounded-lg bg-white/[0.04] border border-slate-200/60 dark:border-white/10 px-2 py-1.5">
          <dt className="text-[10px] opacity-70">آخر تحديث للفحص</dt>
          <dd className="tabular-nums" data-ai-model-verified={runtime?.verifiedAt || ''}>{verifiedText}</dd>
        </div>
        <div className="rounded-lg bg-white/[0.04] border border-slate-200/60 dark:border-white/10 px-2 py-1.5">
          <dt className="text-[10px] opacity-70">الحجم على القرص</dt>
          <dd className="tabular-nums" data-ai-model-bytes={modelBytes}>{diskText}</dd>
        </div>
      </dl>

      {lastAnswerLine}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (state === 'ready' || state === 'engine-down') {
              // الموديل جاهز: إعادة التنزيل فعل كبير (3 جيجا)، فبنسأل الأول.
              const ok = window.confirm('الموديل جاهز ومتحقق منه. إعادة التنزيل هتمسح الملف الحالي وتنزّله من الأول. تكمل؟');
              if (!ok) return;
            }
            void post('retry');
          }}
          disabled={busy !== ''}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-bold cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy === 'retry' ? 'animate-spin' : ''}`} />
          {state === 'ready' || state === 'engine-down' ? 'إعادة التنزيل' : 'إعادة المحاولة'}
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
