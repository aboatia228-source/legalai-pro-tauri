'use strict';
/**
 * ZIP في Node خالص: مفيش PowerShell، مفيش عملية خارجية.
 *
 * السبب: مسار الضغط القديم كان بيعتمد على powershell.exe + Add-Type، وده اللي
 * كان بيبطّأ وبيعلق على أجهزة فيها مضاد فيروسات. ده بيكتب ويقرا الأرشيف بنفسه،
 * فالتقدّم والقياس والإلغاء بقوا ممكنين على أي جهاز.
 *
 * كل قراءة وكتابة هنا **على دفعات**: مفيش ملف بيتقرا كله في الذاكرة، ولا
 * ضغط/فك ضغط بيتم على مدخل كامل. الذاكرة ثابتة مهما كبر المكتب — والحد القديم
 * (2 جيجا لملف واحد في Node) مش موجود خلاص. الأرشيف اللي يعدي 4 جيجا بيتكتب
 * بصيغة ZIP64، فمفيش سقف عملي على حجم البيانات.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');

const CHUNK = 1024 * 1024; // 1 MiB لكل قراءة/كتابة: الذاكرة ثابتة
const IN_MEMORY = 4 * 1024 * 1024; // أصغر من كده يتضغط مرة واحدة (نفس السلوك القديم)
const U32 = 0xFFFFFFFF; // أقصى قيمة للحقول الـ32-بت في ZIP
const ZIP64_MARGIN = 1024 * 1024; // هامش أمان تحت 4 GiB (الضغط ممكن يكبّر شوية)
const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const FLAG_UTF8 = 0x0800;

// CRC32 من zlib نفسها، وبتتقبل القيمة اللي قبلها فبتتحسب على دفعات.
const crcStep = (chunk, seed) => (seed === null ? zlib.crc32(chunk) : zlib.crc32(chunk, seed)) >>> 0;

function writeAll(fd, buffer) {
  let offset = 0;
  while (offset < buffer.length) offset += fs.writeSync(fd, buffer, offset, buffer.length - offset);
}

/** ملف على دفعات: كل دفعة buffer جديد، فمفيش حاجة بتتقرا كلها في الذاكرة. */
async function* fileChunks(file) {
  const fd = fs.openSync(file, 'r');
  try {
    for (;;) {
      const buffer = Buffer.allocUnsafe(CHUNK);
      const read = fs.readSync(fd, buffer, 0, CHUNK, null);
      if (!read) return;
      yield buffer.subarray(0, read);
    }
  } finally {
    fs.closeSync(fd);
  }
}

function walk(root, rel = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(root, next));
    else if (entry.isFile()) out.push(next);
    else throw new Error('مجلد النسخة فيه عنصر مش ملف عادي.');
  }
  return out;
}

/** بصمة ملف على دفعات — للفحص بعد الكتابة والاستعادة. */
async function digestFile(file) {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fileChunks(file)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest('hex') };
}

const needsZip64 = (size) => size >= U32 - ZIP64_MARGIN;

