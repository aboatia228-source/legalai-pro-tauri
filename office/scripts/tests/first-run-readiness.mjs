/**
 * عقد «أول تشغيل» بين الغلاف (Rust) والهب (Node).
 *
 * العيب اللي وصل للمستخدم في 1.1.13: الغلاف كان مستني سطر stdout قديم
 * (`Server running on http://0.0.0.0:PORT (Mesh VPN API)`) والهب بقى بيطبع
 * `127.0.0.1 … (office loopback)`، وبعدها كان بيقرا storeReady/storeSource
 * المسطّحين ورد واجهة المكتب مش فيهم. النتيجة: الإعداد بيفشل على كل جهاز.
 *
 * الاختبار ده بيشغّل هب وهمي بنفس عقد السيرفر الحالي، وبيقيس المنطقين:
 * القديم لازم يفشل، والجديد لازم يعدّي. من غير ويندوز ومن غير بناء.
 *
 * الاستخدام: node scripts/tests/first-run-readiness.mjs
 */
import http from 'node:http';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- الهب الوهمي: نفس ما بيطبعه/بيرجّعه السيرفر الحقيقي ----------
function startFakeHub({ readyLine, healthBody }) {
  const lines = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/api/health') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(healthBody()));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      lines.push(readyLine(port));
      resolve({ port, lines, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

const portOpen = async (port) => {
  const net = await import('node:net');
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: '127.0.0.1' });
    sock.setTimeout(300);
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('timeout', () => { sock.destroy(); resolve(false); });
    sock.once('error', () => resolve(false));
  });
};

async function waitPortOpen(port, ms) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await portOpen(port)) return true;
    await sleep(100);
  }
  return false;
}

async function healthBody(port) {
  return new Promise((resolve) => {
    const req = http.get({ port, host: '127.0.0.1', path: '/api/health', timeout: 2000 }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => { try { resolve(JSON.parse(raw)); } catch { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

// ---------- المنطق القديم (1.1.13) ----------
const OLD_READY_LINE = (port) => `Server running on http://0.0.0.0:${port} (Mesh VPN API)`;
async function oldReady(hub, ms) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (hub.lines.includes(OLD_READY_LINE(hub.port))) return true;
    await sleep(100);
  }
  return false;
}
async function oldStoreReady(hub) {
  const json = await healthBody(hub.port);
  if (!json) return false;
  const ready = json.storeReady === true;
  const source = typeof json.storeSource === 'string' ? json.storeSource : '';
  return ready && source !== 'failed';
}

// ---------- المنطق الجديد (1.1.14) ----------
async function newReady(hub, ms) {
  const fast = hub.lines.includes(OLD_READY_LINE(hub.port));
  return fast || waitPortOpen(hub.port, ms);
}
async function newStoreReady(hub) {
  const json = await healthBody(hub.port);
  if (!json) return false;
  const nested = String(json?.store?.source || '');
  const source = nested || (typeof json.storeSource === 'string' ? json.storeSource : '');
  const ready = typeof json.storeReady === 'boolean' ? json.storeReady : nested !== '';
  return ready && source !== '' && source !== 'failed';
}

// ---------- القياس ----------
const results = [];
const check = (name, actual, expected) => {
  const ok = actual === expected;
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${actual} (المتوقع ${expected})`);
};

// ١) الهب الحالي: بيطبع سطر loopback، ورد واجهة المكتب فيه store.source متداخل.
const current = await startFakeHub({
  readyLine: (port) => `Server running on http://127.0.0.1:${port} (office loopback)`,
  healthBody: () => ({
    success: true,
    service: 'office-sync',
    store: { path: 'C:/…/.office_sync_db.json', source: 'fresh' },
  }),
});
check('القديم: استعداد من سطر stdout', await oldReady(current, 1500), false);
check('القديم: قراءة storeReady المسطّح', await oldStoreReady(current), false);
check('الجديد: استعداد من البورت', await newReady(current, 3000), true);
check('الجديد: قراءة store.source المتداخل', await newStoreReady(current), true);
await current.close();

// ٢) هب رجع يطبع السطر القديم (توافق للخلف): الجديد لازم يعدّي برضه.
const legacyLine = await startFakeHub({
  readyLine: OLD_READY_LINE,
  healthBody: () => ({ success: true, storeReady: true, storeSource: 'loaded' }),
});
check('الجديد: سطر قديم + رد مسطّح', await newReady(legacyLine, 1000), true);
check('الجديد: fallback للرد المسطّح', await newStoreReady(legacyLine), true);
await legacyLine.close();

// ٣) مخزن فشل تحميله: الجديد ما يعتبرهوش جاهز.
const failed = await startFakeHub({
  readyLine: (port) => `Server running on http://127.0.0.1:${port} (office loopback)`,
  healthBody: () => ({ success: true, store: { path: 'x', source: 'failed' } }),
});
check('الجديد: مخزن فاشل مش جاهز', await newStoreReady(failed), false);
await failed.close();

const ok = results.every(Boolean);
console.log(ok ? '\nFIRST_RUN_READINESS_OK' : '\nFIRST_RUN_READINESS_FAIL');
process.exit(ok ? 0 : 1);
