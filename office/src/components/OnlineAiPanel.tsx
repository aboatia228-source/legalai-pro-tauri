import { useEffect, useState } from 'react';
import { Cloud, Cpu, KeyRound, PlugZap, Save, ShieldAlert, TriangleAlert } from 'lucide-react';
import { fetchWithDeadline, isNativeShell } from '../lib/hubEndpoint';

/**
 * «الذكاء الأونلاين»: مزوّدات إضافية جنب الموديل المدمج — مقفولة افتراضيًا.
 *
 * فيه خانتين، والفرق بينهم مش تسمية:
 *  - «على الجهاز» (Jan / LM Studio أو أي مزوّد متوافق على localhost أو عنوان الجهاز):
 *    مفيش بيانات بتخرج، مفيش مفتاح مطلوب، ومفيش تحذير خروج بيانات.
 *  - «أونلاين»: أي عنوان برّه الجهاز — لازم https، والتحذير ظاهر جوه القسم.
 * السيرفر بيراجع التصنيف بنفسه: عنوان بعيد مايتقبلش في خانة «على الجهاز».
 *
 * الترتيب وقت التوليد: اللي على الجهاز ← الأونلاين ← الموديل المدمج، وأول
 * واحد يرد هو اللي الشاشة بتقوله.
 */
type ProviderState = {
  slot: 'local' | 'remote';
  enabled: boolean;
  baseUrl: string;
  model: string;
  localEndpoint: boolean;
  hasKey: boolean;
  keyMask: string;
  keyError?: string;
};

type OnlineState = {
  local: ProviderState;
  remote: ProviderState;
  updatedAt?: string;
  precedence?: string[];
  sealedAtRest?: boolean;
};

type TestResult = { ok: boolean; via?: string; status?: number; models?: string[]; detail?: string };

const EMPTY_PROVIDER: ProviderState = {
  slot: 'local',
  enabled: false,
  baseUrl: '',
  model: '',
  localEndpoint: false,
  hasKey: false,
  keyMask: '',
  keyError: '',
};

const EMPTY_STATE: OnlineState = { local: { ...EMPTY_PROVIDER, slot: 'local' }, remote: { ...EMPTY_PROVIDER, slot: 'remote' } };

const REMOTE_WARNING =
  'لما القسم ده يتفعّل، نص القضية والمستندات اللي بتتولّد بيه بتسيب الكمبيوتر ده وتروح لسيرفر المزوّد. البيانات مش بتفضل على جهازك في الحالة دي. متشغّلوش غير لو أنت واثق في المزوّد وسياسة الخصوصية بتاعته.';

const ENGINE_LABELS: Record<string, string> = {
  local: 'مزوّد على الجهاز',
  remote: 'مزوّد أونلاين',
  builtin: 'الموديل المدمج',
};

