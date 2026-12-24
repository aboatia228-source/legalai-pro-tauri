/**
 * تشخيص أطول long task عند فتح الرول: CPU profile من CDP، مجمّع بالدالة
 * (self time) مش بالملف — عشان نعرف مين بياكل الوقت بالظبط.
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

const clients = Array.from({ length: 1000 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 400 }, (_, i) => ({ id: `k${i}`, no: `${2000 + i}`, client: `موكل ${(i % 1000) + 1}`, court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }));
const sessions = Array.from({ length: 300 }, (_, i) => ({ id: `s${i}`, caseId: `k${i}`, caseNo: `${2000 + i}`, client: `موكل ${(i % 1000) + 1}`, court: 'محكمة أسيوط', date: '2026-12-28', action: 'مرافعة', decision: 'حجز للحكم', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
const dir = `/tmp/rollprof-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 5010 + Math.floor(Math.random() * 20), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } }; });
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
const cdp = await ctx.newCDPSession(page);
await cdp.send('Performance.enable');
const metricsOf = async () => {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
  return { layoutMs: Math.round((m.LayoutDuration || 0) * 1000), recalcMs: Math.round((m.RecalcStyleDuration || 0) * 1000), scriptMs: Math.round((m.ScriptDuration || 0) * 1000), layouts: m.LayoutCount || 0 };
};
const before = await metricsOf();
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
await cdp.send('Profiler.start');
const t0 = Date.now();
await page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^الرول$'), exact: true }).first().click({ timeout: 8000 });
await page.waitForTimeout(4000);
const { profile } = await cdp.send('Profiler.stop');
const elapsed = Date.now() - t0;

const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
const total = profile.samples.length;
for (const id of profile.samples) {
  const n = byId.get(id);
  if (!n) continue;
  const cf = n.callFrame || {};
  const key = `${cf.functionName || '(anonymous)'} @ ${(cf.url || '').split('/').pop()}:${cf.lineNumber + 1}`;
  self.set(key, (self.get(key) || 0) + 1);
}
const dur = (profile.endTime - profile.startTime) / 1000;
const rows = [...self.entries()].map(([k, v]) => ({ fn: k, ms: Math.round((v / total) * dur) })).sort((a, b) => b.ms - a.ms).slice(0, 14);
const renderLog = await page.evaluate(() => window.__rollRenderLog || []);
const after = await metricsOf();
console.log(`RENDERS ${renderLog.length}`);
for (const r of renderLog) console.log(`  render @${r.t}ms changed=${JSON.stringify(r.changed)}`);
console.log(`METRICS layout=${after.layoutMs - before.layoutMs}ms recalc=${after.recalcMs - before.recalcMs}ms script=${after.scriptMs - before.scriptMs}ms layouts=${after.layouts - before.layouts}`);
console.log(`PROFILE wall=${elapsed}ms samples=${total} span=${Math.round(dur)}ms`);
for (const r of rows) console.log(`${String(r.ms).padStart(6)}ms  ${r.fn}`);
await browser.close(); office.stop(); process.exit(0);
