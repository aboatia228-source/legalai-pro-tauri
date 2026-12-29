/**
 * المنفذ المحجوز: الهب لازم يفتح على أول منفذ فاضي بدل ما يفضل حي من غير ما يسمع.
 *
 * ده العيب اللي وقف 1.1.22 عند المستخدم: هب من نسخة قديمة (أو عملية معلقة) ماسك
 * المنفذ، الهب الجديد يطبع «loopback listen failed: EADDRINUSE» ويفضل شغال،
 * والواجهة تسأل /api/health على منفذ مفيهوش سامع → «جهاز المكتب بيفتح» للأبد.
 */
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import { bindWithFallback } from '../../src/server/bindWithFallback.ts';

const hold = (port: number) =>
  new Promise<net.Server>((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as net.AddressInfo).port;
      probe.close(() => resolve(port));
    });
  });

// 1) المنفذ محجوز → السيرفر يفتح على المنفذ اللي بعده ويقول المنفذ الحقيقي.
const base = await freePort();
const holder = await hold(base);
const server = http.createServer((_req, res) => res.end('ok'));

const bound = await new Promise<number>((resolve, reject) => {
  bindWithFallback({
    server,
    startPort: base,
    host: '127.0.0.1',
    onBound: resolve,
    onFail: reject,
  });
  setTimeout(() => reject(new Error('مفيش منفذ اتفتح في 5 ثواني')), 5000);
});

assert.equal(bound, base + 1, `لازم يفتح على المنفذ اللي بعد المحجوز (${base + 1}) مش ${bound}`);
const answer = await fetch(`http://127.0.0.1:${bound}/`).then((r) => r.text());
assert.equal(answer, 'ok', 'السيرفر لازم يرد على المنفذ الجديد');

// 2) الـcallback بيتنادى مرة واحدة بس (محاولة فاشلة بتسيب callback حي).
await new Promise<void>((resolve) => server.close(() => resolve()));
let calls = 0;
const server1b = http.createServer((_req, res) => res.end('ok'));
await new Promise<void>((resolve, reject) => {
  bindWithFallback({
    server: server1b,
    startPort: base,
    host: '127.0.0.1',
    onBound: () => { calls += 1; },
    onFail: reject,
  });
  setTimeout(resolve, 300);
});
assert.equal(calls, 1, 'onBound لازم يتنادى مرة واحدة، مش مرة لكل محاولة');
await new Promise<void>((resolve) => server1b.close(() => resolve()));

// 3) منفذ فاضي من الأول: بيفتح عليه زي ما هو.
const clean = await freePort();
const server2 = http.createServer((_req, res) => res.end('ok'));
const direct = await new Promise<number>((resolve, reject) => {
  bindWithFallback({ server: server2, startPort: clean, host: '127.0.0.1', onBound: resolve, onFail: reject });
  setTimeout(() => reject(new Error('مفيش منفذ اتفتح في 5 ثواني')), 5000);
});
assert.equal(direct, clean, 'لو المنفذ فاضي بيفتح عليه على طول');

holder.close();
server2.close();
console.log('hub port fallback: 3/3 ok — منفذ محجوز = أول منفذ فاضي، والمنفذ الحقيقي هو اللي بيترجع');
