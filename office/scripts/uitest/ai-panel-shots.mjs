import path from 'node:path';
import os from 'node:os';
/** لقطتان لبانل الموديل: وهو بينزل، وفي حالة انتظار إعادة المحاولة. */
import { makeSeed, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل 1', status: 'active', branchId: 'main' }], cases: [] });
const dir = `/tmp/aip-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 3900 + Math.floor(Math.random() * 40), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();

const withState = async (runtime, file, mode = 'dark') => {
  await page.addInitScript((m) => { localStorage.setItem('app_active_theme', m); localStorage.setItem('app_system_palette', 'rgold'); }, mode);
  await page.route('**/api/ai/status', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, config: { managed: true }, runtime }),
  }));
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  const ai = page.getByRole('button', { name: 'الذكاء القضائي', exact: true }).first();
  if (await ai.count()) await ai.click().catch(() => {});
  await page.waitForTimeout(2200);
  const panel = page.locator('[data-ai-model-panel="1"]');
  await panel.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(600);
  const box = await panel.boundingBox();
  await page.screenshot({ path: file, clip: box ? { x: Math.max(0, box.x - 10), y: Math.max(0, box.y - 10), width: Math.min(1366, box.width + 20), height: Math.min(700, box.height + 20) } : undefined });
  console.log('SHOT', file);
};

await withState({ state: 'downloading', progress: 42, downloadedBytes: 1325000000, totalBytes: 3156606176, bytesPerSec: 2350000, attempt: 1, maxAttempts: 6, detail: 'تنزيل موديل jais3-3.7b: 42%', model: 'jais3-3.7b' }, `${SHOTS}/ai-panel-downloading.png`);
await withState({ state: 'ready', progress: 100, downloadedBytes: 3156606176, totalBytes: 3156606176, bytesPerSec: 0, attempt: 1, maxAttempts: 6, detail: 'jais3-3.7b جاهز', model: 'jais3-3.7b' }, `${SHOTS}/ai-panel-ready.png`);
await withState({ state: 'downloading', progress: 42, downloadedBytes: 1325000000, totalBytes: 3156606176, bytesPerSec: 2350000, attempt: 1, maxAttempts: 6, detail: 'تنزيل', model: 'jais3-3.7b' }, `${SHOTS}/ai-panel-downloading-light.png`, 'light');
await withState({ state: 'retrying', progress: 61, downloadedBytes: 1925000000, totalBytes: 3156606176, bytesPerSec: 0, attempt: 2, maxAttempts: 6, nextRetryAt: new Date(Date.now() + 14000).toISOString(), detail: 'هيكمل التنزيل بعد ١٥ ثانية (محاولة ٢ من ٦)', model: 'jais3-3.7b' }, `${SHOTS}/ai-panel-retrying.png`);
await browser.close(); office.stop?.(); process.exit(0);
