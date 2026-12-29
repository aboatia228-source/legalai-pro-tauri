/**
 * عيب محمد (٢٩ ديسمبر ٢:٠٥ ص) على قضية 7738 — الحالتين في نفس الاختبار:
 *
 * ١) قائمة الاعتماد كانت بتعتبر تعديلين متتاليين من نفس المستخدم على نفس
 *    الجهاز «تعارض». القاعدة: التعارض بس بين مصدرين مختلفين.
 * ٢) كارت التعارض كان بيطبع سجل التعديلات (history) كـJSON خام.
 *
 * الاختبار ده بيمشي على المسار الحقيقي: طابور الاقتراحات في السيرفر ←
 * /api/sync/reviews ← الشاشة في متصفح حقيقي.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { makeSeed, sleep, startSeededOffice } from './harness.mjs';

const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const AT2 = '2026-12-12T23:28:01.929Z';
const AT3 = '2026-12-27T22:32:44.882Z';

/** صف المكتب: نفس المستخدم عدّله مرتين على نفس الجهاز (v2 ثم v3). */
const sameSourceHistory = [
  { at: AT2, uid: 'user_1c6f4ca4', deviceId: 'office_main', action: 'updated', version: 2 },
  { at: AT3, uid: 'user_1c6f4ca4', deviceId: 'office_main', action: 'updated', version: 3 },
];

const caseSameSource = {
  id: 'k_7738', caseNo: '7738', title: 'قضية 7738', clientName: 'موكل 7738', client: 'موكل 7738',
  court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', branchId: 'main', lawyerId: 'u_ui',
  version: 3, updatedAt: Date.parse(AT3), updated_by_uid: 'user_1c6f4ca4', updated_by_device: 'office_main',
  history: sameSourceHistory,
};
const staleSameSourceRow = {
  ...caseSameSource, status: 'محجوزة', version: 2, updatedAt: Date.parse(AT2), history: [sameSourceHistory[0]],
};

/** قضية تانية: المكتب عدّلها، وجهاز مختلف بعت نسخة أقدم — تعارض حقيقي. */
const caseRealConflict = {
  id: 'k_conf', caseNo: '9021', title: 'قضية 9021', clientName: 'موكل 9021', client: 'موكل 9021',
  court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', branchId: 'main', lawyerId: 'u_ui',
  version: 4, updatedAt: Date.parse(AT3), updated_by_uid: 'u_ui', updated_by_device: 'office_main',
  history: [{ at: AT3, uid: 'u_ui', deviceId: 'office_main', action: 'updated', version: 4 }],
};
const staleFromPhone = {
  ...caseRealConflict, court: 'محكمة القضاء الإداري', version: 3, updatedAt: Date.parse(AT2),
  history: [
    { at: AT2, uid: 'u_hussam', deviceId: 'ph_hussam', action: 'updated', version: 3 },
    { at: AT2, uid: 'u_hussam', deviceId: 'ph_hussam', action: 'created', version: 1 },
  ],
};

/** حالات الدفع الحقيقي: صفوف موجودة على المكتب بأعلى من نسخة الجهاز. */
const caseLiveSameSource = {
  id: 'k_live', caseNo: '5001', title: 'قضية 5001', client: 'موكل 5001', clientName: 'موكل 5001',
  court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', branchId: 'main', lawyerId: 'u_hussam',
  version: 3, updatedAt: Date.parse(AT3),
  history: [
    { at: AT2, uid: 'u_mgr', deviceId: 'ph_mgr', action: 'updated', version: 2 },
    { at: AT3, uid: 'u_mgr', deviceId: 'ph_mgr', action: 'updated', version: 3 },
  ],
};
const caseLiveCrossSource = {
  id: 'k_live2', caseNo: '5002', title: 'قضية 5002', client: 'موكل 5002', clientName: 'موكل 5002',
  court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', branchId: 'main', lawyerId: 'u_ui',
  version: 3, updatedAt: Date.parse(AT3),
  history: [{ at: AT3, uid: 'u_ui', deviceId: 'office_main', action: 'updated', version: 3 }],
};

