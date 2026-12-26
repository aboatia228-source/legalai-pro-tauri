import path from 'node:path';
import os from 'node:os';
/** لقطات وضع الطباعة: الرئيسية + قسم التراخيص في الإعدادات، فاتح وليلي. */
import { makeSeed, openApp, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const clients = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases });
const dir = `/tmp/pshots-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4750 + Math.floor(Math.random() * 60), dataDir: dir });
const browser = await chromium.launch();
for (const mode of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: 1240, height: 1000 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.addInitScript((m) => { localStorage.setItem('app_system_palette', 'elight'); localStorage.setItem('app_active_theme', m); }, mode);
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  await page.emulateMedia({ media: 'print' });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `/downloads/print-home-${mode}.png`, clip: { x: 0, y: 0, width: 1240, height: 700 } });
  await page.emulateMedia({ media: 'screen' });
  const click = (t) => page.evaluate((label) => { const hit = Array.from(document.querySelectorAll('button, a, div, span')).find((n) => (n.textContent || '').trim() === label && n.getBoundingClientRect().width > 0); if (!hit) return false; hit.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; }, t);
  await click('المزيد'); await page.waitForTimeout(700); await click('إعدادات المستخدم'); await page.waitForTimeout(3000);
  await page.evaluate(() => {
    const hit = Array.from(document.querySelectorAll('h1,h2,h3,h4,p,div,span')).find((n) => /تراخيص|Third|مفتوحة المصدر/.test((n.textContent || '').slice(0, 60)));
    hit?.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(800);
  await page.emulateMedia({ media: 'print' });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `/downloads/print-licenses-${mode}.png`, clip: { x: 0, y: 0, width: 1240, height: 700 } });
  await ctx.close();
}
await browser.close(); office.stop?.(); process.exit(0);
