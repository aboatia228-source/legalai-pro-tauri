/**
 * ليه التليفون مش واصل للمكتب؟
 *
 * قبل كده كل الأسباب كانت بتطلع رسالة واحدة «المكتب غير متاح»، فما كانش
 * باين: مفيش إنترنت؟ Tailscale مقفول؟ العنوان غلط؟ التوكن مرفوض؟ المكتب
 * بيرد بخطأ؟ الدالة دي بتسأل المكتب سؤال واحد صغير وبترجّع سبب محدد بالعربي.
 */
import { getHubBaseUrl } from './hubEndpoint';

export interface HubReachability {
  at: string;
  hubUrl: string;
  ok: boolean;
  /** سبب قصير يتحط في شريط الحالة. */
  reason: string;
  /** تفاصيل تقنية للتقرير. */
  detail: string;
  status: number;
  ms: number;
}

const STORAGE_KEY = 'legalai_hub_reachability';
const PROBE_TIMEOUT_MS = 8000;

function isTailscaleAddress(host: string): boolean {
  return /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host);
}

export function saveHubReachability(report: HubReachability): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(report));
  } catch {
    /* best effort */
  }
}

export function readHubReachability(): HubReachability | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as HubReachability) : null;
  } catch {
    return null;
  }
}

/**
 * إثبات إن العنوان ده مكتبنا: /api/access/whoami بالتوكن المربوط.
 * بيرجع: confirmed (رد بهوية جهاز)، rejected (رفض التوكن)، no-token (مفيش
 * توكن على الجهاز لسه)، unknown (مردش أو رد بشكل مش مفهوم).
 */
