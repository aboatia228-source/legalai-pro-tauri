/**
 * جرد الأسطح اللي شكلها بطاقة: كل عنصر له زوايا مستديرة و(خلفية أو blur أو ظل)،
 * مع قيم الخلفية والـblur والظل والحد، مجمّعة بـclassName مطبّع.
 * الاستخدام: node surface-inventory.mjs [screen...]
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({
  role: 'general_manager',
  clients: Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' })),
  cases: Array.from({ length: 4 }, (_, i) => ({ id: `k${i}`, no: `${2000 + i}`, client: `موكل ${i + 1}`, court: 'أسيوط', status: 'متداولة', branchId: 'main' })),
  sessions: Array.from({ length: 3 }, (_, i) => ({ id: `s${i}`, caseId: `k${i}`, caseNo: `${2000 + i}`, client: `موكل ${i + 1}`, court: 'أسيوط', date: '2026-12-28', action: 'مرافعة', decision: 'حكم', branchId: 'main' })),
});
const dir = `/tmp/inv-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 5100 + Math.floor(Math.random() * 20), dataDir: dir });
const browser = await chromium.launch();
const SCREENS = process.argv.slice(2).length ? process.argv.slice(2) : ['الرئيسية', 'الموكلون', 'القضايا', 'المالية'];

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
  for (const screen of SCREENS) {
    const btn = page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^' + screen + '$'), exact: true }).first();
    if (await btn.count().catch(() => 0)) { await btn.click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(2200); }
    const rows = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        const cs = getComputedStyle(el);
        const radius = parseFloat(cs.borderTopLeftRadius) || 0;
        const bg = cs.backgroundColor || '';
        const alpha = (() => { const m = bg.match(/[\d.]+/g)?.map(Number) ?? []; return m.length >= 4 ? m[3] : (bg.startsWith('rgb') ? 1 : 0); })();
        const blur = cs.backdropFilter || 'none';
        const shadow = cs.boxShadow || 'none';
        if (radius < 6) continue;
        // الأزرار والحقول والشرائح مش «بطاقات» — ليها معالجة خاصة بيها.
        const tag = el.tagName.toLowerCase();
        if (['button', 'input', 'select', 'textarea', 'a'].includes(tag)) continue;
        const cls = (el.className || '').toString();
        if (/chip|btn|badge|pill|toggle|tab\b|avatar/i.test(cls)) continue;
        if (alpha <= 0.001 && blur === 'none' && shadow === 'none') continue;
        if (!el.getClientRects().length) continue;
        out.push({
          cls: (el.className || '').toString().replace(/\s+/g, ' ').trim().slice(0, 90),
          tag,
          bg, blur, shadow: shadow.slice(0, 40), border: `${cs.borderTopWidth} ${cs.borderTopColor}`,
        });
      }
      return out;
    });
    const groups = new Map();
    for (const r of rows) {
      const key = `${r.tag}|${r.cls}|${r.bg}|${r.blur}|${r.shadow}|${r.border}`;
      groups.set(key, (groups.get(key) || 0) + 1);
    }
    console.log(`\n== ${theme}/${screen} — أسطح: ${rows.length}، أشكال مختلفة: ${groups.size}`);
    for (const [k, n] of [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
      const [tag, cls, bg, blur, shadow, border] = k.split('|');
      console.log(`  x${String(n).padStart(2)} ${tag}.${cls.slice(0, 55)} | bg=${bg} | blur=${blur} | shadow=${shadow} | border=${border}`);
    }
  }
  await ctx.close();
}
await browser.close(); office.stop(); process.exit(0);
