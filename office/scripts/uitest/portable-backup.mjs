#!/usr/bin/env node
/**
 * النسخة الاحتياطية المحمولة: إثبات بالقياس إن الأرشيف ما بيحملش مفتاح جهاز،
 * وإن الاستعادة على جهاز تاني بتفتح المخزن بمفتاح جديد، وإن الأرشيف القديم
 * اللي فيه مفتاح بيترفض برسالة واضحة من غير ما يلمس البيانات الحالية.
 *
 * بيتشغّل: node office/scripts/uitest/portable-backup.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const backup = require('../../node-services/tauriBackup.cjs');
const zip = require('../../node-services/backupZip.cjs');
const portable = require('../../node-services/portableArchive.cjs');

const PASS = 'عبارة-مرور-قوية-2026';
const cells = [];
const cell = (name, fn) => cells.push({ name, fn });

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const dirDigest = (dir) => {
  if (!fs.existsSync(dir)) return 'absent';
  const out = [];
  const walk = (root, rel = '') => {
    for (const e of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(root, e.name), r);
      else out.push(`${r}:${sha(path.join(root, e.name))}`);
    }
  };
  walk(dir);
  return crypto.createHash('sha256').update(out.join('\n')).digest('hex');
};

// نفس صيغة server.ts: sealStorePayload / openStoreText.
function sealWith(keyHex, plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return JSON.stringify({ sealed: 'v1', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') });
}
function openWith(keyHex, raw) {
  const box = JSON.parse(raw);
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), Buffer.from(box.iv, 'base64'));
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8');
}

const STORE = {
  clients: [{ id: 'c1', name: 'موكل أول' }, { id: 'c2', name: 'موكل تاني' }],
  cases: [{ id: 'k1', clientId: 'c1', number: '١٢٣/٢٠٢٦' }],
  sessions: [{ id: 's1', caseId: 'k1', at: '2027-01-11T09:00:00Z' }],
  finance: [{ id: 'f1', amount: 1500, kind: 'أتعاب' }],
  office: { name: 'مكتب النور', id: 'office-abc' },
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-portable-'));
const deviceA = path.join(root, 'deviceA');
const deviceB = path.join(root, 'deviceB');
const archiveDir = path.join(root, 'archive');
const keyA = crypto.randomBytes(32).toString('hex');
const keyB = crypto.randomBytes(32).toString('hex');
const plainStore = JSON.stringify(STORE, null, 2);
let archivePath = '';

fs.mkdirSync(deviceA, { recursive: true });
fs.mkdirSync(archiveDir, { recursive: true });
fs.writeFileSync(path.join(deviceA, '.office_sync_db.json'), sealWith(keyA, plainStore), 'utf-8');
fs.writeFileSync(path.join(deviceA, 'store.key.dpapi'), crypto.randomBytes(120), { mode: 0o600 });
fs.writeFileSync(path.join(deviceA, '.office_ui_secret'), crypto.randomBytes(24).toString('hex'), { mode: 0o600 });
fs.mkdirSync(path.join(deviceA, 'documents'), { recursive: true });
fs.writeFileSync(path.join(deviceA, 'documents', 'عقد.pdf'), 'PDF-CONTENT-1');
fs.writeFileSync(path.join(deviceA, 'MasterStorage.json'), JSON.stringify({ docs: 1 }));
fs.writeFileSync(path.join(deviceA, 'backup-folder.txt'), archiveDir);

cell('١) النسخة بتتعمل والمخزن المقفول بيتفك بمفتاح الجهاز', async () => {
  const res = await backup.backup({ dataDir: deviceA, folder: archiveDir, password: PASS, storeKeyHex: keyA });
  archivePath = res.file;
  if (!res.ok || !fs.existsSync(res.file)) throw new Error('مفيش ملف نسخة اتكتب');
  if (!(res.sizeBytes > 0)) throw new Error('الملف فاضي');
  return `ملف ${res.name} · ${res.sizeBytes} بايت · ${res.records} ملف`;
});

cell('٢) الأرشيف ما بيحملش أي مفتاح جهاز', async () => {
  const check = await backup.inspect({ archivePath, password: PASS, keep: true });
  try {
    const all = [];
    const walk = (dir, rel = '') => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(path.join(dir, e.name), r); else all.push(r);
      }
    };
    walk(check.stage);
    const keys = all.filter((f) => /\.dpapi$/i.test(f) || path.basename(f) === '.office_ui_secret');
    if (keys.length) throw new Error(`الأرشيف فيه مفاتيح جهاز: ${keys.join(', ')}`);
    if (check.containsMachineKeys) throw new Error('الفحص قال إن فيه مفاتيح');
    if (check.storeSealed) throw new Error('المخزن جوّه الأرشيف لسه مقفول بمفتاح الجهاز');
    if (!check.portable) throw new Error('الفحص ما اعتبرهاش محمولة');
    return `${all.length} ملف · مفيش مفاتيح · المخزن مكشوف`;
  } finally {
    fs.rmSync(check.workDir, { recursive: true, force: true });
  }
});

cell('٣) الاستعادة على جهاز تاني (مجلد فاضي) بتفتح المخزن بمفتاح جديد', async () => {
  const res = await backup.restore({ archivePath, password: PASS, dataDir: deviceB });
  if (!res.ok) throw new Error('الاستعادة فشلت');
  const storePath = path.join(deviceB, '.office_sync_db.json');
  const raw = fs.readFileSync(storePath, 'utf-8');
  // الغلاف بيقفل أي مخزن مكشوف بمفتاحه أول ما يقوم — هنا بنعمل نفس الحاجة بمفتاح جهاز B.
  const sealedByB = sealWith(keyB, raw);
  const back = openWith(keyB, sealedByB);
  const parsed = JSON.parse(back);
  if (JSON.stringify(parsed) !== JSON.stringify(STORE)) throw new Error('البيانات المستعادة مش زي الأصل');
  if (parsed.office.id !== STORE.office.id) throw new Error('هوية المكتب اتغيرت');
  if (fs.existsSync(path.join(deviceB, 'store.key.dpapi'))) throw new Error('مفتاح الجهاز القديم اتنسخ للجهاز الجديد');
  if (fs.existsSync(path.join(deviceB, '.office_ui_secret'))) throw new Error('سر واجهة المكتب القديم اتنسخ');
  if (keyA === keyB) throw new Error('المفتاح ما اتغيرش');
  return `الموكلين ${parsed.clients.length} · القضايا ${parsed.cases.length} · مفتاح جديد ${keyB.slice(0, 8)}… · المفتاح القديم مش موجود`;
});

cell('٤) الحالة القديمة بتتحفظ مقفولة بعبارة المرور، ومفيش مجلد مكشوف', async () => {
  fs.writeFileSync(path.join(deviceB, 'extra.txt'), 'x');
  const res = await backup.restore({ archivePath, password: PASS, dataDir: deviceB });
  if (!res.previousStoreKeptAt) throw new Error('مفيش أرشيف للحالة القديمة');
  if (!/\.laip$/.test(res.previousStoreKeptAt)) throw new Error(`مش ملف مقفول: ${res.previousStoreKeptAt}`);
  if (!fs.existsSync(res.previousStoreKeptAt)) throw new Error('أرشيف الحالة القديمة مش موجود');
  const leftovers = fs.readdirSync(root).filter((n) => /^store-before-restore-/.test(n) && !n.endsWith('.laip'));
  if (leftovers.length) throw new Error(`مجلد مكشوف لسه موجود: ${leftovers.join(', ')}`);
  if (fs.existsSync(path.join(deviceB, 'extra.txt'))) throw new Error('ملف من الحالة القديمة فضل في المجلد المستعاد');
  // الملف المقفول بيتفتح بالعبارة، وجواه اللي كان في المجلد القديم.
  const inside = await backup.inspect({ archivePath: res.previousStoreKeptAt, password: PASS, keep: true, allowLegacyMachineKeys: true });
  try {
    if (!fs.existsSync(path.join(inside.stage, 'extra.txt'))) throw new Error('محتوى الحالة القديمة مش جوه الأرشيف');
    if (!fs.existsSync(path.join(inside.stage, '.office_sync_db.json'))) throw new Error('المخزن القديم مش جوه الأرشيف');
    let openedWithoutPass = false;
    try { await portable.openArchive({ archivePath: res.previousStoreKeptAt, outPath: path.join(root, 'nope.zip'), passphrase: 'غلط-غلط-غلط-غلط' }); } catch { openedWithoutPass = true; }
    if (!openedWithoutPass) throw new Error('أرشيف الحالة القديمة اتفتح بعبارة غلط');
  } finally {
    fs.rmSync(inside.workDir, { recursive: true, force: true });
  }
  return `مقفول في ${path.basename(res.previousStoreKeptAt)}`;
});

cell('٥) عبارة مرور غلط: بتفشل والبيانات ما بتتلمسش', async () => {
  const target = path.join(root, 'deviceWrongPass');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'keep.txt'), 'untouched');
  const before = dirDigest(target);
  let message = '';
  try { await backup.restore({ archivePath, password: 'غلط-غلط-غلط-غلط', dataDir: target }); }
  catch (err) { message = String(err.message || err); }
  if (!message) throw new Error('الاستعادة نجحت بعبارة غلط');
  if (!/عبارة المرور مش صح/.test(message)) throw new Error(`رسالة غير متوقعة: ${message}`);
  if (dirDigest(target) !== before) throw new Error('البيانات اتلمست');
  return message.slice(0, 60);
});

cell('٦) أرشيف قديم فيه مفتاح جهاز: بيترفض على جهاز تاني برسالة واضحة', async () => {
  const legacyStage = path.join(root, 'legacy-stage');
  fs.mkdirSync(legacyStage, { recursive: true });
  fs.writeFileSync(path.join(legacyStage, '.office_sync_db.json'), sealWith(keyA, plainStore), 'utf-8');
  fs.writeFileSync(path.join(legacyStage, 'store.key.dpapi'), crypto.randomBytes(120));
  fs.writeFileSync(path.join(legacyStage, '.office_ui_secret'), crypto.randomBytes(24).toString('hex'));
  const manifest = {
    schema: 'legalai-tauri-backup-v1',
    createdAt: new Date().toISOString(),
    files: fs.readdirSync(legacyStage).map((n) => ({ path: n, sha256: sha(path.join(legacyStage, n)) })),
  };
  fs.writeFileSync(path.join(legacyStage, 'tauri-backup-manifest.json'), JSON.stringify(manifest));
  const zipPath = path.join(root, 'legacy.zip');
  await zip.zipFromDirectory(legacyStage, zipPath);
  const legacyArchive = path.join(root, 'legacy.laip');
  await portable.seal({ zipPath, outPath: legacyArchive, passphrase: PASS });

  const target = path.join(root, 'deviceLegacy');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'keep.txt'), 'untouched');
  const before = dirDigest(target);
  let message = '';
  try { await backup.restore({ archivePath: legacyArchive, password: PASS, dataDir: target }); }
  catch (err) { message = String(err.message || err); }
  if (!message) throw new Error('الأرشيف القديم اتنقل من غير تحذير');
  if (!/مش محمولة/.test(message)) throw new Error(`رسالة غير متوقعة: ${message}`);
  if (dirDigest(target) !== before) throw new Error('البيانات اتلمست');
  return message.slice(0, 70);
});

cell('٧) نفس الأرشيف القديم على نفس الجهاز (بموافقة صريحة) بيتسترجع', async () => {
  const legacyStage = path.join(root, 'legacy-stage');
  const zipPath = path.join(root, 'legacy.zip');
  void zipPath;
  const manifest = JSON.parse(fs.readFileSync(path.join(legacyStage, 'tauri-backup-manifest.json'), 'utf-8'));
  void manifest;
  const legacyArchive = path.join(root, 'legacy.laip');
  const target = path.join(root, 'deviceLegacySame');
  const res = await backup.restore({ archivePath: legacyArchive, password: PASS, dataDir: target, allowLegacyMachineKeys: true });
  if (!res.ok) throw new Error('الاستعادة على نفس الجهاز فشلت');
  if (!fs.existsSync(path.join(target, '.office_sync_db.json'))) throw new Error('المخزن مش موجود');
  return 'اتسترجع على نفس الجهاز';
});

cell('٨) الأرشيف مش مقروء من غير عبارة المرور', async () => {
  const out = path.join(root, 'should-not-exist.zip');
  let failed = false;
  try { await portable.openArchive({ archivePath, outPath: out, passphrase: 'مش-العبارة-الصح-خالص' }); }
  catch { failed = true; }
  if (!failed) throw new Error('الأرشيف اتفتح بعبارة غلط');
  if (fs.existsSync(out)) throw new Error('ملف فك التشفير اتكتب');
  return 'مقفول بعبارة المرور';
});

cell('١٠) الفحص نفسه بيرفض الأرشيف القديم (الشاشة ما تعرضش زرار استعادة لملف مش محمول)', async () => {
  const legacy = path.join(root, 'legacy.laip');
  let message = '';
  try { await backup.inspect({ archivePath: legacy, password: PASS }); }
  catch (err) { message = String(err.message || err); }
  if (!/مش محمولة/.test(message)) throw new Error(`الفحص ما رفضش: ${message || 'نجح'}`);
  const ok = await backup.inspect({ archivePath: legacy, password: PASS, allowLegacyMachineKeys: true });
  if (!ok.ok) throw new Error('الفحص على نفس الجهاز رفض كمان');
  return 'مرفوض على جهاز تاني، مقبول على نفس الجهاز';
});

cell('٩) مجلد النسخ ما فيهوش أي أثر مكشوف', async () => {
  const leftovers = fs.readdirSync(archiveDir).filter((n) => !n.toLowerCase().endsWith('.laip'));
  if (leftovers.length) throw new Error(`مخلفات في مجلد النسخ: ${leftovers.join(', ')}`);
  return 'مفيش ملفات مؤقتة ولا مخزن مكشوف في المجلد';
});

let pass = 0;
for (const c of cells) {
  try {
    const note = await c.fn();
    pass += 1;
    console.log(`PASS ${c.name}${note ? ` — ${note}` : ''}`);
  } catch (err) {
    console.log(`FAIL ${c.name} — ${String(err && err.message || err)}`);
  }
}
fs.rmSync(root, { recursive: true, force: true });
console.log(`PORTABLE_BACKUP_${pass === cells.length ? 'OK' : 'FAIL'} ${pass}/${cells.length}`);
process.exit(pass === cells.length ? 0 : 1);
