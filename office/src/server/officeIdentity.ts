/**
 * هوية جهاز المكتب: سجل واحد في مخزن المزامنة (`officeDevice`).
 *
 * المكتب مش دور مستخدم ومش صف في `users` ولا في `lawyerDevices`. هو **جهاز**:
 * ليه `id` ثابت، وبصمة مفتاح المخزن، وهاش السر اللي الواجهة بتتحقق بيه، ووقت
 * آخر تدوير للسر. أي صلاحية للمكتب لازم تيجي من السجل ده — مش من ثابت في الكود.
 *
 * التهيئة ذرّية: قفل → سر (من غير توليد جديد لو موجود) → سجل → علامة اكتمال.
 * التثبيتات القائمة عندها `.office_ui_secret` بالفعل؛ السجل بيتبنّى السر الموجود
 * **من غير ما يتغيّر** — لو اتغيّر، كل جهاز مربوط بالواجهة هيتفصل.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const OFFICE_DEVICE_ID = 'office_main';
export const OFFICE_DEVICE_SCHEMA = 1 as const;

export interface OfficeDeviceRecord {
  id: string;
  kind: 'office_main';
  officeName: string;
  storeInstanceId: string;
  keyFingerprint: string;
  secretHash: string;
  secretRotatedAt: string;
  createdAt: string;
  schemaVersion: number;
}

const sha256 = (value: string) => crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');

/** بصمة السر: الهاش بس هو اللي بيتخزن، السر نفسه ما بيتكتبش في المخزن. */
export const officeSecretHash = (secret: string) => sha256(`office-secret:${String(secret || '')}`);

/** بصمة مفتاح قفل المخزن: بتربط السجل بالمفتاح اللي الجهاز بيقفل بيه. */
export const officeKeyFingerprint = (keyHex: string) => {
  const key = String(keyHex || '').trim();
  return /^[a-fA-F0-9]{64}$/.test(key) ? sha256(`store-key:${key.toLowerCase()}`) : '';
};

const secretFile = (dataDir: string) => path.join(dataDir, '.office_ui_secret');
const lockFile = (dataDir: string) => path.join(dataDir, '.office_identity.lock');
const readyFile = (dataDir: string) => path.join(dataDir, '.office_identity.ready');
/** عمر القفل اللي بعده بنعتبره متروك من عملية ماتت. */
const OFFICE_LOCK_STALE_MS = 60_000;

const isRecord = (value: any): value is OfficeDeviceRecord =>
  Boolean(value && typeof value === 'object'
    && value.kind === 'office_main'
    && typeof value.id === 'string' && value.id
    && typeof value.secretHash === 'string' && /^[a-f0-9]{64}$/.test(value.secretHash)
    && typeof value.storeInstanceId === 'string' && value.storeInstanceId
    && Number(value.schemaVersion) === OFFICE_DEVICE_SCHEMA);

export interface OfficeIdentityResult {
  record: OfficeDeviceRecord | null;
  secret: string;
  adoptedSecret: boolean;
  created: boolean;
  error: string;
}

/**
 * بيقرا السجل، ولو مش موجود بيبنيه من السر الموجود. مش بيولّد سر جديد لو
 * السجل موجود، ومش بيولّد سر جديد لو فيه سر على القرص.
 */
