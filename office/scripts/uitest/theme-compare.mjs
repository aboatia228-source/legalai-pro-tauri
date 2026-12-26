import path from 'node:path';
import os from 'node:os';
/** لقطة مقارنة لكل ثيم: صورة المستخدم فوق، ولقطة البرنامج تحتها بنفس المقاس. */
import { makeSeed, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();


const PAIRS = [
  { key: 'gold-dark', palette: 'rgold', mode: 'dark', ref: '211737-4e89d410-b262a8e5.jpg' },
  { key: 'green-dark', palette: 'lgreen', mode: 'dark', ref: '211738-8abb3467-7159a063.jpg' },
  { key: 'blue-dark', palette: 'cblue', mode: 'dark', ref: '211740-36ed1d6b-1b6abeae.jpg' },
  { key: 'burgundy-dark', palette: 'rburgundy', mode: 'dark', ref: '211745-570e31ae-a82f6ff7.jpg' },
  { key: 'gold-light', palette: 'rgold', mode: 'light', ref: '211748-3e3f3542-ccf03c96.jpg' },
  { key: 'green-light', palette: 'lgreen', mode: 'light', ref: '211749-08d7dd12-83751df4.jpg' },
  { key: 'blue-light', palette: 'cblue', mode: 'light', ref: '211747-8e7891be-2de9d49e.jpg' },
  { key: 'burgundy-light', palette: 'rburgundy', mode: 'light', ref: '211746-75ef171f-a1ae0c12.jpg' },
];
const clients = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 8 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: ['متداولة','مؤجلة','محجوزة للحكم'][i % 3], branchId: 'main' }));
const sessions = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, caseId: `k${i}`, caseNo: `قضية ${i + 1}`, court: 'محكمة أسيوط', date: new Date(Date.now() + 86400000 * (i + 1)).toISOString().slice(0, 10), status: 'مؤكدة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
const dir = `/tmp/cmp-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4000 + Math.floor(Math.random() * 40), dataDir: dir });
const browser = await chromium.launch();
for (const p of PAIRS) {
  const ctx = await browser.newContext({ viewport: { width: 1344, height: 756 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.addInitScript(({ pal, m }) => { localStorage.setItem('app_system_palette', pal); localStorage.setItem('app_active_theme', m); }, { pal: p.palette, m: p.mode });
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `/downloads/app-${p.key}.png` });
  await ctx.close();
  console.log('SHOT', p.key);
}
await browser.close(); office.stop?.(); process.exit(0);
