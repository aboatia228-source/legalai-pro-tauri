/**
 * إثبات صلاحيات المزامنة على المسار الحقيقي.
 *
 * بيغطي:
 *   F — المصروف الميداني: بيتسجل من المحامي بس، والقاعدة تتبع هوية الحساب
 *       مش مصدر الطلب (واجهة المكتب ولا هاتف مربوط).
 *   R — الدور والتعطيل والإلغاء بيتقروا من مخزن المكتب في كل طلب.
 *   R6 — الطلب المرفوض ما بيغيّرش صف الجهاز.
 *   R7 — جهاز حسابه بدور مش معروف بيتقفل عند البوابة، مش بيفضل شغال بدور الصف.
 *
 * التشغيل: node scripts/uitest/permissions-live-proof.mjs
 * بيحتاج dist مبني. بيشتغل على نسخة مؤقتة من الستور، مش على بيانات حقيقية.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { makeSeed } from './harness.mjs';
import { patchListenAddress } from './testListen.mjs';

const lanIp = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';
let pass = 0;
let fail = 0;
const state = { failures: 0 };
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`); }
  else { fail += 1; state.failures += 1; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const KEY = crypto.randomBytes(32).toString('hex');
const mint = (d, c, r) => {
  const p = { v: 1, d: d.deviceId, u: d.uid || '', r: r ?? d.role ?? '', b: d.branchId || 'main', c, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
  return `lai1.${body}.${crypto.createHmac('sha256', KEY).update(body).digest('base64url')}`;
};

const clients = [{ id: 'c1', name: 'موكل رئيسي', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k1', no: 'قضية 1', client: 'موكل رئيسي', court: 'أسيوط', status: 'متداولة', branchId: 'main', assigned_to: [{ uid: 'u_law', name: 'محامي' }] }];
const financeTransactions = [
  { id: 'f_office', type: 'expense', amount: 50, branchId: 'main', date: '2026-12-18', description: 'مصروف مكتب' },
  { id: 'f_law', scope: 'field', device_type: 'mobile', type: 'expense', amount: 120, lawyerId: 'u_law', branchId: 'main', date: '2026-12-18', description: 'انتقال' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_off', username: 'off', displayName: 'المكتب', role: 'office', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_bad', username: 'bad', displayName: 'دور قديم', role: 'branch_manager', branchId: 'main', isActive: true },
];
const baseSeed = () => {
  const s = makeSeed({ role: 'general_manager', clients, cases, sessions: [], devices: [], extraUsers, branches: [{ id: 'main', name: 'الرئيسي' }] });
  s.deviceTokenKey = KEY;
  s.financeTransactions = JSON.parse(JSON.stringify(financeTransactions));
  return s;
};

const PORT = 5600 + Math.floor(Math.random() * 60);
const dir = `/tmp/probe-perm-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const storePath = `${dir}/.office_sync_db.json`;
const loop = `http://127.0.0.1:${PORT}`;
// عنوان LAN للاختبارات المعتادة؛ اختبار no-token أدناه لا يستخدم loopback كبديل.
const lan = lanIp ? `http://${lanIp}:${PORT}` : loop;
const readStore = () => JSON.parse(fs.readFileSync(storePath, 'utf8'));
const writeStore = (s) => { fs.writeFileSync(storePath, JSON.stringify(s, null, 2)); patchListenAddress(storePath); };

let child = null;
const waitHealth = async () => {
  for (let i = 0; i < 200; i += 1) {
    try { const r = await fetch(`${loop}/api/health`); if (r.ok) return; } catch { /* لسه */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('الخادم ما قامش');
};
const boot = async () => {
  child = spawn('node', ['dist/server.cjs'], {
    cwd: new URL('../..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: 'ignore',
  });
  await waitHealth();
};
const stop = async () => {
  if (!child) return;
  child.kill('SIGKILL');
  child = null;
  await new Promise(r => setTimeout(r, 350));
};
const restart = async (mutate) => {
  await stop();
  const s = readStore();
  mutate?.(s);
  writeStore(s);
  await boot();
};

const H = (t, d) => ({ Authorization: `Bearer ${t}`, 'x-legalai-device-id': d });
const getSync = async (t, d) => { const r = await fetch(lan + '/api/sync', { headers: H(t, d) }); return { status: r.status, j: await r.json().catch(() => ({})) }; };
const postSync = async (t, d, body) => { const r = await fetch(lan + '/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', ...H(t, d) }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) }; };
const postOffice = async (secret, body) => { const r = await fetch(loop + '/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': secret }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) }; };
const rows = (j) => ['clients', 'cases', 'sessions', 'financeTransactions', 'fieldExpenses'].reduce((n, k) => n + (Array.isArray(j[k]) ? j[k].length : 0), 0);
const deviceRow = (id) => (readStore().lawyerDevices || []).find(d => d.deviceId === id);
const fieldStored = (id) => {
  const s = readStore();
  return [...(s.financeTransactions || []), ...(s.fieldExpenses || []), ...(s.field_expenses || [])].some(r => r && r.id === id);
};

