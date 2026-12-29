'use strict';
/**
 * سجل الأعطال — ملف واحد بيتكتب من كل الأجزاء (الهب، محرك الذكاء، الغلاف).
 *
 * السبب: البرنامج على جهاز المكتب وقع كذا مرة من غير أي أثر نقراه. hub.log
 * فيه سطور الهب بس، ومفيش فيه لا استثناء غير ملتقط ولا كود خروج ولا الشاشة
 * اللي كانت مفتوحة. الملف ده بيدوّر (آخر 500 سطر) عشان ما يكبرش، وبيتقرا من
 * شاشة حالة المكتب وينفع يتبعت زي ما هو.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_LINES = 500;
const FILE_NAME = 'crash.log';
// معرّف الجهاز الدائم (نفس الملف اللي الهب بيكتبه في مجلد البيانات). كل سطر
// عطل بيحمل المعرّف ده عشان أي وقوع يتنسب لجهاز واحد معروف، مش لمعرّف
// localStorage بيتغيّر مع كل مسح كاش.
const DEVICE_ID_FILE = '.device_id';
const DEVICE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,63}$/;
const deviceTags = new Map();

/** لاحقة `device=... machine=...` للسطر، أو نص فاضي قبل أول كتابة للمعرّف. */
function deviceTag(dir) {
  const key = String(dir || '');
  const cached = deviceTags.get(key);
  if (cached) return cached;
  try {
    const id = String(fs.readFileSync(path.join(key, DEVICE_ID_FILE), 'utf-8')).trim();
    if (DEVICE_ID_PATTERN.test(id)) {
      let machine = '';
      try {
        machine = String(os.hostname() || '').split('.')[0].trim();
      } catch {
        machine = '';
      }
      const tag = machine ? `device=${id} machine=${machine}` : `device=${id}`;
      deviceTags.set(key, tag);
      return tag;
    }
  } catch {
    /* أول تشغيل: المعرّف لسه ما اتكتبش، والسطر بيتكتب من غيره */
  }
  return '';
}

function crashLogPath(dir) {
  return path.join(String(dir || ''), FILE_NAME);
}

/** كتابة سطر واحد (أو كتلة) وتقصير الملف لآخر MAX_LINES سطر. */
function appendCrash(dir, source, text) {
  const body = String(text == null ? '' : text);
  const stamp = new Date().toISOString();
  const tag = deviceTag(dir);
  const block = `${stamp} [${source}]${tag ? ` ${tag}` : ''} ${body}\n`;
  const file = crashLogPath(dir);
  try {
    fs.mkdirSync(String(dir || '.'), { recursive: true });
    fs.appendFileSync(file, block);
    const lines = fs.readFileSync(file, 'utf-8').split('\n');
    if (lines.length > MAX_LINES) {
      fs.writeFileSync(file, lines.slice(lines.length - MAX_LINES).join('\n'));
    }
  } catch {
    /* لو الكتابة نفسها فشلت مفيش حاجة نعملها */
  }
  return block;
}

function readCrash(dir, lines = 120) {
  try {
    const text = fs.readFileSync(crashLogPath(dir), 'utf-8');
    const all = text.split('\n').filter(Boolean);
    return all.slice(Math.max(0, all.length - lines)).join('\n');
  } catch {
    return '';
  }
}

/** تفاصيل الاستثناء في سطرين: الرسالة + المكدس. */
function describeError(err) {
  if (!err) return 'unknown error';
  if (typeof err === 'string') return err;
  const message = String(err.message || err);
  const stack = String(err.stack || '');
  return stack && stack !== message ? `${message}\n${stack.split('\n').slice(1, 8).join('\n')}` : message;
}

/**
 * يربط معالجات العملية: استثناء غير ملتقط، وعد مرفوض، وخروج. الاستثناء
 * الغير ملتقط ما بيوقفش الخدمة — بيترصد وبنكمّل، لأن وقوع الهب معناها وقوع
 * البرنامج كله في عين المستخدم.
 */
function installCrashHandlers(dir, source, options = {}) {
  const keepAlive = options.keepAlive !== false;
  const onError = (kind) => (err) => {
    appendCrash(dir, source, `${kind}: ${describeError(err)}`);
    if (!keepAlive) process.exitCode = 1;
  };
  process.on('uncaughtException', onError('uncaughtException'));
  process.on('unhandledRejection', onError('unhandledRejection'));
  process.on('exit', (code) => appendCrash(dir, source, `process exit code=${code}`));
}

module.exports = { appendCrash, readCrash, describeError, installCrashHandlers, crashLogPath, deviceTag, MAX_LINES };
