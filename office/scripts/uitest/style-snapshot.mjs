/**
 * لقطة computed styles لكل عنصر متأثر — أساس مقارنة «قبل/بعد» لدمج قواعد CSS.
 * مفيش هوامش: أي خاصية تتغيّر على أي عنصر = الدمج غيّر الأولوية.
 *
 * الاستخدام: node style-snapshot.mjs <out.json>
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

const out = process.argv[2];
if (!out) { console.error('usage: node style-snapshot.mjs <out.json>'); process.exit(2); }
const seed = makeSeed({
  role: 'general_manager',
  clients: Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' })),
  cases: Array.from({ length: 4 }, (_, i) => ({ id: `k${i}`, no: `${2000 + i}`, client: `موكل ${i + 1}`, court: 'أسيوط', status: 'متداولة', branchId: 'main' })),
  sessions: Array.from({ length: 3 }, (_, i) => ({ id: `s${i}`, caseId: `k${i}`, caseNo: `${2000 + i}`, client: `موكل ${i + 1}`, court: 'أسيوط', date: '2026-12-28', action: 'مرافعة', decision: 'حكم', branchId: 'main' })),
});
const dir = `/tmp/style-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 5050 + Math.floor(Math.random() * 20), dataDir: dir });
const browser = await chromium.launch();
const SCREENS = ['الرئيسية', 'الموكلون', 'القضايا', 'الرول', 'المالية'];
const result = {};

for (const theme of ['dark', 'light']) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.addInitScript((t) => {
    localStorage.setItem('app_system_palette', 'rgold');
    localStorage.setItem('app_active_theme', t);
    window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } };
  }, theme);
  await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);
  // تجميد الحركة: الكور المتحركة بتغيّر transform كل فريم، وده ضوضاء مش فرق ستايل.
  await page.addStyleTag({ content: '*,*::before,*::after{animation:none !important;transition:none !important;}' });
  await page.waitForTimeout(500);
  for (const screen of SCREENS) {
    const btn = page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^' + screen + '$'), exact: true }).first();
    if (await btn.count().catch(() => 0)) { await btn.click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(2200); }
    const snap = await page.evaluate(() => {
      const pathOf = (el) => {
        const parts = [];
        let cur = el;
        while (cur && cur !== document.body && parts.length < 12) {
          const parent = cur.parentElement;
          const idx = parent ? Array.prototype.indexOf.call(parent.children, cur) : 0;
          parts.unshift(`${cur.tagName.toLowerCase()}${idx}`);
          cur = parent;
        }
        return parts.join('>');
      };
      const rows = {};
      for (const el of document.querySelectorAll('body *')) {
        const cs = getComputedStyle(el);
        const props = {};
        for (let i = 0; i < cs.length; i += 1) {
          const name = cs[i];
          // البورت بيتغيّر بين التشغيلات — بنطبّعه عشان المقارنة تبقى على الستايل.
          props[name] = cs.getPropertyValue(name).replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:PORT');
        }
        rows[pathOf(el)] = props;
      }
      return rows;
    });
    result[`${theme}/${screen}`] = snap;
  }
  await ctx.close();
}
fs.writeFileSync(out, JSON.stringify(result));
const counts = Object.entries(result).map(([k, v]) => `${k}=${Object.keys(v).length}`);
console.log('SNAPSHOT_OK elements:', counts.join(' '));
await browser.close(); office.stop(); process.exit(0);
