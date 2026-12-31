import type { CapacitorConfig } from '@capacitor/cli';

/**
 * غلاف أندرويد لنسخة المكتب: نفس الحزمة اللي المكتب بيخدمها (webDir: dist).
 * الموبايل مابيشغّلش سيرفر مكتب: كل نداء /api بيروح لجهاز المكتب على الشبكة
 * الخاصة، والجهاز بياخد دوره وصلاحياته من المكتب عند الربط.
 */
const config: CapacitorConfig = {
  appId: 'com.legalai.lawyerpro.main',
  appName: 'Legal AI Pro',
  // نسخة الأندرويد بتتبني في dist-android (من غير الذكاء القضائي) — البوابة
  // scripts/verify-android-bundle.mjs هي اللي بتثبت إنه مش جواها.
  //
  // ممنوع نسخ `dist` (حزمة الكمبيوتر) جوه الـAPK: كانت دي طريقة تسريب الذكاء
  // القضائي والنسخ الاحتياطي للتليفون في مسار APK الاختبار. القيمة بقت إلزامية
  // ومقصورة على dist-android، وأي أمر cap من غيرها بيفشل بصوت عالي.
  webDir: (() => {
    const dir = String(process.env.LEGALAI_WEB_DIR || '').trim();
    if (dir !== 'dist-android') {
      throw new Error(`webDir لازم يكون dist-android، وجاي «${dir || 'فاضي'}» — حزمة الكمبيوتر (dist) ممنوع تدخل الـAPK. استخدم scripts/build-android.mjs.`);
    }
    return dir;
  })(),
  android: {
    allowMixedContent: true,
    backgroundColor: '#030712',
    // لوج الكونسول بيوصل logcat في نسخة release كمان — من غيره أي تشخيص
    // على جهاز حقيقي بيبقى تخمين.
    loggingBehavior: 'debug',
  },
  plugins: {
    CapacitorHttp: { enabled: true },
  },
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
};

export default config;
