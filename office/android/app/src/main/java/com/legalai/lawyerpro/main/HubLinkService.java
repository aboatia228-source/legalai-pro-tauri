package com.legalai.lawyerpro.main;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * خدمة أمامية من نوع dataSync: بتخلي عملية التطبيق قايمة والشاشة مقفولة، فالوصل
 * بين التليفون وجهاز المكتب ما يقطعش لما الأندرويد يقتل التطبيق في الخلفية.
 *
 * الخدمة ما بتبعتش ولا بتسحب حاجة بنفسها — الواجهة هي اللي بتتكلم مع المكتب.
 * شغلها الوحيد إنها تدّي العملية عمر أطول، وإلا الأندرويد بيقفل الـWebView
 * بعد شوية في الخلفية والوصل يقطع من غير ما يكون فيه عطل حقيقي.
 */
public final class HubLinkService extends Service {

    static final String CHANNEL = "hub_link_v1";
    static final int NOTIFICATION_ID = 4711;
    static final String ACTION_START = "com.legalai.lawyerpro.main.HUB_LINK_START";
    static final String ACTION_STOP = "com.legalai.lawyerpro.main.HUB_LINK_STOP";

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "الاتصال بالمكتب", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("بيخلي التليفون يفضل متصل بجهاز المكتب والشاشة مقفولة");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        manager.createNotificationChannel(channel);
    }

    /**
     * تشغيل آمن للخدمة.
     *
     * startService مش startForegroundService بقصد: النظام بيدّي
     * startForegroundService خمس ثواني بس عشان الخدمة تنادي startForeground،
     * ولو الخيط الرئيسي كان مشغول (إنشاء الـWebView أو تحميل الحزمة) بيرمي
     * ForegroundServiceDidNotStartInTimeException ويقتل التطبيق كله. الخدمة
     * نفسها بتنادي startForeground أول حاجة في onStartCommand، فبتبقى أمامية
     * على طول، من غير مهلة الخمس ثواني اللي كانت بتقتل التطبيق.
     */
    static void start(Context c) {
        try {
            c.startService(new Intent(c, HubLinkService.class).setAction(ACTION_START));
        } catch (Exception ignored) {
            /* الخدمة رفاهية: لو النظام رفضها، التطبيق بيفضل شغال عادي */
        }
    }

    static void stop(Context c) {
        try {
            c.stopService(new Intent(c, HubLinkService.class));
        } catch (Exception ignored) { }
    }

    private Notification notification() {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pending = PendingIntent.getActivity(this, 0, open, flags);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("متصل بجهاز المكتب")
            .setContentText("التعديلات بتوصل من وإلى المكتب طول ما الاتصال شغال")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setShowWhen(false)
            .setContentIntent(pending)
            .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        channel(this);
        Notification note = notification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIFICATION_ID, note);
        }
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
