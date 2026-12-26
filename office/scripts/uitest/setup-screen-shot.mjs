import os from 'node:os';
import fs from 'node:fs';
/** لقطة شاشة «إعداد مكتبك» (أول تشغيل، مفيش سجل مكتب) — الصفحة ستاتيك من الغلاف. */
import { chromium } from 'playwright';
import path from 'node:path';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const file = 'file://' + path.resolve('/tmp/v2/tauri/ui-placeholder/setup-office.html');
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 720, height: 620 } });
const page = await ctx.newPage();
await page.addInitScript(() => {
  // الصفحة بتكلم الغلاف عبر invoke؛ في الفحص بنستبدله برد ثابت عشان الصفحة ترسم.
  window.__TAURI__ = { core: { invoke: async () => ({ ok: true }) } };
  window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main' };
});
await page.goto(file, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);
const fields = await page.evaluate(() => Array.from(document.querySelectorAll('input,textarea')).map((el) => ({ id: el.id, required: el.required, ph: el.placeholder })));
console.log('FIELDS', JSON.stringify(fields));
console.log('TITLE', await page.title());
await page.screenshot({ path: `${SHOTS}/setup-first-run.png` });
await browser.close(); process.exit(0);
