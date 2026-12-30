import { useEffect, useState } from 'react';
import { Cloud, KeyRound, PlugZap, Save, ShieldAlert, TriangleAlert } from 'lucide-react';
import { fetchWithDeadline } from '../lib/hubEndpoint';
import { categoriesOf, loadTemplates } from '../lib/requests/library';

/**
 * «الذكاء الأونلاين»: إعداد مزوّد OpenAI لصاحب الحساب ده.
 *
 * بعد قرار 29 ديسمبر 2026 مفيش موديل محلي في البرنامج خالص: الذكاء أونلاين بس،
 * وكل مستخدم بيحط مفتاحه هو (مفيش مفتاح مبني في النسخة ولا مفتاح مشترك).
 * المفتاح بيتقفل على القرص بمفتاح الجهاز، وما بيرجعش معروض تاني، وما بيتكتبش
 * في أي سجل — الشاشة بتعرض بصمة مقنّعة بس.
 */
type ProviderState = {
  baseUrl: string;
  model: string;
  configured: boolean;
  hasKey: boolean;
  keyMask: string;
  keyError?: string;
};

type TestResult = { ok: boolean; via?: string; status?: number; models?: string[]; code?: string; detail?: string };

const EMPTY: ProviderState = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  configured: false,
  hasKey: false,
  keyMask: '',
  keyError: '',
};

const WARNING_TEXT =
  'لما تولّد بالذكاء، نص القضية والمستندات بتروح لسيرفر OpenAI. يعني البيانات بتخرج من الكمبيوتر ده. لو قضية مش مسموح تخرج بياناتها، استخدم النماذج الجاهزة بس من غير ذكاء.';

