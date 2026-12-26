import path from 'node:path';
import os from 'node:os';
/** لقطات كل الأقسام من نفس الباينري ونفس الثيم، بالتنقل بالاسم مش بالإحداثيات.
 *  الثيم: rgold / dark. المقاس: 1366×768. */
import { makeSeed, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();


const OUT = process.env.SHOTS_OUT || `${SHOTS}/sections`;
fs.mkdirSync(OUT, { recursive: true });
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [] });
const dir = `/tmp/sections-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4950 + Math.floor(Math.random() * 40), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => {
  localStorage.setItem('app_system_palette', 'rgold');
  localStorage.setItem('app_active_theme', 'dark');
});
await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);

const THEME = await page.evaluate(() => ({
  palette: localStorage.getItem('app_system_palette'),
  theme: localStorage.getItem('app_active_theme'),
  themeMode: document.documentElement.dataset.themeMode || null,
}));
console.log('THEME ' + JSON.stringify(THEME));

const shots = [];
const shoot = async (name) => {
  const file = `${OUT}/${name}.png`;
  await page.waitForTimeout(700);
  await page.screenshot({ path: file });
  shots.push(name);
  console.log('SHOT ' + name);
};

const tab = (label) => page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^' + label + '$'), exact: true }).first();
const order = ['الرئيسية', 'الموكلون', 'القضايا', 'الرول', 'المالية', 'قيد الاطلاع', 'المتصفح', 'الذكاء القضائي'];
for (const label of order) {
  try {
    await tab(label).click({ timeout: 6000 });
    await page.waitForTimeout(1200);
    await shoot(label.replace(/[^\p{L}\p{N}]+/gu, '-'));
  } catch (e) {
    console.log('SKIP ' + label + ' — ' + (e && e.message ? e.message.split('\n')[0] : e));
  }
}
// المزيد: لقطة الشيت + الإعدادات + النسخ الاحتياطي
try {
  await tab('المزيد').click({ timeout: 6000 });
  await page.waitForTimeout(900);
  await shoot('المزيد');
  await page.getByRole('button', { name: 'النسخ الاحتياطي' }).first().click({ timeout: 6000 });
  await page.waitForTimeout(1500);
  await shoot('النسخ-الاحتياطي');
} catch (e) {
  console.log('SKIP المزيد — ' + (e && e.message ? e.message.split('\n')[0] : e));
}
console.log('SECTIONS_TOTAL ' + shots.length);
await browser.close();
if (office.stop) await office.stop();
process.exit(0);
