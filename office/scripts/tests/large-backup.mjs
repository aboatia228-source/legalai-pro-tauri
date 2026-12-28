/**
 * النسخة الكاملة المشفرة على بيانات كبيرة: إثبات إن مفيش سقف ٢ جيجا، وإن
 * الذاكرة ثابتة، وإن النسخة بتسترجع فعلًا.
 *
 * بيتبني بيانات تجريبية (ملفات عشوائية غير قابلة للضغط + مخزن مقفول)، وبيعدي
 * على نفس المسار اللي الشاشة بتستخدمه: tauriBackup.backup → inspect → restore.
 *
 * التشغيل على مراحل (كل مرحلة في أمر لوحدها، عشان الحجم الكبير):
 *   node scripts/tests/large-backup.mjs make     --dir /tmp/laip-large --mb 3300
 *   node scripts/tests/large-backup.mjs backup   --dir /tmp/laip-large
 *   node scripts/tests/large-backup.mjs restore  --dir /tmp/laip-large
 *   node scripts/tests/large-backup.mjs verify   --dir /tmp/laip-large
 *   node scripts/tests/large-backup.mjs cleanup  --dir /tmp/laip-large
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const backup = require('../../node-services/tauriBackup.cjs');

const args = process.argv.slice(2);
const stage = args[0];
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const root = path.resolve(flag('dir', '/tmp/laip-large'));
const mb = Number(flag('mb', '3300'));
const password = flag('password', 'عبارة-مرور-للاختبار-الكبير-١٢٣');
const storeKeyHex = flag('key', 'ab'.repeat(32));
const dataDir = path.join(root, 'data');
const folder = path.join(root, 'backups');
const target = path.join(root, 'restored');
const stateFile = path.join(root, 'state.json');
const readState = () => (fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {});
const writeState = (value) => fs.writeFileSync(stateFile, JSON.stringify({ ...readState(), ...value }, null, 2));
const human = (bytes) => `${(bytes / 1024 ** 3).toFixed(2)} GiB (${bytes} bytes)`;

// قياس أقصى ذاكرة مستخدمة طول المرحلة: عيّنة كل ٥٠ مللي + أقصى من نظام التشغيل.
let peak = 0;
const sample = () => { peak = Math.max(peak, process.memoryUsage().rss); };
const timer = setInterval(sample, 50);
const report = (label, started, extra = {}) => {
  sample();
  const os = process.resourceUsage().maxRSS * 1024;
  const lines = [
    `${label}`,
    `  الزمن: ${((Date.now() - started) / 1000).toFixed(1)} ثانية`,
    `  أقصى ذاكرة (RSS): ${(Math.max(peak, os) / 1024 ** 2).toFixed(0)} ميجا`,
    ...Object.entries(extra).map(([key, value]) => `  ${key}: ${value}`),
  ];
  console.log(lines.join('\n'));
  return { ms: Date.now() - started, peakRss: Math.max(peak, os) };
};

function sealedStore(rows) {
  const iv = crypto.randomBytes(12);
  const key = Buffer.from(storeKeyHex, 'hex');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(rows), 'utf8'), cipher.final()]);
  return JSON.stringify({ sealed: 'v1', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') });
}

function makeData() {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(path.join(dataDir, 'documents'), { recursive: true });
  fs.mkdirSync(folder, { recursive: true });
  // مخزن مقفول حقيقي بحجم معقول (سجلات مكاتب) — بيتفك على دفعات وقت النسخة.
  const clients = {};
  for (let i = 0; i < 4000; i += 1) clients[`client-${i}`] = { id: `client-${i}`, fullName: `موكل تجريبي ${i}`, phone: `0100000${String(i).padStart(4, '0')}`, notes: 'ملاحظة '.repeat(20) };
  const storeText = sealedStore({ clients, cases: {}, sessions: {}, financeTransactions: {} });
  fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), storeText);
  const sizes = [
    // أكبر ملف بيتعدى ٢ جيجا بنفسه: ده اللي كان بيوقف النسخة قبل الإصلاح.
    ['documents/scan-01.bin', Math.round(mb * 0.8)],
    ['documents/scan-02.bin', Math.round(mb * 0.15)],
    ['documents/scan-03.bin', Math.round(mb * 0.05)],
  ];
  const digests = {};
  for (const [rel, sizeMb] of sizes) {
    const file = path.join(dataDir, ...rel.split('/'));
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(file, 'w', 0o600);
    let written = 0;
    while (written < sizeMb * 1024 * 1024) {
      const chunk = crypto.randomBytes(Math.min(8 * 1024 * 1024, sizeMb * 1024 * 1024 - written));
      hash.update(chunk);
      fs.writeSync(fd, chunk);
      written += chunk.length;
    }
    fs.closeSync(fd);
    digests[rel] = { bytes: written, sha256: hash.digest('hex') };
  }
  writeState({ digests, storeSha: crypto.createHash('sha256').update(storeText).digest('hex') });
  const total = Object.values(digests).reduce((sum, d) => sum + d.bytes, 0) + Buffer.byteLength(storeText);
  console.log(`اتعملت بيانات تجريبية: ${human(total)} في ${dataDir}`);
  for (const [rel, info] of Object.entries(digests)) console.log(`  ${rel}: ${human(info.bytes)}`);
}

/**
 * ZIP64: ملف واحد أكبر من ٤ جيجا (sparse — الأصفار مش بتتكتب على القرص، فالاختبار
 * رخيص) لازم يتكتب ويترجع صح. الحجم غير المضغوط بيعدي ٤ جيجا، فالمدخل لازم
 * يتكتب بحقول ZIP64، والقارئ لازم يفهمها.
 */
