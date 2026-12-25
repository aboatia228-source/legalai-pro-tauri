import React from 'react';
import { Server, Loader2, AlertTriangle, CheckCircle2, Copy, RotateCw } from 'lucide-react';
import { getHubBaseUrl, isOfficeHostEdition } from '../lib/hubEndpoint';

/**
 * حالة سيرفر المكتب — جوه شاشة «الربط والمزامنة».
 *
 * النافذة المنفصلة «جاري تشغيل سيرفر المكتب» اتشالت بقرار المستخدم، والمعلومات
 * اللي كانت فيها بقت هنا: بيجهّز / شغال / فيه مشكلة + السبب. الشاشة بتسأل
 * /api/health بنفسها، فمش محتاجة أي قناة من الغلاف.
 */
type State = 'checking' | 'ready' | 'problem';

const ATTEMPTS = 4;
const TIMEOUT_MS = 3000;

export const OfficeServerStatus: React.FC = () => {
  const [state, setState] = React.useState<State>('checking');
  const [reason, setReason] = React.useState('');
  const [lastAttempt, setLastAttempt] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const [diagnostics, setDiagnostics] = React.useState<{ port?: number; version?: string; stderrTail?: string; identity?: string | null } | null>(null);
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
    `عنوان المكتب: ${getHubBaseUrl() || '(مفيش عنوان محفوظ)'}`,
    `النسخة: ${String((window as any).electronAPI?.getAppVersion ? 'غلاف مكتبي' : 'متصفح')}`,
    diagnostics?.port ? `البورت: ${diagnostics.port}` : 'البورت: مش معروف',
    diagnostics?.identity !== undefined ? `هوية الخدمة: ${diagnostics.identity ?? '(مفيش رد)'}` : '',
    diagnostics?.stderrTail ? `آخر رسائل السيرفر:\n${diagnostics.stderrTail.slice(-2000)}` : '',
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
    const probe = async (attempt: number): Promise<void> => {
      if (cancelled) return;
      // على جهاز المكتب مفيش «عنوان مكتب محفوظ» — السيرفر على الجهاز نفسه،
      // فالفحص بيتعمل على أصل التطبيق. من غير السطر ده الكارت كان بيقول
      // «فيه مشكلة: مفيش عنوان» على الجهاز اللي شايل السيرفر.
      const base = getHubBaseUrl() || (isOfficeHostEdition() ? window.location.origin : '');
      if (!base) {
        setState('problem');
        setReason('مفيش عنوان للمكتب على الجهاز ده. اربط الجهاز بالمكتب أو ابدأ سيرفر المكتب.');
        return;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const res = await fetch(`${base.replace(/\/+$/, '')}/api/health`, { signal: controller.signal });
        if (!res.ok) throw new Error(`الرد ${res.status}`);
        if (!cancelled) { setState('ready'); setReason(''); }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt < ATTEMPTS) {
          if (!cancelled) { setState('checking'); setReason(`المحاولة ${attempt} من ${ATTEMPTS}`); }
          setTimeout(() => void probe(attempt + 1), 1500);
          return;
        }
        // تشخيص الغلاف (البورت + ذيل stderr) — من غير أي سر. لو الغلاف مش
        // متاح أو الأمر مش مسموح، التقرير بيكمل من غير السطور دي.
        try {
          const tauri = (window as any).__TAURI__;
          if (tauri?.core?.invoke) {
            const d = await tauri.core.invoke('hub_diagnostics');
            if (!cancelled && d) setDiagnostics(d);
          }
        } catch {
          /* التقرير بيكمل من غير التشخيص */
        }
        if (!cancelled) {
          setState('problem');
          setReason(msg === 'The operation was aborted.' ? 'مفيش رد خلال ٣ ثواني' : msg);
          setLastAttempt(new Date().toISOString());
        }
      } finally {
        clearTimeout(timer);
      }
    };
    void probe(1);
    return () => { cancelled = true; };
  }, [nonce]);

  // أصناف ثابتة: Tailwind ما بيولّدش أسماء متحركة (text-${tone}-300) — كانت
  // هتطلع بلا لون خالص.
  const box = state === 'ready'
    ? 'border-emerald-500/30 bg-emerald-500/10'
    : state === 'problem'
      ? 'border-rose-500/30 bg-rose-500/10'
      : 'border-[color:var(--app-accent-border)] bg-[color:var(--app-accent-soft)]';
  const text = state === 'ready' ? 'text-emerald-300' : state === 'problem' ? 'text-rose-300' : 'text-[color:var(--app-accent-text)]';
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
