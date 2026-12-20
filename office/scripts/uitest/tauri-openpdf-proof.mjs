// إثبات مسار الطباعة في الغلاف: بنطلب من الواجهة تصدير تقرير، وبنشوف
// النافذة اللي فتحت وبنقرا اللي جوّاها. مفيش ادعاء إن ملف اتكتب — المسار
// ده بيفتح نافذة الطباعة وصاحب المكتب بيختار «حفظ كـPDF».
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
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
const pages = () => browser.contexts().flatMap((c) => c.pages());
const main = pages().find((p) => !p.url().startsWith('devtools://') && !p.url().includes('pdf-')) || pages()[0];

// الصفحة ممكن تكون لسه بتتنقل أول ما نتعلّق، فالنداء بيرمي "context destroyed".
// بنستنى الشاشة تستقر وبنعيد المحاولة بدل ما نفشل على سباق تحميل.
let hasCommand = 'unknown';
for (let i = 0; i < 60; i += 1) {
  try {
    await main.waitForFunction(() => document.body && document.body.innerText.includes('الرئيسية'), { timeout: 2000 });
    hasCommand = await main.evaluate(() => typeof (window.electronAPI && window.electronAPI.openPdf));
    break;
  } catch {
    await sleep(500);
  }
}
console.log('OPENPDF_BRIDGE=' + hasCommand);
assert.equal(hasCommand, 'function', 'الغلاف ما بيعرضش openPdf');

const MARK = 'إثبات-الطباعة-' + Date.now();
const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8">
<style>body{font-family:"Segoe UI",Tahoma,sans-serif;padding:40px;line-height:2}h1{font-size:22px}</style>
</head><body><h1>${MARK}</h1><p>الصفحة دي اتولدت من الغلاف نفسه، ونافذة الطباعة بتفتح عليها.</p></body></html>`;

const before = pages().length;
const result = await main.evaluate((markup) => window.electronAPI.openPdf({ html: markup, title: 'إثبات الطباعة', fileName: 'proof-openpdf' }), html);
console.log('OPENPDF_RESULT=' + JSON.stringify(result));
assert.ok(result && result.success, 'الغلاف رجّع فشل: ' + JSON.stringify(result));
assert.equal(result.method, 'print-dialog', 'المسار مش مسار نافذة الطباعة');

// نافذة جديدة لازم تكون فتحت وفيها نص التقرير.
let reportPage = null;
for (let i = 0; i < 40 && !reportPage; i += 1) {
  await sleep(250);
  reportPage = pages().find((p) => p.url().includes('pdf-')) || (pages().length > before ? pages()[pages().length - 1] : null);
}
assert.ok(reportPage, 'مفيش نافذة تقرير اتفتحت');
const body = String(await reportPage.locator('body').innerText().catch(() => ''));
console.log('OPENPDF_WINDOW_TEXT=' + body.replace(/\s+/g, ' ').slice(0, 120));
assert.ok(body.includes(MARK), 'نافذة التقرير مفيهاش نص التقرير');
await reportPage.screenshot({ path: path.join(process.env.RUNNER_TEMP || '.', 'openpdf-screen.png') });
console.log('TAURI_OPENPDF_OK window=yes report_visible=yes method=print-dialog');
await browser.close();
