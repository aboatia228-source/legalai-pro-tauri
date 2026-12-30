/**
 * حالات الفشل: المنفذ محجوز، الهب بيتقتل في نص الشغل، وعمليات ابنتها بتفضل
 * عايشة بعد ما الأب يقفل.
 *
 * ده اللي وقف 1.1.22 عند محمد (OFFICE_HUB_STARTING) وده اللي بيفضل مستخبي
 * لحد ما يحصل عنده. كل حالة هنا لازم تنتهي بتصنيف واضح: السيرفر يفتح على
 * منفذ تاني ويقول، أو يموت بخطأ مسمّى — مش يفضل حي من غير ما يسمع.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SERVER = path.join(ROOT, 'dist/server.cjs');
assert.ok(fs.existsSync(SERVER), 'dist/server.cjs مش موجود — ابنِ الأول');

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as net.AddressInfo).port;
      probe.close(() => resolve(port));
    });
  });

const hold = (port: number) =>
  new Promise<net.Server>((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });

function startServer({ port, dataDir }: { port: number; dataDir: string }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const child = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dataDir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  return { child, log: () => log };
}

async function waitHealth(port: number, ms = 20000) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return Date.now() - started;
    } catch { /* لسه */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  return -1;
}

/** كل عملية ابنتها في شجرة العملية دي — من /proc، مش من ps. */
function childrenOf(pid: number): number[] {
  const out: number[] = [];
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${entry}/stat`, 'utf8');
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      if (ppid === pid) out.push(Number(entry));
    } catch { /* العملية اختفت */ }
  }
  return out;
}

// ── 1) المنفذ محجوز ببرنامج تاني ─────────────────────────────────────────
{
  const port = await freePort();
  const squatter = await hold(port);
  const dataDir = `/tmp/fail-port-${Date.now()}`;
  const { child, log } = startServer({ port, dataDir });
  try {
    // لازم يفتح على المنفذ اللي بعده (سلوك bindWithFallback) ويقول المنفذ الحقيقي
    const portsFile = path.join(dataDir, 'ports.json');
    for (let i = 0; i < 120 && !fs.existsSync(portsFile); i++) await new Promise((r) => setTimeout(r, 150));
    assert.ok(fs.existsSync(portsFile), `مفيش ports.json بعد 18 ثانية — الهب ما سجّلش منفذ. اللوج: ${log().slice(-400)}`);
    const realPort = Number(JSON.parse(fs.readFileSync(portsFile, 'utf8')).hub ?? 0);
    assert.ok(realPort && realPort !== port, `لازم يسجّل منفذ مختلف عن المحجوز، سجّل ${realPort}`);
    const took = await waitHealth(realPort);
    assert.ok(took >= 0, `الهب ما ردش على /api/health على المنفذ البديل ${realPort} خلال 20 ثانية. اللوج: ${log().slice(-400)}`);
    console.log(`1 المنفذ محجوز: فتح على ${realPort} ورد في ${took}ms`);
  } finally {
    child.kill('SIGKILL');
    squatter.close();
  }
}

// ── 2) الهب بيتقتل في نص الشغل، والعمليات الابنة ما تفضلش عايشة ─────────
{
  const port = await freePort();
  const dataDir = `/tmp/fail-kill-${Date.now()}`;
  const { child } = startServer({ port, dataDir });
  const took = await waitHealth(port);
  assert.ok(took >= 0, 'الهب ما اشتغلش أصلًا قبل اختبار القتل');
  // شغل حقيقي: عشر طلبات، وبعدها قتل فوري
  const burst = Array.from({ length: 10 }, () => fetch(`http://127.0.0.1:${port}/api/health`).catch(() => null));
  await new Promise((r) => setTimeout(r, 120));
  child.kill('SIGKILL');
  await Promise.all(burst);
  await new Promise((r) => setTimeout(r, 800));
  const alive = childrenOf(child.pid ?? -1);
  assert.equal(alive.length, 0, `سيبت ${alive.length} عملية ابنة عايشة بعد قتل الأب: ${alive.join(',')}`);
  assert.equal(child.killed || child.exitCode !== null || child.signalCode !== null, true, 'العملية الأب لسه عايشة');
  console.log('2 قتل في نص الشغل: مفيش عملية ابنة عايشة');
}

// ── 3) قتل في نص الكتابة، وبعدها تشغيل تاني على نفس المجلد ───────────────
{
  const port = await freePort();
  const dataDir = `/tmp/fail-midwrite-${Date.now()}`;
  for (let i = 0; i < 3; i++) {
    const { child } = startServer({ port, dataDir });
    await new Promise((r) => setTimeout(r, 120 + i * 80)); // قبل ما يخلص الإقلاع
    child.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 300));
  }
  const storePath = path.join(dataDir, '.office_sync_db.json');
  if (fs.existsSync(storePath)) {
    const raw = fs.readFileSync(storePath, 'utf8');
    assert.doesNotThrow(() => JSON.parse(raw), 'المخزن اتكسر (JSON غير صالح) بعد القتل في نص الكتابة');
  }
  const { child, log } = startServer({ port, dataDir });
  try {
    const took = await waitHealth(port);
    assert.ok(took >= 0, `الهب ما قامش تاني على نفس المجلد بعد ثلاث قتلات. اللوج: ${log().slice(-400)}`);
    console.log(`3 قتل في نص الكتابة: قام تاني في ${took}ms والمخزن سليم`);
  } finally {
    child.kill('SIGKILL');
  }
}

console.log('FAILURE_CONDITIONS_OK');
process.exit(0);
