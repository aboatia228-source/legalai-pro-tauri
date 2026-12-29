/**
 * Where the app finds the office hub.
 *
 * - On the office PC (EXE, or the browser served by the hub) the app is served
 *   by the hub itself, so relative "/api/..." already points at it.
 * - On a phone or a branch PC the bundle is loaded from the app shell
 *   (https://localhost on Android), so every /api call has to be sent to the
 *   configured hub address instead: http://<tailscale-ip>:3000.
 *
 * The address is stored once per install in localStorage and can be set from
 * the first-run screen. `installHubFetchRewrite` patches window.fetch so the
 * rest of the code keeps using plain relative paths.
 */

const HUB_URL_KEY = 'legalai_hub_url';

export function normalizeHubUrl(value: string): string {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return withScheme.replace(/\/+$/, '');
}

/**
 * جهاز المكتب هو اللي بيخدم الواجهة بنفسه: أي عنوان متخزّن عليه (من محاولة
 * ربط قديمة أو إدخال يدوي) بيتجاهَل، وكل النداءات تروح للـloopback.
 */
/**
 * «أنا نسخة المكتب» حقيقة واحدة بتتحدد مرة واحدة عند أول استخدام وبعدها ما
 * بتتغيّرش. قبل كده كانت بتتحسب من خاصية واحدة في الجسر في كل نداء، وأي
 * اختلاف فيها كان بيخلي نسخة المكتب تتصرف كجهاز عميل وتقرا عنوان هب من
 * التخزين المحلي — وده اللي كان بيخلي الشريط يقول «متصل بالمكتب» على المكتب.
 */
let officeHostEditionFact: boolean | null = null;
export function isOfficeHostEdition(): boolean {
  if (typeof window === 'undefined') return false;
  if (officeHostEditionFact !== null) return officeHostEditionFact;
  // الهوية الصريحة اللي بتضبطها قشرة سطح المكتب هي المصدر الأول.
  const runtime = (window as any).appRuntime;
  if (runtime && typeof runtime.kind === 'string') {
    officeHostEditionFact = runtime.kind === 'office';
    return officeHostEditionFact;
  }
  // توافق مع القشرة/الاختبارات القديمة لحد ما كل القراءات تتحوّل لطبقة الهوية.
  const api = (window as any).hostApi;
  officeHostEditionFact = Boolean(api && (api.isElectron === true || api.getAllData || api.openPdf));
  return officeHostEditionFact;
}

/** للاختبارات والقياس: تثبيت الحقيقة صريحاً بدل استنتاجها من الجسر. */


/**
 * الهوية الصريحة إن كان التشغيل جهاز مستخدم (وليس جهاز المكتب).
 * تعتمد على window.appRuntime.kind فقط حتى لا يُصنَّف متصفح جهاز غير مربوط
 * على أنه جهاز المكتب لمجرد غياب legalai_hub_url أو isNativeShell().
 */
export function isExplicitDeviceRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const runtime = (window as any).appRuntime;
  return Boolean(runtime && runtime.kind === 'device');
}

export function getHubBaseUrl(): string {
  return getHubBaseUrlResult().base;
}

/**
 * نفس العنوان، بس مع نتيجة صريحة: لو قراءة التخزين فشلت بنقول `ok:false`
 * والسبب، بدل ما نسيب الشاشة تفترض «مفيش عنوان مكتب» وتوديه لشاشة الربط.
 */
export function getHubBaseUrlResult(): { ok: boolean; base: string; error?: string } {
  try {
    if (isOfficeHostEdition() && typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
      return { ok: true, base: '' };
    }
    return { ok: true, base: normalizeHubUrl(localStorage.getItem(HUB_URL_KEY) || '') };
  } catch (err) {
    return { ok: false, base: '', error: String((err as Error)?.message || err) || 'unknown' };
  }
}

/**
 * العنوان الفعلي اللي الواجهة بتكلّم المكتب بيه على الجهاز ده.
 *
 * على جهاز المكتب مفيش عنوان متخزّن (المكتب هو أصل التطبيق نفسه)، والتقرير
 * كان بيطبع `getHubBaseUrl()` فاضي ويكتب «(مفيش عنوان محفوظ)» على مكتب شغّال.
 * الدالة دي هي نفس القاعدة اللي الفحص بيمشي عليها، عشان الفحص والتقرير
 * ما يختلفوش أبداً.
 */
