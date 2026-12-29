package com.legalai.lawyerpro.main;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONObject;

import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * شبكة أمان للوصل: لو الأندرويد قفل التطبيق في الخلفية، الشغل الدوري ده بيفحص
 * إن المكتب لسه بيرد، وبيشغّل خدمة الوصل تاني لو التطبيق نفسه لسه عايش في
 * الذاكرة (يعني النظام شال الخدمة بس). لو التطبيق اتقفل خالص، ما بنشغّلش
 * خدمة في الخلفية من غير صاحيها — بنكتفي بإن المكتب يرد، والتنبيهات بتوصل
 * من OfficeNoticeWorker اللي شغال أصلًا.
 */
public final class HubLinkWorker extends Worker {

    static final String NAME = "hub_link_catchup";
    private static final int CONNECT_TIMEOUT_MS = 5000;
    private static final int READ_TIMEOUT_MS = 5000;

    public HubLinkWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void schedule(Context c) {
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build();
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(HubLinkWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .setInitialDelay(15, TimeUnit.MINUTES)
            .build();
        try {
            WorkManager.getInstance(c).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, request);
        } catch (Exception ignored) {
            /* لو WorkManager مش متاح، الخدمة نفسها لسه شغالة — ما بنفشّلش التطبيق */
        }
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        JSONObject config = OfficeNoticeFeed.config(c);
        if (config == null) return Result.success();
        if (!hubAnswers(c, config)) return Result.success();
        if (appProcessAlive(c)) HubLinkService.start(c);
        return Result.success();
    }

    /** فحص صحة المكتب بهوية الجهاز نفسها — نفس المسار اللي التطبيق بيستخدمه. */
    private boolean hubAnswers(Context c, JSONObject config) {
        HttpURLConnection link = null;
        try {
            link = (HttpURLConnection) new URL(config.getString("hub") + "/api/health").openConnection();
            link.setConnectTimeout(CONNECT_TIMEOUT_MS);
            link.setReadTimeout(READ_TIMEOUT_MS);
            link.setRequestMethod("GET");
            link.setRequestProperty("Authorization", "Bearer " + config.getString("token"));
            link.setRequestProperty("x-legalai-device-id", config.getString("deviceId"));
            return link.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (link != null) link.disconnect();
        }
    }

    /** التطبيق نفسه لسه في الذاكرة؟ (النظام ممكن يكون شال الخدمة بس.) */
    private boolean appProcessAlive(Context c) {
        try {
            ActivityManager manager = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
            if (manager == null) return false;
            List<ActivityManager.RunningAppProcessInfo> processes = manager.getRunningAppProcesses();
            if (processes == null) return false;
            String own = c.getPackageName();
            for (ActivityManager.RunningAppProcessInfo info : processes) {
                if (info != null && own.equals(info.processName)) return true;
            }
        } catch (Exception ignored) { }
        return false;
    }
}
