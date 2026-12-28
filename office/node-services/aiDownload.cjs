'use strict';
/**
 * تنزيل الموديل بإمكانية الرجوع من مكانه.
 *
 * بيتكتب في ملف `<target>.part` وبيتبعت `Range` من آخر بايت وصل، فلو
 * الاتصال قطع (أو أول تشغيل ما لقاش إنترنت) المحاولة اللي بعدها بتكمل من
 * نفس المكان — مش من الأول. والملف ما بيتسمّاش `<target>` غير لما الحجم
 * يبقى كامل، فالملف الناقص مايتقراش أبدًا كأنه الموديل.
 *
 * مفيش أي اعتماد على Electron هنا، عشان الاختبار يشغّله لوحده على سيرفر محلي.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

/**
 * تصريف البايتات على القرص قبل أي خطوة مصيرية (الاسم النهائي، ملف البصمة).
 * فشل التصريف ما بيمنعش الشغل — بيسجّل وبنكمّل — لكنه بيمنع الملف الناقص
 * اللي بيتقرا كأنه كامل.
 */
function flushFile(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r+');
    fs.fsyncSync(fd);
    return true;
  } catch {
    return false;
  } finally {
    try { if (fd !== null) fs.closeSync(fd); } catch {}
  }
}

/** تصريف مجلد بعد الـrename (ويندوز بيرفض فتح مجلد — بنتجاهل الفشل). */
function flushDir(dir) {
  let fd = null;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch {
    /* مش مدعوم على ويندوز */
  } finally {
    try { if (fd !== null) fs.closeSync(fd); } catch {}
  }
}

function partPath(target) {
  return `${target}.part`;
}

function partialBytes(target) {
  try {
    return fs.statSync(partPath(target)).size;
  } catch {
    return 0;
  }
}

/**
 * @param {string} url
 * @param {string} target
 * @param {{ totalBytes: number, onProgress?: (info: {downloadedBytes: number, totalBytes: number, progress: number}) => void, timeoutMs?: number }} options
 */
function downloadFile(url, target, options) {
  const totalBytes = Number(options && options.totalBytes) || 0;
  const onProgress = (options && options.onProgress) || null;
  const onEvent = (options && options.onEvent) || null;
  const timeoutMs = Number(options && options.timeoutMs) || 180000;

  const finish = (resolve, reject) => {
    const size = partialBytes(target);
    if (totalBytes > 0 && size !== totalBytes) {
      // ناقص: مايتسمّاش موديل. الملف الـ.part بيفضل عشان المحاولة الجاية تكمل.
      return reject(new Error(`التنزيل وقف عند ${size} من ${totalBytes} بايت — هيكمل من هنا المرة الجاية`));
    }
    // قبل الاسم النهائي: البايتات لازم تبقى على القرص فعلًا. من غير الـfsync
    // انهيار أو قفل مفاجئ بعد الـrename بيسيب ملف بحجم كامل ومحتوى ناقص،
    // والتحقق بعدها بيفشل والتنزيل يبدأ من الأول — وده اللي كان بيحصل على
    // جهاز المكتب بعد وقوع النظام.
    flushFile(partPath(target));
    try {
      fs.renameSync(partPath(target), target);
      flushDir(path.dirname(target));
      return resolve({ bytes: size });
    } catch (err) {
      return reject(err);
    }
  };

  return new Promise((resolve, reject) => {
    const request = (currentUrl, redirectsLeft) => {
      let startAt = partialBytes(target);
      // ملف الجزء أكبر من الحجم المعلن = ملف تالف (تنزيلين متوازيين كتبوا نفس
      // الملف، أو سيرفر بعت أكتر من طوله). قبل كده كان بيقف هنا للأبد: كل محاولة
      // بترفض فورًا وبنفس الرسالة، والملف ما بيتصلحش أبدًا. بنقصّه ونبدأ من صفر.
      if (totalBytes > 0 && startAt > totalBytes) {
        if (onEvent) onEvent({ kind: 'repair', reason: `ملف الجزء ${startAt} بايت أكبر من الحجم المعلن ${totalBytes} — بيتشال والتنزيل يبدأ من صفر` });
        try { fs.unlinkSync(partPath(target)); } catch {}
        startAt = 0;
      }
      if (totalBytes > 0 && startAt === totalBytes) {
        return finish(resolve, reject);
      }
      const lib = String(currentUrl).startsWith('https:') ? https : http;
      const headers = { 'User-Agent': 'LegalAI-Pro' };
      if (startAt > 0) headers.Range = `bytes=${startAt}-`;
      // request + end بدل get: معالج الخطأ بيتعلّق قبل أي I/O، فمفيش
      // «socket hang up» بيطلع كاستثناء غير ملتقط لو الاتصال قطع فجأة.
      const req = lib.request(currentUrl, { headers }, (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) return reject(new Error('تحويلات كثيرة أثناء تنزيل الموديل'));
          return request(new URL(res.headers.location, currentUrl).toString(), redirectsLeft - 1);
        }
        if (status === 416) {
          res.resume();
          return finish(resolve, reject);
        }
        if (status !== 200 && status !== 206) {
          res.resume();
          return reject(new Error(`تنزيل الموديل رجع HTTP ${status}`));
        }
        const appending = status === 206 && startAt > 0;
        if (onEvent) onEvent({ kind: 'response', status, startAt, contentRange: String(res.headers['content-range'] || ''), acceptRanges: String(res.headers['accept-ranges'] || '') });
        if (!appending && startAt > 0) {
          // السيرفر رد 200 بعد تحويل: مش بيدعم الاستكمال، فبنبدأ من الأول.
          if (onEvent) onEvent({ kind: 'restart', reason: `السيرفر رد ${status} بدل 206 — بنبدأ من أول بايت` });
          startAt = 0;
        }
        const out = fs.createWriteStream(partPath(target), { flags: appending ? 'a' : 'w' });
        let received = startAt;
        let lastReport = 0;
        let closedEarly = false;
        res.on('data', (chunk) => {
          received += chunk.length;
          const now = Date.now();
          if (now - lastReport > 1000) {
            lastReport = now;
            const progress = totalBytes > 0 ? Math.min(99, Math.floor((received / totalBytes) * 100)) : 0;
            if (onProgress) onProgress({ downloadedBytes: received, totalBytes, progress });
          }
        });
        res.on('aborted', () => {
          closedEarly = true;
          out.end(() => reject(new Error(`الاتصال قطع عند ${received} بايت — هيكمل من هنا`)));
        });
        res.on('error', () => {});
        res.on('error', (err) => {
          closedEarly = true;
          out.end(() => reject(err));
        });
        out.on('error', reject);
        res.pipe(out);
        out.on('finish', () => {
          if (closedEarly) return;
          out.close(() => finish(resolve, reject));
        });
      });
      // مستمع إضافي بيمنع انهيار العملية لو المقبس اتقفل بعد ما الوعد خلص.
      req.on('error', () => {});
      req.on('error', reject);
      req.setTimeout(timeoutMs, () => req.destroy(new Error('انتهت مهلة تنزيل الموديل')));
      req.end();
    };
    request(url, 6);
  });
}

module.exports = { downloadFile, partialBytes, partPath, flushFile, flushDir };
