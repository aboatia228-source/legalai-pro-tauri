/**
 * معرّف جهاز المكتب في الواجهة: بيتقرا من المكتب نفسه قبل أول رسم.
 *
 * السبب: المعرّف كان بيتولد في `localStorage` تحت `legalai_device_id`، فأي
 * مسح كاش أو تصفير بيانات الـwebview أو إعادة تثبيت كان بيولّد معرّف جديد.
 * المكتب بيسجّل المعرّف ده على حساب المدير العام وفي سجل الأجهزة، فالمعرّف
 * الجديد معناه إن المكتب بقى مش عارف نفسه.
 *
 * القاعدة دلوقتي:
 *  - جهاز المكتب: المعرّف بيتقرا من `/api/device-id` (ملف في مجلد البيانات،
 *    شوف `src/server/deviceId.ts`)، وبيتحفظ في الذاكرة قبل أول رسم. اللي في
 *    التخزين المحلي بقى نسخة للعرض بس، مش مصدر.
 *  - التليفون: مساره زي ما هو (تخزين مشفّر في `secureStore`)، والملف ده
 *    ما بيشتغلش عليه أصلًا.
 *  - متصفح على جهاز تاني: النداء بيرجع 403، فالمعرّف المحلي بيفضل زي ما كان.
 */
import { fetchWithDeadline, getHubBaseUrl, isNativeShell } from './hubEndpoint';
import { STORAGE_KEYS } from './storageKeys';

let durableDeviceId = '';
let machineName = '';
let loading: Promise<void> | null = null;
// مش جهاز المكتب (403): مفيش داعي نسأل تاني في الجلسة دي.
let notOfficeMachine = false;
// محاولة فاشلة: ما نزنّش على الهب مع كل نداء، نجرب تاني بعد شوية.
let nextAttemptAt = 0;

/** المعرّف الدائم، أو نص فاضي لو لسه ما اتحمّلش (أو إحنا مش على جهاز المكتب). */
export const durableDeviceIdOf = (): string => durableDeviceId;

/** اسم الجهاز (زي DESKTOP-58HOGBN) كتسمية جنب المعرّف — مش بديل عنه. */
export const machineNameOf = (): string => machineName;

function localMirror(): string {
  try {
    return String(window.localStorage.getItem(STORAGE_KEYS.deviceId) || '').trim();
  } catch {
    return '';
  }
}

function rememberMirror(id: string): void {
  // نسخة محلية للعرض السريع لو الهب مش متاح عند الإقلاع. المرجع هو الملف،
  // والمفتاح ده ما بيتولّدش منه معرّف أبدًا.
  try {
    window.localStorage.setItem(STORAGE_KEYS.deviceId, id);
  } catch {
    /* التخزين المحلي مش متاح */
  }
}

/**
 * قراءة المعرّف الدائم من المكتب. بتتنادى قبل أول رسم، وبتعيد المحاولة لأن
 * الهب على القرص البطيء بيفتح متأخر عن الواجهة.
 */
export function loadDurableDeviceId(): Promise<void> {
  if (isNativeShell()) return Promise.resolve(); // التليفون: التخزين المشفّر
  if (notOfficeMachine) return Promise.resolve();
  if (loading) return loading;
  if (Date.now() < nextAttemptAt) return Promise.resolve();
  loading = (async () => {
    // جهاز المكتب بيستنى الهب اللي هو نفسه شغّاله، فبيحاول 8 مرات (ممكن يبقى
    // لسه بيقوم). أي جهاز تاني عنده عنوان مكتب بعيد: المعرّف الدائم مش بتاعه
    // أصلًا، فمحاولة واحدة كفاية — 8 محاولات × 4 ثواني كانت بتفضل تضرب على
    // عنوان مش موجود في الخلفية في كل إقلاع من غير أي فايدة.
    const maxAttempts = getHubBaseUrl() ? 1 : 8;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        // المعرّف اللي الواجهة شغالة بيه دلوقتي بيتقدم مرة واحدة، عشان أول
        // كتابة على جهاز قايم بالفعل تاخده بدل ما تفصل الربط القايم.
        const presented = localMirror();
        if (presented) headers['x-legalai-device-id'] = presented;
        const res = await fetchWithDeadline(
          `${getHubBaseUrl()}/api/device-id`,
          { headers, cache: 'no-store' },
          4000
        );
        if (res.status === 403) {
          // متصفح بره جهاز المكتب: المسار المحلي زي ما هو، ومفيش سؤال تاني.
          notOfficeMachine = true;
          return;
        }
        if (res.ok) {
          const body: any = await res.json().catch(() => null);
          const id = String(body?.deviceId || '').trim();
          if (body?.success && id) {
            durableDeviceId = id;
            machineName = String(body?.machineName || '').trim();
            rememberMirror(id);
          }
          return;
        }
      } catch {
        /* الهب لسه بيقوم: جرّب تاني */
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    nextAttemptAt = Date.now() + 15000;
  })().finally(() => {
    loading = null;
  });
  return loading;
}
