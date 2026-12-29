import React from 'react';
import { Server, Loader2, AlertTriangle, CheckCircle2, Copy, RotateCw } from 'lucide-react';
import { effectiveHubBase } from '../lib/hubEndpoint';

/**
 * حالة سيرفر المكتب — جوه شاشة «الربط والمزامنة».
 *
 * النافذة المنفصلة «جاري تشغيل سيرفر المكتب» اتشالت بقرار المستخدم، والمعلومات
 * اللي كانت فيها بقت هنا: بيجهّز / شغال / فيه مشكلة + السبب. الشاشة بتسأل
 * /api/health بنفسها، فمش محتاجة أي قناة من الغلاف.
 */
type State = 'checking' | 'ready' | 'problem';

const ATTEMPTS = 4;
// مهلة كل محاولة بتطول مع تقدم المحاولات. المكتب اللي لسه بيفتح مخزنه أو
// بينزّل الموديل بيرد في ثواني، ومهلة 3 ثواني ثابتة كانت بتقطع الطلب قبل ما
// المكتب يرد، فالكارت يقول «سيرفر المكتب مش جاهز» والمكتب شغّال.
const ATTEMPT_TIMEOUTS_MS = [3000, 3000, 8000, 8000];
const RETRY_GAP_MS = 1200;
// في حالة «فيه مشكلة» بنعيد الفحص لوحدنا: العطل المؤقت (جهاز مشغول) بيتصلح
// لوحده بدل ما الكارت يفضل أحمر لحد ما المستخدم يدوس «إعادة المحاولة».
const PROBLEM_RECHECK_MS = 30000;
const timeoutForAttempt = (attempt: number): number =>
  ATTEMPT_TIMEOUTS_MS[Math.min(Math.max(attempt - 1, 0), ATTEMPT_TIMEOUTS_MS.length - 1)];

