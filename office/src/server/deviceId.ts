/**
 * معرّف جهاز المكتب: ملف في مجلد البيانات، مش تخزين الـwebview.
 *
 * المشكلة اللي الملف ده بيقفلها: المعرّف كان بيتولد في `localStorage` تحت
 * `legalai_device_id` (شوف `ensureDeviceIdUnsafe` في `src/auth/hubClient.ts`).
 * أي مسح كاش، أو تصفير بيانات الـwebview، أو إعادة تثبيت كان بيولّد معرّف
 * جديد. والمكتب بيسجّل المعرّف ده على حساب المدير العام (deviceIds) وفي سجل
 * الأجهزة، فالمعرّف الجديد معناه إن المكتب بقى مش عارف نفسه: الجهاز القديم
 * لسه في القائمة، والربط القديم مش مطابق.
 *
 * القاعدة دلوقتي:
 *  - المعرّف بيتكتب **مرة واحدة** في `.device_id` جوّا مجلد البيانات، جنب
 *    سجل هوية المكتب (`.office_identity.ready`) والسر (`.office_ui_secret`)
 *    والمخزن. بعد كده الملف هو المرجع.
 *  - أول كتابة بتاخد المعرّف اللي واجهة المكتب شغالة بيه بالفعل (اللي جاي من
 *    الـwebview) عشان الترقية ما تفصلش ربط قائم. لو مفيش، بيتولّد واحد جديد
 *    مرة واحدة وبس.
 *  - مسح الكاش أو إعادة التثبيت ما بيغيّروش الملف، فالمعرّف بيفضل هو هو.
 *
 * مش عنوان Tailscale: العنوان بيتغيّر لما الجهاز يعيد الانضمام للشبكة، وبيغيب
 * لما Tailscale يبقى مقفول، والبرنامج لازم يشتغل من غيره. اسم الجهاز (زي
 * DESKTOP-58HOGBN) بيتعرض كتسمية جنب المعرّف، وما بيستخدمش كمعرّف أبدًا.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** اسم الملف جوّا مجلد البيانات (نفس مجلد المخزن وهوية المكتب). */
export const DEVICE_ID_FILE = '.device_id';

/** المعرّف نص قصير آمن: حروف وأرقام و . _ : - وبس، من غير مسافات. */
const DEVICE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,63}$/;

export function isDurableDeviceId(value: string): boolean {
  return DEVICE_ID_PATTERN.test(String(value || '').trim());
}

export function deviceIdFilePath(dataDir: string): string {
  return path.join(String(dataDir || '.'), DEVICE_ID_FILE);
}

/** المعرّف من الملف، أو نص فاضي لو الملف مش موجود أو محتواه مش معرّف صالح. */
export function readDurableDeviceId(dataDir: string): string {
  try {
    const value = String(fs.readFileSync(deviceIdFilePath(dataDir), 'utf8')).trim();
    return isDurableDeviceId(value) ? value : '';
  } catch {
    return '';
  }
}

/**
 * كتابة ذرّية: ملف مؤقت في نفس المجلد ثم `rename`. الكتابة على مكانها
 * مباشرة كانت بتسيب ملف نصه ناقص لو العملية اتقتلت في نص الكتابة، وساعتها
 * المكتب بيقوم بمعرّف تاني.
 */
function writeDurableDeviceId(dataDir: string, id: string): boolean {
  const target = deviceIdFilePath(dataDir);
  const temp = `${target}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(String(dataDir || '.'), { recursive: true });
    fs.writeFileSync(temp, id, { mode: 0o600 });
    fs.renameSync(temp, target);
    return true;
  } catch {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      /* الملف المؤقت مش موجود */
    }
    return false;
  }
}

/** معرّف جديد: نفس شكل المعرّف اللي كان بيتولد في الواجهة (`dev_` + 16 خانة). */
export function mintDeviceId(bytes: Buffer = crypto.randomBytes(8)): string {
  return `dev_${bytes.toString('hex')}`;
}

export interface DurableDeviceIdResult {
  deviceId: string;
  /** الملف اتكتب في النداء ده (أول استخدام). */
  created: boolean;
  /** المعرّف اللي اتكتب هو اللي الواجهة كانت شغالة بيه (ترقية من غير فصل ربط). */
  adopted: boolean;
  /** سبب عدم الكتابة، لو القرص رفض. المعرّف بيرجع زي ما هو عشان الشغل ما يقفش. */
  persistError: string;
}

/**
 * المعرّف الدائم لجهاز المكتب. `presentedId` هو اللي الواجهة بعتته (اللي في
 * الـwebview) وبيتاخد مرة واحدة بس، وقت أول كتابة.
 */
export function ensureDurableDeviceId(dataDir: string, presentedId = ''): DurableDeviceIdResult {
  const existing = readDurableDeviceId(dataDir);
  if (existing) return { deviceId: existing, created: false, adopted: false, persistError: '' };

  const presented = String(presentedId || '').trim();
  const wanted = isDurableDeviceId(presented) ? presented : mintDeviceId();
  const written = writeDurableDeviceId(dataDir, wanted);
  // النداءين المتزامنين عند أول استخدام بيكتبوا واحد بعد التاني؛ اللي على
  // القرص هو المعرّف اللي بيمشي، فبنقراه تاني بدل ما كل واحد يرجّع رقمه.
  const onDisk = readDurableDeviceId(dataDir);
  if (onDisk) {
    return {
      deviceId: onDisk,
      created: written && onDisk === wanted,
      adopted: onDisk === presented,
      persistError: '',
    };
  }
  // القرص مش قابل للكتابة: بنرجّع المعرّف اللي اخترناه والشغل بيكمّل، والسبب
  // بيتعرض على الشاشة بدل ما يتخفي.
  return {
    deviceId: wanted,
    created: false,
    adopted: Boolean(presented) && wanted === presented,
    persistError: 'device_id_not_persisted',
  };
}

/**
 * اسم الجهاز (زي DESKTOP-58HOGBN) كتسمية للعرض جنب المعرّف.
 * ده اسم الجهاز اللي Tailscale بيعرضه افتراضيًا؛ ما بيتستخدمش كمعرّف أبدًا
 * لأنه مش مضمون ولا فريد ولا ثابت.
 */
export function machineLabel(): string {
  try {
    const raw = String(os.hostname() || '').trim();
    const short = raw.split('.')[0].trim();
    return short.slice(0, 64);
  } catch {
    return '';
  }
}