export function effectiveHubBase(): string {
  const result = getHubBaseUrlResult();
  if (result.base) return result.base;
  if (
    result.ok &&
    isOfficeHostEdition() &&
    typeof window !== 'undefined' &&
    /^https?:$/.test(window.location.protocol)
  ) {
    return String(window.location.origin || '');
  }
  return '';
}

/**
 * العنوان المتخزّن بيتأكد قبل الاستخدام: لو /api/health مش بيرد، بيتشال
 * والجهاز يرجع للـsame-origin بدل ما يفضل يقول «غير متصل» على الفاضي.
 */
export async function validateStoredHubAddress(timeoutMs = 4000): Promise<{ ok: boolean; cleared: boolean; base: string }> {
  const base = normalizeHubUrl((() => { try { return localStorage.getItem(HUB_URL_KEY) || ''; } catch { return ''; } })());
  if (!base) return { ok: false, cleared: false, base: '' };
  if (isOfficeHostEdition()) {
    try { localStorage.removeItem(HUB_URL_KEY); } catch { /* ignore */ }
    return { ok: true, cleared: true, base: '' };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${base}/api/health`, { method: 'GET', signal: controller.signal });
    clearTimeout(timer);
    const body = await res.json().catch(() => null);
    if (res.ok && body && body.success !== false) return { ok: true, cleared: false, base };
  } catch {
    /* العنوان مش بيرد */
  }
  // Outages are not an unpairing. Keep the explicitly configured endpoint for the next
  // connected check; background notifications can recover once the office comes back.
  return { ok: false, cleared: false, base };
}

export function setHubBaseUrl(value: string): void {
  try {
    const normalized = normalizeHubUrl(value);
    if (normalized) localStorage.setItem(HUB_URL_KEY, normalized);
    else localStorage.removeItem(HUB_URL_KEY);
    window.dispatchEvent(new Event('legalai-notice-identity-changed'));
  } catch {
    /* storage unavailable */
  }
}

/** True inside the Android shell (Capacitor), where the app is not served by the hub. */
export function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const protocol = window.location.protocol;
  // وضع العرض: ?demo=1&phone=1 بيرسم واجهة التليفون في المتصفح للقطات الشاشة
  // ولاختبار شاشات الهاتف من غير جهاز. مش بيأثر على النسخة الحقيقية.
  try {
    const params = new URLSearchParams(window.location.search);
    // ?phone=1 لوحده: واجهة التليفون في المتصفح ببيانات المكتب الحقيقية (من غير بيانات العرض)
    if (params.get('phone') === '1') return true;
  } catch {
    /* ignore */
  }
  return protocol === 'capacitor:' || protocol === 'ionic:' || window.location.hostname === 'localhost' && Boolean((window as any).Capacitor?.isNativePlatform?.());
}

function isApiPath(path: string): boolean {
  return (
    path.startsWith('/api/') ||
    path === '/api' ||
    path.startsWith('/sync') ||
    path.startsWith('/api/mesh') ||
    path.startsWith('/api/p2p')
  );
}

/** Resolves an app-relative API path to the configured hub, when one is set. */


/** WebSocket URL for the hub (used by the live assistant). */


let installed = false;

/**
 * Rewrites relative API calls to the hub. Installed once at startup; a no-op
 * when no hub URL is configured (the office PC case).
 */
let officeUiSecretCache = '';
/** سر واجهة المكتب (إلكترون بس): بيتقرا مرة واحدة وبيتحقن في كل طلب. */
export async function loadOfficeUiSecret(): Promise<void> {
  // السر بيتقرا قبل أول رسم. لو رجع فاضي (الهب لسه بيكتب الملف) بنعيد المحاولة،
  // لأن جلسة من غير سر = كل قراءة 401 = شاشات فاضية وبياناتها موجودة على القرص.
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const api = (window as any).hostApi;
      if (typeof api?.getOfficeUiSecret === 'function') {
        const value = String((await api.getOfficeUiSecret()) || '');
        if (value) {
          officeUiSecretCache = value;
          return;
        }
      } else {
        return; // متصفح عادي: مفيش سر، والهوية بتيجي من الكوكي
      }
    } catch {
      /* جرّب تاني */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  officeUiSecretCache = '';
}

/**
 * سر واجهة المكتب لو موجود، وإلا بيحاول يقراه تاني.
 *
 * العيب اللي اتصلح هنا: السر بيتقرا مرة واحدة عند أول رسم بميزانية 5 ثواني.
 * على تثبيت جديد الملف لسه ما اتكتبش، فالسر يفضل فاضي طول الجلسة، وكل نداء
 * /api/health من الواجهة بيرجع الرد العام {ok:true} من غير عقد الجاهزية —
 * فبوابة المكتب تفضل على «بيفتح» للأبد والتطبيق شغال وراها. النداء ده بيخلي
 * إعادة المحاولة تجيب السر من غير ما تحتاج إعادة تشغيل.
 */
export async function ensureOfficeUiSecret(): Promise<string> {
  if (officeUiSecretCache) return officeUiSecretCache;
  await loadOfficeUiSecret();
  return officeUiSecretCache;
}

export function installHubFetchRewrite(): void {
  if (installed || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  installed = true;
  const originalFetch = window.fetch.bind(window);
  const WRAPPED = '__legalaiHubRewrite';
  if ((originalFetch as any)[WRAPPED]) return; // متلفّش أكتر من مرة: اللف المزدوج بيعمل استدعاء لا نهائي
  let depth = 0;

  const wrapped = ((input: RequestInfo | URL, init?: RequestInit) => {
    // حارس عمق: لو النداء رجع للدالة دي تاني أثناء نفس النداء، بنكمّل للأصل مباشرة.
    if (depth > 0) return originalFetch(input as any, init);
    depth += 1;
    try {
      const base = getHubBaseUrl();
      if (officeUiSecretCache && isApiPath(typeof input === 'string' ? input : (input as any)?.url || '')) {
        init = {
          ...(init || {}),
          headers: { ...((init?.headers as Record<string, string>) || {}), 'x-legalai-office-ui': officeUiSecretCache },
        };
      }
      if (base) {
        if (typeof input === 'string' && isApiPath(input)) {
          return originalFetch(`${base}${input}`, init);
        }
        if (input instanceof URL && isApiPath(input.pathname) && input.origin === window.location.origin) {
          return originalFetch(`${base}${input.pathname}${input.search}`, init);
        }
      }
    } catch {
      /* fall through to the original fetch */
    } finally {
      depth -= 1;
    }
    return originalFetch(input as any, init);
  }) as typeof window.fetch;
  (wrapped as any)[WRAPPED] = true;
  window.fetch = wrapped;
}

/**
 * مهلة نداءات القراءة. على التليفون النداء المعلّق بيسيب الشاشة مستنية
 * للأبد: الصفحة متخدمة من التطبيق نفسه، وأي عنوان مكتب مش واصل (Tailscale
 * مقفول، المكتب نايم) بيرجّع تعليق مش خطأ.
 */
export const READ_FETCH_TIMEOUT_MS = 5000;

/**
 * نفس fetch، بس بمهلة صلبة: لو الرد ما جاش في الوقت المحدد، النداء بيترفض
 * بخطأ `fetch-timeout` بدل ما يفضل معلّق، وبيحاول يلغي الطلب بالـAbortController.
 * للقراءات بس (حالة/قوايم). مسارات الكتابة ليها قرار مختلف.
 */
export function fetchWithDeadline(
  input: RequestInfo | URL,
  init?: RequestInit,
  ms: number = READ_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const callerSignal = init?.signal;
  const signal = callerSignal || controller?.signal;
  const abortTimer = controller ? setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, ms) : null;
  let work: Promise<Response>;
  try {
    work = fetch(input as any, { ...(init || {}), ...(signal ? { signal } : {}) });
  } catch (err) {
    if (abortTimer) clearTimeout(abortTimer);
    return Promise.reject(err);
  }
  return new Promise<Response>((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      if (abortTimer) clearTimeout(abortTimer);
      clearTimeout(deadline);
      fn();
    };
    const deadline = setTimeout(() => finish(() => reject(new Error('fetch-timeout'))), ms + 250);
    work.then(
      (res) => finish(() => resolve(res)),
      (err) => finish(() => reject(err))
    );
  });
}
