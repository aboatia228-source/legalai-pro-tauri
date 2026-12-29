/**
 * قائمة الاعتماد على تليفون مربوط — بالدور.
 *
 * العيب اللي اتقاس: تليفون مربوط كمدير عام بيفتح «قائمة الاعتماد» فيرد المكتب
 * 403. السبب إن الشاشة كانت بتنده `/api/sync/reviews` من غير هوية الجهاز
 * (معرّف + توكن)، والمكتب مش عارف مين بيسأل، فبيرفض.
 *
 * السكربت ده بيقيس الحاجتين على تليفون حقيقي في متصفح (٣٩٠ بكسل):
 *  ١) المدير العام: القائمة بتفتح والبنود بتبان، والنقطة في البار العلوي ظاهرة.
 *  ٢) بعد القرار: النقطة بتختفي والشاشة تقول «مفيش تعديلات مستنية» بكلام مفهوم.
 *  ٣) المحامي المساعد: مفيش زر في البار، ومفيش بند في «المزيد»، ومفيش كارت خطأ.
 *  ٤) من غير هوية: 401 (مش مربوط)، مش 403.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { makeSeed, sleep, startSeededOffice } from './harness.mjs';

const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const CHANNEL_OF_ROLE = { general_manager: 1, assistant_lawyer: 2 };
const mint = (device) => {
  const payload = {
    v: 1,
    d: device.deviceId,
    u: device.uid,
    r: device.role,
    b: 'main',
    c: CHANNEL_OF_ROLE[device.role] || 2,
    iat: Date.now(),
    n: crypto.randomBytes(9).toString('hex'),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_KEY).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
};

const devices = [
  { deviceId: 'ph_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'محمد', deviceName: 'تليفون المدير', isActive: true, status: 'active' },
  { deviceId: 'ph_law', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'حسام', deviceName: 'تليفون المحامي', isActive: true, status: 'active' },
];
const tokens = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
seed.deviceTokenKey = TOKEN_KEY;
seed.users = [
  ...seed.users,
  { uid: 'u_gm', email: 'gm@office.example', displayName: 'محمد', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['ph_gm'] },
  { uid: 'u_law', email: 'law@office.example', displayName: 'حسام', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: ['ph_law'] },
];
const caseRow = { id: 'case_phone_1', no: '1847', client: 'موكل القضية', court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', version: 3 };
seed.cases = [caseRow];
seed.lawyerDevices = [
  ...seed.lawyerDevices,
  ...devices.map((d) => ({ ...d, authToken: tokens[d.deviceId] })),
];
seed.reviews = [{
  collection: 'cases',
  id: caseRow.id,
  baseVersion: 3,
  baseRow: caseRow,
  status: 'open',
  openedAt: new Date().toISOString(),
  changeKind: 'update',
  candidates: [{
    deviceId: 'ph_law',
    authorName: 'حسام',
    deviceName: 'تليفون المحامي',
    submittedAt: new Date().toISOString(),
    row: { ...caseRow, caseType: 'تجاري' },
    fields: [{ field: 'caseType', oldValue: 'مدني', newValue: 'تجاري' }],
  }],
}];

const dir = `/tmp/approvalsphone-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4733;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

const call = async (route, { token, deviceId, method = 'GET', body } = {}) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (deviceId) { headers['x-legalai-device-id'] = deviceId; headers['x-device-id'] = deviceId; }
  const res = await fetch(base + route, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
};

async function openPhone(role, deviceId) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(({ id, token, hub }) => {
    window.localStorage.setItem('legalai_device_id', id);
    window.localStorage.setItem('legalai_device_token', token);
    window.localStorage.setItem('legalai_auth_token', token);
    window.localStorage.setItem('legalai_hub_url', hub);
  }, { id: deviceId, token: tokens[deviceId], hub: base });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  await page.goto(`${base}/?phone=1&test_role=${role}`, { waitUntil: 'domcontentloaded' });
  await sleep(6500);
  return { browser, ctx, page, errors };
}

try {
  // ── المكتب: الحارس بيفرّق بين «مش مربوط» و«مش من حقه» ────────────────────
  const anon = await call('/api/sync/reviews');
  check('جهاز مجهول: 401 مش 403', anon.status === 401 && anon.json?.error === 'UNAUTHENTICATED', `status=${anon.status} error=${anon.json?.error}`);
  const anonCount = await call('/api/sync/reviews/count');
  check('عدّاد لجهاز مجهول: 401', anonCount.status === 401, `status=${anonCount.status}`);

  const lawyerApi = await call('/api/sync/reviews', { token: tokens.ph_law, deviceId: 'ph_law' });
  check('المحامي: المكتب بيرفض القائمة (403)', lawyerApi.status === 403 && lawyerApi.json?.error === 'APPROVALS_OFFICE_ONLY', `status=${lawyerApi.status}`);

  const gmApi = await call('/api/sync/reviews', { token: tokens.ph_gm, deviceId: 'ph_gm' });
  check('المدير العام بهويته: القائمة بتفتح', gmApi.status === 200 && Array.isArray(gmApi.json?.reviews) && gmApi.json.reviews.length === 1, `status=${gmApi.status} open=${gmApi.json?.reviews?.length}`);

  const gmCount = await call('/api/sync/reviews/count', { token: tokens.ph_gm, deviceId: 'ph_gm' });
  check('عدّاد المكتب للمدير العام: 1', gmCount.status === 200 && gmCount.json?.count === 1, `status=${gmCount.status} count=${gmCount.json?.count}`);

  // ── التليفون: مدير عام ───────────────────────────────────────────────────
  const gm = await openPhone('general_manager', 'ph_gm');
  const gmButton = await gm.page.locator('[data-approvals-button]').count();
  const gmDot = await gm.page.locator('[data-approvals-dot]').count();
  check('تليفون المدير: زر القائمة في البار العلوي', gmButton === 1, `buttons=${gmButton}`);
  check('تليفون المدير: النقطة ظاهرة وفيه بند مستني', gmDot === 1, `dots=${gmDot}`);
  await gm.page.locator('header, .app-topbar, [data-topbar]').first().screenshot({ path: `${SHOTS}/approvals-phone-topbar-gm.png` }).catch(() => {});

  await gm.page.locator('[data-approvals-button]').first().click({ timeout: 8000 });
  await sleep(3000);
  const gmItems = await gm.page.locator('[data-approval-item]').count();
  const gmError = await gm.page.locator('[data-approval-error]').count();
  check('تليفون المدير: البند ظاهر في القائمة', gmItems === 1, `items=${gmItems}`);
  check('تليفون المدير: مفيش كارت خطأ', gmError === 0, `errors=${gmError}`);
  await gm.page.screenshot({ path: `${SHOTS}/approvals-phone-gm.png`, fullPage: true });

  // ── القرار: البند بيتحسم والنقطة بتختفي ──────────────────────────────────
  const decide = await call('/api/sync/reviews/decide', {
    token: tokens.ph_gm,
    deviceId: 'ph_gm',
    method: 'POST',
    body: { collection: 'cases', id: caseRow.id, approveDeviceId: 'ph_law' },
  });
  check('قرار المدير من التليفون: اتعتمد', decide.status === 200 && decide.json?.status === 'approved', `status=${decide.status} decision=${decide.json?.status}`);

  await gm.page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(6000);
  const gmDotAfter = await gm.page.locator('[data-approvals-dot]').count();
  check('بعد القرار: النقطة اختفت', gmDotAfter === 0, `dots=${gmDotAfter}`);
  await gm.page.locator('[data-approvals-button]').first().click({ timeout: 8000 });
  await sleep(2500);
  const emptyCard = await gm.page.locator('[data-approval-empty]').count();
  const purpose = await gm.page.locator('[data-approval-purpose]').count();
  check('بعد القرار: شاشة «مفيش تعديلات» + شرح القائمة', emptyCard === 1 && purpose === 1, `empty=${emptyCard} purpose=${purpose}`);
  await gm.page.screenshot({ path: `${SHOTS}/approvals-phone-gm-empty.png`, fullPage: true });
  await gm.browser.close();

  // ── التليفون: محامي ─────────────────────────────────────────────────────
  const law = await openPhone('assistant_lawyer', 'ph_law');
  const lawButton = await law.page.locator('[data-approvals-button]').count();
  check('تليفون المحامي: مفيش زر قائمة الاعتماد', lawButton === 0, `buttons=${lawButton}`);
  const more = law.page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: /^المزيد$/, exact: true });
  if (await more.count().catch(() => 0)) {
    await more.first().click({ timeout: 5000 }).catch(() => {});
    await sleep(1200);
  }
  const lawEntry = await law.page.getByText('قائمة الاعتماد', { exact: true }).count();
  const lawError = await law.page.locator('[data-approval-error]').count();
  check('تليفون المحامي: «قائمة الاعتماد» مش في «المزيد»', lawEntry === 0, `entries=${lawEntry}`);
  check('تليفون المحامي: مفيش كارت خطأ 403', lawError === 0, `errors=${lawError}`);
  await law.page.screenshot({ path: `${SHOTS}/approvals-phone-lawyer-more.png`, fullPage: true });
  await law.browser.close();

  const lawCount = await call('/api/sync/reviews/count', { token: tokens.ph_law, deviceId: 'ph_law' });
  check('عدّاد المحامي مرفوض من المكتب (403)', lawCount.status === 403, `status=${lawCount.status}`);
} finally {
  office.stop?.();
}

const failed = results.filter((r) => !r.ok);
console.log(`\nAPPROVAL_PHONE ${failed.length === 0 ? 'OK' : 'FAIL'} ${results.length - failed.length}/${results.length}`);
if (failed.length) process.exit(1);
