/**
 * Session + role loading for the hub-only build (no Firebase).
 *
 * Authority: the office PC hub answers `/api/access/whoami` for this device.
 * The answer is cached in localStorage so every install keeps working offline
 * and re-checks on the next sync. The cache only decides what the UI shows;
 * every read and write is still checked by the hub.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_BRANCH_ID, normalizeRole, type RoleProfile, type UserRole } from './roles';
import { hubBindLocalOwner, hubClaimOwner, hubHealth, hubHealthContract, hubWhoami } from './hubClient';
import { getHubBaseUrl, isExplicitDeviceRuntime, isNativeShell, isOfficeHostEdition, ensureOfficeUiSecret } from '../lib/hubEndpoint';
import { isDemoMode, demoProfile } from '../demo/demoMode';
// موديول افتراضي: في نسخة الإصدار بيرجع null، فالمسار بيتشال من الحزمة.
import { roleEntry } from 'virtual:legalai-test-role-entry';

export type SessionStatus =
  | 'loading'
  | 'signed_out'
  | 'provisioning'
  | 'ready'
  | 'disabled'
  | 'revoked'
  | 'hub_outdated'
  /** جهاز غير مربوط: يعمل بقاعدة بياناته المحلية كجهاز مستقل. */
  | 'local'
  /**
   * جهاز المكتب لسه بيفتح (مخزن بيتحمّل، هوية بتتسجل، سيرفر لسه بيقوم).
   * مش فشل ومش بوابة أجهزة: المكتب هو السلطة، فحالته الوحيدة غير «جاهز»
   * هي «بيفتح» — والفحص بيعيد لوحده لحد ما يفتح.
   */
  | 'starting'
  | 'error';

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface PendingInvite {
  email: string;
  role: UserRole;
  branchId: string;
  displayName?: string;
}

export interface SessionState {
  status: SessionStatus;
  profile: RoleProfile | null;
  authUser: AuthUserSummary | null;
  hubAvailable: boolean;
  hubClaimed: boolean;
  bootstrapAvailable: boolean;
  pendingInvite: PendingInvite | null;
  error: string | null;
  offline: boolean;
  /** The manager revoked this device from the office screen. */
  revoked: boolean;
  /** Routes this hub build actually has (from /api/health). */
  hubCapabilities: string[];
  /** Last concrete server message, shown to the user instead of a generic one. */
  detail: string | null;
  /** يعمل محلياً بلا ربط: لا مزامنة ولا بانرات خطأ. */
  localOnly?: boolean;
  /** جهاز المكتب نفسه (مش حساب مستخدم): معرّفه من سجل officeDevice. */
  officeIdentity?: { deviceId: string } | null;
}

const PROFILE_CACHE_KEY = 'app_role_profile_cache';

const EMPTY_STATE: SessionState = {
  status: 'loading',
  profile: null,
  authUser: null,
  hubAvailable: false,
  hubClaimed: false,
  bootstrapAvailable: false,
  pendingInvite: null,
  error: null,
  offline: false,
  revoked: false,
  hubCapabilities: [],
  detail: null,
};

function readCachedProfile(): RoleProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.profile) return null;
    const role = normalizeRole(parsed.profile.role);
    if (!role) return null;
    return {
      uid: String(parsed.uid || parsed.profile.uid || ''),
      email: String(parsed.profile.email || ''),
      displayName: parsed.profile.displayName || undefined,
      role,
      branchId: String(parsed.profile.branchId || DEFAULT_BRANCH_ID),
      disabled: Boolean(parsed.profile.disabled),
      ...(Array.isArray(parsed.profile.modules) ? { modules: parsed.profile.modules.map(String) as any } : {}),
    };
  } catch {
    return null;
  }
}

/** الصلاحيات الحالية كما وصلت من المكتب آخر مرة (تُقرأ لحظياً عند كل فتح شاشة). */
export function readLiveProfile(): RoleProfile | null {
  return readCachedProfile();
}

