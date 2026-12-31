package com.legalai.lawyerpro.main;

import android.os.Bundle;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.webkit.ValueCallback;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /**
     * زرار الرجوع (زرار النظام أو جستشر الرجوع) بيسأل الواجهة الأول قبل أي حاجة.
     *
     * الواجهة بترجع:
     *   handled   — عملت حاجة: قفلت طبقة مفتوحة، أو رجعت للرئيسية، أو عرضت تنبيه الخروج
     *   exit      — مفيش حاجة ترجع ليها: التطبيق يتنزّل
     * وأي رد تاني (أو مفيش رد) = تنزيل آمن، عشان الضغطة ما تضيعش أبدًا.
     *
     * الدالة دي بتركّب في الواجهة من src/lib/backNav.ts.
     */
    private static final String BACK_PROBE =
        "(function(){try{var f=window.__legalaiBack;"
            + "if(typeof f!=='function'){return 'unhandled';}"
            + "var r=f();"
            + "return (r==='exit')?'exit':(r==='handled'?'handled':'unhandled');"
            + "}catch(e){return 'unhandled';}})()";

    /** لو الواجهة ما ردّتش في الوقت ده (WebView مشغول)، بننزّل التطبيق بدل ما الضغطة تضيع. */
    private static final long BACK_ANSWER_TIMEOUT_MS = 1200L;

    private final Handler backHandler = new Handler(Looper.getMainLooper());
    private boolean backAnswerPending = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // شريط الحالة والتنقل بيتلوّنوا من الواجهة (شوف AppBarsPlugin).
        registerPlugin(AppBarsPlugin.class);
        registerPlugin(GovBrowserPlugin.class);
        registerPlugin(BarcodeScannerPlugin.class);
        registerPlugin(SecureStorePlugin.class);
        registerPlugin(OfficeNoticesPlugin.class);
        super.onCreate(savedInstanceState);

        // وصل المكتب في الخلفية بيبدأ بعد أول إطار، مش جوه onCreate: إنشاء
        // الـWebView وتحميل الحزمة بيقفلوا الخيط الرئيسي ثواني، والنظام بيدّي
        // startForegroundService خمس ثواني بس عشان الخدمة تنادي startForeground.
        // لو اتأخرت، النظام بيرمي ForegroundServiceDidNotStartInTimeException
        // ويقتل العملية — التطبيق بيموت قبل ما يرسم، من غير أي رسالة للمستخدم.
        scheduleHubLinkStart();

        // الكولباك بيتضاف بعد super.onCreate، فبيبقى هو الأول في الترتيب لو الكاباسيتور
        // سجّل واحد بنفسه — يعني الضغطة توصلنا إحنا الأول.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                askWebAboutBack();
            }
        });
    }

    @Override
    public void onDestroy() {
        // التطبيق بيتقفل: الخدمة الأمامية ما تفضلش شغالة من غير صاحبها.
        HubLinkService.stop(this);
        super.onDestroy();
    }

    @Override protected void onNewIntent(Intent intent) {
        setIntent(intent);
        super.onNewIntent(intent);
    }

    private void askWebAboutBack() {
        final WebView web = getBridge() != null ? getBridge().getWebView() : null;
        if (web == null) {
            leaveApp();
            return;
        }
        // ضغطة جاية قبل ما الواجهة ترد على اللي قبلها: بنسيب الأولى تكمّل.
        if (backAnswerPending) return;
        backAnswerPending = true;
        backHandler.postDelayed(new Runnable() {
            @Override public void run() {
                if (!backAnswerPending) return;
                backAnswerPending = false;
                leaveApp();
            }
        }, BACK_ANSWER_TIMEOUT_MS);
        try {
            web.evaluateJavascript(BACK_PROBE, new ValueCallback<String>() {
                @Override public void onReceiveValue(String value) {
                    if (!backAnswerPending) return;
                    backAnswerPending = false;
                    if (value != null && value.contains("exit")) leaveApp();
                }
            });
        } catch (Exception e) {
            // الواجهة مش متاحة: بننزّل التطبيق بدل ما الرجوع يبقى ميت.
            backAnswerPending = false;
            leaveApp();
        }
    }

    private boolean hubLinkScheduled = false;

    /**
     * تشغيل خدمة الوصل بعد ما الواجهة تخلص تقلع.
     *
     * الطلب جوه onCreate كان بيدخل في مهلة الخمس ثواني وإحنا لسه بنعمل الـWebView،
     * فالنظام كان بيعتبر الخدمة ما ردّتش ويقتل العملية. الجدولة بعد أول إطار
     * بتخلي المهلة تبدأ في وقت إحنا فيه جاهزين، والجدولة مرة واحدة بس.
     */
    private void scheduleHubLinkStart() {
        if (hubLinkScheduled) return;
        hubLinkScheduled = true;
        try {
            getWindow().getDecorView().postDelayed(new Runnable() {
                @Override
                public void run() {
                    try {
                        HubLinkService.channel(MainActivity.this);
                        HubLinkService.start(MainActivity.this);
                        HubLinkWorker.schedule(MainActivity.this);
                    } catch (Exception ignored) {
                        /* الخدمة رفاهية: لو النظام رفضها التطبيق بيفضل شغال */
                    }
                }
            }, 2500L);
        } catch (Exception ignored) {
            /* مفيش نافذة بعد: الخدمة تبدأ في فرصة تانية */
        }
    }

    /**
     * تنزيل التطبيق (minimize) مش قتل العملية: يرجع زي ما هو على نفس الشاشة
     * أول ما المستخدم يفتحه تاني، والبيانات اللي في الذاكرة ما بتضيعش.
     */
    private void leaveApp() {
        moveTaskToBack(true);
    }
}