try {
writeStore(baseSeed());
await boot();
const secret = fs.readFileSync(`${dir}/.office_ui_secret`, 'utf8').trim();

// ربط حقيقي: pairing-token من المكتب ← pair-device من الجهاز
const tokens = {};
for (const [uid, deviceId] of [['u_gm', 'pc_gm'], ['u_off', 'pc_off'], ['u_law', 'ph_law']]) {
  const t = await fetch(loop + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': secret }, body: JSON.stringify({ uid }) });
  const tj = await t.json().catch(() => ({}));
  const p = await fetch(lan + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, code: tj?.pairing?.code }) });
  const pj = await p.json().catch(() => ({}));
  tokens[deviceId] = pj.deviceToken || '';
}
check('تمهيد: تلات أجهزة اتريطوا', Boolean(tokens.pc_gm && tokens.pc_off && tokens.ph_law), `gm=${Boolean(tokens.pc_gm)} off=${Boolean(tokens.pc_off)} law=${Boolean(tokens.ph_law)}`);

// ===== F — المصروف الميداني =====
console.log('\nF) المصروف الميداني — القاعدة تتبع هوية الحساب');
const f1 = await postOffice(secret, { financeTransactions: [{ id: 'f_f1', scope: 'field', type: 'expense', amount: 10, branchId: 'main', date: '2026-12-21' }] });
check('F1 واجهة المكتب: مرفوض بالكود ومش متخزن', f1.status === 200 && f1.j.refused?.fieldFromOffice === 1 && !fieldStored('f_f1'), `status=${f1.status} code=${f1.j.error || '-'} fieldFromOffice=${f1.j.refused?.fieldFromOffice ?? '-'} متخزن=${fieldStored('f_f1')}`);
const f2 = await postSync(tokens.pc_off, 'pc_off', { deviceId: 'pc_off', financeTransactions: [{ id: 'f_f2', scope: 'field', type: 'expense', amount: 10, branchId: 'main', date: '2026-12-21' }] });
check('F2 جهاز حساب مكتب: مرفوض بالكود ومش متخزن', f2.status === 200 && f2.j.refused?.fieldFromOffice === 1 && !fieldStored('f_f2'), `status=${f2.status} code=${f2.j.error || '-'} fieldFromOffice=${f2.j.refused?.fieldFromOffice ?? '-'} متخزن=${fieldStored('f_f2')}`);
const f3 = await postSync(tokens.pc_gm, 'pc_gm', { deviceId: 'pc_gm', financeTransactions: [{ id: 'f_f3', scope: 'field', type: 'expense', amount: 10, branchId: 'main', date: '2026-12-21' }] });
check('F3 جهاز حساب مدير عام: مرفوض بالكود ومش متخزن', f3.status === 200 && f3.j.refused?.fieldFromOffice === 1 && !fieldStored('f_f3'), `status=${f3.status} code=${f3.j.error || '-'} fieldFromOffice=${f3.j.refused?.fieldFromOffice ?? '-'} متخزن=${fieldStored('f_f3')}`);
const f5 = await postSync(tokens.ph_law, 'ph_law', { deviceId: 'ph_law', financeTransactions: [{ id: 'f_f5', scope: 'field', type: 'expense', amount: 10, branchId: 'main', date: '2026-12-21' }] });
check('F5 جهاز محامي: مقبول ومتخزن ومفيش رفض ميداني', f5.status === 200 && fieldStored('f_f5') && !f5.j.refused?.fieldFromOffice, `status=${f5.status} code=${f5.j.error || '-'} متخزن=${fieldStored('f_f5')} fieldFromOffice=${f5.j.refused?.fieldFromOffice ?? '-'}`);
// F4: واجهة المكتب مالهاش هوية «مدير عام» أصلًا — resolveActor بيرجّع
// OFFICE_AUTHORITY_PROFILE (role='office') لأي طلب عليه السر، حتى لو معاه
// معرّف جهاز المدير. فالحكم واحد: مرفوض.
const f4res = await fetch(loop + '/api/sync', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': secret, 'x-legalai-device-id': 'pc_gm' },
  body: JSON.stringify({ deviceId: 'pc_gm', financeTransactions: [{ id: 'f_f4', scope: 'field', type: 'expense', amount: 10, branchId: 'main', date: '2026-12-21' }] }),
});
const f4j = await f4res.json().catch(() => ({}));
check('F4 واجهة المكتب (حتى مع معرّف جهاز المدير): مرفوض بالكود ومش متخزن', f4res.status === 200 && f4j.refused?.fieldFromOffice === 1 && !fieldStored('f_f4'), `status=${f4res.status} fieldFromOffice=${f4j.refused?.fieldFromOffice ?? '-'} متخزن=${fieldStored('f_f4')}`);

