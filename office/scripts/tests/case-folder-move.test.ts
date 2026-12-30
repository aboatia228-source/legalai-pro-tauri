/**
 * مجلد القضية بيتبع القاعدة، والقاعدة بتتحسب كل مرة:
 * خصم واحد → مجلد الخصم، أكتر من خصم → «قضايا الخصوم المشتركة»، والعكس.
 *
 * السجل كان بيفضل على أول مسار اتكتب فيه للأبد، فقضية اتضاف لها خصم تاني
 * كانت بتفضل تفتح مجلد خصم واحد. دلوقتي المسار بيتحدّث، والملفات اللي على
 * القرص بتتنقل معاه: نسخ، تحقق بايت ببايت، وبعدها بس مسح الأصل. لو أي خطوة
 * فشلت، الأصل بيفضل مكانه والنداء بيقول السبب.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSeed, startSeededOffice } from '../uitest/harness.mjs';

const SHARED = 'قضايا الخصوم المشتركة';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'casefolder-'));
const clientFolder = path.join(root, 'موكل النقل');
const singleFolder = path.join(clientFolder, 'خصم واحد', 'دعوى_3001');
const sharedFolder = path.join(clientFolder, SHARED, 'دعوى_3001');

const writeFiles = (dir, files) => {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
};

const files = {
  'بطاقة.txt': 'ملف القضية — نص عربي للتحقق',
  'مستندات/عقد.txt': 'عقد إيجار — نسخة أصلية',
  'مستندات/إيصال.txt': 'إيصال أتعاب',
};

writeFiles(singleFolder, files);

const baseCase = {
  id: 'k_move', no: '3001', client: 'موكل النقل', clientId: 'c1', court: 'أسيوط', caseType: 'مدني',
  status: 'متداولة', branchId: 'main', version: 1, dir: singleFolder,
  opponents: [{ name: 'خصم واحد' }],
};
const seed = makeSeed({
  clients: [{ id: 'c1', name: 'موكل النقل', phone: '0100', branchId: 'main' }],
  cases: [baseCase],
});
seed.settings = { clientsBasePath: root };

const office = await startSeededOffice({ seed, port: 4951, captureLog: true });
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const resolve = async (caseId) => {
  const r = await fetch(office.base + '/api/cases/folder', { method: 'POST', headers: ui, body: JSON.stringify({ caseId }) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const pushCase = async (patch) => {
  const r = await fetch(office.base + '/api/sync', {
    method: 'POST',
    headers: ui,
    body: JSON.stringify({
      updated_at: new Date().toISOString(),
      // كل صف بيقول وقته هو: الدمج بيقارن وقت الصف مش وقت اللقطة، وصف بلا
      // وقت بيسيب القيمة القديمة (وده اللي خلّى الخصم التاني يفضل في التجربة).
      cases: [{ ...baseCase, ...patch, updatedAt: Date.now(), updated_at: new Date().toISOString() }],
    }),
  });
  assert.equal(r.status, 200, `الدفع للمكتب فشل: ${r.status}`);
};

// ١) خصم واحد: مجلد الخصم زي ما هو، والملفات في مكانها.
{
  const r = await resolve('k_move');
  assert.equal(r.status, 200);
  assert.equal(r.body.folderKind, 'opponent', `متوقع مجلد خصم، جه ${r.body.folderKind}`);
  assert.equal(r.body.folderPath, singleFolder, `المسار: ${r.body.folderPath}`);
  assert.ok(fs.existsSync(path.join(singleFolder, 'بطاقة.txt')), 'الملفات لازم تفضل مكانها');
  console.log('١ خصم واحد: مجلد الخصم والملفات مكانها');
}

// ٢) خصم تاني اتضاف: المجلد بيتحول للمشترك، والملفات بتتنقل بالبايت.
{
  await pushCase({ opponents: [{ name: 'خصم واحد' }, { name: 'خصم تاني' }] });
  const r = await resolve('k_move');
  assert.equal(r.body.folderKind, 'shared', `متوقع المجلد المشترك، جه ${r.body.folderKind}`);
  assert.equal(r.body.folderPath, sharedFolder, `المسار: ${r.body.folderPath}`);
  for (const [name, content] of Object.entries(files)) {
    const moved = path.join(sharedFolder, name);
    assert.ok(fs.existsSync(moved), `الملف ما وصلش: ${name}`);
    assert.equal(fs.readFileSync(moved, 'utf8'), content, `محتوى الملف اتغير: ${name}`);
    assert.ok(!fs.existsSync(path.join(singleFolder, name)), `الأصل لسه موجود: ${name}`);
  }
  console.log('٢ خصم تاني: اتنقل للمشترك، ٣ ملفات، والمحتوى زي ما هو');
}

// ٣) الرجوع: قضية بخصم واحد ومسارها المحفوظ على المجلد المشترك (زي ما كانت
//    قبل ما خصم يتشال) لازم ترجع لمجلد الخصم، والملفات ترجع معاها.
//    (الرجوع بيتعمل بمكتب تاني لأن دفع صف بيقلّل الخصوم بيمر على قواعد الدمج،
//    وده موضوع اختبار تاني — اللي بنثبته هنا إن القاعدة بتحكم المسار في الاتجاهين.)
{
  const office2 = await startSeededOffice({
    seed: (() => {
      const s2 = makeSeed({
        clients: [{ id: 'c1', name: 'موكل النقل', phone: '0100', branchId: 'main' }],
        cases: [{ ...baseCase, dir: sharedFolder, folder_path: sharedFolder, opponents: [{ name: 'خصم واحد' }] }],
      });
      s2.settings = { clientsBasePath: root };
      return s2;
    })(),
    port: 4952,
    captureLog: true,
  });
  const r = await fetch(office2.base + '/api/cases/folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office2.officeUiSecret },
    body: JSON.stringify({ caseId: 'k_move' }),
  }).then((x) => x.json());
  assert.equal(r.folderKind, 'opponent', `متوقع مجلد خصم بعد الرجوع، جه ${r.folderKind}`);
  for (const [name, content] of Object.entries(files)) {
    const back = path.join(singleFolder, name);
    assert.ok(fs.existsSync(back), `الملف ما رجعش: ${name}`);
    assert.equal(fs.readFileSync(back, 'utf8'), content, `محتوى الملف اتغير في الرجوع: ${name}`);
    assert.ok(!fs.existsSync(path.join(sharedFolder, name)), `نسخة زيادة في المشترك: ${name}`);
  }
  console.log('٣ الرجوع لخصم واحد: رجع لمجلد الخصم، 3 ملفات، والمحتوى زي ما هو');
}

// ٤) سجل المكتب: كل نقلة ليها سطر يقول القضية وعدد الملفات ومن فين لفين.
{
  const r = await fetch(office.base + '/api/sync', { headers: ui }).then((x) => x.json());
  const store = JSON.parse(fs.readFileSync(path.join(office.dataDir, '.office_sync_db.json'), 'utf8'));
  const rows = Array.isArray(store.auditLog) ? store.auditLog.filter((e) => e && e.kind === 'case_folder_move') : [];
  assert.ok(rows.length >= 1, `متوقع سطر في سجل المكتب، لقينا ${rows.length}`);
  const last = rows[rows.length - 1];
  assert.equal(last.files, 3, `عدد الملفات في السطر: ${last.files}`);
  assert.ok(String(last.to).includes('دعوى_3001'), `المسار الجديد في السطر: ${last.to}`);
  assert.ok(String(last.note || '').length > 0, 'السطر لازم يقول إيه اللي حصل');
  console.log(`٤ سجل المكتب: ${rows.length} سطر، آخر واحد «${String(last.note).slice(0, 60)}»`);
  void r;
}

// ٥) فشل النقل: وجهة مستحيل الكتابة فيها (المجلد المشترك بقى ملف) → الملفات
//    الأصلية تفضل مكانها، والرد يرجع للمسار القديم بدل ما يوديه مكان فاضي.
{
  const sharedParent = path.join(clientFolder, SHARED);
  fs.rmSync(sharedParent, { recursive: true, force: true });
  fs.writeFileSync(sharedParent, 'مش مجلد', 'utf8');
  const office3 = await startSeededOffice({
    seed: (() => {
      const s3 = makeSeed({
        clients: [{ id: 'c1', name: 'موكل النقل', phone: '0100', branchId: 'main' }],
        cases: [{ ...baseCase, dir: singleFolder, folder_path: singleFolder, opponents: [{ name: 'خصم واحد' }, { name: 'خصم تاني' }] }],
      });
      s3.settings = { clientsBasePath: root };
      return s3;
    })(),
    port: 4953,
    captureLog: true,
  });
  const r = await fetch(office3.base + '/api/cases/folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office3.officeUiSecret },
    body: JSON.stringify({ caseId: 'k_move' }),
  }).then((x) => x.json());
  assert.equal(r.folderPath, singleFolder, `لازم يفضل على القديم، رجع ${r.folderPath}`);
  assert.ok(fs.existsSync(path.join(singleFolder, 'بطاقة.txt')), 'الأصل لازم يفضل موجود بعد فشل النقل');
  console.log('٥ فشل النقل: الأصل فضل مكانه والرد رجع للمسار القديم');
}

console.log('CASE_FOLDER_MOVE_OK');
process.exit(0);
