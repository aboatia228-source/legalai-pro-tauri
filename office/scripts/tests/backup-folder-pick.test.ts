/**
 * اختيار مجلد النسخة الاحتياطية: الحوار بيرجّع حالة نسخة كاملة (كائن)، والشاشة
 * لازم تستقبل نص أو سبب مكتوب — مش الكائن.
 *
 * العيب الأصلي: الكود القديم كان بياخد رد الغلاف زي ما هو ويحطه في حالة الشاشة
 * اللي بتترسم كنص، فـReact بيرمي «Minified React error #31: Objects are not
 * valid as a React child» ويشيل الشجرة كلها (شاشة سودا). الشكل اللي كان بيرجع:
 * { config, status, busy, driveSuggestion, sameVolume, localUnavailable,
 *   offsiteUnavailable, oldLocalCopy, oldExternalCopy, destination, restore }
 *
 * الاختبار بيقفل الباب ده: أي شكل بيرجع من الغلاف لازم يتحوّل لنص، وأي كائن
 * بيوصل للرسم بيفشل هنا قبل ما يفشل عند المستخدم.
 */
import assert from 'node:assert/strict';

const g = globalThis as any;
g.window = g;

// شكل الرد الحقيقي من hostApi.backup.chooseFolder في نسخة Tauri: حالة نسخة كاملة.
const stateFromBridge = {
  config: { localFolder: 'D:\\Backup\\Mohamoun', offsiteFolder: '', offsiteEnabled: false, passphraseSet: false, passphraseWarningSeen: false },
  status: { local: { lastOkAt: '2026-12-29T09:00:00.000Z', lastRunAt: '2026-12-29T09:00:00.000Z', sizeBytes: 1024, counts: null, error: '' }, offsite: {}, portable: {} },
  busy: false,
  driveSuggestion: 'D:\\Google Drive\\My Drive\\Mohamoun',
  sameVolume: true,
  localUnavailable: false,
  offsiteUnavailable: false,
  oldLocalCopy: false,
  oldExternalCopy: false,
  destination: { folder: 'D:\\Backup\\Mohamoun', chosen: true, unavailable: false },
  restore: null,
};

/** نفس شرط React: النص والرقم بيتعرضوا، والكائن بيرمي #31. */
function rendersAsChild(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'number';
}

g.hostApi = { backup: { chooseFolder: async () => stateFromBridge } };
const { pickBackupFolder, folderFromBackupState } = await import('../../src/lib/meshLinkClient.ts');

// 1) الغلاف بيرجّع كائن الحالة → المسار نص، والكائن ما يوصلش للشاشة.
const picked = await pickBackupFolder('D:\\Backup\\Mohamoun');
assert.equal(picked.folder, 'D:\\Backup\\Mohamoun', 'المسار لازم يتقرا من destination.folder كنص');
assert.equal(typeof picked.folder, 'string', 'المسار لازم يكون نص مش كائن');
assert.ok(rendersAsChild(picked.folder), 'المسار لازم ينفع يترسم كطفل في React');
assert.equal(picked.error, undefined, 'اختيار سليم مش خطأ');

// 2) الحالة من غير destination: المسار من config.localFolder.
g.hostApi.backup.chooseFolder = async () => ({ ...stateFromBridge, destination: undefined });
assert.equal((await pickBackupFolder()).folder, 'D:\\Backup\\Mohamoun', 'لازم يرجع لـconfig.localFolder لو مفيش destination');

// 3) المستخدم قفل الحوار: مفيش مجلد ومفيش خطأ — مش كائن فاضي يترسم.
g.hostApi.backup.chooseFolder = async () => ({ ...stateFromBridge, destination: { folder: '', chosen: false, unavailable: false }, config: { localFolder: '' } });
const closed = await pickBackupFolder();
assert.equal(closed.folder, null, 'قفل الحوار = مفيش اختيار');
assert.equal(closed.error, undefined, 'قفل الحوار مش خطأ');

// 4) الغلاف رفض أو وقع: سبب مكتوب كنص، والشاشة تعرضه.
g.hostApi.backup.chooseFolder = async () => { throw new Error('dialog closed by system'); };
const failed = await pickBackupFolder();
assert.equal(failed.folder, null, 'الفشل = مفيش مجلد');
assert.equal(typeof failed.error, 'string', 'سبب الفشل نص');
assert.ok(rendersAsChild(failed.error), 'سبب الفشل ينفع يترسم كطفل');

// 5) أي شكل غريب من الغلاف (نص، رقم، null، مسار مش نص) ما يطلعش كائن.
for (const weird of ['D:\\direct', 42, null, undefined, [], { destination: { folder: { nested: true } } }, { config: { localFolder: 12 } }]) {
  g.hostApi.backup.chooseFolder = async () => weird;
  const result = await pickBackupFolder();
  assert.ok(result.folder === null || typeof result.folder === 'string', `شكل غير متوقع (${JSON.stringify(weird)}) لازم يرجع نص أو لا شيء`);
  assert.ok(result.error === undefined || typeof result.error === 'string', 'السبب نص دايمًا');
}

// 6) الدالة المباشرة: كل الأشكال ترجع نص، ولا كائن واحد يتسرب.
for (const shape of [stateFromBridge, null, 'x', 7, {}, { destination: { folder: 5 } }, { config: { localFolder: null } }]) {
  assert.equal(typeof folderFromBackupState(shape), 'string', 'folderFromBackupState لازم ترجع نص دايمًا');
}

console.log('backup folder pick: 6/6 ok — الكائن ما يوصلش للشاشة، والمسار نص دايمًا');