async function runZip64() {
  const dir = path.join(root, 'zip64');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'data', 'documents'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  const huge = path.join(dir, 'data', 'documents', 'huge.bin');
  const fd = fs.openSync(huge, 'w', 0o600);
  fs.ftruncateSync(fd, 4500 * 1024 * 1024);
  fs.closeSync(fd);
  fs.writeFileSync(path.join(dir, 'data', '.office_sync_db.json'), sealedStore({ clients: { one: { id: 'one' } } }));
  fs.writeFileSync(path.join(dir, 'data', 'documents', 'tail.txt'), 'آخر ملف بعد الأربعة جيجا\n');
  const started = Date.now();
  const made = await backup.backup({ dataDir: path.join(dir, 'data'), folder: path.join(dir, 'backups'), password, storeKeyHex });
  const archiveBytes = fs.statSync(made.file).size;
  const numbers = report('ZIP64 (ملف ٤.٥ جيجا)', started, {
    'حجم غير مضغوط': human(4500 * 1024 * 1024),
    'حجم الأرشيف': human(archiveBytes),
  });
  // القراءة: نفس فتح النسخة اللي الاستعادة بتعمله.
  const opened = await backup.inspect({ archivePath: made.file, password, keep: true });
  let failures = 0;
  const check = (label, ok, detail = '') => {
    if (!ok) failures += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : ` — ${detail}`}`);
  };
  try {
    const restoredHuge = fs.statSync(path.join(opened.stage, 'documents', 'huge.bin'));
    const tail = fs.readFileSync(path.join(opened.stage, 'documents', 'tail.txt'), 'utf8');
    check('١ الملف ٤.٥ جيجا اتكتب واتقرا كامل', restoredHuge.size === 4500 * 1024 * 1024, String(restoredHuge.size));
    check('٢ الملف اللي بعده اتقرا صح (الترتيب بعد الحقول التراكمية)', tail.trim() === 'آخر ملف بعد الأربعة جيجا', tail);
  } finally {
    fs.rmSync(opened.workDir, { recursive: true, force: true });
  }
  console.log(failures === 0 ? 'ZIP64_OK' : `ZIP64_FAILED (${failures})`);
  if (failures) process.exitCode = 1;
  void numbers;
}

async function runBackup() {
  const started = Date.now();
  const made = await backup.backup({ dataDir, folder, password, storeKeyHex });
  const size = fs.statSync(made.file).size;
  const numbers = report('النسخة الكاملة', started, {
    'حجم الملف الناتج': human(size),
    'الملف': path.basename(made.file),
    'ملفات في البيان': made.records,
    'محمولة': String(made.portable),
  });
  writeState({ archive: made.file, archiveBytes: size, backup: numbers });
  console.log('BACKUP_OK');
}

async function runRestore() {
  const { archive } = readState();
  if (!archive || !fs.existsSync(archive)) throw new Error('مفيش نسخة — شغّل backup الأول.');
  // الهدف مكتب شبه فاضي: المكتب اللي بيتسترجع عليه عنده مخزن صغير بس، فالنسخة
  // الجانبية (rollback) تفضل صغيرة.
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, '.office_sync_db.json'), sealedStore({ clients: { old: { id: 'old' } } }));
  const started = Date.now();
  const restored = await backup.restore({ archivePath: archive, password, dataDir: target });
  const numbers = report('الاستعادة', started, {
    'ملفات رجعت': restored.files,
    'الحالة القديمة محفوظة': String(restored.previousStoreKeptAt || ''),
  });
  writeState({ restore: numbers });
  console.log('RESTORE_OK');
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file, { highWaterMark: 1024 * 1024 })
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

async function runVerify() {
  const { digests, archiveBytes } = readState();
  let failures = 0;
  const check = (label, ok, detail = '') => {
    if (!ok) failures += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : ` — ${detail}`}`);
  };
  check('١ ملف النسخة أكبر من ٢ جيجا', archiveBytes > 2 * 1024 ** 3, human(archiveBytes));
  for (const [rel, info] of Object.entries(digests)) {
    const file = path.join(target, ...rel.split('/'));
    const exists = fs.existsSync(file);
    const hash = exists ? await hashFile(file) : '';
    check(`٢ المسترجع مطابق للأصل: ${rel} (${human(info.bytes)})`, exists && hash === info.sha256, hash.slice(0, 16));
  }
  // المخزن جوه الأرشيف مكشوف (الأرشيف نفسه مقفول بعبارة المرور)، والبرنامج
  // بيقفله بمفتاح الجهاز الجديد أول ما يقوم. فالمسترجع هنا JSON عادي.
  const storeFile = path.join(target, '.office_sync_db.json');
  let storeOk = false;
  try {
    const raw = fs.readFileSync(storeFile, 'utf8');
    const parsed = JSON.parse(raw.trimStart().startsWith('{"sealed') ? '' : raw);
    storeOk = Object.keys(parsed.clients || {}).length === 4000;
  } catch (err) {
    storeOk = false;
    console.log(`  (قراءة المخزن المسترجع فشلت: ${err.message})`);
  }
  check('٣ المخزن رجع بكل سجلاته (٤٠٠٠ موكل)', storeOk);
  console.log(failures === 0 ? 'LARGE_BACKUP_OK' : `LARGE_BACKUP_FAILED (${failures})`);
  process.exitCode = failures === 0 ? 0 : 1;
}

try {
  if (stage === 'make') makeData();
  else if (stage === 'backup') await runBackup();
  else if (stage === 'restore') await runRestore();
  else if (stage === 'verify') await runVerify();
  else if (stage === 'zip64') await runZip64();
  else if (stage === 'cleanup') { fs.rmSync(root, { recursive: true, force: true }); console.log('اتمسح'); }
  else throw new Error('مرحلة غير معروفة: make | backup | restore | verify | cleanup');
} finally {
  clearInterval(timer);
}
