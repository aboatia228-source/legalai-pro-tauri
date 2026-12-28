'use strict';
/**
 * النسخة الاحتياطية لنسخة Tauri: ملف `.laip` مشفّر بعبارة مرور بيكتبها صاحب
 * المكتب وقت النسخة، ومش بتتخزن في أي مكان.
 *
 * قواعد ثابتة:
 *  - الأرشيف **ما بيحملش أي مفتاح جهاز**: لا `store.key.dpapi` ولا
 *    `.office_ui_secret` ولا أي `*.dpapi`. النسخة لازم تفتح على جهاز تاني.
 *  - المخزن بيدخل الأرشيف **مكشوف** (بعد فك قفله بمفتاح الجهاز الحالي)، لأن
 *    القفل نفسه هو اللي بيمنع النسخة من إنها تكون محمولة. الأرشيف كله مقفول
 *    بعبارة المرور، فالبيانات مش مكشوفة على القرص.
 *  - عند الاستعادة: الملفات بتتكتب من غير أي مفتاح، والغلاف بيولّد مفتاح
 *    جديد للجهاز، والسيرفر بيقفل المخزن الجديد بيه أول ما يقوم.
 *  - النسخ القديمة اللي فيها مفتاح جهاز: بتترفض برسالة واضحة إنها مش محمولة،
 *    إلا لو الجهاز نفسه قال إنه يقدر يفك المفتاح (استعادة على نفس الجهاز).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zip = require('./backupZip.cjs');
const portable = require('./portableArchive.cjs');

const MANIFEST = 'tauri-backup-manifest.json';
const STORE_FILE = '.office_sync_db.json';
const SCHEMA = 'legalai-tauri-backup-v2';
const SKIP = new Set(['node_modules', 'backup-folder.txt']);
/** ملفات مفاتيح الجهاز: ممنوعة في الأرشيف. */
const isMachineKeyFile = (name) => {
  const n = String(name || '');
  return n === '.office_ui_secret' || n.toLowerCase().endsWith('.dpapi');
};
const isWorkPath = (rel) => /(^|\/)(backup-work|incoming|inspect|portable-work|restore-stage|restore-aside)-/.test(rel);

const digestFile = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function listFiles(root, base = root, out = []) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (SKIP.has(entry.name) || isMachineKeyFile(entry.name) || isWorkPath(rel)) continue;
    if (entry.isDirectory()) listFiles(full, base, out);
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

/** كل الملفات كما هي — بتتستخدم في الفحص بس، عشان نعرف الأرشيف فيه مفتاح ولا لأ. */
function listAllFiles(root, base = root, out = []) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (SKIP.has(entry.name) || isWorkPath(rel)) continue;
    if (entry.isDirectory()) listAllFiles(full, base, out);
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 512) {
    throw new Error('عبارة المرور لازم تكون من 12 حرف على الأقل، وهي اللي بتفتح النسخة على أي جهاز.');
  }
}

// التعريف في مكان واحد: server/sealedText.cjs (السيرفر بيقرا منه كمان).
const { isSealedStoreText } = require('../server/sealedText.cjs');

/** بيفك قفل المخزن بمفتاح الجهاز (نفس صيغة server.ts: sealStorePayload). */
function openSealedStore(raw, storeKeyHex) {
  if (!isSealedStoreText(raw)) return raw;
  const keyHex = String(storeKeyHex || '').trim();
  if (!/^[a-fA-F0-9]{64}$/.test(keyHex)) {
    throw new Error('مفتاح المخزن مش متاح للنسخة — النسخة دي هتطلع غير محمولة. اقفل البرنامج وافتحه تاني وجرب.');
  }
  let box;
  try { box = JSON.parse(raw); } catch { throw new Error('المخزن المقفول تالف: مش قادر أقرا محتواه.'); }
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), Buffer.from(String(box.iv), 'base64'));
  decipher.setAuthTag(Buffer.from(String(box.tag), 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(String(box.data), 'base64')), decipher.final()]).toString('utf8');
}

