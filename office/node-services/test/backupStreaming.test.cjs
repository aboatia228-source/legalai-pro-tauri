'use strict';
/**
 * الانحدار اللي محمد بلّغ عنه (29 ديسمبر): «File size (...) is greater than 2 GiB»
 * على شاشة النسخة الكاملة المشفرة. السبب كان قراءة ملف كامل في الذاكرة
 * (fs.readFileSync) في مسار النسخة — وNode بترفض أي ملف أكبر من 2 جيجا.
 *
 * الاختبار ده بيثبت الحالتين اللي كانت بتفشل:
 *  1 ملف واحد أكبر من 2 جيجا (sparse: الأصفار مش بتتحجز على القرص) — النسخة
 *    الكاملة لازم تنجح وتتحقق.
 *  2 مخزن مقفول صغير — بيتفك على دفعات، فالفك ما بيعتمدش على حجم الملف.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const backup = require('../tauriBackup.cjs');

const PASSWORD = 'عبارة-مرور-للاختبار-الانحداري';
const STORE_KEY = 'cd'.repeat(32);

const sealedStore = (rows) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(STORE_KEY, 'hex'), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(rows), 'utf8'), cipher.final()]);
  return JSON.stringify({ sealed: 'v1', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') });
};

test('نسخة كاملة بملف أكبر من 2 جيجا ومخزن مقفول: بتتعمل وبتتحقق، والذاكرة ثابتة', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-streaming-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'data');
  const folder = path.join(root, 'backups');
  fs.mkdirSync(path.join(dataDir, 'documents'), { recursive: true });
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), sealedStore({ clients: { a: { id: 'a' } }, cases: {}, sessions: {}, financeTransactions: {} }));
  const huge = path.join(dataDir, 'documents', 'huge.bin');
  const fd = fs.openSync(huge, 'w', 0o600);
  fs.ftruncateSync(fd, 2300 * 1024 * 1024); // أكبر من 2 جيجا، والأصفار مش بتتكتب
  fs.closeSync(fd);
  fs.writeFileSync(path.join(dataDir, 'documents', 'after.txt'), 'ملف بعد الكبير\n');

  const before = process.memoryUsage().rss;
  const made = await backup.backup({ dataDir, folder, password: PASSWORD, storeKeyHex: STORE_KEY });
  const grew = process.memoryUsage().rss - before;

  assert.equal(made.ok, true);
  assert.ok(fs.statSync(made.file).size > 0);
  assert.equal(made.records, 3, 'البيان لازم يحمل التلات ملفات');
  // الذاكرة ثابتة: مفيش 2.3 جيجا دخلت الذاكرة (السماح بمساحة الضغط ومخازن Node).
  assert.ok(grew < 400 * 1024 * 1024, `الذاكرة زادت ${Math.round(grew / 1024 / 1024)} ميجا — يعني الملف اتقرا كله في الذاكرة`);
});

test('مخزن مقفول صغير: بيتفك كامل وبيتحفظ مكشوف جوه الأرشيف', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-store-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'data');
  const folder = path.join(root, 'backups');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(folder);
  const clients = {};
  for (let i = 0; i < 200; i += 1) clients[`c${i}`] = { id: `c${i}`, fullName: `موكل ${i}` };
  const sealed = sealedStore({ clients, cases: {}, sessions: {}, financeTransactions: {} });
  fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), sealed);

  const made = await backup.backup({ dataDir, folder, password: PASSWORD, storeKeyHex: STORE_KEY });
  const opened = await backup.inspect({ archivePath: made.file, password: PASSWORD, keep: true });
  t.after(() => fs.rmSync(opened.workDir, { recursive: true, force: true }));
  const plain = fs.readFileSync(path.join(opened.stage, '.office_sync_db.json'), 'utf8');
  assert.ok(!plain.trimStart().startsWith('{"sealed'), 'المخزن لازم يدخل الأرشيف مكشوف (الأرشيف نفسه مقفول بالعبارة)');
  assert.equal(Object.keys(JSON.parse(plain).clients).length, 200);
  assert.equal(opened.portable, true);
});

test('مفتاح مخزن غلط أو ناقص بيفشل برسالة مفهومة، ومفيش ملف بيتسيب', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-storekey-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'data');
  const folder = path.join(root, 'backups');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), sealedStore({ clients: {}, cases: {}, sessions: {}, financeTransactions: {} }));
  await assert.rejects(
    () => backup.backup({ dataDir, folder, password: PASSWORD }),
    /مفتاح المخزن مش متاح/
  );
  assert.deepEqual(fs.readdirSync(folder), [], 'مفيش ملف نسخة ناقص بيتسيب في المجلد');
});
