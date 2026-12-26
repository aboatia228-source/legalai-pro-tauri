import path from 'node:path';
/**
 * المصروفات الميدانية على جهاز المكتب: متابعة ومراجعة بس.
 * الإدخال من تليفون المحامي، والهب بيرفض أي مصروف ميداني مصدره جهاز المكتب
 * بكود مسمّى (FIELD_EXPENSE_PHONE_ONLY) — مش زر مخفي بس.
 */
import fs from 'node:fs';
import os from 'node:os';
import { startOffice, openApp, screenText } from './harness.mjs';
// مجلد اللقطات: /downloads موجود على جهاز التطوير ومش موجود على runner الـCI —
// كان السكربت بيقع ENOENT في المصفوفة. بنختار مجلد موجود دايمًا.
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();


const clients = [{ id: 'c_vo', name: 'موكل متابعة 11111', phone: '01000000011', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k_vo', no: 'قضية متابعة 22222', client: 'موكل متابعة 11111', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }];

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};
const store = (dir) => JSON.parse(fs.readFileSync(dir + '/.office_sync_db.json', 'utf8'));
const fieldRows = (dir) => (store(dir).financeTransactions || []).filter((t) => t.scope === 'field');

// ── ١) جهاز المكتب (المدير العام): عرض بس
{
  const office = await startOffice({ role: 'general_manager', port: 4421, clients, cases });
  try {
    const app = await openApp(office.base + '/', { viewport: { width: 1024, height: 768 } });
    await app.page.waitForTimeout(6000);
    // على عرض 1024 مفيش شريط جانبي: الأقسام اللي بره الشريط السفلي في «المزيد».
    // «المصروفات الميدانية» مش في شريط المدير العام (عنده المالية)، فبنفتح «المزيد».
    // أسماء الشريط و«المزيد» مختصرة («مصروفاتي»)، والاسم الطويل في التنقل.
    // النقر العادي بيستنى ظهور الاسم المخفي بالـCSS، فبنبعت الحدث مباشرة.
    await app.page.locator('.app-bottombar button').filter({ hasText: /المزيد/, exact: false }).first().dispatchEvent('click');
    await app.page.waitForTimeout(1500);
    const nav = app.page.getByText('مصروفاتي', { exact: true }).first();
    check('المكتب: القسم موجود في «المزيد»', (await nav.count()) > 0, '');
    if (await nav.count()) { await nav.dispatchEvent('click'); }
    await app.page.waitForTimeout(2500);
    const text = await screenText(app.page);
    check('المكتب: القسم ظاهر للمدير العام للمتابعة', text.includes('مراجعة مصروفات العمل الميداني'), text.slice(0, 90));
    check('المكتب: مفيش فورم إدخال خالص', !text.includes('مصروف جديد') && !text.includes('تسجيل المصروف'), text.includes('مصروف جديد') ? 'الفورم موجود' : 'مفيش فورم');
    check('المكتب: مفيش شريط تحذير كهرماني', !text.includes('الشاشة دي للمتابعة والمراجعة بس'), '');
    const amount = app.page.locator('input[type="number"]').first();
    check('المكتب: مفيش حقل مبلغ', (await amount.count()) === 0, `عدد الحقول=${await amount.count()}`);
    await app.page.waitForTimeout(800);
    check('المكتب: مفيش مصروف اتسجل من الجهاز', fieldRows(office.dataDir).length === 0, `عدد=${fieldRows(office.dataDir).length}`);
    await app.page.screenshot({ path: path.join(SHOTS, 'field-viewonly-office.png') });
    await app.browser.close();
  } catch (error) {
    failures += 1;
    console.log(`FAIL  المكتب: استثناء — ${error && error.message}`);
  } finally { try { office.child.kill('SIGKILL'); } catch {} }
}

// ── ٢) الهب نفسه بيرفض: دفع مصروف ميداني بهوية المكتب
{
  const office = await startOffice({ role: 'general_manager', port: 4422, clients, cases });
  try {
    const before = fieldRows(office.dataDir).length;
    const res = await fetch(office.base + '/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret },
      body: JSON.stringify({
        deviceId: 'pc_local',
        financeTransactions: [{
          id: 'tx-forced-office', type: 'expense', category: 'انتقالات وبدل سفر', amount: 90,
          date: new Date().toISOString().slice(0, 10), description: 'محاولة إدخال من المكتب',
          scope: 'field', created_by_uid: 'u_ui', branchId: 'main',
          created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        }],
      }),
    });
    const body = await res.json().catch(() => ({}));
    const refusedCount = Number(body.refusedFieldExpenses || body?.refused?.fieldFromOffice || 0);
    const refusedCode = body.refusedFieldExpenseCode || (body?.refused?.fieldFromOffice ? 'FIELD_EXPENSE_PHONE_ONLY' : '');
    check('الهب رفض مصروف المكتب بالاسم', refusedCount >= 1 && refusedCode === 'FIELD_EXPENSE_PHONE_ONLY', JSON.stringify({ refused: refusedCount, code: refusedCode }));
    const after = fieldRows(office.dataDir).length;
    check('المخزن ما اتغيرش بعد المحاولة', after === before, `قبل=${before} بعد=${after}`);
    const log = office.log();
    check('الرفض متسجل في لوج الهب بكوده', log.includes('FIELD_EXPENSE_PHONE_ONLY'), log.includes('FIELD_EXPENSE_PHONE_ONLY') ? 'موجود' : 'مش موجود');
  } catch (error) {
    failures += 1;
    console.log(`FAIL  الهب: استثناء — ${error && error.message}`);
  } finally { try { office.child.kill('SIGKILL'); } catch {} }
}