// S1/S2: جسم الطلب مش مصدر هوية — actor.source='office' في الدفعة مالوش سلطة.
const clientBefore = JSON.stringify((readStore().clients || []).find(c => c.id === 'c1'));
const s1 = await postSync(tokens.ph_law, 'ph_law', { deviceId: 'ph_law', actor: { source: 'office' }, clients: [{ id: 'c1', name: 'اسم من actor مزوّر', branchId: 'main' }] });
const clientAfter = JSON.stringify((readStore().clients || []).find(c => c.id === 'c1'));
check('S1 actor.source=office في الجسم ما بيدّيش سلطة مكتب (تعديل موكل مرفوض)', s1.status === 200 && s1.j.refused?.clientData === 1 && clientBefore === clientAfter, `status=${s1.status} clientData=${s1.j.refused?.clientData ?? '-'} مخزن مطابق=${clientBefore === clientAfter}`);
const caseBefore = JSON.stringify((readStore().cases || []).find(c => c.id === 'k1'));
const s2 = await postSync(tokens.ph_law, 'ph_law', { deviceId: 'ph_law', actor: { source: 'office' }, cases: [{ ...(readStore().cases || []).find(c => c.id === 'k1'), court: 'محكمة مزوّرة' }] });
const caseAfter = JSON.stringify((readStore().cases || []).find(c => c.id === 'k1'));
check('S2 actor.source=office في الجسم ما بيفكّش قيد القضية الأساسية', s2.status === 200 && s2.j.refused?.caseCore === 1 && caseBefore === caseAfter, `status=${s2.status} caseCore=${s2.j.refused?.caseCore ?? '-'} مخزن مطابق=${caseBefore === caseAfter}`);

const f6 = await getSync(tokens.pc_off, 'pc_off');
const f6field = (f6.j.fieldExpenses || []).map(r => r.id);
check('F6 المكتب بيقرا مصاريف المحامين الميدانية', f6.status === 200 && f6field.includes('f_law') && f6field.includes('f_f5'), `status=${f6.status} field=${f6field.join(',')}`);

// ===== R6 — الطلب المرفوض ما بيغيّرش صف الجهاز =====
console.log('\nR6) صف الجهاز عند الرفض');
const rowBefore = JSON.stringify(deviceRow('ph_law'));
const rejected = await postSync(tokens.ph_law, 'ph_law', { deviceId: 'ph_law', clients: [{ id: 'c1', name: 'اسم متغيّر', branchId: 'main' }] });
const rowAfter = JSON.stringify(deviceRow('ph_law'));
check('R6 طلب مرفوض بالكود ⇒ صف الجهاز مطابق قبل/بعد', rejected.status === 200 && rejected.j.refused?.clientData === 1 && rowBefore === rowAfter, `status=${rejected.status} clientData=${rejected.j.refused?.clientData ?? '-'} صف مطابق=${rowBefore === rowAfter}`);

