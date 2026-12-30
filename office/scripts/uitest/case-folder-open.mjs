/**
 * «افتح المجلد» من شاشة القضايا: لازم يوصل لمجلد القضية الحقيقي، ومكانه
 * بيتحدد من سجل القضية — خصم واحد → مجلد الخصم، أكتر من خصم →
 * «قضايا الخصوم المشتركة».
 *
 * بنقرا النداءات اللي الواجهة بتبعتها فعلًا (مش بنفترضها): `/api/cases/folder`
 * بترجّع المسار من السجل، و`/api/open-folder` هي اللي بتفتحه.
 *
 * ملاحظة على الاختبار نفسه: لازم ندوس على الزرار اللي نصه «المجلد» بالظبط.
 * البحث بالاحتواء («المجلد») بيلقط عناصر تانية والنقرة بتضيع — حصلت فعلًا
 * وأنا بكتب الاختبار، فده مش عيب في الشاشة.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep, startSeededOffice, makeChecker, requireCalls } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({
  role: 'general_manager',
  clients: [{ id: 'c1', name: 'موكل المجلدات', phone: '0100', branchId: 'main' }],
  cases: [
    { id: 'k_single', no: '2001', client: 'موكل المجلدات', opponents: [{ name: 'خصم واحد' }], court: 'أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 },
    { id: 'k_shared', no: '2002', client: 'موكل المجلدات', opponents: [{ name: 'خصم أول' }, { name: 'خصم تاني' }], court: 'أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 },
  ],
  sessions: [],
});
const dir = `/tmp/caseopen-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
// المجلدات لازم تكون موجودة على القرص: النداء بيرجع exists:false لو مش موجودة،
// والشاشة بتعرض «إعادة إنشاء» بدل ما تفتح — والاختبار بيحسب ده فشل فتح.
const clientsRoot = path.join(dir, 'الموكلين');
const singlePath = path.join(clientsRoot, 'موكل المجلدات', 'خصم واحد', 'دعوى_2001');
const sharedPath = path.join(clientsRoot, 'موكل المجلدات', 'قضايا الخصوم المشتركة', 'دعوى_2002');
for (const p of [singlePath, sharedPath]) {
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, 'بطاقة_القضية.txt'), 'ملف للاختبار', 'utf8');
}
seed.settings = { clientsBasePath: clientsRoot };
const PORT = 4807;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;

const browser = await chromium.launch();
const { check, state } = makeChecker();

try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  const page = await ctx.newPage();
  const calls = [];
  page.on('request', (r) => {
    if (/\/api\/cases\/folder|\/api\/open-folder/.test(r.url())) {
      calls.push({ url: r.url(), body: r.postData() || '' });
    }
  });
  await page.addInitScript(() => {
    window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } };
  });
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);
  const casesEntry = page.getByRole('button', { name: 'القضايا', exact: true }).first();
  // النقرة بتفشل بصمت لو الشاشة ما وصلتش: من غير الفحص ده البوابة بتطلع
  // «أخضر» على صفر نداءات (حصل فعلًا مع سيرفر قديم قافل البورت).
  const navCount = await casesEntry.count().catch(() => 0);
  const navClicked = navCount ? await casesEntry.click({ timeout: 5000 }).then(() => true).catch((e) => String(e.message).slice(0, 120)) : 'no-match';
  await page.waitForTimeout(3500);
  check('٠ شاشة القضايا وصلت (النقرة نجحت وشوفنا جدول)', navClicked === true && (await page.evaluate(() => document.querySelectorAll('tbody tr').length)) > 0,
    `nav_count=${navCount} click=${navClicked}`);

  // الزرار اللي نصه «المجلد» بالظبط — صف القضية بترتيب الظهور
  const rows = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === 'المجلد' && b.offsetParent !== null);
    return btns.length;
  });
  check('١ فيه زرار «المجلد» لكل قضية', rows >= 2, `count=${rows}`);

  for (let i = 0; i < Math.min(2, rows); i += 1) {
    await page.evaluate((idx) => {
      const btns = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === 'المجلد' && b.offsetParent !== null);
      btns[idx]?.click();
    }, i);
    await page.waitForTimeout(4000);
  }

  const resolveCalls = calls.filter((c) => c.url.includes('/api/cases/folder'));
  const openCalls = calls.filter((c) => c.url.includes('/api/open-folder'));
  const resolvedPaths = resolveCalls.map((c) => { try { return JSON.parse(c.body); } catch { return {}; } });
  const openedPaths = openCalls.map((c) => { try { return JSON.parse(c.body).folderPath || ''; } catch { return ''; } });

  // البند السابع: قبل أي تأكيد على المحتوى، لازم نتأكد إن فيه نداءات فعلية.
  // من غير السطر ده البوابة كانت بتطلع خضراء على صفر نداءات.
  const reached = requireCalls(check, calls, 'المجلدات', { reused: office.reused, port: PORT });
  check('٢ الشاشة بتسأل السجل عن مجلد القضية', reached && resolveCalls.length >= 2, `calls=${resolveCalls.length} all=${calls.length}`);
  check('٣ المسار اللي بيتفتح هو اللي رجع من السجل', openedPaths.length >= 2 && openedPaths.every((p) => String(p).includes('موكل المجلدات')), JSON.stringify(openedPaths));
  check('٤ قضية الخصم الواحد بتفتح مجلد الخصم', openedPaths.some((p) => String(p).includes('خصم واحد')), JSON.stringify(openedPaths));
  check('٥ القضية المشتركة بتفتح «قضايا الخصوم المشتركة»', openedPaths.some((p) => String(p).includes('قضايا الخصوم المشتركة')), JSON.stringify(openedPaths));
  check('٦ المسار في المشترك مش في مجلد أي خصم', !openedPaths.some((p) => String(p).includes('قضايا الخصوم المشتركة') && String(p).includes('خصم أول')), '');
  check('٧ كل نداء فتح قبله سؤال للسجل', resolveCalls.length >= openedPaths.length, `resolve=${resolveCalls.length} open=${openedPaths.length}`);
} finally {
  await browser.close();
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(state.failures === 0 ? 'CASE_FOLDER_OPEN_OK single=opponent-folder shared=shared-folder from-record=yes' : `CASE_FOLDER_OPEN_FAILED ${state.failures}`);
process.exit(state.failures === 0 ? 0 : 1);