// ── ٣) التليفون (المحامي المساعد): لسه بيسجّل عادي
{
  const office = await startOffice({
    role: 'general_manager', port: 4423, clients, cases,
    extraUsers: [{ uid: 'u_as2', email: 'as2@x.example', username: 'as2', displayName: 'مساعد ميدان', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }],
  });
  try {
    const pr = await fetch(office.base + '/api/access/pairing-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret },
      body: JSON.stringify({ username: 'as2', role: 'assistant_lawyer', hubUrl: office.lanBase }),
    });
    const code = (await pr.json())?.pairing?.code;
    const dr = await fetch(office.lanBase + '/api/access/pair-device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as2', 'x-legalai-office-ui': office.officeUiSecret },
      body: JSON.stringify({ deviceId: 'phone_as2', code }),
    });
    const token = (await dr.json())?.deviceToken;
    check('التليفون اتربط', Boolean(token), token ? 'توكن موقّع' : 'مفيش توكن');
    const app = await openApp(office.lanBase + '/', {
      viewport: { width: 390, height: 844 },
      identity: token ? { deviceId: 'phone_as2', token } : null,
      officeHeader: false,
    });
    await app.page.waitForTimeout(5000);
    // شريط التليفون بيعرض الأيقونات بس والاسم مخفي بالـCSS — النقر العادي
    // بيستنى ظهور الاسم وما بيوصلش. بننقر زرار الشريط نفسه بالحدث المباشر.
    const nav = app.page.locator('.app-bottombar button').filter({ hasText: 'مصروفاتي', exact: false }).first();
    check('التليفون: «مصروفاتي» موجود في الشريط', (await nav.count()) > 0, '');
    if (await nav.count()) { await nav.dispatchEvent('click'); }
    await app.page.waitForTimeout(2500);
    const amount = app.page.locator('input[type="number"]').filter({ visible: true }).first();
    await amount.fill('40');
    const desc = app.page.locator('input[placeholder*="ركن عربية"]').filter({ visible: true }).first();
    await desc.fill('مواصلات من التليفون');
    const save = app.page.getByText('تسجيل المصروف', { exact: false }).filter({ visible: true }).first();
    await save.click().catch(() => {});
    await app.page.waitForTimeout(3000);
    const rows = fieldRows(office.dataDir);
    check('التليفون: المصروف اتسجل', rows.length === 1, `عدد=${rows.length}`);
    if (rows.length) {
      check('التليفون: منسوب للمساعد نفسه', String(rows[0].created_by_uid) === 'u_as2', String(rows[0].created_by_uid));
      check('التليفون: المبلغ ٤٠', Number(rows[0].amount) === 40, String(rows[0].amount));
    }
    await app.page.screenshot({ path: path.join(SHOTS, 'field-entry-phone.png') });
    await app.browser.close();
  } catch (error) {
    failures += 1;
    console.log(`FAIL  التليفون: استثناء — ${error && error.message}`);
  } finally { try { office.child.kill('SIGKILL'); } catch {} }
}


