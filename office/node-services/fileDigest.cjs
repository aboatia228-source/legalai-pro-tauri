/**
 * بصمة ملف — مكان واحد للاتنين: قراءة الملف كامل (متزامن) أو بالتدفق (غير متزامن).
 * متزامن للجرد القصير، وغير متزامن للملفات الكبيرة زي الموديلات.
 */
const crypto = require('crypto');
const fs = require('fs');

function sha256FileSync(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

/**
 * بصمة ملف كبيرة بالتدفق، مع تقدّم: الموديل 3 جيجا، فالمستخدم لازم يشوف
 * «بيتحقق من الملف 40٪» بدل ما البرنامج يبان واقف.
 */
function sha256File(file, onProgress) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let read = 0;
    let total = 0;
    try { total = fs.statSync(file).size; } catch {}
    let last = 0;
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => {
      hash.update(chunk);
      read += chunk.length;
      const now = Date.now();
      if (onProgress && now - last > 1000) {
        last = now;
        onProgress({ read, total, progress: total > 0 ? Math.floor((read / total) * 100) : 0 });
      }
    });
    stream.on('error', reject);
    stream.on('end', () => {
      if (onProgress && total > 0) onProgress({ read, total, progress: 100 });
      resolve(hash.digest('hex'));
    });
  });
}

module.exports = { sha256File, sha256FileSync };