export function AiProviderPanel() {
  const [saved, setSaved] = useState<ProviderState>(EMPTY);
  const [baseUrl, setBaseUrl] = useState(EMPTY.baseUrl);
  const [model, setModel] = useState(EMPTY.model);
  const [keyDraft, setKeyDraft] = useState('');
  const [busy, setBusy] = useState<'' | 'load' | 'save' | 'test' | 'clear'>('load');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [test, setTest] = useState<TestResult | null>(null);
  // أنواع الطلبات المسموح فيها الذكاء: إعداد المكتب، ومفيش نوع مفعّل افتراضيًا.
  const [requestTypes, setRequestTypes] = useState<{ name: string; count: number }[]>([]);
  const [enabledTypes, setEnabledTypes] = useState<string[]>([]);
  const [typesBusy, setTypesBusy] = useState<'' | 'load' | 'save'>('load');
  const [typesNotice, setTypesNotice] = useState('');

  const applyState = (provider: ProviderState) => {
    setSaved(provider);
    setBaseUrl(provider.baseUrl || EMPTY.baseUrl);
    setModel(provider.model || EMPTY.model);
    setKeyDraft('');
  };

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const all = await loadTemplates();
        if (live) setRequestTypes(categoriesOf(all));
      } catch {
        /* القوالب مش مقروءة — القسم يفضل فاضي ومش بيكسر الشاشة */
      }
      try {
        const res = await fetchWithDeadline('/api/ai/requests', { headers: { Accept: 'application/json' } });
        const body = await res.json().catch(() => null);
        if (live && res.ok && Array.isArray(body?.enabled)) setEnabledTypes(body.enabled.map(String));
      } catch {
        /* الهب لسه بيقوم */
      } finally {
        if (live) setTypesBusy('');
      }
      try {
        const res = await fetchWithDeadline('/api/ai/provider', { headers: { Accept: 'application/json' } });
        const body = await res.json().catch(() => null);
        if (!live) return;
        if (res.ok && body?.provider) applyState({ ...EMPTY, ...body.provider });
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
    setNotice('');
    setError('');
    try {
      const payload: Record<string, unknown> = { baseUrl, model };
      // المفتاح بيتبعت بس لو المستخدم كتب واحد جديد؛ الحفظ التاني مش بيلمسه.
      if (keyDraft.trim()) payload.apiKey = keyDraft.trim();
      const { res, body } = await post('/api/ai/provider', payload);
      if (!res.ok) {
        setError(String(body?.message || body?.error || `تعذر الحفظ (HTTP ${res.status}).`));
        return;
      }
      applyState({ ...EMPTY, ...body.provider });
      setNotice(
        body?.provider?.hasKey
          ? 'اتحفظ. الذكاء شغال بمفتاحك، ولو النت قطع الشاشة هتقولك السبب.'
          : 'اتحفظ. لسه محتاج تحط مفتاح OpenAI عشان الذكاء يشتغل.'
      );
    } catch (err) {
      setError(`تعذر الحفظ: ${String((err as Error)?.message || err)}`);
    } finally {
      setBusy('');
    }
  };

  const runTest = async () => {
    setBusy('test');
    setNotice('');
    setError('');
    setTest(null);
    try {
      const payload: Record<string, unknown> = { baseUrl, model };
      if (keyDraft.trim()) payload.apiKey = keyDraft.trim();
      const { res, body } = await post('/api/ai/provider/test', payload);
      if (!res.ok) {
        setError(String(body?.message || body?.error || `تعذر الفحص (HTTP ${res.status}).`));
        return;
      }
      setTest((body?.test as TestResult) || { ok: false, detail: 'مفيش نتيجة من الفحص.' });
    } catch (err) {
      setError(`تعذر الفحص: ${String((err as Error)?.message || err)}`);
    } finally {
      setBusy('');
    }
  };

  const toggleType = (name: string) => {
    setTypesNotice('');
    setEnabledTypes((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  };

  const saveTypes = async () => {
    setTypesBusy('save');
    setTypesNotice('');
    setError('');
    try {
      const { res, body } = await post('/api/ai/requests', { enabled: enabledTypes });
      if (!res.ok) {
        setError(String(body?.message || body?.error || `تعذر الحفظ (HTTP ${res.status}).`));
        return;
      }
      setEnabledTypes(Array.isArray(body?.enabled) ? body.enabled.map(String) : enabledTypes);
      setTypesNotice('اتحفظ. الذكاء هيشتغل في الأنواع المفعّلة بس.');
    } catch (err) {
      setError(`تعذر الحفظ: ${String((err as Error)?.message || err)}`);
    } finally {
      setTypesBusy('');
    }
  };

  const clearKey = async () => {
    if (!window.confirm('هيتشال مفتاح OpenAI من الجهاز. الذكاء هيقف لحد ما تحط مفتاح تاني. تكمل؟')) return;
    setBusy('clear');
    setNotice('');
    setError('');
    try {
      const { res, body } = await post('/api/ai/provider', { apiKey: '' });
      if (!res.ok) {
        setError(String(body?.message || body?.error || `تعذر مسح المفتاح (HTTP ${res.status}).`));
        return;
      }
      applyState({ ...EMPTY, ...body.provider });
      setNotice('اتمسح المفتاح من الجهاز.');
    } catch (err) {
      setError(`تعذر مسح المفتاح: ${String((err as Error)?.message || err)}`);
    } finally {
      setBusy('');
    }
  };

  return (
    <div
      className="p-6 liquid-glass liquid-glass-card app-card rounded-2xl space-y-4 fast-gpu border border-slate-200/70 dark:border-white/10 shadow-xl"
      dir="rtl"
      data-ai-provider-panel="1"
      id="ai-provider-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <Cloud className="w-4 h-4 text-sky-400" />
          <span>الذكاء الأونلاين (OpenAI)</span>
        </h3>
        <span
          data-ai-provider-state={saved.configured ? 'ready' : 'no-key'}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
            saved.configured
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-amber-500/15 border-amber-500/30 text-amber-200'
          }`}
        >
          {saved.configured ? 'مربوط بمفتاحك' : 'محتاج مفتاح'}
        </span>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-300 leading-relaxed">
        الذكاء في البرنامج بيشتغل على OpenAI. المفتاح بتاعك انت: كل مستخدم بيحط مفتاحه وحسابه، ومفيش مفتاح جاهز في النسخة.
        الاستهلاك بيتحسب على حسابك انت.
      </p>

      {/* التحذير: نص ظاهر في القسم نفسه، مش تولتيب ولا لينك */}
      <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2.5 space-y-1" data-ai-provider-warning="1">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-rose-200">
          <TriangleAlert className="w-4 h-4" />
          <span>قبل ما تشغّله: بيانات القضية بتسيب الجهاز</span>
        </div>
        <p className="text-[11.5px] leading-relaxed text-rose-100/90">{WARNING_TEXT}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="md:col-span-2">
          <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5" htmlFor="ai-provider-base">
            عنوان المزوّد (OpenAI-compatible base URL):
          </label>
          <input
            id="ai-provider-base"
            type="text"
            dir="ltr"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.openai.com/v1"
            disabled={busy !== ''}
            data-ai-provider-base-url="1"
            className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all font-mono text-[11.5px]"
          />
          <p className="text-[10.5px] text-slate-400 mt-1">لازم يبدأ بـhttps. احنا بنكمّل /chat/completions لوحدنا.</p>
        </div>

        <div>
          <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5" htmlFor="ai-provider-model">
            اسم الموديل:
          </label>
          <input
            id="ai-provider-model"
            type="text"
            dir="ltr"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="gpt-4o-mini"
            disabled={busy !== ''}
            data-ai-provider-model="1"
            className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all font-mono text-[11.5px]"
          />
        </div>

        <div>
          <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5" htmlFor="ai-provider-key">
            <KeyRound className="w-3.5 h-3.5 inline-block ml-1" />
            مفتاح OpenAI:
          </label>
          <input
            id="ai-provider-key"
            type="password"
            dir="ltr"
            autoComplete="off"
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            placeholder={saved.hasKey ? 'محفوظ — اكتب مفتاح جديد للتغيير' : 'sk-...'}
            disabled={busy !== ''}
            data-ai-provider-key-input="1"
            className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all font-mono text-[11.5px]"
          />
          <p className="text-[10.5px] text-slate-400 mt-1" data-ai-provider-key-state={saved.hasKey ? 'saved' : 'none'}>
            {saved.hasKey
              ? `فيه مفتاح محفوظ مشفّر على الجهاز (${saved.keyMask}) — مش بيتعرض تاني، ومش بيتكتب في أي سجل.`
              : 'مفيش مفتاح محفوظ لحسابك على الجهاز ده.'}
          </p>
          {saved.keyError ? <p className="text-[10.5px] text-amber-300 mt-1">{saved.keyError}</p> : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy !== ''}
          data-ai-provider-save="1"
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs border border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer disabled:opacity-60"
        >
          <Save className="w-3.5 h-3.5" />
          حفظ الإعداد
        </button>
        <button
          type="button"
          onClick={() => void runTest()}
          disabled={busy !== ''}
          data-ai-provider-test="1"
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-60"
        >
          <PlugZap className={`w-3.5 h-3.5 ${busy === 'test' ? 'animate-pulse' : ''}`} />
          اتصال وفحص
        </button>
        {saved.hasKey ? (
          <button
            type="button"
            onClick={() => void clearKey()}
            disabled={busy !== ''}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-200 text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            امسح المفتاح
          </button>
        ) : null}
        <span className="text-[10.5px] text-slate-400 flex items-center gap-1">
          <ShieldAlert className="w-3.5 h-3.5" />
          المفتاح بيتقفل على القرص بمفتاح الجهاز، ومش نص مكشوف.
        </span>
      </div>

      <div className="rounded-xl bg-white/[0.04] border border-slate-200/60 dark:border-white/10 p-3 space-y-2" data-ai-request-types="1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[12.5px] font-bold text-slate-100">الطلبات المسموح فيها الذكاء</h4>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-400">
          كل الأنواع مقفولة في الأول. شغّل اللي انت عايزه بس؛ الباقي قوالب جاهزة من غير ذكاء.
        </p>
        {requestTypes.length === 0 ? (
          <p className="text-[11px] text-slate-500">بيقرا أنواع الطلبات…</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {requestTypes.map((type) => {
              const on = enabledTypes.includes(type.name);
              return (
                <button
                  key={type.name}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={`الذكاء في طلبات ${type.name}`}
                  data-ai-request-type={type.name}
                  onClick={() => toggleType(type.name)}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-2.5 py-2 text-[11px] font-semibold cursor-pointer ${
                    on ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-slate-200/60 dark:border-white/10 bg-white/[0.03] text-slate-300'
                  }`}
                >
                  <span className="truncate">
                    {type.name}
                    <span className="opacity-60 font-normal"> — {type.count} قالب</span>
                  </span>
                  {/* المفتاح هو التحكم الوحيد في الصف؛ العدد جزء من النص مش خانة. */}
                  <span
                    aria-hidden="true"
                    className={`relative shrink-0 rounded-full border transition ${on ? 'bg-emerald-500/80 border-emerald-400/60' : 'bg-slate-600/60 border-slate-500/60'}`}
                    style={{ width: 34, height: 18 }}
                  >
                    <span
                      className="absolute rounded-full"
                      style={{ width: 12, height: 12, top: 2, right: on ? 2 : 18, backgroundColor: 'var(--toggle-knob)' }}
                    />
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void saveTypes()}
            disabled={typesBusy !== ''}
            data-ai-request-types-save="1"
            className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 text-[11px] font-bold cursor-pointer disabled:opacity-60"
          >
            حفظ الأنواع
          </button>
          <span className="text-[10.5px] text-slate-400">
            {enabledTypes.length ? `${enabledTypes.length} نوع مفعّل` : 'مفيش نوع مفعّل'}
          </span>
        </div>
        {typesNotice ? <p className="text-[11px] text-emerald-200">{typesNotice}</p> : null}
      </div>

      {test ? (
        <div
          data-ai-provider-test-result={test.ok ? 'ok' : 'fail'}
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

      {notice ? <p className="text-[11px] text-emerald-200">{notice}</p> : null}
      {error ? (
        <p className="text-[11px] text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2 leading-relaxed">{error}</p>
      ) : null}
    </div>
  );
}
