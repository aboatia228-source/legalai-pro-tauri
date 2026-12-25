/** لقطة شاشة «إعداد مكتبك» (أول تشغيل، مفيش سجل مكتب) — الصفحة ستاتيك من الغلاف. */
import { chromium } from 'playwright';
import path from 'node:path';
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
await page.screenshot({ path: '/downloads/setup-first-run.png' });
await browser.close(); process.exit(0);