function localHeader({ nameBuf, method, zip64, crc, compressed, uncompressed }) {
  const extraLength = zip64 ? 20 : 0;
  const nameLength = nameBuf.length;
  const header = Buffer.alloc(30 + nameLength + extraLength);
  nameBuf.copy(header, 30);
  header.writeUInt32LE(LOCAL_SIG, 0);
  header.writeUInt16LE(zip64 ? 45 : 20, 4);
  header.writeUInt16LE(FLAG_UTF8, 6);
  header.writeUInt16LE(method, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(0, 12);
  header.writeUInt32LE(zip64 ? U32 : crc, 14);
  header.writeUInt32LE(zip64 ? U32 : compressed, 18);
  header.writeUInt32LE(zip64 ? U32 : uncompressed, 22);
  header.writeUInt16LE(nameLength, 26);
  header.writeUInt16LE(extraLength, 28);
  if (zip64) {
    const at = 30 + nameLength;
    header.writeUInt16LE(0x0001, at);
    header.writeUInt16LE(16, at + 2);
    header.writeBigUInt64LE(BigInt(uncompressed), at + 4);
    header.writeBigUInt64LE(BigInt(compressed), at + 12);
  }
  return header;
}

/** مدخل الفهرس المركزي: بيحمل ZIP64 بس للحقول اللي عدت 4 جيجا. */
function centralEntry({ name, method, crc, compressed, uncompressed, offset }) {
  const nameBuf = Buffer.from(name, 'utf8');
  const wide = [];
  if (uncompressed >= U32) wide.push(uncompressed);
  if (compressed >= U32) wide.push(compressed);
  if (offset >= U32) wide.push(offset);
  const extraLength = wide.length ? 4 + wide.length * 8 : 0;
  const header = Buffer.alloc(46 + nameBuf.length + extraLength);
  header.writeUInt32LE(CENTRAL_SIG, 0);
  header.writeUInt16LE(wide.length ? 45 : 20, 4);
  header.writeUInt16LE(wide.length ? 45 : 20, 6);
  header.writeUInt16LE(FLAG_UTF8, 8);
  header.writeUInt16LE(method, 10);
  header.writeUInt16LE(0, 12);
  header.writeUInt16LE(0, 14);
  header.writeUInt32LE(crc, 16);
  header.writeUInt32LE(compressed >= U32 ? U32 : compressed, 20);
  header.writeUInt32LE(uncompressed >= U32 ? U32 : uncompressed, 24);
  header.writeUInt16LE(nameBuf.length, 28);
  header.writeUInt16LE(extraLength, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  header.writeUInt32LE(offset >= U32 ? U32 : offset, 42);
  nameBuf.copy(header, 46);
  if (wide.length) {
    const at = 46 + nameBuf.length;
    header.writeUInt16LE(0x0001, at);
    header.writeUInt16LE(wide.length * 8, at + 2);
    wide.forEach((value, index) => header.writeBigUInt64LE(BigInt(value), at + 4 + index * 8));
  }
  return header;
}

/** بيضغط مدخل صغير في الذاكرة (أقل من 4 ميجا) وبيختار الأصغر: مضغوط أو مخزّن. */
function smallEntryBody(data) {
  const deflated = zlib.deflateRawSync(data, { level: 6 });
  return deflated.length < data.length
    ? { method: 8, body: deflated }
    : { method: 0, body: data };
}

/**
 * بيكتب مدخل واحد على دفعات ويرجّع بياناته للفهرس المركزي.
 * الكبير بيتضغط على دفعات (Z_SYNC_FLUSH بين الدفعات، Z_FINISH في الآخر)،
 * وده deflate صحيح لأن كل دفعة بتنتهي بحد بايت متساوي — مش دفق منفصل.
 */
async function writeEntry(fd, entry, state) {
  const name = String(entry.name);
  const nameBuf = Buffer.from(name, 'utf8');
  if (!nameBuf.length || nameBuf.length > 0xffff) throw new Error('اسم ملف في النسخة غير صالح.');
  let data = entry.data;
  if (typeof entry.provide === 'function') data = entry.provide(state.digests);
  if (data !== undefined) {
    const body = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const { method, body: packed } = smallEntryBody(body);
    const offset = state.offset;
    writeAll(fd, localHeader({ nameBuf, method, zip64: false, crc: crcStep(body, null), compressed: packed.length, uncompressed: body.length }));
    writeAll(fd, packed);
    state.offset += 30 + nameBuf.length + packed.length;
    state.digests.set(name, { bytes: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') });
    return { name, method, crc: crcStep(body, null), compressed: packed.length, uncompressed: body.length, offset };
  }
  const size = fs.statSync(entry.path).size;
  if (size <= IN_MEMORY) {
    const body = fs.readFileSync(entry.path);
    const { method, body: packed } = smallEntryBody(body);
    const offset = state.offset;
    writeAll(fd, localHeader({ nameBuf, method, zip64: false, crc: crcStep(body, null), compressed: packed.length, uncompressed: body.length }));
    writeAll(fd, packed);
    state.offset += 30 + nameBuf.length + packed.length;
    state.digests.set(name, { bytes: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') });
    return { name, method, crc: crcStep(body, null), compressed: packed.length, uncompressed: body.length, offset };
  }
  // مدخل كبير: ضغط على دفعات، وترقيع الهيدر بعد ما نعرف الحجم الحقيقي.
  const zip64 = needsZip64(size);
  const offset = state.offset;
  const headerLength = 30 + nameBuf.length + (zip64 ? 20 : 0);
  writeAll(fd, localHeader({ nameBuf, method: 8, zip64, crc: 0, compressed: 0, uncompressed: 0 }));
  state.offset += headerLength;
  let crc = null;
  let uncompressed = 0;
  let compressed = 0;
  const hash = crypto.createHash('sha256');
  for await (const chunk of fileChunks(entry.path)) {
    if (state.shouldCancel()) throw new Error('اتلغت النسخة.');
    hash.update(chunk);
    crc = crcStep(chunk, crc);
    uncompressed += chunk.length;
    const packed = zlib.deflateRawSync(chunk, { level: 6, finishFlush: zlib.constants.Z_SYNC_FLUSH });
    writeAll(fd, packed);
    compressed += packed.length;
    state.offset += packed.length;
    state.tick(chunk.length);
  }
  const tail = zlib.deflateRawSync(Buffer.alloc(0), { level: 6, finishFlush: zlib.constants.Z_FINISH });
  writeAll(fd, tail);
  compressed += tail.length;
  state.offset += tail.length;
  if (uncompressed !== size) throw new Error(`الملف اتغير وهو بيتنسخ: ${name}`);
  const digest = hash.digest('hex');
  state.digests.set(name, { bytes: uncompressed, sha256: digest });
  const patched = localHeader({ nameBuf, method: 8, zip64, crc, compressed, uncompressed });
  fs.writeSync(fd, patched, 0, patched.length, offset);
  return { name, method: 8, crc, compressed, uncompressed, offset };
}

/**
 * بيكتب الأرشيف من قائمة مداخل: {name, path} لملف، أو {name, data} لمحتوى صغير،
 * أو {name, provide(digests)} لمحتوى بيتولد بعد ما بصمات اللي قبله تبقى معروفة
 * (البيان مثلًا). بيرجّع الحجم والبصمات اللي اتحسبت وهو بيكتب.
 */
async function zipEntries(entries, output, options = {}) {
  const fd = fs.openSync(output, 'wx', 0o600);
  const digests = new Map();
  const central = [];
  let sinceTick = 0;
  const total = entries.length;
  const state = {
    offset: 0,
    digests,
    shouldCancel: typeof options.shouldCancel === 'function' ? options.shouldCancel : () => false,
    tick(bytes) {
      sinceTick += bytes;
      if (sinceTick < 64 * CHUNK) return;
      sinceTick = 0;
      options.onProgress?.({ files: central.length + 1, total, bytes: state.offset });
    },
  };
  try {
    for (let index = 0; index < entries.length; index += 1) {
      if (state.shouldCancel()) throw new Error('اتلغت النسخة.');
      const entry = await writeEntry(fd, entries[index], state);
      central.push(centralEntry(entry));
      options.onProgress?.({ files: index + 1, total, bytes: state.offset });
    }
    const centralOffset = state.offset;
    const centralBuffer = Buffer.concat(central);
    writeAll(fd, centralBuffer);
    state.offset += centralBuffer.length;
    const wide = central.length >= 0xffff || centralOffset >= U32 || centralBuffer.length >= U32;
    if (wide) {
      const end = Buffer.alloc(56);
      end.writeUInt32LE(ZIP64_EOCD_SIG, 0);
      end.writeBigUInt64LE(44n, 4);
      end.writeUInt16LE(45, 12);
      end.writeUInt16LE(45, 14);
      end.writeUInt32LE(0, 16);
      end.writeUInt32LE(0, 20);
      end.writeBigUInt64LE(BigInt(central.length), 24);
      end.writeBigUInt64LE(BigInt(central.length), 32);
      end.writeBigUInt64LE(BigInt(centralBuffer.length), 40);
      end.writeBigUInt64LE(BigInt(centralOffset), 48);
      writeAll(fd, end);
      const locator = Buffer.alloc(20);
      locator.writeUInt32LE(ZIP64_LOCATOR_SIG, 0);
      locator.writeUInt32LE(0, 4);
      locator.writeBigUInt64LE(BigInt(state.offset), 8);
      locator.writeUInt32LE(1, 16);
      writeAll(fd, locator);
      state.offset += 76;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(EOCD_SIG, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(wide ? 0xffff : central.length, 8);
    end.writeUInt16LE(wide ? 0xffff : central.length, 10);
    end.writeUInt32LE(wide ? U32 : centralBuffer.length, 12);
    end.writeUInt32LE(wide ? U32 : centralOffset, 16);
    end.writeUInt16LE(0, 20);
    writeAll(fd, end);
  } finally {
    fs.closeSync(fd);
  }
  return { bytes: fs.statSync(output).size, digests };
}

/**
 * @param {string} source
 * @param {string} output
 * @param {{onProgress?: (p:{files:number,total:number,bytes:number}) => void, shouldCancel?: () => boolean}} options
 */
async function zipFromDirectory(source, output, options = {}) {
  const files = walk(source).sort();
  const entries = files.map((rel) => ({ name: rel, path: path.join(source, ...rel.split('/')) }));
  const result = await zipEntries(entries, output, options);
  return result.bytes;
}

/** فهرس الأرشيف: EOCD (و ZIP64 لو موجود) وبعده الفهرس المركزي. */
function readIndex(fd) {
  const size = fs.fstatSync(fd).size;
  if (size < 22) throw new Error('الأرشيف مش مقروء: مفيش فهرس في آخره.');
  const tailLength = Math.min(size, 0xffff + 22 + 20);
  const tail = Buffer.alloc(tailLength);
  fs.readSync(fd, tail, 0, tailLength, size - tailLength);
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('الأرشيف مش مقروء: مفيش فهرس في آخره.');
  let count = tail.readUInt16LE(eocd + 10);
  let centralSize = tail.readUInt32LE(eocd + 12);
  let centralOffset = tail.readUInt32LE(eocd + 16);
  if (count === 0xffff || centralSize === U32 || centralOffset === U32) {
    const locatorAt = eocd - 20;
    if (locatorAt < 0 || tail.readUInt32LE(locatorAt) !== ZIP64_LOCATOR_SIG) throw new Error('فهرس الأرشيف التراكمي (ZIP64) تالف.');
    const recordAt = Number(tail.readBigUInt64LE(locatorAt + 8));
    const record = Buffer.alloc(56);
    if (fs.readSync(fd, record, 0, 56, recordAt) !== 56 || record.readUInt32LE(0) !== ZIP64_EOCD_SIG) {
      throw new Error('فهرس الأرشيف التراكمي (ZIP64) تالف.');
    }
    count = Number(record.readBigUInt64LE(32));
    centralSize = Number(record.readBigUInt64LE(40));
    centralOffset = Number(record.readBigUInt64LE(48));
  }
  if (centralOffset + centralSize > size) throw new Error('الأرشيف مش مقروء: الفهرس بره حدود الملف.');
  const central = Buffer.alloc(centralSize);
  for (let done = 0; done < centralSize;) {
    const read = fs.readSync(fd, central, done, Math.min(CHUNK, centralSize - done), centralOffset + done);
    if (!read) throw new Error('الأرشيف مش مقروء: الفهرس مقطوع.');
    done += read;
  }
  const entries = [];
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    if (cursor + 46 > central.length || central.readUInt32LE(cursor) !== CENTRAL_SIG) throw new Error('فهرس الأرشيف تالف.');
    const method = central.readUInt16LE(cursor + 10);
    const crc = central.readUInt32LE(cursor + 16);
    let compressedSize = central.readUInt32LE(cursor + 20);
    let uncompressedSize = central.readUInt32LE(cursor + 24);
    const nameLength = central.readUInt16LE(cursor + 28);
    const extraLength = central.readUInt16LE(cursor + 30);
    const commentLength = central.readUInt16LE(cursor + 32);
    let localOffset = central.readUInt32LE(cursor + 42);
    const name = central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    const extra = central.subarray(cursor + 46 + nameLength, cursor + 46 + nameLength + extraLength);
    cursor += 46 + nameLength + extraLength + commentLength;
    for (let at = 0; at + 4 <= extra.length;) {
      const id = extra.readUInt16LE(at);
      const length = extra.readUInt16LE(at + 2);
      if (id === 0x0001) {
        let field = at + 4;
        const take = () => { const value = Number(extra.readBigUInt64LE(field)); field += 8; return value; };
        if (uncompressedSize === U32 && field + 8 <= at + 4 + length) uncompressedSize = take();
        if (compressedSize === U32 && field + 8 <= at + 4 + length) compressedSize = take();
        if (localOffset === U32 && field + 8 <= at + 4 + length) localOffset = take();
      }
      at += 4 + length;
    }
    if (method !== 0 && method !== 8) throw new Error(`طريقة ضغط غير مدعومة في الأرشيف: ${name}`);
    entries.push({ name, method, crc, compressedSize, uncompressedSize, localOffset });
  }
  return { entries, size };
}

/** عنوان بيانات المدخل: بعد الهيدر المحلي واسمه وحقوله الإضافية. */
function entryDataStart(fd, entry) {
  const header = Buffer.alloc(30);
  if (fs.readSync(fd, header, 0, 30, entry.localOffset) !== 30) throw new Error('مدخل الأرشيف تالف.');
  if (header.readUInt32LE(0) !== LOCAL_SIG) throw new Error('مدخل الأرشيف تالف.');
  const nameLength = header.readUInt16LE(26);
  const extraLength = header.readUInt16LE(28);
  return entry.localOffset + 30 + nameLength + extraLength;
}

async function* compressedChunks(fd, entry) {
  let position = entry.dataStart;
  let remaining = entry.compressedSize;
  while (remaining > 0) {
    const want = Math.min(CHUNK, remaining);
    const buffer = Buffer.allocUnsafe(want);
    const read = fs.readSync(fd, buffer, 0, want, position);
    if (!read) throw new Error(`مدخل الأرشيف مقطوع: ${entry.name}`);
    position += read;
    remaining -= read;
    yield buffer.subarray(0, read);
  }
}

/**
 * بيمشي على محتوى المدخل بعد فك الضغط، على دفعات، وبيتحقق من الحجم و CRC.
 * المحتوى مش بيتحفظ في الذاكرة: اللي بيستهلكه هو اللي بيستقبله.
 */
async function readEntry(fd, entry, onChunk) {
  const source = compressedChunks(fd, entry);
  let crc = null;
  let bytes = 0;
  const consume = async (chunks) => {
    for await (const chunk of chunks) {
      crc = crcStep(chunk, crc);
      bytes += chunk.length;
      await onChunk(chunk);
    }
  };
  if (entry.method === 8) {
    const inflate = zlib.createInflateRaw();
    const input = Readable.from(source);
    input.on('error', (error) => inflate.destroy(error));
    input.pipe(inflate);
    await consume(inflate);
  } else {
    await consume(source);
  }
  if (bytes !== entry.uncompressedSize) throw new Error(`حجم غير مطابق داخل الأرشيف: ${entry.name}`);
  if ((crc === null ? 0 : crc) !== entry.crc) throw new Error(`بصمة CRC غير مطابقة داخل الأرشيف: ${entry.name}`);
  return bytes;
}

/**
 * فحص الأرشيف من غير فك على القرص: بيقرا كل مدخل، بيفك ضغطه على دفعات،
 * ويقارن بصمة SHA-256 وسجلات CRC. بيرجّع خريطة المسار → البصمة.
 */
async function digestArchive(archive, options = {}) {
  const fd = fs.openSync(archive, 'r');
  try {
    const { entries } = readIndex(fd);
    const digests = new Map();
    const contents = new Map();
    const previews = new Map();
    const wanted = new Set(options.read || []);
    const previewWanted = new Set(options.readPrefix || []);
    for (let i = 0; i < entries.length; i += 1) {
      if (options.shouldCancel?.()) throw new Error('اتلغت النسخة.');
      const entry = entries[i];
      if (entry.name.includes('..') || entry.name.startsWith('/') || /^[A-Za-z]:/.test(entry.name)) throw new Error('الأرشيف فيه مسار غير آمن.');
      entry.dataStart = entryDataStart(fd, entry);
      const hash = crypto.createHash('sha256');
      const keep = wanted.has(entry.name) ? [] : null;
      const preview = previewWanted.has(entry.name) ? [] : null;
      let previewBytes = 0;
      const bytes = await readEntry(fd, entry, (chunk) => {
        hash.update(chunk);
        if (keep) keep.push(Buffer.from(chunk));
        if (preview && previewBytes < 64 * 1024) {
          const take = chunk.subarray(0, 64 * 1024 - previewBytes);
          preview.push(Buffer.from(take));
          previewBytes += take.length;
        }
      });
      digests.set(entry.name, { bytes, sha256: hash.digest('hex') });
      if (keep) contents.set(entry.name, Buffer.concat(keep));
      if (preview) previews.set(entry.name, Buffer.concat(preview));
      if (i % 32 === 31) {
        options.onProgress?.({ files: i + 1, total: entries.length });
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
    return { digests, contents, previews };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * فك الأرشيف على القرص — بيستخدم وقت الاستعادة بس (لأن الاستعادة محتاجة ملفات
 * حقيقية)، وبنفس القواعد الآمنة: مفيش مسارات طالبة بره المجلد، والكتابة على
 * دفعات فمفيش مدخل بيتحمل في الذاكرة.
 */
async function extractArchive(archive, destination) {
  if (fs.readdirSync(destination).length) throw new Error('مجلد فك النسخة مش فاضي.');
  const fd = fs.openSync(archive, 'r');
  const digests = new Map();
  const root = path.resolve(destination);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  try {
    const { entries } = readIndex(fd);
    for (const entry of entries) {
      if (entry.name.includes('..') || entry.name.startsWith('/') || /^[A-Za-z]:/.test(entry.name)) throw new Error('الأرشيف فيه مسار غير آمن.');
      const target = path.resolve(path.join(root, entry.name));
      if (!target.startsWith(prefix)) throw new Error('الأرشيف فيه مسار غير آمن.');
      entry.dataStart = entryDataStart(fd, entry);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const output = fs.openSync(target, 'w', 0o600);
      const hash = crypto.createHash('sha256');
      try {
        const bytes = await readEntry(fd, entry, (chunk) => {
          hash.update(chunk);
          let offset = 0;
          while (offset < chunk.length) offset += fs.writeSync(output, chunk, offset, chunk.length - offset);
        });
        digests.set(entry.name, { bytes, sha256: hash.digest('hex') });
      } finally {
        fs.closeSync(output);
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return { digests };
}

module.exports = { zipFromDirectory, zipEntries, digestArchive, extractArchive, expandZipSafely: extractArchive, digestFile };
