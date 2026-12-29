/**
 * قياس سحب التليفون من المكتب: كام نداء متسلسل، وحجم كل رد، والزمن الكلي.
 * بنشغّل التطبيق في متصفح على نفس المكتب، وبعدين نعيد نفس الدورة مع تأخير
 * صناعي على كل نداء (زي شبكة التيلنت على 4G) ونشوف الزمن بيتضاعف إزاي.
 *
 * تشغيل: node scripts/uitest/measure-sync.mjs [rttMs]
 */
import { makeSeed, startSeededOffice, openApp, sleep } from './harness.mjs';

const rtt = Number(process.argv[2] || 0);

// حجم قريب من مكتب حقيقي: 40 عميل، 60 قضية، 120 حركة مالية.
const clients = Array.from({ length: 40 }, (_, i) => ({
  id: `cl_${i}`, clientId: `cl_${i}`, name: `عميل ${i}`, phone: `0100000${String(i).padStart(4, '0')}`, nationalId: '', address: 'أسيوط', notes: '', createdAt: new Date().toISOString(),
}));
const cases = Array.from({ length: 60 }, (_, i) => ({
  id: `cs_${i}`, caseId: `cs_${i}`, caseNumber: `${2026 + (i % 3)}/${100 + i}`, clientId: `cl_${i % 40}`, clientName: `عميل ${i % 40}`,
  court: 'محكمة أسيوط الابتدائية', subject: `قضية رقم ${i}`, status: 'متداولة', notes: '', createdAt: new Date().toISOString(),
}));
const sessions = Array.from({ length: 60 }, (_, i) => ({
  id: `ss_${i}`, sessionId: `ss_${i}`, caseId: `cs_${i % 60}`, caseNumber: `${2026}/${100 + (i % 60)}`, date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`, court: 'محكمة أسيوط', notes: '', createdAt: new Date().toISOString(),
}));

const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
seed.users = [];
seed.financeTransactions = Array.from({ length: 120 }, (_, i) => ({
  id: `ft_${i}`, transactionId: `ft_${i}`, type: i % 2 ? 'income' : 'expense', amount: 500 + i * 10, date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
  description: `حركة ${i}`, clientId: `cl_${i % 40}`, caseId: `cs_${i % 60}`, createdAt: new Date().toISOString(),
}));

const office = await startSeededOffice({ seed, port: 4853 });
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
let app = null;

try {
  // جهاز التليفون: رمز من المكتب، ربط، توكن.
  const t = await fetch(`${office.base}/api/access/pairing-token`, {
    method: 'POST', headers: ui, body: JSON.stringify({ role: 'general_manager', branchId: 'main', displayName: 'المدير العام' }),
  }).then((r) => r.json());
  const p = await fetch(`${office.base}/api/access/pair-device`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'ph_measure', code: t.pairing?.code, deviceName: 'تليفون القياس' }),
  }).then((r) => r.json());
  const identity = { deviceId: 'ph_measure', token: String(p.deviceToken || '') };

  app = await openApp(office.base, { identity, officeHeader: false, mobile: true, viewport: { width: 420, height: 900 } });
  const { page } = app;
  if (rtt > 0) {
    await page.route('**/api/**', async (route) => {
      await sleep(rtt);
      await route.continue();
    });
  }

  const calls = [];
  page.on('requestfinished', async (req) => {
    const url = req.url();
    if (!url.includes('/api/')) return;
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    let bytes = 0;
    let enc = '';
    try {
      const sizes = req.sizes();
      bytes = Number(sizes.responseBodySize || 0);
      const res = await req.response();
      enc = res ? String((await res.headerValue('content-encoding')) || '') : '';
    } catch { /* ignore */ }
    const timing = req.timing();
    calls.push({ path, start: timing.startTime, ms: Math.round(timing.responseEnd - timing.requestStart), bytes, enc });
  });

  // دورة مزامنة واحدة من الشاشة: ننتظر أول دورة تلقائية بعد التحميل.
  await page.waitForTimeout(rtt > 0 ? 30000 : 12000);
  const manual = await page.$('button:has-text("مزامنة")');
  if (manual) {
    await manual.click().catch(() => {});
    await page.waitForTimeout(rtt > 0 ? 25000 : 8000);
  }

  const base = calls.length ? Math.min(...calls.map((c) => c.start)) : 0;
  const rows = calls.map((c) => ({ ...c, t: Math.round(c.start - base) }));
  const span = rows.length ? Math.max(...rows.map((c) => c.t + c.ms)) : 0;
  console.log(`\n=== rtt=${rtt}ms — ${rows.length} نداء، المدى الكلي ${span}ms ===`);
  for (const r of rows.sort((a, b) => a.t - b.t)) {
    console.log(`${String(r.t).padStart(6)}ms  ${String(r.ms).padStart(6)}ms  ${String(r.bytes).padStart(8)}B ${(r.enc || '-').padEnd(5)} ${r.path}`);
  }
  const totalBytes = rows.reduce((s, r) => s + r.bytes, 0);
  console.log(`إجمالي ${rows.length} نداء · ${totalBytes} بايت · مدى ${span}ms`);
  console.log(`أخطاء الصفحة: ${JSON.stringify(app.errors.slice(0, 5))}`);
} finally {
  if (app) await app.browser.close().catch(() => {});
  office.stop();
}
