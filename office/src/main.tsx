import { initSecureStore } from './lib/secureStore';
import { isDemoMode, seedDemoData } from './demo/demoMode';
import { installHubFetchRewrite, isNativeShell, loadOfficeUiSecret } from './lib/hubEndpoint';
import { bootLog } from './lib/bootLog';
import { installBackBridge } from './lib/backNav';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import './index.css';

installHubFetchRewrite();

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
void Promise.all([initSecureStore(), loadOfficeUiSecret()]).catch((err) => {
  // فشل تحميل التوكن ما يمنعش الرسم: الشاشة بتفتح وبتقول للمستخدم إن المزامنة واقفة.
  bootLog('secret+store-failed: ' + String((err as Error)?.message || err));
}).finally(() => {
  bootLog('secret+store-ready');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>,
  );
  bootLog('render');

});
