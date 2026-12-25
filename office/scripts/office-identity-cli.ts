/**
 * أداة هوية المكتب: status / verify / recover.
 *
 * بتشتغل على مجلد بيانات المكتب من غير ما السيرفر يبقى شغال، وبتقرا نفس
 * الملفات بنفس القواعد اللي السيرفر بيستخدمها. الهدف إن اللي بيشغّلها (ومش
 * بالضرورة مبرمج) يعرف: الهوية سليمة ولا لأ، ولو مش سليمة يعمل إيه بالظبط.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { officeSecretHash, OFFICE_DEVICE_ID, OFFICE_DEVICE_SCHEMA } from '../src/server/officeIdentity';
import { openStoreText, sealStorePayload, storeSealKeyFromEnv } from '../src/server/storeSeal';

type Check = { key: string; ok: boolean; label: string; detail: string; fixable: boolean };

const argv = process.argv.slice(2);
const command = String(argv[0] || '').toLowerCase();
const flag = (name: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? String(argv[i + 1] || '') : '';
};

const dataDir = (() => {
  const fromFlag = flag('data-dir');
  if (fromFlag) return path.resolve(fromFlag);
  const fromEnv = String(process.env.LEGALAI_DATA_DIR || '').trim();
  return path.resolve(fromEnv || process.cwd());
})();

const storePath = path.join(dataDir, '.office_sync_db.json');
const secretPath = path.join(dataDir, '.office_ui_secret');
const readyPath = path.join(dataDir, '.office_identity.ready');
const auditPath = path.join(dataDir, '.office_identity_audit.log');
const key = storeSealKeyFromEnv();

const usage = () => {
  const self = path.basename(process.argv[1] || 'office-identity.cjs');
  console.log(`أداة هوية المكتب — ${self}

الاستخدام:
  node ${self} status   [--data-dir PATH]   حالة الهوية دلوقتي (قراءة بس)
  node ${self} verify   [--data-dir PATH]   نفس الفحوص بنتيجة نهائية والأمر اللي بعده
  node ${self} recover  [--data-dir PATH] --confirm ${OFFICE_DEVICE_ID}
                                            سر جديد للمكتب بعد تأكيد كتابة المعرّف

مجلد البيانات: --data-dir، أو LEGALAI_DATA_DIR، أو مجلد التشغيل الحالي.
مفتاح قفل المخزن: LEGALAI_STORE_KEY (لازم يكون موجود لو المخزن مقفول).
`);
};

const readStore = (): { ok: boolean; error: string; store: any } => {
  try {
    if (!fs.existsSync(storePath)) return { ok: false, error: 'ملف المخزن مش موجود', store: null };
    const raw = fs.readFileSync(storePath, 'utf8');
    const text = openStoreText(raw, key, false);
    const store = JSON.parse(text);
    return { ok: true, error: '', store };
  } catch (err: any) {
    return { ok: false, error: String(err?.message || err), store: null };
  }
};

const readSecret = (): string => {
  try {
    return String(fs.readFileSync(secretPath, 'utf8')).trim();
  } catch {
    return '';
  }
};

const collect = (): { checks: Check[]; store: any; record: any; secret: string } => {
  const loaded = readStore();
  const store = loaded.store;
  const record = store?.officeDevice || null;
  const secret = readSecret();
  const checks: Check[] = [];

  checks.push({
    key: 'store',
    ok: loaded.ok,
    label: 'ملف المخزن',
    detail: loaded.ok ? storePath : `${storePath} — ${loaded.error}`,
    fixable: false,
  });
  checks.push({
    key: 'record',
    ok: Boolean(record && record.id && record.secretHash && record.storeInstanceId),
    label: 'سجل هوية المكتب',
    detail: record
      ? `المعرّف ${record.id} · اسم المكتب ${record.officeName || '(فاضي)'} · نسخة المخزن ${record.storeInstanceId}`
      : 'مفيش سجل officeDevice في المخزن',
    fixable: false,
  });
  checks.push({
    key: 'schema',
    ok: Number(record?.schemaVersion || 0) === OFFICE_DEVICE_SCHEMA,
    label: 'إصدار شكل السجل',
    detail: `schemaVersion=${String(record?.schemaVersion ?? 'مش موجود')} (المتوقع ${OFFICE_DEVICE_SCHEMA})`,
    fixable: false,
  });
  checks.push({
    key: 'ready',
    ok: fs.existsSync(readyPath),
    label: 'علامة اكتمال الهوية',
    detail: readyPath,
    fixable: false,
  });
  checks.push({
    key: 'secret',
    ok: /^[a-f0-9]{48}$/.test(secret),
    label: 'سر واجهة المكتب',
    detail: secret ? `${secretPath} (${secret.length} حرف)` : `${secretPath} — مش موجود أو شكله غلط`,
    fixable: true,
  });
  checks.push({
    key: 'secretMatch',
    ok: Boolean(record && secret && officeSecretHash(secret) === String(record.secretHash || '')),
    label: 'السر مطابق للسجل',
    detail: record && secret
      ? (officeSecretHash(secret) === record.secretHash ? 'مطابق' : 'مش مطابق: السجل بيقول سر تاني')
      : 'مش قادر أقارن (سجل أو سر ناقص)',
    fixable: true,
  });
  checks.push({
    key: 'fingerprint',
    ok: Boolean(String(record?.keyFingerprint || '')),
    label: 'بصمة مفتاح المكتب',
    detail: String(record?.keyFingerprint || 'مش موجودة'),
    fixable: false,
  });
  checks.push({
    key: 'identityMatchesStore',
    ok: Boolean(record?.storeInstanceId && store?.officeId && String(store.officeId) === String(record.storeInstanceId)),
    label: 'هوية السجل = هوية المخزن',
    detail: `officeId=${String(store?.officeId || 'مفيش')} · storeInstanceId=${String(record?.storeInstanceId || 'مفيش')}`,
    fixable: false,
  });
  return { checks, store, record, secret };
};

const printChecks = (checks: Check[]) => {
  for (const c of checks) {
    console.log(`${c.ok ? '✅' : '❌'} ${c.label}: ${c.detail}`);
  }
};

const nextStep = (checks: Check[], dataDirPath: string): string => {
  const self = path.basename(process.argv[1] || 'office-identity.cjs');
  const failing = checks.filter((c) => !c.ok);
  if (!failing.length) return 'مفيش حاجة محتاجة إصلاح — المكتب سليم.';
  if (failing.every((c) => c.fixable)) {
    return `شغّل: node ${self} recover --data-dir "${dataDirPath}" --confirm ${OFFICE_DEVICE_ID}  (بيسألك تكتب ${OFFICE_DEVICE_ID} الأول)`;
  }
  if (failing.some((c) => c.key === 'store')) {
    return 'المخزن نفسه مش مقروء: استرجع آخر نسخة احتياطية من شاشة النسخ في البرنامج، وبعدها شغّل verify تاني.';
  }
  return 'السجل نفسه ناقص أو شكله غلط: افتح البرنامج مرة واحدة عشان يبني السجل من جديد، وبعدها شغّل verify تاني. لو لسه ناقص، استرجع نسخة احتياطية.';
};

const cmdStatus = () => {
  const { checks } = collect();
  console.log(`مجلد البيانات: ${dataDir}`);
  console.log(`مفتاح قفل المخزن: ${key ? 'موجود' : 'مش موجود'}`);
  printChecks(checks);
  console.log(`النتيجة: ${checks.filter((c) => c.ok).length}/${checks.length} سليم`);
  process.exit(0);
};

const cmdVerify = () => {
  const { checks } = collect();
  console.log('تقرير هوية المكتب');
  console.log(`مجلد البيانات: ${dataDir}`);
  console.log('');
  printChecks(checks);
  const failed = checks.filter((c) => !c.ok);
  console.log('');
  console.log(`النتيجة: ${failed.length ? `فيه ${failed.length} حاجة مش سليمة` : 'كله سليم'}`);
  console.log(`الأمر اللي تعمله بعد كده: ${nextStep(checks, dataDir)}`);
  process.exit(failed.length ? 1 : 0);
};

const cmdRecover = () => {
  const { checks, store, record } = collect();
  const blockers = checks.filter((c) => !c.ok && !c.fixable);
  console.log('إصلاح هوية المكتب');
  printChecks(checks);
  if (blockers.length) {
    console.log('');
    console.log('مش هينفع أعمل سر جديد قبل ما الحاجات دي تتصلح:');
    for (const b of blockers) console.log(`  - ${b.label}: ${b.detail}`);
    console.log(`الأمر اللي تعمله بعد كده: ${nextStep(checks, dataDir)}`);
    process.exit(2);
  }
  if (!checks.some((c) => !c.ok)) {
    console.log('');
    console.log('مفيش حاجة محتاجة إصلاح: السر مطابق للسجل. مفيش تغيير اتعمل.');
    process.exit(0);
  }
  const confirm = flag('confirm');
  if (confirm !== OFFICE_DEVICE_ID) {
    console.log('');
    console.log(`محتاج تأكيد: اكتب معرّف المكتب بالحرف في --confirm، وهو ${OFFICE_DEVICE_ID}.`);
    console.log(`مثال: --confirm ${OFFICE_DEVICE_ID}`);
    process.exit(3);
  }
  const secret = crypto.randomBytes(24).toString('hex');
  const rotatedAt = new Date().toISOString();
  const nextRecord = { ...record, secretHash: officeSecretHash(secret), secretRotatedAt: rotatedAt };
  const nextStore = { ...store, officeDevice: nextRecord };
  const plain = JSON.stringify(nextStore, null, 2);
  const sealed = sealStorePayload(plain, key);
  const tmpStore = `${storePath}.recover-${process.pid}`;
  const tmpSecret = `${secretPath}.recover-${process.pid}`;
  try {
    fs.writeFileSync(tmpSecret, secret, { mode: 0o600 });
    fs.writeFileSync(tmpStore, sealed, { mode: 0o600 });
    fs.renameSync(tmpSecret, secretPath);
    fs.renameSync(tmpStore, storePath);
  } catch (err: any) {
    try { fs.rmSync(tmpStore, { force: true }); } catch { /* best effort */ }
    try { fs.rmSync(tmpSecret, { force: true }); } catch { /* best effort */ }
    console.log('');
    console.log(`فشل الكتابة على القرص: ${String(err?.message || err)}`);
    console.log(`الأمر اللي تعمله بعد كده: اتأكد إن مجلد البيانات قابل للكتابة (${dataDir}) وبعدها شغّل recover تاني.`);
    process.exit(4);
  }
  try {
    const line = JSON.stringify({
      at: rotatedAt,
      action: 'secret_rotated',
      code: '',
      entityType: 'office_identity',
      deviceId: String(record?.id || OFFICE_DEVICE_ID),
      source: 'cli',
      storeInstanceId: String(record?.storeInstanceId || ''),
    });
    fs.appendFileSync(auditPath, `${line}\n`, { mode: 0o600 });
  } catch { /* التدقيق مش شرط لنجاح الإصلاح */ }
  console.log('');
  console.log('السر اتغيّر واتحفظ. البرنامج لازم يتقفل ويتفتح تاني عشان يقرا السر الجديد.');
  console.log(`الأمر اللي تعمله بعد كده: شغّل node ${path.basename(process.argv[1] || 'office-identity.cjs')} verify --data-dir "${dataDir}"`);
  process.exit(0);
};

if (command === 'status') cmdStatus();
else if (command === 'verify') cmdVerify();
else if (command === 'recover') cmdRecover();
else {
  usage();
  process.exit(command ? 1 : 0);
}