/** آخر نسخة في المجلد: الاسم والحجم والتاريخ — اللي شاشة الإعدادات بتعرضه. */
function state({ folder }) {
  const result = { folder: String(folder || ''), lastBackup: null, passwordStored: false };
  if (!result.folder || !fs.existsSync(result.folder)) return result;
  const files = fs.readdirSync(result.folder, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.laip'))
    .map((e) => {
      const full = path.join(result.folder, e.name);
      const stat = fs.statSync(full);
      return { file: e.name, path: full, sizeBytes: stat.size, at: stat.mtime.toISOString() };
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  result.lastBackup = files[0] || null;
  return result;
}

/** نسخة كاملة: ضغط مجلد البيانات (بلا مفاتيح جهاز)، بيان بالبصمات، وقفل بعبارة المرور. */
async function backup({ dataDir, folder, password, storeKeyHex, onProgress }) {
  checkPassword(password);
  if (!dataDir || !fs.existsSync(dataDir)) throw new Error('مجلد بيانات المكتب مش موجود.');
  if (!folder) throw new Error('اختار مجلد النسخة الأول.');
  fs.mkdirSync(folder, { recursive: true });
  // مجلد العمل في temp النظام، مش في مجلد النسخ: المجلد ده غالبًا متزامن مع
  // Google Drive، والمخزن المكشوف لازم ما يعديش عليه ولا للحظة.
  const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'laip-backup-work-'));
  const stage = path.join(work, 'stage');
  fs.mkdirSync(stage, { recursive: true });
  try {
    onProgress?.({ phase: 'copy', done: 0, total: 0 });
    const files = listFiles(dataDir);
    let storePlain = false;
    for (const rel of files) {
      const source = path.join(dataDir, ...rel.split('/'));
      const target = path.join(stage, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (rel === STORE_FILE) {
        // المخزن بيدخل مكشوف: القفل بمفتاح الجهاز هو اللي بيمنع النسخة من إنها
        // تكون محمولة. الأرشيف نفسه مقفول بعبارة المرور.
        const raw = fs.readFileSync(source, 'utf-8');
        const plain = openSealedStore(raw, storeKeyHex);
        fs.writeFileSync(target, plain, 'utf-8');
        storePlain = true;
      } else {
        fs.copyFileSync(source, target);
      }
    }
    const manifest = {
      schema: SCHEMA,
      createdAt: new Date().toISOString(),
      storePlain,
      machineKeysIncluded: false,
      files: files.map((rel) => ({ path: rel, sha256: digestFile(path.join(stage, ...rel.split('/'))) })),
    };
    fs.writeFileSync(path.join(stage, MANIFEST), JSON.stringify(manifest, null, 2), 'utf-8');
    onProgress?.({ phase: 'zip', done: files.length, total: files.length });
    const plainZip = path.join(work, 'plain.zip');
    await zip.zipFromDirectory(stage, plainZip);
    const name = `LegalAI-Pro-backup-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}.laip`;
    const outPath = path.join(folder, name);
    onProgress?.({ phase: 'seal', done: 0, total: 0 });
    await portable.seal({ zipPath: plainZip, outPath, passphrase: password });
    const sizeBytes = fs.statSync(outPath).size;
    // فحص بعد الكتابة: الملف بيتفتح بنفس العبارة، والبيان جواه سليم.
    const check = await inspect({ archivePath: outPath, password });
    return { ok: true, file: outPath, name, sizeBytes, records: check.files, createdAt: manifest.createdAt, portable: check.portable };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** أعداد اللي في المخزن جوه الأرشيف — اللي شاشة الاستعادة بتعرضه للمعاينة. */
function storeCounts(stage) {
  try {
    const file = path.join(stage, STORE_FILE);
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf-8');
    if (isSealedStoreText(raw)) return null;
    const db = JSON.parse(raw);
    const len = (key) => (Array.isArray(db[key]) ? db[key].length : 0);
    let documents = 0;
    const docsDir = path.join(stage, 'documents');
    if (fs.existsSync(docsDir)) {
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) walk(path.join(dir, entry.name));
          else documents += 1;
        }
      };
      walk(docsDir);
    }
    return { clients: len('clients'), cases: len('cases'), sessions: len('sessions'), finance: len('finance'), documents };
  } catch {
    return null;
  }
}

/** فتح الملف والتحقق منه من غير ما نلمس المخزن الحالي. */
async function inspect({ archivePath, password, keep = false, allowLegacyMachineKeys = false }) {
  checkPassword(password);
  if (!archivePath || !fs.existsSync(archivePath)) throw new Error('ملف النسخة مش موجود.');
  const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'laip-inspect-'));
  try {
    const plain = path.join(work, 'plain.zip');
    try {
      await portable.openArchive({ archivePath, outPath: plain, passphrase: password });
    } catch (err) {
      if (process.env.LEGALAI_DEBUG_INSPECT) throw err;
      throw new Error('عبارة المرور مش صح، أو الملف اتغيّر بعد ما اتعمل. مفيش حاجة اتلمست في المكتب.');
    }
    const stage = path.join(work, 'stage');
    fs.mkdirSync(stage, { recursive: true });
    await zip.expandZipSafely(plain, stage);
    const manifestPath = path.join(stage, MANIFEST);
    if (!fs.existsSync(manifestPath)) throw new Error('الملف ده مش نسخة احتياطية للبرنامج.');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    let bad = 0;
    for (const entry of manifest.files || []) {
      const full = path.join(stage, ...String(entry.path).split('/'));
      if (!fs.existsSync(full) || digestFile(full) !== entry.sha256) bad += 1;
    }
    if (bad > 0) throw new Error(`النسخة فيها ${bad} ملف مش مطابق لبصمته — مش بنسترجع منها.`);
    // محمولة = مفيش أي مفتاح جهاز جوه الأرشيف، والمخزن مش مقفول بمفتاح جهاز.
    const all = listAllFiles(stage);
    const containsMachineKeys = all.some((rel) => isMachineKeyFile(path.basename(rel)));
    const storeRaw = fs.existsSync(path.join(stage, STORE_FILE)) ? fs.readFileSync(path.join(stage, STORE_FILE), 'utf-8') : '';
    const storeSealed = isSealedStoreText(storeRaw);
    const isPortable = !containsMachineKeys && !storeSealed;
    // الأرشيف القديم بيتوقف هنا مش عند الاستعادة: الشاشة ما تعرضش «استعادة»
    // لملف مش هيفتح على جهاز تاني، والرسالة تقول السبب.
    if (!isPortable && !allowLegacyMachineKeys) {
      throw new Error(
        'النسخة دي مش محمولة: فيها مفتاح جهاز قديم (أو مخزن مقفول بمفتاحه)، ومش هتفتح على جهاز تاني. ' +
        'اعمل نسخة جديدة من النسخة الحالية — النسخ الجديدة بتتفتح بعبارة المرور على أي جهاز. مفيش حاجة اتلمست في المكتب.'
      );
    }
    return {
      ok: true,
      createdAt: manifest.createdAt,
      files: (manifest.files || []).length,
      stage,
      workDir: work,
      schema: String(manifest.schema || 'legalai-tauri-backup-v1'),
      containsMachineKeys,
      storeSealed,
      counts: storeCounts(stage),
      portable: isPortable,
    };
  } finally {
    if (!keep && !process.env.LEGALAI_KEEP_INSPECT) fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * استعادة: بنتحقق الأول، وبنحفظ المخزن الحالي جانبًا قبل أي استبدال.
 * النسخة القديمة اللي فيها مفتاح جهاز بتترفض برسالة واضحة، إلا لو المستدعي
 * أكّد إنه على نفس الجهاز (allowLegacyMachineKeys).
 */
async function restore({ archivePath, password, dataDir, allowLegacyMachineKeys = false }) {
  const check = await inspect({ archivePath, password, keep: true, allowLegacyMachineKeys });
  try {
    if (!check.portable && !allowLegacyMachineKeys) {
      throw new Error(
        'النسخة دي مش محمولة: فيها مفتاح جهاز قديم (أو مخزن مقفول بمفتاحه)، ومش هتفتح على جهاز تاني. ' +
        'اعمل نسخة جديدة من النسخة الحالية — النسخ الجديدة بتتفتح بعبارة المرور على أي جهاز. مفيش حاجة اتلمست في المكتب.'
      );
    }
    return await swapIn(check, dataDir, password);
  } finally {
    fs.rmSync(check.workDir, { recursive: true, force: true });
  }
}

/**
 * الحالة القديمة بتتحفظ **مقفولة** بعبارة المرور اللي المستخدم كتبها للتو،
 * وبعد التحقق (فتح الأرشيف ومطابقة بصمات كل ملف) بنشيل المجلد المكشوف.
 * السبب: المجلد الجانبي كان نسخة كاملة من بيانات المكتب ومعاها مفتاح جهازها،
 * فأي حد على نفس حساب ويندوز كان يقدر يفتحها. الـRollback نفسه لسه موجود:
 * نفس الملف بيتسترجع بنفس العبارة.
 */
async function sealAside(asideDir, passphrase) {
  const outPath = `${asideDir}.laip`;
  const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'laip-aside-'));
  try {
    const stage = path.join(work, 'stage');
    fs.mkdirSync(stage, { recursive: true });
    const files = listAllFiles(asideDir);
    for (const rel of files) {
      const target = path.join(stage, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(asideDir, ...rel.split('/')), target);
    }
    const manifest = {
      schema: 'legalai-tauri-rollback-v1',
      createdAt: new Date().toISOString(),
      storePlain: false,
      machineKeysIncluded: true,
      files: files.map((rel) => ({ path: rel, sha256: digestFile(path.join(stage, ...rel.split('/'))) })),
    };
    fs.writeFileSync(path.join(stage, MANIFEST), JSON.stringify(manifest, null, 2), 'utf-8');
    const plainZip = path.join(work, 'aside.zip');
    await zip.zipFromDirectory(stage, plainZip);
    await portable.seal({ zipPath: plainZip, outPath, passphrase });
    // التحقق قبل أي حذف: الملف بيتفتح بالعبارة وكل بصمة مطابقة.
    const verify = path.join(work, 'verify');
    fs.mkdirSync(verify, { recursive: true });
    const reopened = path.join(work, 'reopened.zip');
    await portable.openArchive({ archivePath: outPath, outPath: reopened, passphrase });
    await zip.expandZipSafely(reopened, verify);
    const backManifest = JSON.parse(fs.readFileSync(path.join(verify, MANIFEST), 'utf-8'));
    const listed = new Set((backManifest.files || []).map((e) => String(e.path)));
    if (listed.size !== files.length) throw new Error('الأرشيف المقفول للحالة القديمة مش كامل');
    for (const entry of backManifest.files || []) {
      const full = path.join(verify, ...String(entry.path).split('/'));
      if (!fs.existsSync(full) || digestFile(full) !== entry.sha256) {
        throw new Error(`ملف مش مطابق في أرشيف الحالة القديمة: ${entry.path}`);
      }
    }
    fs.rmSync(asideDir, { recursive: true, force: true });
    return outPath;
  } catch (err) {
    fs.rmSync(outPath, { force: true });
    throw err;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** استبدال ذري: تجهيز مجلد كامل جانبًا، وبعدين رينيم مزدوج مع رجوع عند الفشل. */
async function swapIn(check, dataDir, passphrase) {
  if (!dataDir) throw new Error('مسار بيانات المكتب مش معروف.');
  const parent = path.dirname(dataDir);
  fs.mkdirSync(parent, { recursive: true });
  const staged = fs.mkdtempSync(path.join(parent, 'restore-stage-'));
  const aside = path.join(parent, `store-before-restore-${Date.now()}`);
  try {
    for (const rel of listAllFiles(check.stage)) {
      if (rel === MANIFEST) continue;
      // مفاتيح الجهاز ما بتتنقلش: الغلاف بيولّد مفتاح جديد والسيرفر بيقفل بيه.
      if (isMachineKeyFile(path.basename(rel)) && !check.containsMachineKeys) continue;
      const target = path.join(staged, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(check.stage, ...rel.split('/')), target);
    }
    const hadStore = fs.existsSync(dataDir);
    if (hadStore) fs.renameSync(dataDir, aside);
    try {
      fs.renameSync(staged, dataDir);
    } catch (err) {
      if (hadStore && !fs.existsSync(dataDir)) fs.renameSync(aside, dataDir);
      throw err;
    }
    if (!hadStore) return { ok: true, files: check.files, previousStoreKeptAt: '', previousStoreSealed: false, portable: check.portable };
    // الحالة القديمة بتتقفل قبل ما نرجع: مفيش مجلد مكشوف بيفضل على القرص.
    const sealedAside = await sealAside(aside, passphrase);
    return { ok: true, files: check.files, previousStoreKeptAt: sealedAside, previousStoreSealed: true, portable: check.portable };
  } finally {
    fs.rmSync(staged, { recursive: true, force: true });
  }
}

module.exports = { state, backup, inspect, restore, storeCounts, MANIFEST, SCHEMA, isMachineKeyFile };
