const { say, readJob } = require('./hostCommon.cjs');
'use strict';
/**
 * منفّذ النسخة الاحتياطية لنسخة Tauri: بياخد الطلب JSON على stdin، بينفّذ
 * عملية واحدة، وبيرجّع سطر JSON واحد على stdout. الغلاف (Rust) هو اللي
 * بيشغّله بـnode الـsidecar، فالواجهة ما بتتجمدش والعبارة بتوصل من الذاكرة بس.
 */
const fs = require('node:fs');
const path = require('node:path');
const backup = require('./tauriBackup.cjs');


// المجلد اللي اختاره صاحب المكتب بيتحفظ في ملف صغير جنب المخزن،
// ومستبعد من النسخة نفسها (مش جزء من البيانات).
const folderFile = (dataDir) => path.join(String(dataDir || ''), 'backup-folder.txt');
const readFolder = (dataDir) => {
  try { return String(fs.readFileSync(folderFile(dataDir), 'utf8') || '').trim(); } catch { return ''; }
};
const writeFolder = (dataDir, folder) => {
  try {
    fs.mkdirSync(String(dataDir || ''), { recursive: true });
    fs.writeFileSync(folderFile(dataDir), String(folder || '').trim(), 'utf-8');
    return true;
  } catch { return false; }
};

// شكل الحالة اللي شاشة الإعدادات بتقراه — نفس شكل إلكترون بالظبط، عشان
// الشاشة تشتغل زي ما هي. أي خانة مش موجودة في نسخة Tauri بتتحط فاضية مش
// بمعلومة مخترعة: مفيش نسخة تلقائية على جدول، ومفيش مجلد خارجي.
function screenState(dataDir) {
  const folder = readFolder(dataDir);
  const st = backup.state({ folder });
  const last = st.lastBackup;
  const folderExists = Boolean(folder) && fs.existsSync(folder);
  const empty = { lastOkAt: '', lastRunAt: '', sizeBytes: 0, counts: null, error: '' };
  return {
    config: {
      localFolder: folder,
      offsiteFolder: '',
      offsiteEnabled: false,
      passphraseSet: false, // العبارة مش بتتخزن — الشاشة لازم تطلبها كل مرة
      passphraseWarningSeen: false,
    },
    status: {
      local: { ...empty },
      offsite: { ...empty },
      portable: last
        ? { lastOkAt: last.at, lastRunAt: last.at, sizeBytes: last.sizeBytes, counts: null, file: last.file, error: '' }
        : { ...empty, file: '' },
    },
    busy: false,
    driveSuggestion: '',
    sameVolume: false,
    localUnavailable: Boolean(folder) && !folderExists,
    offsiteUnavailable: false,
    oldLocalCopy: false,
    oldExternalCopy: false,
    destination: { folder, chosen: Boolean(folder), unavailable: Boolean(folder) && !folderExists },
    restore: readRestoreResult(dataDir),
  };
}

// نتيجة آخر استعادة: ملف صغير جنب المخزن (من غير أي سر) عشان الشاشة تعرض
// «تمت الاستعادة» بعد ما البرنامج يعيد التشغيل.
const restoreFile = (dataDir) => path.join(String(dataDir || ''), 'restore-last.json');
function readRestoreResult(dataDir) {
  try {
    const raw = fs.readFileSync(restoreFile(dataDir), 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}
function writeRestoreResult(dataDir, value) {
  try {
    fs.mkdirSync(String(dataDir || ''), { recursive: true });
    fs.writeFileSync(restoreFile(dataDir), JSON.stringify(value, null, 2), 'utf-8');
  } catch { /* الشاشة هتقول النتيجة من الرد نفسه */ }
}

(async () => {
  let job = {};
  try {
    job = await readJob();
    const op = String(job.op || '');
    if (op === 'state') {
      say({ ok: true, state: screenState(job.dataDir) });
    } else if (op === 'setFolder') {
      const folder = String(job.folder || '').trim();
      if (!folder) { say({ ok: false, error: 'مفيش مجلد' }); process.exitCode = 2; }
      else { writeFolder(job.dataDir, folder); say({ ok: true, state: screenState(job.dataDir) }); }
    } else if (op === 'runPortable') {
      // نفس اللي شاشة إلكترون بتناديه: عبارة المرور بتيجي مع الطلب.
      const folder = String(job.folder || '').trim() || readFolder(job.dataDir);
      if (!folder) { say({ ok: false, error: 'اختار مجلد النسخة الأول.' }); process.exitCode = 2; }
      else {
        const res = await backup.backup({ dataDir: job.dataDir, folder, password: job.password,
          storeKeyHex: process.env.LEGALAI_STORE_KEY,
          onProgress: (p) => say({ progress: p }) });
        say({ ok: true, state: screenState(job.dataDir), result: { file: res.file, name: res.name, sizeBytes: res.sizeBytes } });
      }
    } else if (op === 'backup') {
      const res = await backup.backup({
        dataDir: job.dataDir,
        folder: job.folder,
        password: job.password,
        storeKeyHex: process.env.LEGALAI_STORE_KEY,
        onProgress: (p) => say({ progress: p }),
      });
      say({ ok: true, result: { file: res.file, name: res.name, sizeBytes: res.sizeBytes, files: res.records, createdAt: res.createdAt } });
    } else if (op === 'inspect') {
      const res = await backup.inspect({ archivePath: job.archivePath, password: job.password });
      const name = path.basename(String(job.archivePath || ''));
      say({
        ok: true,
        preview: {
          file: name,
          archivePath: String(job.archivePath || ''),
          createdAt: res.createdAt,
          sealed: true, // كل نسخ .laip مقفولة بعبارة المرور
          files: res.files,
          portable: res.portable,
          documents: res.counts ? res.counts.documents : 0,
          counts: res.counts,
          editions: [{ name: 'LegalAIPro_MasterStorage', counts: res.counts }],
        },
      });
    } else if (op === 'restore') {
      const res = await backup.restore({
        archivePath: job.archivePath,
        password: job.password,
        dataDir: job.dataDir,
        // الاستعادة على نفس الجهاز بس هي اللي مسموح لها تقبل نسخة فيها مفتاح جهاز.
        allowLegacyMachineKeys: job.allowLegacyMachineKeys === true,
      });
      writeRestoreResult(job.dataDir, {
        ok: true,
        setAside: res.previousStoreKeptAt || '',
        files: res.files,
        at: new Date().toISOString(),
      });
      say({ ok: true, result: { files: res.files, previousStoreKeptAt: res.previousStoreKeptAt } });
    } else {
      say({ ok: false, error: 'عملية غير معروفة' });
      process.exitCode = 2;
    }
  } catch (err) {
    say({ ok: false, error: String((err && err.message) || err) });
    process.exitCode = 1;
  }
})();
