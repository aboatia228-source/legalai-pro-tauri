// إثبات تصدير PDF من الغلاف: بنطلب من الواجهة نفسها تصدّر تقرير، وبنقرا
// الملف اللي اتكتب على القرص، وبنعدّ صفحاته. مفيش ادعاء من غير ملف.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'CI fixture only');
const cdpPort = Number(process.env.LEGALAI_TAURI_DEBUG_PORT || 9250);
const base = `http://127.0.0.1:${cdpPort}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let browser = null;
for (let i = 0; i < 160 && !browser; i += 1) {
  try {
    const tabs = await fetch(`${base}/json/list`).then((r) => r.json());
    if (tabs.some((t) => t.type === 'page')) browser = await chromium.connectOverCDP(base);
  } catch { /* لسه بيقوم */ }
  if (!browser) await sleep(250);
}
assert.ok(browser, 'نافذة البرنامج ما ظهرتش');
const page = browser.contexts()[0].pages().find((p) => !p.url().startsWith('devtools://')) || browser.contexts()[0].pages()[0];

// العقد نفسه: الغلاف لازم يعرض openPdf. النسخة المنشورة قبل كده ما كانش فيها.
const hasCommand = await page.evaluate(() => typeof (window.electronAPI && window.electronAPI.openPdf));
console.log('OPENPDF_BRIDGE=' + hasCommand);
assert.equal(hasCommand, 'function', 'الغلاف ما بيعرضش openPdf');

const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8">
<style>body{font-family:"Segoe UI",Tahoma,sans-serif;padding:40px;line-height:2}h1{font-size:22px}table{width:100%;border-collapse:collapse;margin-top:18px}td,th{border:1px solid #999;padding:8px;text-align:right}</style>
</head><body><h1>إثبات تصدير PDF من البرنامج</h1><p>الصفحة دي اتولدت من الغلاف نفسه عبر WebView2 PrintToPdf، مش من مربّع طباعة.</p>
<table><tr><th>البند</th><th>القيمة</th></tr><tr><td>التاريخ</td><td>${new Date().toISOString().slice(0, 10)}</td></tr><tr><td>الغرض</td><td>إثبات أن الملف بيتكتب وبيتفتح في عارض الجهاز</td></tr></table></body></html>`;

const result = await page.evaluate((markup) => window.electronAPI.openPdf({ html: markup, title: 'إثبات تصدير PDF', fileName: 'proof-openpdf' }), html);
console.log('OPENPDF_RESULT=' + JSON.stringify(result));
assert.ok(result && result.success, 'الغلاف رجّع فشل: ' + JSON.stringify(result));
const filePath = String(result.filePath || '');
assert.ok(filePath, 'مفيش مسار ملف في الرد');
assert.ok(fs.existsSync(filePath), 'الملف مش موجود على القرص: ' + filePath);

const bytes = fs.readFileSync(filePath);
const head = bytes.subarray(0, 5).toString('latin1');
const pages = (bytes.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
console.log(`OPENPDF_FILE=${filePath}`);
console.log(`OPENPDF_BYTES=${bytes.length}`);
console.log(`OPENPDF_HEAD=${head}`);
console.log(`OPENPDF_PAGES=${pages}`);
assert.equal(head, '%PDF-', 'الملف مش PDF');
assert.ok(bytes.length > 1500, 'الملف صغير بشكل مش معقول');
assert.ok(pages >= 1, 'مفيش صفحات في الملف');

await page.screenshot({ path: path.join(process.env.RUNNER_TEMP || '.', 'openpdf-screen.png') });
console.log('TAURI_OPENPDF_OK file=yes pdf=yes pages=' + pages);
await browser.close();
