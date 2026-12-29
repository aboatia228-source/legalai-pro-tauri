/**
 * حماية الطلبات: أي خطأ في أي مسار بيرجع رد 500 بدل ما يعلّق الطلب، وأي طلب
 * بياخد وقت طويل بيتسجل بالمسار والمدة في crash.log.
 *
 * العيب اللي الملف ده بيقفله: Express 4 ما بيمرّرش رفض الوعود للمعالج المركزي.
 * أي معالج async بيرمي (والـ21 مسار async في server.ts أغلبها كده) بيبقى وعد
 * مرفوض، crashLog بيمسكه ويسجّله وبيكمّل زي ما هو مصمم، والطلب نفسه بيفضل
 * معلّق للأبد: مفيش رد بيرجع، والجهاز اللي مستني (التليفون في نص مزامنة)
 * بيعتبر الاتصال اتقطع وبيعيد المحاولة، فبتتراكم طلبات معلّقة على الهب. ده
 * بالظبط شكل «الاتصال بيقطع» اللي محمد بيشوفه.
 *
 * الحل هنا من مكان واحد: كل معالج بيتسجّل على التطبيق بعد installRequestSafety
 * بيتلفّ تلقائيًا، فأي رفض أو استثناء بيوصل لمعالج الأخطاء المركزي، والطلب
 * بياخد ردّه. مفيش مسار محتاج تعديل، ومفيش مسار جديد ينسى الحماية.
 */
import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import crashLog from '../../node-services/crashLog.cjs';

/** الطلب اللي بيعدّي المدة دي بيتسجل (مش بيتقتل: التوليد والنسخ ممكن يطولوا). */
export const SLOW_REQUEST_MS = 60_000;

type AnyHandler = (req: Request, res: Response, next: NextFunction) => unknown;

const stats = {
  errors: 0,
  slow: 0,
  since: new Date().toISOString(),
};

/** أرقام الحماية من آخر إقلاع، بتظهر في /api/health لواجهة المكتب. */
export function requestSafetyStats() {
  return { ...stats, slowThresholdMs: SLOW_REQUEST_MS };
}

/**
 * يلفّ معالج (متزامن أو async) ويمرّر أي خطأ لـ next() بدل ما يضيع في وعده.
 */
export function safe(handler: AnyHandler): RequestHandler {
  return function guarded(this: unknown, req: Request, res: Response, next: NextFunction) {
    try {
      const out = (handler as AnyHandler).call(this, req, res, next);
      if (out && typeof (out as Promise<unknown>).then === 'function') {
        (out as Promise<unknown>).then(undefined, (err: unknown) => next(err));
      }
    } catch (err) {
      next(err);
    }
  };
}

/**
 * بيتنادى بعد `const app = express()` وقبل تسجيل أي مسار: بيسجّل مدة كل طلب،
 * وبيخلّي كل معالج بيتسجّل بعده محمي تلقائيًا.
 */
export function installRequestSafety(app: Express, options: { dataDir: string; slowMs?: number }) {
  const dataDir = String(options.dataDir || process.cwd());
  const slowMs = Number(options.slowMs || SLOW_REQUEST_MS);

  app.use((req, res, next) => {
    const started = Date.now();
    let reported = false;
    const report = () => {
      if (reported) return;
      reported = true;
      const ms = Date.now() - started;
      if (ms < slowMs) return;
      stats.slow += 1;
      crashLog.appendCrash(
        dataDir,
        'hub',
        `slow request ${req.method} ${req.originalUrl || req.url} ${ms}ms status=${res.statusCode}`
      );
    };
    res.on('finish', report);
    res.on('close', report);
    next();
  });

  const methods = ['get', 'post', 'put', 'patch', 'delete', 'all', 'use'] as const;
  for (const method of methods) {
    const original = (app as any)[method].bind(app);
    (app as any)[method] = (...args: any[]) => {
      const wrapped = args.map((arg) => {
        if (typeof arg !== 'function') return arg;
        // معالج الأخطاء (4 وسائط) بياخد err مكان next، فما يتلفّش.
        if ((arg as AnyHandler).length >= 4) return arg;
        return safe(arg as AnyHandler);
      });
      return original(...wrapped);
    };
  }

  return app;
}

/**
 * بيتنادى بعد آخر مسار: معالج الأخطاء المركزي. بيسجّل الطلب الفاشل في
 * crash.log (المسار والطريقة والخطأ) وبيرد على الجهاز، فما يفضلش طلب معلّق.
 */
export function installErrorHandler(app: Express, options: { dataDir: string }) {
  const dataDir = String(options.dataDir || process.cwd());

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    stats.errors += 1;
    crashLog.appendCrash(
      dataDir,
      'hub',
      `request failed ${req.method} ${req.originalUrl || req.url}: ${crashLog.describeError(err)}`
    );
    if (res.headersSent) {
      // الرد ابتدى خلاص: بنقفل الاتصال عشان الجهاز ما يفضلش مستني جسم ناقص.
      try {
        (res as any).destroy?.();
      } catch {
        /* الاتصال مقفول بالفعل */
      }
      return;
    }
    const status = Number(err?.status || err?.statusCode || 0) || 500;
    res.status(status).json({
      success: false,
      error: status >= 500 ? 'INTERNAL_ERROR' : String(err?.code || 'REQUEST_FAILED'),
      message:
        status >= 500
          ? 'خطأ داخلي في خدمة المكتب. التفاصيل في crash.log وشاشة حالة المكتب.'
          : String(err?.message || ''),
    });
    // next مش بيتنادى: الرد خلص هنا.
    void next;
  });

  return app;
}