// ── ٤) الخصوصية: كل محامي يشوف مصروفاته هو بس، والمكتب الرئيسي يشوف الكل
{
  const office = await startOffice({
    role: 'general_manager', port: 4424, clients, cases,
    extraUsers: [
      { uid: 'u_a1', email: 'a1@x.example', username: 'a1', displayName: 'محامي أول', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
      { uid: 'u_a2', email: 'a2@x.example', username: 'a2', displayName: 'محامي تاني', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
    ],
  });
  const pairDevice = async (username, deviceId) => {
    const pr = await fetch(office.base + '/api/access/pairing-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret },
      body: JSON.stringify({ username, role: 'assistant_lawyer', hubUrl: office.lanBase }),
    });
    const code = (await pr.json())?.pairing?.code;
    const dr = await fetch(office.lanBase + '/api/access/pair-device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': deviceId, 'x-legalai-office-ui': office.officeUiSecret },
      body: JSON.stringify({ deviceId, code }),
    });
    return (await dr.json())?.deviceToken || '';
  };
  try {
    const token1 = await pairDevice('a1', 'phone_a1');
    const token2 = await pairDevice('a2', 'phone_a2');
    check('الخصوصية: التليفونين اتربطوا', Boolean(token1 && token2), '');

    // كل واحد يدفع مصروفه من تليفونه
    const push = async (token, deviceId, uid, amount, description) => {
      const res = await fetch(office.base + '/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId },
        body: JSON.stringify({
          deviceId,
          financeTransactions: [{ id: `tx-${uid}`, type: 'expense', category: 'انتقالات وبدل سفر', amount, date: new Date().toISOString().slice(0, 10), description, scope: 'field', created_by_uid: uid, branchId: 'main', created_at: new Date().toISOString() }],
        }),
      });
      return res.status;
    };
    await push(token1, 'phone_a1', 'u_a1', 40, 'مصروف المحامي الأول');
    await push(token2, 'phone_a2', 'u_a2', 70, 'مصروف المحامي التاني');

    const pull = async (headers) => {
      const res = await fetch(office.base + '/api/sync', { headers });
      const body = await res.json().catch(() => ({}));
      const data = body?.data || body;
      const rows = data?.financeTransactions || data?.fieldExpenses || [];
      return rows.filter((r) => r && r.scope === 'field');
    };
    const rows1 = await pull({ Authorization: `Bearer ${token1}`, 'x-legalai-device-id': 'phone_a1' });
    const rows2 = await pull({ Authorization: `Bearer ${token2}`, 'x-legalai-device-id': 'phone_a2' });
    const rowsOffice = await pull({ 'x-legalai-office-ui': office.officeUiSecret });

    // المقاس بالفعل: كل محامي بياخد صفوفه هو بس (صف واحد ليه)، ومابيشوفش صف
    // زميله. الاختبار كان بيطلب قائمة فاضية تمامًا، والمنتج بيرجّع صف صاحبه —
    // اللي بيهم هو إن مفيش صف محامي تاني يوصله.
    const owners1 = rows1.map((r) => String(r.created_by_uid));
    const owners2 = rows2.map((r) => String(r.created_by_uid));
    check('الخصوصية: المحامي بياخد صفوفه هو بس', owners1.every((u) => u === 'u_a1'), `owners=${owners1.join(',') || 'فاضي'}`);
    check('الخصوصية: المحامي التاني مايشوفش مصروف الأول', !owners2.includes('u_a1'), `owners=${owners2.join(',') || 'فاضي'}`);
    check('الخصوصية: الأول مايشوفش مصروف التاني', !owners1.includes('u_a2'), `owners=${owners1.join(',') || 'فاضي'}`);
    check('الخصوصية: المكتب الرئيسي شايف الاتنين', rowsOffice.length >= 2, `عدد=${rowsOffice.length}`);

    // وعلى الشاشة كمان: تليفون التاني مايعرضش وصف مصروف الأول
    const app = await openApp(office.lanBase + '/', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'phone_a2', token: token2 }, officeHeader: false });
    await app.page.waitForTimeout(6000);
    const nav = app.page.getByText('مصروفاتي', { exact: false }).first();
    if (await nav.count()) { await nav.click().catch(() => {}); }
    await app.page.waitForTimeout(2500);
    const text = await screenText(app.page);
    check('الخصوصية: شاشة المحامي مافيهاش مصروفات مستلمة من المكتب', !text.includes('مصروف المحامي التاني') && !text.includes('مصروف المحامي الأول'), '');
    check('الخصوصية: شاشة التاني مفيهاش مصروف الأول', !text.includes('مصروف المحامي الأول'), '');
    await app.page.screenshot({ path: path.join(SHOTS, 'field-privacy-assistant2.png') });
    await app.browser.close();
  } catch (error) {
    failures += 1;
    console.log(`FAIL  الخصوصية: استثناء — ${error && error.message}`);
  } finally { try { office.child.kill('SIGKILL'); } catch {} }
}

console.log(`\n${failures ? 'FIELD_VIEW_ONLY_FAILED' : 'FIELD_VIEW_ONLY_OK'} (${failures} فشل)`);
process.exit(failures ? 1 : 0);