// ===== NON_LOOPBACK_NO_TOKEN_REJECTED =====
console.log('\nNON_LOOPBACK_NO_TOKEN_REJECTED) طلب بلا توكن من مصدر مش loopback');
if (!lanIp) {
  // فشل صريح بدل تشغيل الطلب على 127.0.0.1 وادعاء إثبات non-loopback.
  check('NON_LOOPBACK_NO_TOKEN_REJECTED: لم يتوفر عنوان IPv4 غير loopback', false,
    'الاختبار لم يُنفّذ؛ لا يجوز اعتبار loopback بديلًا عن مصدر شبكة');
} else {
  const devRowBefore = JSON.stringify(deviceRow('ph_law'));
  const storeBefore = JSON.stringify(readStore());
  const noTokGet = await fetch(lan + '/api/sync', { headers: {} });
  const noTokGetJ = await noTokGet.json().catch(() => ({}));
  const noTokPost = await fetch(lan + '/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clients: [{ id: 'c_notoken', name: 'بلا توكن', branchId: 'main' }] }) });
  const noTokPostJ = await noTokPost.json().catch(() => ({}));
  const noTokRows = rows(noTokGetJ) + rows(noTokPostJ);
  const storeAfter = JSON.stringify(readStore());
  check(
    'NON_LOOPBACK_NO_TOKEN_REJECTED: مرفوض قبل إنشاء هوية، صفر صفوف، صفر تغيير',
    noTokGet.status === 401 && noTokGetJ.error === 'SYNC_AUTH_REQUIRED'
      && noTokPost.status === 401 && noTokPostJ.error === 'SYNC_AUTH_REQUIRED'
      && noTokRows === 0
      && storeBefore === storeAfter
      && devRowBefore === JSON.stringify(deviceRow('ph_law')),
    `GET=${noTokGet.status}/${noTokGetJ.error || '-'} POST=${noTokPost.status}/${noTokPostJ.error || '-'} صفوف=${noTokRows} مخزن=${storeBefore === storeAfter} صف=${devRowBefore === JSON.stringify(deviceRow('ph_law'))}`
  );
}

// ===== S4 — lawyerId لا يشير إلى حساب موجود: مرفوض قبل تحديد الدور =====
console.log('\nS4) صف جهاز بـlawyerId يتيم');
const legacyTok = mint({ deviceId: 'ph_legacy', uid: '', role: 'general_manager', branchId: 'main' }, 1, 'general_manager');
await restart((st) => {
  // lawyerId هنا قيمة قديمة لا تطابق uid/id لأي حساب في الستور.
  // أما lawyerId المطابق لحساب موجود فهو ربط صريح تقبله RoleDirectory.
  st.lawyerDevices = [{ deviceId: 'ph_legacy', lawyerId: 'lawyer-1', role: 'general_manager', authToken: legacyTok, isActive: true, status: 'active' }, ...(st.lawyerDevices || [])];
});
const s4 = await getSync(legacyTok, 'ph_legacy');
check('S4 صف بـlawyerId يتيم ⇒ DEVICE_NOT_LINKED قبل تحديد الدور', s4.status === 403 && s4.j.error === 'DEVICE_NOT_LINKED' && rows(s4.j) === 0, `status=${s4.status} code=${s4.j.error || '-'} صفوف=${rows(s4.j)}`);

// ===== R7 — جهاز حسابه بدور مش معروف =====
console.log('\nR7) جهاز حسابه بدور مش معروف');
const badToken = mint({ deviceId: 'ph_bad', uid: 'u_bad', role: 'branch_manager', branchId: 'main' }, 2, 'branch_manager');
await restart((s) => {
  s.lawyerDevices = [{ deviceId: 'ph_bad', uid: 'u_bad', role: 'assistant_lawyer', branchId: 'main', authToken: badToken, isActive: true, status: 'active' }, ...(s.lawyerDevices || [])];
});
// اللقطة قبل الطلب: المقارنة لازم تقيس الطلب نفسه، مش الفترة اللي بعده.
const badRowBefore = JSON.stringify(deviceRow('ph_bad'));
const r7 = await getSync(badToken, 'ph_bad');
const badRowAfterRequest = JSON.stringify(deviceRow('ph_bad'));
check('R7 مرفوض بكود البوابة بالتحديد', r7.status === 403 && r7.j.error === 'SYNC_ACTOR_UNAUTHORIZED', `status=${r7.status} code=${r7.j.error || '-'} صفوف=${rows(r7.j)}`);
check('R7 صفر صفوف اتقبلت', rows(r7.j) === 0, `صفوف=${rows(r7.j)}`);
// الرفض لازم يكون بسبب دور الحساب عند البوابة، مش رفض قناة ولا جهاز غير مربوط:
// ردود القناة بتحمل expectedChannel/declared، وردود الربط بتحمل كودها بالاسم.
const r7Keys = Object.keys(r7.j || {}).sort();
check(
  'R7 مفيش رفض قناة ولا ربط جهاز في الطلب ده',
  !r7Keys.includes('expectedChannel') && !r7Keys.includes('declared') && r7.j.error !== 'TOKEN_CHANNEL_MISMATCH' && r7.j.error !== 'DEVICE_NOT_LINKED' && r7.j.error !== 'ROLE_MISMATCH',
  `error=${r7.j.error || '-'} مفاتيح=${r7Keys.join(',')}`
);
check(
  'R7 مفاتيح الرد محصورة في success,error,message',
  JSON.stringify(r7Keys) === JSON.stringify(['error', 'message', 'success']),
  `مفاتيح=${r7Keys.join(',')}`
);
check('R7 صف الجهاز ما اتغيّرش أثناء الطلب', badRowBefore === badRowAfterRequest, 'JSON.stringify قبل/بعد الطلب');
await new Promise(r => setTimeout(r, 250));
check('R7 صف الجهاز ما اتغيّرش بعد الانتظار كمان', badRowBefore === JSON.stringify(deviceRow('ph_bad')), 'JSON.stringify قبل/بعد 250ms');
await restart((s) => { (s.users || []).forEach(u => { if (u.uid === 'u_bad') u.role = 'assistant_lawyer'; }); });
const r7b = await getSync(badToken, 'ph_bad');
check('R7b نفس الصف بيمشي لما الحساب يبقى بدور مسموح', r7b.status === 200, `status=${r7b.status} code=${r7b.j.error || '-'} صفوف=${rows(r7b.j)}`);

// ===== UNAPPROVED_ROLE_REJECTED — دور بره التلاتة المعتمدة =====
console.log('\nUNAPPROVED_ROLE_REJECTED) حساب بدور غير معتمد');
const unappTok = mint({ deviceId: 'ph_unapp', uid: 'u_unapp', role: 'branch_manager', branchId: 'main' }, 2, 'branch_manager');
await restart((st) => {
  st.users = [...(st.users || []), { uid: 'u_unapp', username: 'unapp', displayName: 'دور غير معتمد', role: 'branch_manager', branchId: 'main', isActive: true, deviceIds: ['ph_unapp'] }];
  st.lawyerDevices = [{ deviceId: 'ph_unapp', uid: 'u_unapp', role: 'branch_manager', branchId: 'main', authToken: unappTok, isActive: true, status: 'active' }, ...(st.lawyerDevices || [])];
});
const storeBeforeUnapp = JSON.stringify(readStore());
const unapp = await getSync(unappTok, 'ph_unapp');
const noData = ['financeTransactions', 'fieldExpenses', 'clients', 'cases', 'sessions']
  .every(k => !Array.isArray(unapp.j[k]) || unapp.j[k].length === 0);
check('UNAPPROVED_ROLE_REJECTED: 403 بالكود وصفر صفوف ومفيش أي بيانات', unapp.status === 403 && unapp.j.error === 'SYNC_ACTOR_UNAUTHORIZED' && rows(unapp.j) === 0 && noData, `status=${unapp.status} code=${unapp.j.error || '-'} صفوف=${rows(unapp.j)} مفاتيح=${Object.keys(unapp.j || {}).join(',')}`);
check('UNAPPROVED_ROLE_REJECTED: المخزن ما اتغيّرش', JSON.stringify(readStore()) === storeBeforeUnapp, 'JSON.stringify قبل/بعد');
const unappKeys = Object.keys(unapp.j || {}).sort();
check(
  'UNAPPROVED_ROLE_REJECTED: مفاتيح الرد محصورة في success,error,message',
  JSON.stringify(unappKeys) === JSON.stringify(['error', 'message', 'success']),
  `مفاتيح=${unappKeys.join(',')}`
);
// نفس الجهاز بعد ما الحساب يبقى بدور معتمد: يشتغل بصلاحيات دوره بالظبط (محامي ⇒ مفيش مالية).
await restart((st) => { (st.users || []).forEach(u => { if (u.uid === 'u_unapp') u.role = 'assistant_lawyer'; }); });
const unappOk = await getSync(unappTok, 'ph_unapp');
check('UNAPPROVED_ROLE_REJECTED: نفس الجهاز يشتغل بصلاحيات الدور المعتمد', unappOk.status === 200 && (unappOk.j.financeTransactions || []).length === 0, `status=${unappOk.status} finance=${(unappOk.j.financeTransactions || []).length}`);

// ===== R1/R2 — تغيير الدور يسري على الطلب اللي بعده =====
console.log('\nR1/R2) تغيير الدور');
const idsOf = (j) => (j.financeTransactions || []).map(r => r.id).sort();
const lawBefore = await getSync(tokens.ph_law, 'ph_law');
const finBeforeIds = idsOf(lawBefore.j);
// المرجع: صفوف المالية اللي بيشوفها حساب المكتب في نفس الـfixture.
const officeRef = await getSync(tokens.pc_off, 'pc_off');
const officeIdsRef = idsOf(officeRef.j);
await restart((s) => { (s.users || []).forEach(u => { if (u.uid === 'u_law') u.role = 'office'; }); });
const lawAsOffice = await getSync(tokens.ph_law, 'ph_law');
const finOfficeIds = idsOf(lawAsOffice.j);
// المجموعة المرجعية لازم تكون هي المتوقعة بالحرف، مش أي مجموعة: مقارنة فاضيين
// كانت بتعدّي من غير ما تثبت إن الترقية منحت أي حاجة.
const EXPECTED_OFFICE_FINANCE = ['f_office'];
check('R1 محامي ⇒ office: الطلب الجاي 200 ونفس صفوف المكتب بالحرف، بلا إعادة ربط',
  lawAsOffice.status === 200
  && officeRef.status === 200
  && finBeforeIds.length === 0
  && JSON.stringify(officeIdsRef) === JSON.stringify(EXPECTED_OFFICE_FINANCE)
  && JSON.stringify(finOfficeIds) === JSON.stringify(EXPECTED_OFFICE_FINANCE),
  `قبل=${JSON.stringify(finBeforeIds)} بعد=${JSON.stringify(finOfficeIds)} مرجع المكتب=${JSON.stringify(officeIdsRef)} متوقع=${JSON.stringify(EXPECTED_OFFICE_FINANCE)} status=${lawAsOffice.status}/${officeRef.status}`);
await restart((s) => { (s.users || []).forEach(u => { if (u.uid === 'u_law') u.role = 'assistant_lawyer'; }); });
const lawBack = await getSync(tokens.ph_law, 'ph_law');
const finBackIds = idsOf(lawBack.j);
check('R2 office ⇒ محامي: الطلب الجاي 200 ونفس المجموعة اللي كانت قبل الترقية',
  lawBack.status === 200 && JSON.stringify(finBackIds) === JSON.stringify(finBeforeIds),
  `قبل=${JSON.stringify(finBeforeIds)} بعد=${JSON.stringify(finBackIds)} status=${lawBack.status}`);

// ===== R3/R4 — تعطيل الحساب وإلغاء الجهاز =====
console.log('\nR3/R4) التعطيل والإلغاء');
await restart((s) => { (s.users || []).forEach(u => { if (u.uid === 'u_law') u.disabled = true; }); });
const disabled = await getSync(tokens.ph_law, 'ph_law');
check('R3 تعطيل الحساب يسري على الطلب اللي بعده بكوده', disabled.status === 403 && disabled.j.error === 'DEVICE_NOT_LINKED', `status=${disabled.status} code=${disabled.j.error || '-'}`);
await restart((s) => { (s.users || []).forEach(u => { if (u.uid === 'u_law') u.disabled = false; }); });
const reEnabled = await getSync(tokens.ph_law, 'ph_law');
check('R3b رجوع الحساب يرجّع الوصول', reEnabled.status === 200, `status=${reEnabled.status} code=${reEnabled.j.error || '-'}`);
await restart((s) => {
  s.lawyerDevices = (s.lawyerDevices || []).map(d => d.deviceId === 'ph_law'
    ? { ...d, revokedToken: d.authToken, authToken: null, sessionToken: null, isActive: false, status: 'revoked', revokedAt: new Date().toISOString() }
    : d);
});
const revoked = await getSync(tokens.ph_law, 'ph_law');
check('R4 إلغاء الجهاز يسري على الطلب اللي بعده', revoked.status === 401 && revoked.j.error === 'DEVICE_REVOKED', `status=${revoked.status} code=${revoked.j.error || '-'}`);

} finally {
  // حتى لو وقع fetch/assertion/boot في النص، ما نسيبش الخادم الفرعي شغال.
  await stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\nPERMISSIONS_LIVE ${state.failures === 0 ? 'OK' : `FAILURES=${state.failures}`} (pass=${pass} fail=${fail})`);
process.exit(state.failures === 0 ? 0 : 1);