export const OfficeServerStatus: React.FC = () => {
  const [state, setState] = React.useState<State>('checking');
  const [reason, setReason] = React.useState('');
  const [lastAttempt, setLastAttempt] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const [diagnostics, setDiagnostics] = React.useState<{ port?: number; version?: string; stderrTail?: string; identity?: string | null; identityNote?: string; crashTail?: string } | null>(null);
  // تفاصيل الفحص بالشكل التقني (مهلة، عنوان) — سطر منفصل في التقرير، مش
  // مكان «السبب» اللي لازم يفضل عربي ومفهوم.
  const [probeDetail, setProbeDetail] = React.useState('');
  const [nonce, setNonce] = React.useState(0);

  // تقرير المشكلة اللي بيتنسخ: نوع المشكلة والسبب وآخر محاولة والعنوان —
  // من غير أي سر أو توكن. اللي بيقراه لازم يقدر يتصرف من غير ما يسأل.
  // تنقية قبل النسخ: أي توكن/سر/كلمة مرور/مفتاح بيتشال من التقرير. التقرير
  // بيتلزق في محادثة أو إيميل، فمفيش أي سبب يطلع منه سر.
  const redact = (text: string) => text
    .replace(/((?:token|secret|password|passcode|authorization|api[_-]?key|pairing[_-]?code)\s*[=:]\s*)([^\s,;"]+)/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)([A-Za-z0-9._-]{8,})/gi, '$1[REDACTED]')
    .replace(/("(?:token|secret|password|authorization|api[_-]?key)"\s*:\s*")([^"]+)"/gi, '$1[REDACTED]"');
  const report = [
    `نوع المشكلة: سيرفر المكتب مش جاهز (${state})`,
    `السبب: ${reason || 'مفيش رد من /api/health'}`,
    `آخر محاولة: ${lastAttempt || new Date().toISOString()}`,
    `عنوان المكتب: ${effectiveHubBase() || '(مفيش عنوان محفوظ)'}`,
    `النسخة: ${String((window as any).electronAPI?.getAppVersion ? 'غلاف مكتبي' : 'متصفح')}`,
    diagnostics?.port ? `البورت: ${diagnostics.port}` : 'البورت: مش معروف',
    diagnostics?.identity !== undefined ? `هوية الخدمة: ${diagnostics.identity ?? (diagnostics.identityNote || '(مفيش رد)')}` : '',
    probeDetail ? `تفاصيل الفحص: ${probeDetail}` : '',
    diagnostics?.stderrTail ? `آخر رسائل السيرفر:\n${diagnostics.stderrTail.slice(-2000)}` : '',
    // سجل الأعطال: استثناءات غير ملتقطة، انهيارات الغلاف، كود خروج الهب،
    // وآخر شاشة/زرار كانوا مفتوحين. ده اللي بيتقرا لما البرنامج يقع.
    diagnostics?.crashTail ? `سجل الأعطال (آخر 120 سطر):\n${diagnostics.crashTail.slice(-6000)}` : '',
  ].filter(Boolean).map(redact).join('\n');
  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  React.useEffect(() => {
    let cancelled = false;
    let recheck: ReturnType<typeof setTimeout> | null = null;
    const probe = async (attempt: number, silent = false): Promise<void> => {
      if (cancelled) return;
      // على جهاز المكتب مفيش «عنوان مكتب محفوظ» — السيرفر على الجهاز نفسه،
      // فالفحص بيتعمل على أصل التطبيق. العنوان بيتحسب من مكان واحد
      // (effectiveHubBase) عشان الفحص والتقرير ما يختلفوش.
      const base = effectiveHubBase();
      if (!base) {
        setState('problem');
        setReason('مفيش عنوان للمكتب على الجهاز ده. اربط الجهاز بالمكتب أو ابدأ سيرفر المكتب.');
        return;
      }
      const timeoutMs = timeoutForAttempt(attempt);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(`${base.replace(/\/+$/, '')}/api/health`, { signal: controller.signal, cache: 'no-store' });
        if (!res.ok) throw new Error(`الرد ${res.status}`);
        // عقد البداية: المكتب بيعلن «جاهز» مرة واحدة لما المخزن والهوية وعنوان
        // الاستماع يكونوا اتجهزوا. طول ما هو بيجهز، الحالة «بيجهز» + السبب —
        // مش «فيه مشكلة». كلمة فشل بتطلع بس لو المكتب نفسه قال failed.
        let contract: any = null;
        try { contract = await res.json(); } catch { contract = null; }
        const phase = String(contract?.phase || '');
        if (contract && contract.ready === false && phase !== 'failed') {
          if (!cancelled) { setState('checking'); setReason(String(contract.reason || 'المكتب بجهز')); setProbeDetail(''); }
          if (attempt < ATTEMPTS) {
            setTimeout(() => void probe(attempt + 1, silent), RETRY_GAP_MS);
          } else {
            recheck = setTimeout(() => { if (!cancelled) void probe(1, true); }, PROBLEM_RECHECK_MS);
          }
          return;
        }
        if (phase === 'failed') {
          throw new Error(String(contract?.reason || 'المكتب قال إن التجهيز فشل'));
        }
        if (!cancelled) { setState('ready'); setReason(''); setProbeDetail(''); }
      } catch (err) {
        // القطع عند المهلة بييجي كـDOMException ورسالته الإنجليزية بتتغيّر من
        // إصدار للتاني («signal is aborted without reason» في الجديد،
        // «The operation was aborted.» في القديم). الحكم من الـsignal نفسه،
        // مش من نص الرسالة — قبل كده الرسالة الإنجليزية الخام كانت بتطلع في
        // خانة «السبب» جوه التقرير اللي المستخدم بيبعته.
        const aborted = controller.signal.aborted || (err as { name?: string } | null)?.name === 'AbortError';
        const msg = aborted
          ? `مفيش رد خلال ${Math.round(timeoutMs / 1000)} ثواني`
          : err instanceof Error ? err.message : String(err);
        if (attempt < ATTEMPTS) {
          if (!cancelled && !silent) { setState('checking'); setReason(`المحاولة ${attempt} من ${ATTEMPTS}`); }
          setTimeout(() => void probe(attempt + 1, silent), RETRY_GAP_MS);
          return;
        }
        // تشخيص الغلاف (البورت + ذيل stderr + هوية الخدمة) — من غير أي سر. لو
        // الغلاف مش متاح أو الأمر مش مسموح، التقرير بيكمل من غير السطور دي.
        try {
          const tauri = (window as any).__TAURI__;
          if (tauri?.core?.invoke) {
            const d = await tauri.core.invoke('hub_diagnostics');
            if (!cancelled && d) setDiagnostics(d);
          } else {
            // من غير الغلاف: سجل الأعطال من الهب نفسه.
            const crash = await fetch(`${base.replace(/\/+$/, '')}/api/crash-log?lines=120`, { cache: 'no-store' })
              .then((r) => r.json())
              .catch(() => null);
            if (!cancelled && crash?.text) setDiagnostics({ crashTail: String(crash.text) });
          }
        } catch {
          /* التقرير بيكمل من غير التشخيص */
        }
        if (!cancelled) {
          setState('problem');
          setReason(msg);
          setProbeDetail(aborted ? `timeout after ${timeoutMs}ms to ${base}` : `${msg} — ${base}`);
          setLastAttempt(new Date().toISOString());
          // إعادة فحص صامتة: لو المكتب كان مشغول بس شغّال، الكارت يرجع أخضر
          // لوحده. الحالة الحمراء ما بتتشالش إلا لما الفحص ينجح فعلاً.
          recheck = setTimeout(() => { if (!cancelled) void probe(1, true); }, PROBLEM_RECHECK_MS);
        }
      } finally {
        clearTimeout(timer);
      }
    };
    void probe(1);
    return () => { cancelled = true; if (recheck) clearTimeout(recheck); };
  }, [nonce]);

  // أصناف ثابتة: Tailwind ما بيولّدش أسماء متحركة (text-${tone}-300) — كانت
  // هتطلع بلا لون خالص.
  const box = state === 'ready'
    ? 'border-emerald-500/30 bg-emerald-500/10'
    : state === 'problem'
      ? 'border-rose-500/30 bg-rose-500/10'
      : 'border-amber-500/30 bg-amber-500/10';
  const text = state === 'ready' ? 'text-emerald-300' : state === 'problem' ? 'text-rose-300' : 'text-amber-300';
  const Icon = state === 'ready' ? CheckCircle2 : state === 'problem' ? AlertTriangle : Loader2;
  const label = state === 'ready' ? 'شغال' : state === 'problem' ? 'فيه مشكلة' : 'بيجهّز';
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-[11px] ${box}`} dir="rtl">
      <Server className="h-3.5 w-3.5 opacity-70" />
      <span className="font-bold">سيرفر المكتب:</span>
      <span className={`inline-flex items-center gap-1 font-bold ${text}`}>
        <Icon className={`h-3.5 w-3.5 ${state === 'checking' ? 'animate-spin' : ''}`} />
        {label}
      </span>
      {reason ? <span className="opacity-80">— {reason}</span> : null}
      <button
        type="button"
        onClick={() => setNonce((n) => n + 1)}
        className="ms-auto inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 font-bold hover:bg-white/10"
        title="إعادة المحاولة"
      >
        <RotateCw className="h-3 w-3" /> إعادة المحاولة
      </button>
      {state === 'problem' ? (
        <button
          type="button"
          onClick={() => void copyReport()}
          className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 font-bold hover:bg-white/10"
          title="انسخ تقرير المشكلة"
        >
          <Copy className="h-3 w-3" /> {copied ? 'اتنسخ' : 'انسخ التقرير'}
        </button>
      ) : null}
    </div>
  );
};
