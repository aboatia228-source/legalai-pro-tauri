import { initSecureStore } from './lib/secureStore';
import { loadDurableDeviceId } from './lib/deviceIdentity';
import { isDemoMode, seedDemoData } from './demo/demoMode';
import { installHubFetchRewrite, isNativeShell, isOfficeHostEdition, loadOfficeUiSecret } from './lib/hubEndpoint';
import { bootLog, persistBootTrace, bootTraceText } from './lib/bootLog';
import { installBackBridge } from './lib/backNav';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import './index.css';

installHubFetchRewrite();

// ---------- سجل الأعطال من ناحية الواجهة ----------
// أي خطأ غير ملتقط في الواجهة، أو وعد مرفوض، بيتبعت للهب اللي بيكتبه في
// crash.log مع الشاشة وآخر زرار اتضغط. من غير كده الوقوع كان بيختفي مع
// النافذة، ومحمد كان بيقفل البرنامج ويفتحه من غير أي أثر نقراه.
function reportClientError(source: string, message: string, stack?: string) {
  // تتبع الإقلاع بيروح مع كل تقرير عطل: من غيره بنعرف إن فيه عطل بس مش بنعرف
  // هو حصل في أنهي مرحلة.
  try {
    stack = `${String(stack || '')}\n--- boot trace ---\n${bootTraceText()}`.trim();
  } catch { /* التتبع مش شرط */ }
  try {
    const screen = String(
      (window as any).__legalaiScreen || window.location.hash || document.title || ''
    ).slice(0, 120);
    const action = String((window as any).__legalaiLastAction || '').slice(0, 160);
    void fetch('/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, screen, action, message: String(message || ''), stack: String(stack || '') }),
    }).catch(() => {});
  } catch {
    /* الإبلاغ نفسه ما يعطّلش الشاشة */
  }
}

try {
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target as HTMLElement | null;
      const labelled = target?.closest('button, a, [role="button"]');
      const label = (labelled?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (label) (window as any).__legalaiLastAction = label;
    },
    true
  );
} catch {
  /* ignore */
}

window.addEventListener('error', (event) => {
  reportClientError('window-error', String(event.message || 'error'), (event.error as any)?.stack);
});
window.addEventListener('unhandledrejection', (event) => {
  const reason: any = (event as PromiseRejectionEvent).reason;
  reportClientError('unhandledrejection', String(reason?.message || reason || 'rejection'), reason?.stack);
});

// زرار الرجوع في أندرويد بيسأل الدالة دي قبل ما يعمل أي حاجة (شوف lib/backNav).
// بتركيبها هنا الشل يلاقيها من أول لحظة، حتى قبل أول رسم.
installBackBridge();

// وضع العرض: بيانات تجريبية من غير ربط (لقطات الموقع والنسخة التجريبية بس).
if (isDemoMode()) seedDemoData();

// على التليفون بس: علامة تخلي الشريط العلوي والسفلي بلون التطبيق (شوف index.css).
if (isNativeShell()) document.documentElement.classList.add('native-shell');

// التوكن ومعرّف الجهاز بيتحملوا من التخزين المشفّر قبل أول رسم، عشان أي قراءة
// متزامنة بعد كده تلاقيهم في الذاكرة — ومفيش نسخة منهم في localStorage.
bootLog('renderer-start');
// معرّف جهاز المكتب الدائم بيتقرا من المكتب بعد سر الواجهة (السر هو اللي
// بيخلي الطلب طلب مكتب).
//
// على جهاز المكتب القراءة دي قبل أول رسم: مسح الكاش أو تصفير بيانات
// الـwebview ما بيغيّرش المعرّف لأنه مش مخزّن في الـwebview من الأصل، والهب
// هنا محلي فبيرد في لمح البصر.
//
// على أي جهاز تاني (مش نسخة المكتب) القراءة بتمشي في الخلفية، وأول رسم ما
// بيستنهاش. العيب اللي كان: جهاز كمبيوتر مش تابع للمكتب وعنوان المكتب عنده
// مش قابل للوصول كان بيقف على شاشة فاضية ~34 ثانية (8 محاولات × 4 ثواني قبل
// المهلة) قبل ما بوابة الربط ترسم — فماكانش بيبان لا خانات الربط ولا سبب.
// أول رسم مبقاش مستني التخزين المشفّر ولا معرّف الجهاز.
//
// العيب اللي كان: createRoot().render() كان جوه finally بتاع Promise.all، يعني
// الشاشة ما كانتش بترسم ولا سطر قبل ما التخزين المشفّر ومعرّف الجهاز يخلصوا.
// لو أي واحد فيهم بطيء على التليفون، المستخدم بيقعد على شاشة فاضية ومفيش أي
// مؤقّت شغال، لأن مفيش React لسه. الشل بيرسم الأول، والتحميل بيمشي وراه،
// والشاشة بتقول إنها بتفتح التخزين المشفّر بدل ما تبان واقفة.
bootLog('render-start');
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
bootLog('render-called');

const durableDeviceId = loadOfficeUiSecret().then(() => loadDurableDeviceId());
void initSecureStore()
  .catch((err) => {
    // فشل تحميل التوكن ما يمنعش الرسم: الشاشة بتفتح وبتقول للمستخدم إن المزامنة واقفة.
    bootLog('secret+store-failed: ' + String((err as Error)?.message || err));
  })
  .finally(() => bootLog('secret+store-ready'));
void durableDeviceId
  .then(() => bootLog('device-id-ready'))
  .catch((err) => bootLog('device-id-failed: ' + String((err as Error)?.message || err)));

// بنحفظ التتبع بعد أول رسم وبعد 20 ثانية: الأول بيغطي الإقلاع، والتاني بيغطي
// أول مزامنة. اللي بيقفل التطبيق بسرعة يلاقي الأول على الأقل.
setTimeout(() => persistBootTrace(), 1500);
setTimeout(() => persistBootTrace(), 20000);
