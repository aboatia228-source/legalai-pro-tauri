/**
 * الإعلانات والتنفيذ: المحامي المساعد بيضيف ويعدّل (الوثيقة الهندسية، ٤.٤ و٩.٣).
 *
 * كان السيرفر بيرمي أي دفعة من المحامي فيها `executions` أو `legal_actions`
 * (MANAGER_ONLY_KEYS)، وده كان بيمنعه من شغل مسموح له. القاعدة دي بتقيس:
 *  ١) المحامي يضيف إعلان → بيتحفظ، ومختوم بـcreated_by_uid بتاعه.
 *  ٢) المحامي يعدّل إعلانه → التعديل بيتحفظ.
 *  ٣) المحامي يضيف إجراءً قانونيًا → بيتحفظ.
 *  ٤) المحامي يحذف إعلان → مرفوض DELETE_REQUIRES_MANAGER والسجل لسه موجود.
 *  ٥) المحامي يعدّل إعلان مش بتاعه → SESSION_OWNER_ONLY والسجل زي ما هو.
 *  ٦) المدير العام: إضافة وتعديل وحذف → كلهم شغالين (مفيش ريجريشن).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { startSeededOffice, makeSeed, sleep, makeChecker } from './harness.mjs';

const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', deviceName: 'تليفون محامي', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer2', uid: 'u_law2', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law2', lawyerName: 'محامي تاني', deviceName: 'تليفون محامي تاني', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_law2', username: 'law2', displayName: 'محامي تاني', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const channelOfRole = { general_manager: 1, assistant_lawyer: 2 };

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
function mintToken(device) {
  const payload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: device.branchId, c: channelOfRole[device.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_KEY).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
}
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [], devices, extraUsers });
seed.deviceTokenKey = TOKEN_KEY;
const tokens = Object.fromEntries(devices.map((d) => [d.deviceId, mintToken(d)]));
seed.lawyerDevices = (seed.lawyerDevices || []).map((d) => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));

const dir = `/tmp/noticesWrite-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4793;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const readStore = () => JSON.parse(fs.readFileSync(dir + '/.office_sync_db.json', 'utf8'));
const push = async (token, deviceId, body) => {
  const res = await fetch(`${office.base}/api/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId },
    body: JSON.stringify({ deviceId, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
};
const { check, state } = makeChecker();

const notice = (id, over = {}) => ({
  id, type: 'إعلان', category: 'إعلان', caseNo: '7777', client: 'موكل الإعلانات', date: '2026-12-20', court: 'محكمة أسيوط', branchId: 'main', ...over,
});

try {
  // ١) إضافة إعلان من المحامي
  {
    const r = await push(tokens.ph_lawyer, 'ph_lawyer', { executions: [notice('ex_law_1')] });
    const row = (readStore().executions || []).find((x) => x.id === 'ex_law_1');
    check('١ المحامي: إضافة إعلان بتتحفظ', r.status === 200 && Boolean(row), `status=${r.status} saved=${Boolean(row)} refused=${JSON.stringify(r.json.refused || {})}`);
    check('١ المحامي: السجل مختوم بـcreated_by_uid بتاعه', String(row?.created_by_uid || row?.createdByUid || '') === 'u_law', `owner=${row?.created_by_uid || row?.createdByUid || ''}`);
  }

  // ٢) تعديل إعلانه
  {
    const r = await push(tokens.ph_lawyer, 'ph_lawyer', { executions: [notice('ex_law_1', { court: 'محكمة المنصورة' })] });
    const row = (readStore().executions || []).find((x) => x.id === 'ex_law_1');
    check('٢ المحامي: تعديل إعلانه بيتحفظ', r.status === 200 && row?.court === 'محكمة المنصورة', `status=${r.status} court=${row?.court}`);
  }

  // ٣) التنفيذ كمان (نفس القناة اللي التطبيق بيبعت عليها: executions)
  {
    const r = await push(tokens.ph_lawyer, 'ph_lawyer', { executions: [notice('ex_law_2', { type: 'تنفيذ', category: 'تنفيذ' })] });
    const row = (readStore().executions || []).find((x) => x.id === 'ex_law_2');
    check('٣ المحامي: إضافة تنفيذ بتتحفظ ومختومة باسمه', r.status === 200 && Boolean(row) && String(row?.created_by_uid || '') === 'u_law',
      `status=${r.status} saved=${Boolean(row)} owner=${row?.created_by_uid || ''}`);
  }

  // ٤) الحذف لسه للمدير
  {
    const before = (readStore().executions || []).find((x) => x.id === 'ex_law_1');
    const r = await push(tokens.ph_lawyer, 'ph_lawyer', { executions: [notice('ex_law_1', { isDeleted: true })] });
    const after = (readStore().executions || []).find((x) => x.id === 'ex_law_1');
    const codes = JSON.stringify(r.json);
    check('٤ المحامي: حذف إعلان مرفوض DELETE_REQUIRES_MANAGER والسجل باقي',
      !after?.isDeleted && before?.court === after?.court && (r.status === 403 || codes.includes('DELETE_REQUIRES_MANAGER')),
      `status=${r.status} deleted=${Boolean(after?.isDeleted)}`);
  }

  // ٥) إعلان مش بتاعه
  {
    const gm = await push(tokens.pc_local, 'pc_local', { executions: [notice('ex_gm_1')] });
    const before = (readStore().executions || []).find((x) => x.id === 'ex_gm_1');
    const r = await push(tokens.ph_lawyer, 'ph_lawyer', { executions: [notice('ex_gm_1', { court: 'محكمة مغتصبة' })] });
    const after = (readStore().executions || []).find((x) => x.id === 'ex_gm_1');
    const codes = JSON.stringify(r.json);
    check('٥ المحامي: تعديل إعلان مش بتاعه مرفوض SESSION_OWNER_ONLY والسجل زي ما هو',
      gm.status === 200 && after?.court === before?.court && codes.includes('SESSION_OWNER_ONLY'),
      `status=${r.status} court=${after?.court} codes=${codes.includes('SESSION_OWNER_ONLY')}`);
  }

  // ٦) المدير العام: إضافة وتعديل وحذف
  {
    const add = await push(tokens.pc_local, 'pc_local', { executions: [notice('ex_gm_2')] });
    const edit = await push(tokens.pc_local, 'pc_local', { executions: [notice('ex_gm_2', { court: 'محكمة قنا' })] });
    const del = await push(tokens.pc_local, 'pc_local', { executions: [notice('ex_gm_2', { isDeleted: true })] });
    const row = (readStore().executions || []).find((x) => x.id === 'ex_gm_2');
    check('٦ المدير العام: إضافة وتعديل وحذف الإعلانات شغالين',
      add.status === 200 && edit.status === 200 && del.status === 200 && Boolean(row?.isDeleted),
      `add=${add.status} edit=${edit.status} del=${del.status} deleted=${Boolean(row?.isDeleted)}`);
  }
} finally {
  office.stop();
}

console.log(state.failures === 0 ? 'LAWYER_NOTICES_WRITE_OK' : `LAWYER_NOTICES_WRITE_FAILED ${state.failures}`);
process.exit(state.failures === 0 ? 0 : 1);