const seed = makeSeed({
  role: 'general_manager',
  clients: [],
  cases: [caseSameSource, caseRealConflict, caseLiveSameSource, caseLiveCrossSource],
  sessions: [],
  devices: [],
  extraUsers: [{ uid: 'u_hussam', email: 'hussam@office.example', displayName: 'حسام', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'u_mgr', email: 'mgr@office.example', displayName: 'محمد', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] }],
});
// سجل الجهاز اللي بعت تعديل k_conf: البند القديم اتحفظ من غير اسم صاحب
// التعديل، فالقائمة بتجيبه من سجلات المكتب.
seed.lawyerDevices.push({ deviceId: 'ph_hussam', uid: 'u_hussam', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_hussam', lawyerName: 'حسام', deviceName: 'موبايل حسام', isActive: true, status: 'active', pairedAt: AT2 });

// الطابور زي ما السيرفر بيكتبه وقت الدفع: اقتراح معلّق لكل حالة.
seed.pendingApprovals = [
  { entityType: 'case', recordId: 'k_7738', deviceId: 'office_main', channel: 'general_manager', operation: 'upsert', record: staleSameSourceRow, status: 'pending_review', reason: 'older-version', at: AT3 },
  { entityType: 'case', recordId: 'k_conf', deviceId: 'ph_hussam', channel: 'assistant', operation: 'upsert', record: staleFromPhone, status: 'pending_review', reason: 'older-version', at: AT2 },
];
// بند اتفتح غلط قبل الإصلاح: تعديلين من نفس المصدر — لازم يتقفل.
seed.reviews = [{
  collection: 'cases', id: 'k_7738', baseVersion: 3, baseRow: caseSameSource, status: 'open',
  openedAt: AT3, changeKind: 'update',
  candidates: [{ deviceId: 'office_main', channel: 'general_manager', authorUid: 'user_1c6f4ca4', authorName: '', submittedAt: AT3, row: staleSameSourceRow, fields: [{ field: 'status', oldValue: 'متداولة', newValue: 'محجوزة' }] }],
  fields: [{ field: 'status', oldValue: 'متداولة', newValue: 'محجوزة' }],
}];

// بند بمرشحين على نفس الحقل: الشكل التاني للكارت (جدول الحقل المتعارض).
const caseTwoBids = {
  id: 'k_two', caseNo: '7777', title: 'قضية 7777', clientName: 'موكل 7777', client: 'موكل 7777',
  court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', branchId: 'main', lawyerId: 'u_ui',
  version: 2, updatedAt: Date.parse(AT3),
  history: [{ at: AT3, uid: 'u_ui', deviceId: 'office_main', action: 'updated', version: 2 }],
};
seed.cases.push(caseTwoBids);
seed.reviews.push({
  collection: 'cases', id: 'k_two', baseVersion: 2, baseRow: caseTwoBids, status: 'open', openedAt: AT3, changeKind: 'update',
  conflictFields: ['court'],
  candidates: [
    { deviceId: 'ph_hussam', deviceName: 'موبايل حسام', authorUid: 'u_hussam', authorName: 'حسام', submittedAt: AT2, row: { ...caseTwoBids, court: 'محكمة جنح أسيوط', history: [{ at: AT2, uid: 'u_hussam', deviceId: 'ph_hussam', action: 'updated', version: 2 }] }, fields: [{ field: 'court', oldValue: 'محكمة أسيوط', newValue: 'محكمة جنح أسيوط' }] },
    { deviceId: 'ph_mgr', deviceName: 'موبايل المدير', authorUid: 'u_mgr', authorName: 'محمد', submittedAt: AT3, row: { ...caseTwoBids, court: 'محكمة القضاء الإداري', history: [{ at: AT3, uid: 'u_mgr', deviceId: 'ph_mgr', action: 'updated', version: 3 }] }, fields: [{ field: 'court', oldValue: 'محكمة أسيوط', newValue: 'محكمة القضاء الإداري' }] },
  ],
  fields: [{ field: 'court', oldValue: 'محكمة أسيوط', newValue: 'محكمة جنح أسيوط' }],
});

const dir = `/tmp/apprsame-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4563;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const OFFICE = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
// الجهاز بيدخل بالربط زي التطبيق بالحرف (توكن جهاز حقيقي، مش توكن مزروع).
const tokenRes = await fetch(`${office.base}/api/access/pairing-token`, {
  method: 'POST', headers: OFFICE,
  body: JSON.stringify({ uid: 'u_mgr', role: 'general_manager', branchId: 'main', displayName: 'محمد' }),
});
const tokenBody = await tokenRes.json().catch(() => ({}));
const pairRes = await fetch(`${office.base}/api/access/pair-device`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ deviceId: 'ph_mgr', code: String(tokenBody.pairing?.code || tokenBody.code || ''), token: tokenBody.payload?.token, deviceName: 'موبايل المدير' }),
});
const pairBody = await pairRes.json().catch(() => ({}));
const PHONE = { 'Content-Type': 'application/json', 'x-legalai-device-id': 'ph_mgr', 'x-device-id': 'ph_mgr', Authorization: `Bearer ${String(pairBody.deviceToken || '')}` };

// ١) قائمة الاعتماد: البند الغلط اتقفل، والتعارض الحقيقي ظاهر بفروق حقيقية
const reviewsBody = await (await fetch(`${office.base}/api/sync/reviews`, { headers: OFFICE })).json();
const openIds = (reviewsBody.reviews || []).map((r) => r.id);
const falseItem = (reviewsBody.reviews || []).find((r) => r.id === 'k_7738') || null;
const realItem = (reviewsBody.reviews || []).find((r) => r.id === 'k_conf') || null;
const realFields = (realItem?.candidates || []).flatMap((c) => (c.fields || []).map((f) => f.field));
const decidedIds = (reviewsBody.decided || []).map((r) => `${r.id}:${r.status}`);

// الصفوف زي ما المكتب خزّنها بالحرف (بعد التطبيع): نغيّر حقل واحد بس،
// عشان ما نقعش في بوابة الحقول الأساسية (CASE_CORE_OFFICE_ONLY) بدل الدمج.
const officeView = await (await fetch(`${office.base}/api/sync`, { headers: OFFICE })).json();
const storedLive = (officeView.cases || []).find((c) => c.id === 'k_live') || {};
const storedCross = (officeView.cases || []).find((c) => c.id === 'k_live2') || {};

// ٢) دفع حقيقي من الجهاز: نفس المصدر (نسخة أقدم) مش تعارض
const pushSame = await fetch(`${office.base}/api/sync`, {
  method: 'POST', headers: PHONE,
  body: JSON.stringify({ cases: [{ ...storedLive, status: 'محجوزة', version: 2, updatedAt: Date.parse(AT2), history: [caseLiveSameSource.history[0]] }] }),
});
const pushSameBody = await pushSame.json().catch(() => ({}));

// ٣) دفع حقيقي من الجهاز على صف عدّله المكتب (مصدر مختلف): تعارض لازم يظهر
const pushCross = await fetch(`${office.base}/api/sync`, {
  method: 'POST', headers: PHONE,
  body: JSON.stringify({ cases: [{ ...storedCross, status: 'محجوزة', version: 2, updatedAt: Date.parse(AT2), history: [{ at: AT2, uid: 'u_mgr', deviceId: 'ph_mgr', action: 'updated', version: 2 }] }] }),
});
const pushCrossBody = await pushCross.json().catch(() => ({}));
const afterPush = await (await fetch(`${office.base}/api/sync/reviews`, { headers: OFFICE })).json();
const openAfter = (afterPush.reviews || []).map((r) => r.id);
const liveSameItem = (afterPush.reviews || []).find((r) => r.id === 'k_live') || null;
const liveCrossItem = (afterPush.reviews || []).find((r) => r.id === 'k_live2') || null;

// ٤) الشاشة نفسها: الكارت بكلام عربي، مفيش JSON خام
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32' }; });
await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const clickTab = async () => {
  const direct = page.getByRole('button', { name: 'قائمة الاعتماد', exact: false }).first();
  if (await direct.count().catch(() => 0)) { await direct.click({ timeout: 4000 }).catch(() => {}); return true; }
  const more = page.getByRole('button', { name: 'المزيد', exact: false }).first();
  if (await more.count().catch(() => 0)) {
    await more.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(1200);
    const inside = page.getByText('قائمة الاعتماد', { exact: false }).first();
    if (await inside.count().catch(() => 0)) { await inside.click({ timeout: 4000 }).catch(() => {}); return true; }
  }
  return false;
};
const clicked = await clickTab();
await page.waitForTimeout(3500);
const items = page.locator('[data-approval-item]');
const itemCount = await items.count();
const texts = [];
for (let i = 0; i < itemCount; i += 1) texts.push((await items.nth(i).innerText()).replace(/\s+/g, ' ').trim());
const bodyText = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '));
const jsonLeak = /\{"at"|\["|"uid"|"deviceId"|history|fieldAudit/.test(bodyText);
const screenshot = `${SHOTS}/approval-card-fixed.png`;
const secondShot = `${SHOTS}/approval-card-2-fixed.png`;
if (itemCount > 0) await items.nth(0).screenshot({ path: screenshot });
if (itemCount > 1) await items.nth(1).screenshot({ path: secondShot });
if (itemCount > 2) await items.nth(2).screenshot({ path: `${SHOTS}/approval-card-3-fixed.png` });
const fullShot = `${SHOTS}/approval-list-fixed.png`;
await page.screenshot({ path: fullShot });
await browser.close();

const report = {
  list: {
    openIds,
    falseItemPresent: Boolean(falseItem),
    realItemPresent: Boolean(realItem),
    realFields,
    decidedIds,
  },
  push: {
    sameSourceStatus: pushSame.status,
    sameSourceRejected: (pushSameBody?.rejectedReasons || []).map((x) => x.error),
    sameSourceOpenedReview: Boolean(liveSameItem),
    crossSourceStatus: pushCross.status,
    crossSourceRejected: (pushCrossBody?.rejectedReasons || []).map((x) => x.error),
    crossSourceOpenedReview: Boolean(liveCrossItem),
    openAfter,
  },
  ui: { clicked, itemCount, jsonLeak, texts, screenshot, fullShot },
};
console.log(JSON.stringify(report, null, 1));

const ok = Boolean(office.officeUiSecret) && !report.list.falseItemPresent && report.list.realItemPresent
  && !report.list.realFields.includes('history') && !report.list.realFields.includes('fieldAudit')
  && !report.list.decidedIds.some((id) => id.startsWith('k_7738:'))
  && report.push.sameSourceRejected.length === 0 && !report.push.sameSourceOpenedReview
  && report.push.crossSourceOpenedReview
  && report.ui.itemCount > 0 && !report.ui.jsonLeak;
process.exit(ok ? 0 : 1);
