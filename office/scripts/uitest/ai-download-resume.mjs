/**
 * إثبات إن تنزيل الموديل بيكمّل بعد قطع الاتصال:
 * سيرفر محلي بيبعت ٦ ميجا وبيقطع الاتصال عند ٦٠٪، وبعدها بيكمّل بـRange.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { downloadFile, partialBytes } = require('../../node-services/aiDownload.cjs');

const TOTAL = 6 * 1024 * 1024;
const payload = crypto.randomBytes(TOTAL);
const expected = crypto.createHash('sha256').update(payload).digest('hex');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidl-'));
const target = path.join(dir, 'model.gguf');

let attempt = 0;
const events = [];
const server = http.createServer((req, res) => {
  attempt += 1;
  const range = String(req.headers.range || '');
  const start = range ? Number(range.replace(/bytes=(\d+)-.*/, '$1')) : 0;
  events.push({ attempt, range, start });
  if (attempt === 1) {
    // محاولة أولى: نبعت ٦٠٪ وبعدين نقطع الاتصال
    const cut = Math.floor(TOTAL * 0.6);
    res.writeHead(206, { 'Content-Range': `bytes 0-${cut - 1}/${TOTAL}`, 'Content-Length': String(cut), 'Accept-Ranges': 'bytes' });
    res.write(payload.subarray(0, cut));
    setTimeout(() => res.destroy(), 50);
    return;
  }
  res.writeHead(206, { 'Content-Range': `bytes ${start}-${TOTAL - 1}/${TOTAL}`, 'Content-Length': String(TOTAL - start), 'Accept-Ranges': 'bytes' });
  res.end(payload.subarray(start));
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/model.gguf`;

let firstError = '';
try {
  await downloadFile(url, target, { totalBytes: TOTAL, timeoutMs: 10000 });
} catch (err) {
  firstError = String(err.message || err);
}
const partialAfterCut = partialBytes(target);
// فسحة صغيرة عشان مقبس المحاولة الأولى يقفل بهدوء قبل المحاولة التانية.
await new Promise((r) => setTimeout(r, 300));

await downloadFile(url, target, { totalBytes: TOTAL, timeoutMs: 20000 });
const finalHash = crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
server.close();

const resumedWithRange = events.some((e) => e.attempt > 1 && e.start > 0);
console.log(`ATTEMPT_1_ERROR: ${firstError}`);
console.log(`PARTIAL_BYTES_AFTER_CUT: ${partialAfterCut} / ${TOTAL}`);
console.log(`ATTEMPT_2_RANGE_START: ${events[1]?.start ?? -1}`);
console.log(`FINAL_SIZE: ${fs.statSync(target).size}`);
console.log(`HASH_MATCH: ${finalHash === expected}`);
const ok = (firstError.includes('قطع') || firstError.includes('التنزيل وقف')) && partialAfterCut > 0 && resumedWithRange && fs.statSync(target).size === TOTAL && finalHash === expected;
console.log(ok ? 'AI_DOWNLOAD_RESUME_OK' : 'AI_DOWNLOAD_RESUME_FAILED');
process.exit(ok ? 0 : 1);