export function ensureOfficeDevice(options: {
  dataDir: string;
  store: any;
  officeName?: string;
  storeKeyHex?: string;
  /** سر واجهة المكتب اللي القشرة جابته من مخزن بيانات الاعتماد في ويندوز. */
  uiSecret?: string;
  now?: () => string;
}): OfficeIdentityResult {
  const dataDir = String(options.dataDir || '');
  const now = options.now || (() => new Date().toISOString());
  const store = options.store || {};
  const existingRecord = (store as any).officeDevice;
  // السر اللي القشرة بتبعته (Windows Credential Manager) هو المصدر الأول:
  // ملف على القرص ممكن يكون ضايع أو مختلف، وساعتها الهب بيحكم على الطلبات بسر
  // غير اللي القشرة بتبعته فبيرفض كل حاجة — وده اللي كان بيقفل شاشة التشغيل.
  const shellSecret = String(options.uiSecret || '').trim();
  const shellSecretOk = /^[a-f0-9]{48}$/.test(shellSecret);
  if (isRecord(existingRecord)) {
    let secret = shellSecretOk ? shellSecret : '';
    if (!secret) {
      try { secret = String(fs.readFileSync(secretFile(dataDir), 'utf8')).trim(); } catch { /* مش موجود */ }
    }
    // السجل موجود والسر ضاع (تثبيت جديد حافظ السجل وحده، أو ملف السر اتمسح):
    // بنعمل سر جديد ونحدّث بصمته في السجل. قبل كده كان بيرجع
    // office_secret_missing للأبد: الهب ما بيديش سر، والقشرة ما بتقدرش تثبت
    // الهوية (403 OFFICE_ONLY)، وفحص الصحة بيفضل فاشل — فالمكتب ما بيفتحش
    // خالص على تثبيت نضيف. السر هنا بيتجدد مرة واحدة وبيسجّل في السجل.
    if (!secret) {
      const rotated = crypto.randomBytes(24).toString('hex');
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(secretFile(dataDir), rotated, { mode: 0o600 });
      } catch {
        return { record: existingRecord, secret: '', adoptedSecret: false, created: false, error: 'office_secret_missing' };
      }
      const rotatedRecord: OfficeDeviceRecord = {
        ...existingRecord,
        secretHash: officeSecretHash(rotated),
        secretRotatedAt: now(),
      };
      (store as any).officeDevice = rotatedRecord;
      return { record: rotatedRecord, secret: rotated, adoptedSecret: false, created: false, error: '' };
    }
    if (officeSecretHash(secret) !== existingRecord.secretHash) {
      // سر القشرة مش مطابق للسجل: القشرة هي المرجع (المستخدم هو صاحب المكتب)،
      // فبنسجّل بصمتها بدل ما نرفض ونقفل البرنامج.
      if (shellSecretOk) {
        const adopted: OfficeDeviceRecord = { ...existingRecord, secretHash: officeSecretHash(secret), secretRotatedAt: now() };
        (store as any).officeDevice = adopted;
        try {
          fs.mkdirSync(dataDir, { recursive: true });
          fs.writeFileSync(secretFile(dataDir), secret, { mode: 0o600 });
        } catch { /* القرص مش قابل للكتابة: القشرة عندها السر */ }
        return { record: adopted, secret, adoptedSecret: true, created: false, error: '' };
      }
      return { record: existingRecord, secret, adoptedSecret: false, created: false, error: 'office_identity_mismatch' };
    }
    // السجل سليم والسر مطابق. علامة الاكتمال بتتكتب مع السجل، ولو ضاعت (كتابة
    // فشلت مرة أو نسخة قديمة) الهوية كانت بتترفض للأبد بكود
    // office_not_initialized رغم إن السجل والسر سليمين — فتظهر بوابة
    // «دخول الأجهزة» على جهاز المكتب. بنكتبها تاني، هي علامة مش سر.
    try {
      if (!fs.existsSync(readyFile(dataDir))) {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(
          readyFile(dataDir),
          JSON.stringify({ id: existingRecord.id, at: existingRecord.createdAt, schemaVersion: OFFICE_DEVICE_SCHEMA }),
          { mode: 0o600 }
        );
      }
    } catch { /* القرص مش قابل للكتابة */ }
    return { record: existingRecord, secret, adoptedSecret: false, created: false, error: '' };
  }

  // مفيش سجل: بنبنيه. القفل بيمنع عمليتين يكتبوا سجلين مختلفين.
  let lockFd: number | null = null;
  const takeLock = (): boolean => {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      lockFd = fs.openSync(lockFile(dataDir), 'wx', 0o600);
      return true;
    } catch {
      return false;
    }
  };
  if (!takeLock()) {
    // قفل من عملية اتقتلت في نص التهيئة (إغلاق قسري / انقطاع كهرباء) كان
    // بيفضل على القرص للأبد، فالهوية عمرها ما بتتعمل تاني على الجهاز ده.
    // بعد دقيقة بنعتبره ميت ونشيله مرة واحدة — القفل بيحمي كتابة سجلين،
    // مش بيمنع المكتب من إنه يشتغل.
    try {
      const age = Date.now() - fs.statSync(lockFile(dataDir)).mtimeMs;
      if (age > OFFICE_LOCK_STALE_MS) fs.rmSync(lockFile(dataDir), { force: true });
    } catch { /* القفل مش موجود أو مش مقروء */ }
    if (!takeLock()) {
      return { record: null, secret: '', adoptedSecret: false, created: false, error: 'office_identity_locked' };
    }
  }
  try {
    let secret = shellSecretOk ? shellSecret : '';
    let adoptedSecret = shellSecretOk;
    if (!secret) {
      try {
        const onDisk = String(fs.readFileSync(secretFile(dataDir), 'utf8')).trim();
        if (/^[a-f0-9]{48}$/.test(onDisk)) { secret = onDisk; adoptedSecret = true; }
      } catch { /* أول مرة */ }
    }
    if (!secret) {
      secret = crypto.randomBytes(24).toString('hex');
      fs.writeFileSync(secretFile(dataDir), secret, { mode: 0o600 });
    }
    const createdAt = now();
    const record: OfficeDeviceRecord = {
      id: OFFICE_DEVICE_ID,
      kind: 'office_main',
      officeName: String(options.officeName || store?.meshConfig?.officeName || '').trim() || 'مكتب',
      // نفس معرّف المكتب اللي في المخزن لو موجود — الاستعادة بتقارن بيه.
      storeInstanceId: String((store as any).officeId || '') || `office_${crypto.randomBytes(6).toString('hex')}`,
      keyFingerprint: officeKeyFingerprint(String(options.storeKeyHex || '')),
      secretHash: officeSecretHash(secret),
      secretRotatedAt: createdAt,
      createdAt,
      schemaVersion: OFFICE_DEVICE_SCHEMA,
    };
    (store as any).officeDevice = record;
    if (!(store as any).officeId) (store as any).officeId = record.storeInstanceId;
    fs.writeFileSync(readyFile(dataDir), JSON.stringify({ id: record.id, at: createdAt, schemaVersion: OFFICE_DEVICE_SCHEMA }), { mode: 0o600 });
    return { record, secret, adoptedSecret, created: true, error: '' };
  } finally {
    try { if (lockFd !== null) fs.closeSync(lockFd); } catch { /* مقفول */ }
    try { fs.rmSync(lockFile(dataDir), { force: true }); } catch { /* اتمسح */ }
  }
}

/** فحص السجل زي ما هو في المخزن — بتستخدمه الأداة والبوابة. */
export function inspectOfficeDevice(store: any, secret: string, storeKeyHex?: string): {
  ok: boolean; problems: string[]; record: OfficeDeviceRecord | null;
} {
  const record = (store as any)?.officeDevice;
  const problems: string[] = [];
  if (!isRecord(record)) {
    return { ok: false, problems: ['office_not_initialized'], record: null };
  }
  if (!secret) problems.push('office_secret_missing');
  else if (officeSecretHash(secret) !== record.secretHash) problems.push('office_identity_mismatch');
  const fingerprint = officeKeyFingerprint(String(storeKeyHex || ''));
  if (fingerprint && record.keyFingerprint && fingerprint !== record.keyFingerprint) problems.push('office_identity_elsewhere');
  if (!fs.existsSync(readyFile(String(process.env.LEGALAI_DATA_DIR || '')))) problems.push('office_identity_incomplete');
  return { ok: problems.length === 0, problems, record: record as OfficeDeviceRecord };
}