function writeCachedProfile(profile: RoleProfile | null): void {
  try {
    if (!profile) {
      localStorage.removeItem(PROFILE_CACHE_KEY);
      return;
    }
    localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify({ uid: profile.uid, profile }));
  } catch {
    /* cache is best-effort */
  }
}

export interface SessionController {
  state: SessionState;
  busy: boolean;
  signIn: () => Promise<void>;
  signOutNow: () => Promise<void>;
  claimInvite: () => Promise<void>;
  claimGeneralManager: () => Promise<void>;
  bindLocalOwner: () => Promise<void>;
  refresh: () => Promise<void>;
  /** عدد مرات إعادة الفحص التلقائي على جهاز المكتب (للعدّاد على الشاشة). */
  officeAttempts: number;
}

/** أكواد معناها «لسه»: الهوية بتتسجل أو المكتب بجهّز — بيتعاد لوحده. */
const OFFICE_TRANSIENT_CODES = ['office_not_initialized', 'office_identity_locked'];

/**
 * رسالة عيب المكتب بلغة مفهومة. الرفض النهائي (سر الواجهة ناقص، الهوية مش
 * مطابقة، المكتب مسجل على جهاز تاني) عيب حقيقي، والشاشة لازم تقول السبب
 * والكود بدل بوابة ربط أو حلقة إعادة محاولة صامتة.
 */
function officeRefusalMessage(code: string, serverMessage?: string): string {
  const known: Record<string, string> = {
    office_secret_missing:
      'سر واجهة المكتب (x-legalai-office-ui) مش موجود أو مش مطابق للسر اللي في مجلد بيانات المكتب. البرنامج مش هيفتح بلا مصادقة صالحة.',
    office_identity_mismatch: 'سجل جهاز المكتب (office-main) مش مطابق للهوية المحفوظة على الجهاز.',
    office_identity_elsewhere:
      'هوية المكتب مسجلة على جهاز تاني. النقل بيتم من أداة سطر الأوامر المحلية بتأكيد صريح.',
  };
  const body = known[code] || String(serverMessage || 'الخادم رفض هوية جهاز المكتب.');
  return code ? `${body} (${code})` : body;
}

