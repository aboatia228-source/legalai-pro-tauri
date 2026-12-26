/**
 * عنوان الشبكة للاختبارات اللي بتشغّل سيرفر بنفسها.
 *
 * السيرفر مبقاش يسمع على 0.0.0.0 افتراضيًا: لو المخزن مفيهوش `listenAddress`
 * بيسمع على loopback بس (مفيش تعريض عام). الاختبارات اللي بتكلّم السيرفر من
 * عنوان الشبكة لازم تكتب العنوان في المخزن — زي ما صاحب المكتب بيختاره في
 * شاشة الربط. الدالة دي بتتنده بعد كل كتابة للمخزن، ولو الاختبار حدّد عنوانه
 * بنفسه بتسيبه زي ما هو.
 */
import fs from 'node:fs';
import os from 'node:os';

export function lanIpv4() {
  try {
    for (const addrs of Object.values(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a && a.family === 'IPv4' && !a.internal) return String(a.address);
      }
    }
  } catch { /* مش لينكس */ }
  return '';
}

export function patchListenAddress(file) {
  try {
    const store = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!store || typeof store !== 'object') return;
    const mesh = store.meshConfig && typeof store.meshConfig === 'object' ? store.meshConfig : {};
    if (mesh.listenAddress) return;
    const lan = lanIpv4();
    if (!lan) return;
    mesh.listenAddress = lan;
    store.meshConfig = mesh;
    fs.writeFileSync(file, JSON.stringify(store, null, 2));
  } catch { /* مفيش مخزن */ }
}
