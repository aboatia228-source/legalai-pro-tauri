/**
 * تعديل جهاز بوقت قديم: هل بيوصل للمكتب في النهاية، ولا بيفضل معلّق للأبد؟
 *
 * شكوى المستخدم (18 ديسمبر): «جلسة ضفتها من التليفون ما ظهرتش على الكمبيوتر».
 * الاختبار ده بيقيس مسارين:
 *   ١) صف جديد (جلسة) بوقت قديم — لازم يوصل المكتب.
 *   ٢) تعديل صف موجود بوقت قديم — بيتسجّل معلّق؛ لازم يبقى فيه بند مراجعة
 *      مفتوح للمدير يقدر يعتمده، ولو مفيش يبقى التعديل ضايع.
 */
import { startOffice } from './harness.mjs';

const PORT = 4799;
const now = new Date().toISOString();
const old = new Date(Date.now() - 3600_000).toISOString();
const office = await startOffice({
  port: PORT,
  clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }],
  cases: [{ id: 'k1', caseId: 'k1', title: 'قضية', clientId: 'c1', lawyerId: 'al1', branchId: 'main', court: 'أ', status: 'active', updatedAt: now, assigned_to: [] }],
  extraUsers: [{ uid: 'al1', email: 'al1@x', displayName: 'al1', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }],
});
const OFFICE = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const t = await fetch(`${office.base}/api/access/pairing-token`, { method: 'POST', headers: OFFICE, body: JSON.stringify({ uid: 'al1', role: 'assistant_lawyer', branchId: 'main', displayName: 'al1' }) });
const tb = await t.json().catch(() => ({}));
const p = await fetch(`${office.base}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'dev_al1', code: String(tb.pairing?.code || tb.code || ''), token: tb.payload?.token, deviceName: 'al1' }) });
const pb = await p.json().catch(() => ({}));
const H = { 'Content-Type': 'application/json', 'x-legalai-device-id': 'dev_al1', 'x-device-id': 'dev_al1', Authorization: `Bearer ${String(pb.deviceToken || '')}` };

// ١) جلسة جديدة بوقت قديم
const pushSession = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: H, body: JSON.stringify({ sessions: [{ id: 's_old', caseId: 'k1', case_id: 'k1', date: '2027-01-01', session_date: '2027-01-01', branchId: 'main', updatedAt: old, updated_at: old, created_at: old, version: 1 }] }) });
const psBody = await pushSession.json().catch(() => ({}));
const officeView = await (await fetch(`${office.base}/api/sync`, { headers: OFFICE })).json();
const sessionLanded = (officeView.sessions || []).some((s) => String(s.id) === 's_old');

// ٢) تعديل قضية موجودة بوقت قديم
const pushCase = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: H, body: JSON.stringify({ cases: [{ id: 'k1', caseId: 'k1', title: 'عنوان من التليفون', clientId: 'c1', lawyerId: 'al1', branchId: 'main', court: 'أ', status: 'active', updatedAt: old, updated_at: old, version: 1, assigned_to: [] }] }) });
// ملاحظة: نسخة الجهاز 1 والمكتب 1 → التعديل بيتطبق. الحالة اللي بتعلّق هي
// لما نسخة الجهاز أقل من نسخة المكتب، ودي بتتقاس في stale-version-stuck.mjs.
const pcBody = await pushCase.json().catch(() => ({}));
const reviews = await (await fetch(`${office.base}/api/sync/reviews`, { headers: OFFICE })).json();
const openForK1 = (reviews.reviews || []).find((r) => r.id === 'k1');
const officeCase = (await (await fetch(`${office.base}/api/sync`, { headers: OFFICE })).json()).cases.find((c) => c.id === 'k1');

console.log(JSON.stringify({
  session: { status: pushSession.status, rejected: pcBody?.rejectedReasons || [], landedOnOffice: sessionLanded },
  staleEdit: {
    status: pushCase.status,
    rejectedReasons: (pcBody?.rejectedReasons || []).map((x) => x.error),
    openReview: Boolean(openForK1),
    candidates: (openForK1?.candidates || []).length,
    officeTitleNow: officeCase?.title,
  },
}, null, 1));
process.exit(sessionLanded && Boolean(openForK1) ? 0 : 1);