export function useSession(): SessionController {
  // Offline-first: a paired device opens from its cached profile right away and
  // only asks the hub in the background. The gate never blocks a paired device.
  const [state, setState] = useState<SessionState>(() => {
    // مسار الاختبار: بناء مخصص للاختبار بس (LEGALAI_TEST_ROLE_ENTRY=1).
    if (roleEntry) {
      return {
        ...EMPTY_STATE,
        status: 'ready',
        profile: {
          uid: roleEntry.uid,
          email: '',
          displayName: roleEntry.name,
          role: normalizeRole(roleEntry.role) || 'assistant_lawyer',
          branchId: roleEntry.branchId,
        },
        authUser: { uid: roleEntry.uid, email: null, displayName: roleEntry.name, photoURL: null },
        hubAvailable: false,
        hubClaimed: true,
        offline: true,
        localOnly: true,
        error: null,
      };
    }
    if (isDemoMode()) {
      const profile = demoProfile();
      return {
        ...EMPTY_STATE,
        status: 'ready',
        profile,
        authUser: { uid: profile.uid, email: profile.email, displayName: profile.displayName, photoURL: null },
        hubAvailable: false,
        hubClaimed: true,
        offline: true,
      };
    }
    const cached = readCachedProfile();
    // نسخة المكتب لا تفتح من كاش قديم قبل تحقق الخادم من سر واجهة المكتب.
    if (cached && !cached.disabled && !isOfficeHostEdition()) {
      return {
        ...EMPTY_STATE,
        status: 'ready',
        profile: cached,
        authUser: {
          uid: cached.uid,
          email: cached.email || null,
          displayName: cached.displayName || null,
          photoURL: null,
        },
        hubAvailable: false,
        hubClaimed: true,
        offline: true,
      };
    }
    if (isOfficeHostEdition()) {
      // نسخة المكتب تنتظر تحقق /api/access/whoami ولا تنشئ جلسة وهمية قبل مصادقة الخادم.
      return EMPTY_STATE;
    }
    if (isNativeShell() || isExplicitDeviceRuntime()) {
      // جهاز لسه ما اتربطش: شاشة الربط. مفيش «مكتب محلي» بصلاحية مدير عام.
      return {
        ...EMPTY_STATE,
        status: 'signed_out',
        profile: null,
        localOnly: false,
        offline: true,
        error: null,
      };
    }
    return EMPTY_STATE;
  });
  const [busy, setBusy] = useState(false);

  /**
   * مسار جهاز المكتب. المكتب هو السلطة، فحالته إما «جاهز» أو «بيفتح»: مفيش
   * «دخول أجهزة» ولا «مكتب غير متاح» على المكتب نفسه.
   *
   * العيب اللي اتصلح هنا: قبل كده أي whoami بطيء أو مرفوض على المكتب كان
   * بيرجع حالة غير «جاهزة»، وApp بيرسم SessionGate — بوابة «دخول الأجهزة»
   * بخانات الربط — على جهاز المكتب نفسه، مع إنه هو السيرفر. والفحص كان
   * مسقوف بـ5 ثواني + 20 ثانية، بينما whoami لوحده ممكن ياخد 26 ثانية
   * (3 محاولات × 8 ثواني + فواصل) على جهاز مشغول — فالفشل كان كاذب.
   *
   * دلوقتي: عقد البداية من الهب (ready/phase/reason) هو اللي بيقول «لسه
   * بيجهّز» ولا «جاهز» ولا «فشل»، والسبب المسمّى بيتعرض، والفحص بيعيد
   * لوحده. مفيش أي طريق يودي المكتب على بوابة الأجهزة.
   */
  const refreshOffice = useCallback(async () => {
    let contract = await hubHealthContract();
    if (contract.ok && !contract.readiness) {
      // الهب بيرد بالرد العام بس ({ok:true}) من غير عقد جاهزية: السر لسه ما
      // اتقراش (تثبيت جديد) أو مش متاح للواجهة. بنحاول نقراه مرة تانية قبل ما
      // نقول «لسه بيفتح» — وإلا الشاشة تقعد عليها للأبد والتطبيق شغال وراها.
      await ensureOfficeUiSecret();
      contract = await hubHealthContract();
    }
    if (!contract.ok) {
      // الهب ما ردّش لسه. ده مش «المكتب غير متاح»: المكتب نفسه هو اللي بيفتح.
      setState({
        ...EMPTY_STATE,
        status: 'starting',
        hubAvailable: false,
        offline: true,
        detail: 'OFFICE_HUB_STARTING',
        error: 'جهاز المكتب لسه بيفتح — سيرفر المكتب ما ردّش لسه، والبرنامج بيعيد لوحده.',
      });
      return;
    }
    const readiness = contract.readiness;
    if (readiness && readiness.phase === 'failed') {
      // فشل حقيقي أعلنه الهب نفسه (مش مهلة من عندنا).
      setState({
        ...EMPTY_STATE,
        status: 'error',
        hubAvailable: true,
        offline: false,
        detail: 'OFFICE_READY_FAILED',
        error: `المكتب ما قدرش يجهّز نفسه: ${readiness.reason || 'سبب غير مسمّى'}.`,
      });
      return;
    }
    if (!readiness || !readiness.ready) {
      // المكتب بيرد. لو رد بلا عقد جاهزية، لازم نفرّق بين «لسه بجهّز» و«مرفوض
      // نهائيًا» (سر الواجهة ناقص مثلًا): الأول بيتعاد لوحده، والتاني عيب
      // حقيقي بيقف ويشرح نفسه بدل ما يفضل يدور في حلقة إعادة محاولة صامتة.
      if (!readiness) {
        const probe = await hubWhoami();
        const code = String(probe?.refusal?.error || '');
        if (code && !OFFICE_TRANSIENT_CODES.includes(code)) {
          writeCachedProfile(null);
          setState({
            ...EMPTY_STATE,
            status: 'error',
            hubAvailable: true,
            offline: false,
            detail: `OFFICE_WHOAMI:${code}`,
            error: officeRefusalMessage(code, probe?.refusal?.message),
          });
          return;
        }
      }
      setState({
        ...EMPTY_STATE,
        status: 'starting',
        hubAvailable: true,
        offline: false,
        detail: readiness ? 'OFFICE_PREPARING' : 'OFFICE_CONTRACT_MISSING',
        error: readiness
          ? `جهاز المكتب بيفتح: ${readiness.reason || 'بيجهّز'}.`
          : 'سيرفر المكتب بيرد، بس عقد الجاهزية لسه ما وصلش. البرنامج بيعيد لوحده.',
      });
      return;
    }
    const who = await hubWhoami();
    if (who.available && who.profile && !who.profile.disabled) {
      writeCachedProfile(who.profile);
      setState({
        status: 'ready',
        profile: who.profile,
        officeIdentity: who.officeIdentity || null,
        authUser: {
          uid: who.profile.uid,
          email: who.profile.email || null,
          displayName: who.profile.displayName || null,
          photoURL: null,
        },
        hubAvailable: true,
        hubClaimed: who.claimed,
        bootstrapAvailable: !who.claimed,
        pendingInvite: null,
        error: null,
        offline: false,
        revoked: false,
        hubCapabilities: [],
        detail: null,
      });
      return;
    }
    // الهوية لسه ما اتسجلتش (503 وقت الإقلاع) = «بيفتح». أي كود تاني = عيب
    // حقيقي بكوده المسمّى، والفحص بيعيد لوحده في الحالتين.
    const refusal = who.refusal || null;
    const pending = !refusal || OFFICE_TRANSIENT_CODES.includes(String(refusal.error || ''));
    if (!pending) writeCachedProfile(null);
    setState({
      ...EMPTY_STATE,
      status: pending ? 'starting' : 'error',
      hubAvailable: true,
      offline: false,
      detail: refusal ? `OFFICE_WHOAMI:${String(refusal.error || '')}` : 'OFFICE_WHOAMI_UNAVAILABLE',
      error: pending
        ? 'هوية جهاز المكتب لسه بتتسجل. البرنامج بيعيد لوحده.'
        : officeRefusalMessage(String(refusal?.error || ''), refusal?.message),
    });
  }, []);

  const refresh = useCallback(async () => {
    // مسار الاختبار: الدور متثبت من البناء، ومفيش whoami يعمل عليه Refresh.
    if (roleEntry) return;
    // وضع العرض: مفيش مكتب ومفيش ربط، الحالة التجريبية بتفضل زي ما هي.
    if (isDemoMode()) return;
    // جهاز المكتب: مسار واحد مختلف — هو السلطة، فمفيش بوابة أجهزة ولا
    // «مكتب غير متاح» عليه. باقي الأجهزة زي ما هي تحت بالحرف.
    if (isOfficeHostEdition()) {
      await refreshOffice();
      return;
    }
    const cachedBefore = readCachedProfile();
    // سقف زمني للفحص كله: الفحص بيرجع بعد 5 ثواني مهما حصل (و20 ثانية في
    // نسخة المكتب لو السقف الأول ما جابش نتيجة). من غير السقف ده الجهاز بيقعد
    // على «جارٍ التحقق» لحد ~50 ثانية، لأن كل نداء GET بيعيد المحاولة 3 مرات
    // × 8 ثواني + استراحة، والفحص بينادي مرتين ورا بعض.
    const probeOnce = (async () => {
      const health = await hubHealth();
      const who = await hubWhoami();
      return { health, who };
    })().catch(() => null);
    const raceWithCap = (capMs: number) =>
      Promise.race([
        probeOnce,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), capMs)),
      ]);
    let capped = await raceWithCap(5000);
    // سقف الـ5 ثواني أقصر من مهلة الطلب نفسه (8 ثواني لكل نداء)، فمكتب شغّال
    // بس مشغول (أول فتح للمخزن + تنزيل الموديل) كان بيوصل للسقف ويطلع
    // «المكتب غير متاح» وهو شغّال — والبوابة كانت هي اللي بتقوله. نسخة المكتب
    // بتاخد فرصة تانية بسقف أطول قبل ما نحكم إن المكتب مش موجود؛ باقي الأجهزة
    // زي ما هي (الكاش بيغطيها).
    if (!capped && isOfficeHostEdition()) {
      capped = await raceWithCap(20000);
    }
    const health = capped?.health || { available: false, apiVersion: 0, capabilities: [], claimed: false, mode: 'off', status: 0 };
    const who = capped?.who || { available: false, claimed: false, profile: null, capabilities: [] } as any;

    // Hub unreachable but this device was paired before: stay in the app.
    if (!isOfficeHostEdition() && !health.available && !who.available && cachedBefore && !cachedBefore.disabled) {
      setState({
        status: 'ready',
        profile: cachedBefore,
        authUser: {
          uid: cachedBefore.uid,
          email: cachedBefore.email || null,
          displayName: cachedBefore.displayName || null,
          photoURL: null,
        },
        hubAvailable: false,
        hubClaimed: true,
        bootstrapAvailable: false,
        pendingInvite: null,
        error: null,
        offline: true,
        revoked: false,
        hubCapabilities: [],
        detail: null,
      });
      return;
    }

    if (!who.available) {
      const cached = readCachedProfile();
      if (!isOfficeHostEdition() && cached && !cached.disabled) {
        setState({
          status: 'ready',
          profile: cached,
          authUser: { uid: cached.uid, email: cached.email || null, displayName: cached.displayName || null, photoURL: null },
          hubAvailable: false,
          hubClaimed: true,
          bootstrapAvailable: false,
          pendingInvite: null,
          error: null,
          offline: true,
          revoked: false,
          hubCapabilities: [],
          detail: null,
        });
        return;
      }
      if (isNativeShell() || isExplicitDeviceRuntime()) {
        // غير مربوط: شاشة الربط، مش «مكتب محلي» بصلاحية مدير عام.
        setState({
          ...EMPTY_STATE,
          status: 'signed_out',
          profile: null,
          localOnly: false,
          hubAvailable: false,
          offline: true,
          error: 'الجهاز لسه مش مربوط بالمكتب. امسح رمز الربط من جهاز المكتب واربطه.',
        });
        return;
      }
      setState({
        ...EMPTY_STATE,
        status: 'signed_out',
        error: 'تعذر الوصول إلى جهاز المكتب. تحقق من تشغيل المكتب ومن اتصال Tailscale.',
      });
      return;
    }

    // المكتب يرد لكنه لا يعرف مسارات الربط (أو لا يعرف /api/health أصلاً):
    // نسخة قديمة على الجهاز، والرسالة الصحيحة هي «حدّث المكتب» لا «اربط الجهاز».
    const hubReachable = who.available || health.available;
    const hubSupportsBinding =
      health.capabilities.includes('bind-local-owner') || health.capabilities.includes('pair-device');
    const hubTooOld = hubReachable && !hubSupportsBinding;
    if (hubTooOld && !(who.profile && !who.profile.disabled)) {
      if (isNativeShell() || isExplicitDeviceRuntime()) {
        // غير مربوط: شاشة الربط، مش «مكتب محلي» بصلاحية مدير عام.
        setState({
          ...EMPTY_STATE,
          status: 'signed_out',
          profile: null,
          localOnly: false,
          hubAvailable: false,
          offline: true,
          error: 'الجهاز لسه مش مربوط بالمكتب. امسح رمز الربط من جهاز المكتب واربطه.',
        });
        return;
      }
      setState({
        ...EMPTY_STATE,
        status: 'hub_outdated',
        hubAvailable: true,
        hubClaimed: health.claimed,
        hubCapabilities: health.capabilities,
        error: 'نسخة جهاز المكتب أقدم من نسخة الواجهة. شغّل نسخة المكتب الجديدة ثم أعد تحميل الصفحة.',
        detail: `apiVersion=${health.apiVersion}`,
      });
      return;
    }

    if (who.profile && who.profile.disabled) {
      // الحساب نفسه موقوف: الشاشة تقول كده، والجهاز ما يفضلش عالق على «غير مربوط».
      writeCachedProfile(null);
      setState({
        ...EMPTY_STATE,
        status: 'disabled',
        profile: who.profile,
        hubAvailable: true,
        hubClaimed: who.claimed,
        error: 'تم إيقاف هذا الحساب من المكتب. راجع المكتب الرئيسي.',
        offline: false,
      });
      return;
    }

    if (who.revoked) {
      // الحساب اتشال من المكتب؟ بنوقف المزامنة ونقول الحقيقة — والمسح قرار اللي
      // ماسك الجهاز، مش نتيجة 401. قبل كده كان بيتمسح كل حاجة تلقائيًا، فضاع
      // شغل اتسجل على التليفون (جلسات ومذكرات) لمجرد إن المكتب حذف الحساب.
      if (who.deleted) {
        try {
          localStorage.setItem('legalai_account_deleted', '1');
          // علامة للواجهة إن فيه بيانات محلية ممكن تتمسح بطلب صريح من صاحب الجهاز.
          localStorage.setItem('legalai_wipe_offered', '1');
        } catch { /* التخزين مش متاح */ }
      }
      writeCachedProfile(null);
      setState({
        ...EMPTY_STATE,
        status: 'revoked',
        hubAvailable: true,
        hubClaimed: who.claimed,
        error: who.deleted
          ? 'الحساب ده اتشال من المكتب، فالمزامنة وقفت. بياناتك اللي على الجهاز ده لسه موجودة زي ما هي — امسحها من الإعدادات لو مش محتاجها، أو اربط الجهاز بحساب تاني.'
          : 'أُلغي ربط هذا الجهاز من شاشة المستخدمين على جهاز المكتب. امسح رمز ربط جديد للدخول.',
      });
      return;
    }

    if (who.profile && !who.profile.disabled) {
      writeCachedProfile(who.profile);
      setState({
        status: 'ready',
        profile: who.profile,
        officeIdentity: who.officeIdentity || null,
        authUser: {
          uid: who.profile.uid,
          email: who.profile.email || null,
          displayName: who.profile.displayName || null,
          photoURL: null,
        },
        hubAvailable: true,
        hubClaimed: who.claimed,
        bootstrapAvailable: !who.claimed,
        pendingInvite: null,
        error: null,
        offline: false,
        revoked: false,
        hubCapabilities: [],
        detail: null,
      });
      return;
    }

    if (isNativeShell() || isExplicitDeviceRuntime()) {
      // المكتب متاح والجهاز مش مربوط: شاشة الربط، مش مكتب محلي بصلاحية مدير عام.
      setState({
        ...EMPTY_STATE,
        status: 'signed_out',
        profile: null,
        localOnly: false,
        hubAvailable: true,
        hubClaimed: who.claimed,
        offline: false,
        error: 'الجهاز مش مربوط بالمكتب. امسح رمز الربط من شاشة المستخدمين على جهاز المكتب واربطه.',
      });
      return;
    }

    setState({
      status: 'provisioning',
      profile: null,
      authUser: null,
      hubAvailable: true,
      hubClaimed: who.claimed,
      bootstrapAvailable: !who.claimed,
      pendingInvite: null,
      error: who.claimed ? 'هذا الجهاز غير مربوط بأي حساب بعد. اربطه من شاشة المستخدمين على جهاز المكتب.' : null,
      offline: false,
      revoked: false,
      hubCapabilities: [],
      detail: null,
    });
  }, [refreshOffice]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // جهاز المكتب ما بيستناش المستخدم يدوس «إعادة المحاولة» عشان يفتح: طول ما
  // الحالة «بيفتح» أو «فيه مشكلة» بنعيد الفحص لوحدنا بفواصل بتطول تدريجياً
  // (1.5s → 15s). الإقلاع على جهاز بطيء مش عطل، والمستخدم مش مسؤول عنه.
  const [officeRetryTick, setOfficeRetryTick] = useState(0);
  const officeAttempts = useRef(0);
  // عدّاد المحاولات معروض على الشاشة كحالة مش مرجع: المستخدم لازم يشوف إن
  // البرنامج بيعيد، مش يقعد يتفرج على شاشة ساكنة ويحسبها واقفة.
  const [officeAttemptCount, setOfficeAttemptCount] = useState(0);
  // «جهاز المكتب» هنا بنفس تعريف البوابة: نسخة المكتب صريحة، أو سطح مكتب
  // عادي مش متعرّف كجهاز ومفيش عليه عنوان مكتب متخزّن. الاتنين مفروض ما
  // يقفوش على بوابة أجهزة، فالاتنين بيعيدوا الفحص لوحدهم.
  const onOfficeMachine = () =>
    isOfficeHostEdition() || (!isExplicitDeviceRuntime() && !isNativeShell() && !getHubBaseUrl());
  useEffect(() => {
    if (!onOfficeMachine()) return;
    if (state.status !== 'starting' && state.status !== 'error') {
      officeAttempts.current = 0;
      return;
    }
    const delays = [1500, 3000, 6000, 10000, 15000];
    const delay = delays[Math.min(officeAttempts.current, delays.length - 1)];
    const timer = setTimeout(() => {
      officeAttempts.current += 1;
      setOfficeAttemptCount(officeAttempts.current);
      setOfficeRetryTick((tick) => tick + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [state.status, officeRetryTick]);

  useEffect(() => {
    if (officeRetryTick === 0) return;
    void refresh();
  }, [officeRetryTick, refresh]);

  // تغيير الصلاحيات أو الدور من المكتب يبان على الجهاز من غير إغلاق التطبيق:
  // إعادة قراءة الهوية كل 25 ثانية في كل الحالات (متصلاً أو لا).
  useEffect(() => {
    const timer = setInterval(() => {
      void refresh();
    }, 25000);
    return () => clearInterval(timer);
  }, [refresh]);

  // While the hub is unreachable, retry quietly so the app reconnects (and syncs)
  // by itself as soon as the office PC or Tailscale is back.
  useEffect(() => {
    if (!state.offline) return;
    const timer = setInterval(() => {
      void refresh();
    }, 20000);
    return () => clearInterval(timer);
  }, [state.offline, refresh]);

  const claimGeneralManager = useCallback(async () => {
    setBusy(true);
    try {
      const result = await hubClaimOwner({ displayName: 'المدير العام' });
      if (!result.ok) throw new Error(result.message || 'تعذر تعيين المدير العام على جهاز المكتب.');
      await refresh();
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const bindLocalOwner = useCallback(async () => {
    setBusy(true);
    try {
      const result = await hubBindLocalOwner();
      if (!result.ok) throw new Error(result.message || 'تعذر ربط جهاز المكتب بالمدير العام.');
      await refresh();
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const signOutNow = useCallback(async () => {
    writeCachedProfile(null);
    setState({ ...EMPTY_STATE, status: 'provisioning' });
    await refresh();
  }, [refresh]);

  const signIn = useCallback(async () => {
    await refresh();
  }, [refresh]);

  const claimInvite = useCallback(async () => {
    await refresh();
  }, [refresh]);

  return { state, busy, signIn, signOutNow, claimInvite, claimGeneralManager, bindLocalOwner, refresh, officeAttempts: officeAttemptCount };
}