function ProviderGroup(props: {
  slot: 'local' | 'remote';
  provider: ProviderState;
  disabled: boolean;
  onSaved: (online: OnlineState, message: string) => void;
  onError: (message: string) => void;
}) {
  const { slot, provider, disabled } = props;
  const remote = slot === 'remote';
  const [enabled, setEnabled] = useState(provider.enabled);
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl);
  const [model, setModel] = useState(provider.model);
  const [keyDraft, setKeyDraft] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'clear'>('');
  const [test, setTest] = useState<TestResult | null>(null);

  useEffect(() => {
    setEnabled(provider.enabled);
    setBaseUrl(provider.baseUrl);
    setModel(provider.model);
    setKeyDraft('');
  }, [provider.enabled, provider.baseUrl, provider.model, provider.keyMask]);

  const post = async (path: string, payload: Record<string, unknown>) => {
    const res = await fetchWithDeadline(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => null);
    return { res, body };
  };

  const save = async () => {
    setBusy('save');
    try {
      const payload: Record<string, unknown> = { slot, enabled, baseUrl, model };
      // المفتاح بيتبعت بس لو المستخدم كتب واحد جديد؛ الحفظ التاني مش بيلمسه.
      if (keyDraft.trim()) payload.apiKey = keyDraft.trim();
      const { res, body } = await post('/api/ai/online', payload);
      if (!res.ok) {
        props.onError(String(body?.message || body?.error || `تعذر الحفظ (HTTP ${res.status}).`));
        return;
      }
      setKeyDraft('');
      props.onSaved(
        (body?.online as OnlineState) || EMPTY_STATE,
        body?.keyWarning
          ? String(body.keyWarning)
          : enabled
            ? remote
              ? 'اتحفظ. المزوّد الأونلاين شغال، ولو ما ردّش بيرجع للموديل المدمج.'
              : 'اتحفظ. المزوّد اللي على الجهاز شغال، ولو ما ردّش بيرجع للموديل المدمج.'
            : 'اتحفظ. القسم ده مقفول — مفيش أي نص بيخرج من الجهاز.'
      );
    } catch (err) {
      props.onError(`تعذر الحفظ: ${String((err as Error)?.message || err)}`);
    } finally {
      setBusy('');
    }
  };

  const runTest = async () => {
    setBusy('test');
    setTest(null);
    try {
      const payload: Record<string, unknown> = { slot, baseUrl, model };
      if (keyDraft.trim()) payload.apiKey = keyDraft.trim();
      const { res, body } = await post('/api/ai/online/test', payload);
      if (!res.ok) {
        props.onError(String(body?.message || body?.error || `تعذر الفحص (HTTP ${res.status}).`));
        return;
      }
      setTest((body?.test as TestResult) || { ok: false, detail: 'مفيش نتيجة من الفحص.' });
    } catch (err) {
      props.onError(`تعذر الفحص: ${String((err as Error)?.message || err)}`);
    } finally {
      setBusy('');
    }
  };

  const clearKey = async () => {
    if (!window.confirm('هيتشال المفتاح المحفوظ من الجهاز. تكمل؟')) return;
    setBusy('clear');
    try {
      const { res, body } = await post('/api/ai/online', { slot, apiKey: '' });
      if (!res.ok) {
        props.onError(String(body?.message || body?.error || `تعذر مسح المفتاح (HTTP ${res.status}).`));
        return;
      }
      props.onSaved((body?.online as OnlineState) || EMPTY_STATE, 'اتمسح المفتاح من الجهاز.');
    } catch (err) {
      props.onError(`تعذر مسح المفتاح: ${String((err as Error)?.message || err)}`);
    } finally {
      setBusy('');
    }
  };

  const toggle = () => {
    if (!enabled && remote) {
      const ok = window.confirm(
        'تشغيل المزوّد الأونلاين معناه إن نص القضايا والمستندات اللي بتتولّد بيه هيتحوّل للمزوّد اللي هتحدده — خارج الجهاز. الموديل المدمج بيفضل موجود كبديل لو المزوّد فشل. موافق؟'
      );
      if (!ok) return;
    }
    setEnabled((v) => !v);
  };

  const idPrefix = `online-ai-${slot}`;

  return (
    <div
      data-online-ai-group={slot}
      className={`rounded-2xl border p-4 space-y-3 ${
        remote ? 'bg-white/[0.03] border-rose-500/25' : 'bg-white/[0.03] border-emerald-500/25'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-[12.5px] font-bold text-slate-100 flex items-center gap-2">
          {remote ? <Cloud className="w-4 h-4 text-sky-400" /> : <Cpu className="w-4 h-4 text-emerald-400" />}
          {remote ? 'مزوّد أونلاين (خارج الجهاز)' : 'مزوّد على الجهاز (Jan / LM Studio)'}
        </h4>
        <span
          data-online-ai-state={slot}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
            provider.enabled
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-slate-500/15 border-slate-400/30 text-slate-300'
          }`}
        >
          {provider.enabled ? 'مفعّل' : 'مقفول'}
        </span>
      </div>

      <p className="text-[11px] leading-relaxed text-slate-400">
        {remote
          ? 'أي مزوّد متوافق مع OpenAI على الإنترنت. لازم https، ومفتاحه بيتحفظ مشفّر على الجهاز.'
          : 'سيرفر متوافق مع OpenAI شغال على الجهاز ده (زي Jan أو LM Studio أو أي مزوّد محلي متوافق). مفيش بيانات بتخرج من الجهاز، ومفيش مفتاح مطلوب.'}
      </p>

      {remote ? (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2.5 space-y-1" data-online-ai-warning="1">
          <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-rose-200">
            <TriangleAlert className="w-4 h-4" />
            <span>قبل ما تشغّله: البيانات بتخرج من الجهاز</span>
          </div>
          <p className="text-[11.5px] leading-relaxed text-rose-100/90">{REMOTE_WARNING}</p>
        </div>
      ) : (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11px] leading-relaxed text-emerald-100" data-online-ai-local-note="1">
          العنوان لازم يرجع للجهاز ده (127.0.0.1 أو localhost أو عنوان الشبكة المحلية بتاعه). مفيش أي بيانات بتسيب الجهاز هنا، وعشان كده مفيش تحذير خروج بيانات في القسم ده.
        </div>
      )}

      <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.04] border border-slate-200/60 dark:border-white/10 px-3 py-2.5">
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-200">تشغيل القسم</div>
          <div className="text-[11px] text-slate-400">
            {provider.enabled ? 'شغال — بيستخدم قبل الموديل المدمج.' : 'مقفول — التوليد بيروح للموديل المدمج زي ما هو.'}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={remote ? 'تشغيل المزوّد الأونلاين' : 'تشغيل المزوّد اللي على الجهاز'}
          data-online-ai-switch={slot}
          data-online-ai-switch-state={enabled ? 'on' : 'off'}
          disabled={disabled || busy !== ''}
          onClick={toggle}
          className={`relative shrink-0 rounded-full border transition cursor-pointer disabled:opacity-50 ${
            enabled ? 'bg-emerald-500/80 border-emerald-400/60' : 'bg-slate-600/60 border-slate-500/60'
          }`}
          style={{ width: 46, height: 24 }}
        >
          <span
            className="absolute rounded-full shadow transition-all"
            style={{ width: 18, height: 18, top: 2, right: enabled ? 2 : 24, backgroundColor: 'var(--toggle-knob)' }}
          />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="md:col-span-2">
          <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5" htmlFor={`${idPrefix}-base`}>
            العنوان (OpenAI-compatible base URL):
          </label>
          <input
            id={`${idPrefix}-base`}
            type="text"
            dir="ltr"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={remote ? 'https://api.openai.com/v1' : 'http://127.0.0.1:1337/v1'}
            disabled={disabled || busy !== ''}
            data-online-ai-base-url={slot}
            className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all font-mono text-[11.5px]"
          />
          <p className="text-[10.5px] text-slate-400 mt-1">
            {remote ? 'لازم https. بنكمّل /chat/completions لوحدنا.' : 'http مسموح لأنه على الجهاز. بنكمّل /chat/completions لوحدنا.'}
          </p>
        </div>

        <div>
          <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5" htmlFor={`${idPrefix}-model`}>
            اسم الموديل:
          </label>
          <input
            id={`${idPrefix}-model`}
            type="text"
            dir="ltr"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={remote ? 'gpt-4o-mini' : 'jais3-3.7b'}
            disabled={disabled || busy !== ''}
            data-online-ai-model={slot}
            className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all font-mono text-[11.5px]"
          />
        </div>

        <div>
          <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5" htmlFor={`${idPrefix}-key`}>
            <KeyRound className="w-3.5 h-3.5 inline-block ml-1" />
            مفتاح API {remote ? '' : '(اختياري)'}:
          </label>
          <input
            id={`${idPrefix}-key`}
            type="password"
            dir="ltr"
            autoComplete="off"
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            placeholder={provider.hasKey ? 'اكتب مفتاح جديد للتغيير' : remote ? 'اكتب المفتاح هنا' : 'مش مطلوب على الجهاز'}
            disabled={disabled || busy !== ''}
            data-online-ai-key-input={slot}
            className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all font-mono text-[11.5px]"
          />
          <p className="text-[10.5px] text-slate-400 mt-1" data-online-ai-key-state={slot}>
            {provider.hasKey
              ? `فيه مفتاح محفوظ مشفّر على الجهاز (${provider.keyMask}) — مش بيتعرض تاني ومش بيتكتب في أي سجل.`
              : remote
                ? 'مفيش مفتاح محفوظ.'
                : 'مفيش مفتاح — ومعظم سيرفرات الجهاز مش بتطلب واحد.'}
          </p>
          {provider.keyError ? <p className="text-[10.5px] text-amber-300 mt-1">{provider.keyError}</p> : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={disabled || busy !== ''}
          data-online-ai-save={slot}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs border border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer disabled:opacity-60"
        >
          <Save className="w-3.5 h-3.5" />
          حفظ
        </button>
        <button
          type="button"
          onClick={() => void runTest()}
          disabled={disabled || busy !== ''}
          data-online-ai-test={slot}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-60"
        >
          <PlugZap className={`w-3.5 h-3.5 ${busy === 'test' ? 'animate-pulse' : ''}`} />
          اتصال وفحص
        </button>
        {provider.hasKey ? (
          <button
            type="button"
            onClick={() => void clearKey()}
            disabled={disabled || busy !== ''}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-200 text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            امسح المفتاح
          </button>
        ) : null}
      </div>

      {test ? (
        <div
          data-online-ai-test-result={slot}
          data-online-ai-test-ok={test.ok ? '1' : '0'}
          className={`rounded-xl px-3 py-2.5 text-[11.5px] leading-relaxed border ${
            test.ok ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200' : 'bg-amber-500/10 border-amber-500/30 text-amber-100'
          }`}
        >
          <div className="font-bold">{test.ok ? 'الاتصال شغال' : 'الاتصال مش شغال'}</div>
          <div>{test.detail || ''}</div>
          {Array.isArray(test.models) && test.models.length > 0 ? (
            <div className="mt-1 text-[10.5px] text-slate-300 break-all" dir="ltr">
              {test.models.slice(0, 8).join(' · ')}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function OnlineAiPanel() {
  const phone = isNativeShell();
  const [state, setState] = useState<OnlineState>(EMPTY_STATE);
  const [busy, setBusy] = useState<'load' | ''>('load');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetchWithDeadline('/api/ai/online', { headers: { Accept: 'application/json' } });
        const body = await res.json().catch(() => null);
        if (!live) return;
        if (res.ok && body?.online) setState({ ...EMPTY_STATE, ...body.online });
        else setError(body?.message || body?.error || `تعذر قراءة الإعداد (HTTP ${res.status}).`);
      } catch (err) {
        if (live) setError(`تعذر قراءة الإعداد: ${String((err as Error)?.message || err)}`);
      } finally {
        if (live) setBusy('');
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const onSaved = (online: OnlineState, message: string) => {
    setState({ ...EMPTY_STATE, ...online });
    setError('');
    if (message) setNotice(message);
  };
  const onError = (message: string) => {
    setNotice('');
    setError(message);
  };

  const precedence = Array.isArray(state.precedence) ? state.precedence : ['builtin'];
  const precedenceText = precedence.map((slot) => ENGINE_LABELS[slot] || slot).join(' ← ');
  const activeProviders = precedence.filter((slot) => slot !== 'builtin').length;

  return (
    <div
      className="p-6 liquid-glass liquid-glass-card app-card rounded-2xl space-y-4 fast-gpu border border-slate-200/70 dark:border-white/10 shadow-xl"
      dir="rtl"
      data-online-ai-panel="1"
      id="online-ai-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <Cloud className="w-4 h-4 text-sky-400" />
          <span>الذكاء الأونلاين (اختياري)</span>
        </h3>
        <span
          data-online-ai-summary={activeProviders ? 'on' : 'off'}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
            activeProviders
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-slate-500/15 border-slate-400/30 text-slate-300'
          }`}
        >
          {activeProviders ? `${activeProviders} مزوّد شغال` : 'مقفول (الافتراضي)'}
        </span>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-300 leading-relaxed">
        الموديل المدمج هو الأساس وبيشتغل زي ما هو. القسم ده بيضيف مزوّدين متوافقين مع OpenAI: واحد على الجهاز نفسه
        (زي Jan) وواحد أونلاين. لو اللي اخترته ما ردّش، التوليد بيرجع للي بعده لحد الموديل المدمج، والشاشة بتقول مين اللي رد.
        الإعداد لكل مكتب لوحده، والتثبيت الجديد بيبدأ مقفول.
      </p>

      <div className="rounded-xl bg-white/[0.04] border border-slate-200/60 dark:border-white/10 px-3 py-2 text-[11px] text-slate-300" data-online-ai-precedence="1">
        <span className="font-bold">الترتيب دلوقتي:</span> {precedenceText}
      </div>

      {phone ? (
        <p className="text-[11.5px] text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2 leading-relaxed">
          مزوّدات الذكاء ومفتاحها بيتظبطوا من كمبيوتر المكتب نفسه. من التليفون بتشوف الحالة بس.
        </p>
      ) : null}

      <ProviderGroup slot="local" provider={state.local} disabled={phone || busy !== ''} onSaved={onSaved} onError={onError} />
      <ProviderGroup slot="remote" provider={state.remote} disabled={phone || busy !== ''} onSaved={onSaved} onError={onError} />

      <div className="flex items-start gap-1.5 text-[10.5px] text-slate-400">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>
          المفاتيح بتتقفل على القرص بمفتاح الجهاز (مش نص مكشوف)، ومش بتترجع معروضة تاني ولا بتتكتب في سجل الأعطال أو تقرير التشخيص.
          بعد استعادة نسخة على جهاز تاني، المفتاح بيتكتب من جديد.
        </span>
      </div>

      {notice ? <p className="text-[11px] text-emerald-200">{notice}</p> : null}
      {error ? (
        <p className="text-[11px] text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2 leading-relaxed">{error}</p>
      ) : null}
    </div>
  );
}