async function proveHubIdentity(base: string): Promise<{ kind: 'confirmed' | 'rejected' | 'no-token' | 'unknown'; status: number; detail: string; version?: string }> {
  let token = '';
  let deviceId = '';
  try {
    token = String(localStorage.getItem('legalai_device_token') || localStorage.getItem('legalai_auth_token') || '').trim();
    deviceId = String(localStorage.getItem('legalai_device_id') || '').trim();
  } catch {
    /* التخزين مش متاح */
  }
  if (!token) return { kind: 'no-token', status: 0, detail: 'no device token on this device' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/api/access/whoami`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        ...(deviceId ? { 'x-legalai-device-id': deviceId, 'x-device-id': deviceId } : {}),
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
      cache: 'no-store',
    });
    const body: any = await res.json().catch(() => null);
    if (res.status === 401 || res.status === 403) {
      return { kind: 'rejected', status: res.status, detail: String(body?.error || body?.message || '') };
    }
    if (!res.ok || !body) return { kind: 'unknown', status: res.status, detail: `whoami ${res.status}` };
    const kind = String(body.kind || body.source || '');
    const authenticated = body.authenticated === true;
    if (authenticated && (kind === 'device' || kind === 'office')) {
      return { kind: 'confirmed', status: res.status, detail: `identity ${kind} · ${String(body.uid || body.deviceId || '')}` };
    }
    return { kind: 'unknown', status: res.status, detail: `whoami body kind=${kind} authenticated=${authenticated}` };
  } catch (err) {
    return { kind: 'unknown', status: 0, detail: String((err as Error)?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeHubReachability(): Promise<HubReachability> {
  // عدّاد للاختبار: نسخة المكتب ممنوع تنده الفحص ده خالص.
  try {
    const w = window as unknown as Record<string, unknown>;
    w.__legalaiHubProbeCalls = Number(w.__legalaiHubProbeCalls || 0) + 1;
  } catch { /* ignore */ }
  const startedAt = Date.now();
  const base = String(getHubBaseUrl() || '').trim().replace(/\/+$/, '');
  const finish = (partial: Partial<HubReachability>): HubReachability => {
    const report: HubReachability = {
      at: new Date().toISOString(),
      hubUrl: base,
      ok: false,
      reason: '',
      detail: '',
      status: 0,
      ms: Date.now() - startedAt,
      ...partial,
    };
    saveHubReachability(report);
    return report;
  };

  if (!base) {
    return finish({
      reason: 'مفيش عنوان مكتب محفوظ — اربط الجهاز بكود من المكتب',
      detail: 'hub base url is empty',
    });
  }

  let host = '';
  try {
    host = new URL(base).hostname;
  } catch {
    return finish({ reason: 'عنوان المكتب غير صالح — راجع العنوان والمنفذ', detail: `bad url: ${base}` });
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return finish({ reason: 'مفيش إنترنت على التليفون', detail: 'navigator.onLine = false' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/api/health`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    });
    const ms = Date.now() - startedAt;
    if (response.status === 401 || response.status === 403) {
      return finish({
        status: response.status,
        ms,
        reason: 'المكتب رفض الربط — أعد الربط من جديد',
        detail: `health ${response.status}`,
      });
    }
    if (!response.ok) {
      return finish({
        status: response.status,
        ms,
        reason: `المكتب رد بخطأ ${response.status}`,
        detail: `health ${response.status}`,
      });
    }
    let body: any = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    // الهب بيرد على أي حد بالرد العام {ok:true} وبس، وعقد الهوية الكامل
    // (app: 'legalai-hub') بيتقرا بسر واجهة المكتب — والتليفون مش معاه السر.
    // قبل كده الفحص كان بيطلب app من الرد العام، فكان بيفشل على كل تليفون
    // ويقول «العنوان بيرد بحاجة مش برنامج المكتب» وهو بيقول للمكتب نفسه.
    // دلوقتي: ok:true من الرد العام كفاية يثبت إن فيه هب، وبعده إثبات الهوية
    // بنداء موثّق بالتوكن (whoami) — الهوية الحقيقية من الجهاز اللي معاه توكن.
    const looksLikeHub = Boolean(body) && (body.app === 'legalai-hub' || body.ok === true || body.success === true);
    if (!looksLikeHub) {
      return finish({
        status: response.status,
        ms,
        reason: body
          ? 'العنوان بيرد ببرنامج تاني — راجع العنوان والمنفذ'
          : 'العنوان بيرد بصفحة مش برنامج المكتب — راجع العنوان والمنفذ',
        detail: `unexpected body from ${base}/api/health: ${JSON.stringify(body).slice(0, 120)}`,
      });
    }
    // إثبات إنه مكتبنا بالذات: whoami بالتوكن المربوط.
    const identity = await proveHubIdentity(base);
    if (identity.kind === 'confirmed') {
      return finish({
        ok: true,
        status: response.status,
        ms,
        reason: 'المكتب متاح',
        detail: `hub ${body?.hub?.version || identity.version || '?'} · ${identity.detail}`,
      });
    }
    if (identity.kind === 'rejected') {
      return finish({
        status: identity.status,
        ms,
        reason: 'المكتب رد على الرد العام لكن رفض توكن الجهاز — أعد الربط',
        detail: `whoami ${identity.status} ${identity.detail}`,
      });
    }
    // مردش على whoami (أو مفيش توكن لسه): الرد العام نفسه سليم، فالمكتب متاح
    // والجهاز لسه ما اتربطش — الرسالة تقول كده بدل ما تتهم العنوان.
    return finish({
      ok: true,
      status: response.status,
      ms,
      reason: identity.kind === 'no-token' ? 'المكتب متاح — الجهاز لسه ما اتربطش' : 'المكتب متاح',
      detail: `health ok · ${identity.detail}`,
    });
  } catch (error: any) {
    const ms = Date.now() - startedAt;
    if (controller.signal.aborted) {
      return finish({
        ms,
        reason: 'المكتب ماردّش في الوقت — الشبكة بطيئة أو المكتب مشغول',
        detail: `timeout after ${PROBE_TIMEOUT_MS}ms to ${base}`,
      });
    }
    if (isTailscaleAddress(host)) {
      return finish({
        ms,
        reason: 'العنوان عنوان Tailscale — اتأكد إن Tailscale شغال على التليفون والمكتب',
        detail: `fetch failed to ${base} (${String(error?.message || error)})`,
      });
    }
    return finish({
      ms,
      reason: 'مش لاقي المكتب على الشبكة — راجع العنوان والمنفذ والواي فاي',
      detail: `fetch failed to ${base} (${String(error?.message || error)})`,
    });
  } finally {
    clearTimeout(timer);
  }
}
