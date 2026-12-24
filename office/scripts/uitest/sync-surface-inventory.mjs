/** جرد أسطح شاشة «الربط والمزامنة» — الشاشة اللي المستخدم شاف فيها اختلاف الشفافية. */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/syncinv-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 5120 + Math.floor(Math.random() * 20), dataDir: dir });
const browser = await chromium.launch();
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
  await page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^المزيد$'), exact: true }).first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1000);
  await page.getByText('المستخدمون والمزامنة', { exact: true }).first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await page.locator('[role="tab"]').filter({ hasText: /الربط والمزامنة/, exact: true }).first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const rows = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('#app-main *, body > div *')) {
      const cs = getComputedStyle(el);
      const radius = parseFloat(cs.borderTopLeftRadius) || 0;
      if (radius < 6) continue;
      const tag = el.tagName.toLowerCase();
      if (['button', 'input', 'select', 'textarea', 'a', 'span', 'svg', 'path'].includes(tag)) continue;
      const bg = cs.backgroundColor || '';
      const alpha = (() => { const m = bg.match(/[\d.]+/g)?.map(Number) ?? []; return m.length >= 4 ? m[3] : (bg.startsWith('rgb') ? 1 : 0); })();
      if (alpha <= 0.001 && (cs.backdropFilter || 'none') === 'none') continue;
      if (!el.getClientRects().length) continue;
      out.push({ cls: (el.className || '').toString().replace(/\s+/g, ' ').trim().slice(0, 80), bg, blur: cs.backdropFilter || 'none' });
    }
    return out;
  });
  const g = new Map();
  for (const r of rows) g.set(`${r.cls}|${r.bg}|${r.blur}`, (g.get(`${r.cls}|${r.bg}|${r.blur}`) || 0) + 1);
  console.log(`\n== ${theme} — أسطح: ${rows.length}، أشكال: ${g.size}`);
  for (const [k, n] of [...g.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
    const [cls, bg, blur] = k.split('|');
    console.log(`  x${String(n).padStart(2)} ${cls.slice(0, 62)} | bg=${bg} | blur=${blur}`);
  }
  await ctx.close();
}
await browser.close(); office.stop(); process.exit(0);
