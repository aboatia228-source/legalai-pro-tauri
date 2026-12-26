import path from 'node:path';
import os from 'node:os';
/** لقطات: قائمة «المزيد» + قائمة منسدلة مفتوحة + الأرضية (عادي ودرجة أخف). */
import { makeSeed, openApp, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const clients = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 6 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases });
const dir = `/tmp/mshots-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4300 + Math.floor(Math.random() * 90), dataDir: dir });
const browser = await chromium.launch();
for (const [palette, mode] of [['rgold', 'light'], ['cblue', 'dark']]) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.addInitScript(({ p, m }) => { localStorage.setItem('app_system_palette', p); localStorage.setItem('app_active_theme', m); }, { p: palette, m: mode });
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  const click = (t) => page.evaluate((label) => { const hit = Array.from(document.querySelectorAll('button, a, div, span')).find((n) => (n.textContent || '').trim() === label && n.getBoundingClientRect().width > 0); if (!hit) return false; hit.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; }, t);
  // الأرضية بالدرجة العادية
  await page.screenshot({ path: `/downloads/floor-${palette}-${mode}.png` });
  await page.evaluate(() => document.documentElement.classList.add('floor-tint-soft'));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `/downloads/floor-soft-${palette}-${mode}.png` });
  await page.evaluate(() => document.documentElement.classList.remove('floor-tint-soft'));
  // قائمة «المزيد»
  await click('المزيد');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `/downloads/moremenu-${palette}-${mode}.png` });
  const menuInfo = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('[class*="dropdown-surface-clean"], [role="menu"]'));
    return nodes.slice(0, 3).map((n) => ({ cls: (n.className || '').toString().slice(0, 70), bg: getComputedStyle(n).backgroundColor, filter: getComputedStyle(n).backdropFilter }));
  });
  console.log(palette, mode, JSON.stringify(menuInfo));
  await ctx.close();
}
await browser.close(); office.stop?.(); process.exit(0);
