/**
 * قاعدة: نداءات قراءة الحالة على التليفون ليها مهلة.
 *
 * الصفحة على الأندرويد متخدمة من التطبيق نفسه، وأي عنوان مكتب مش واصل
 * (Tailscale مقفول، المكتب نايم) بيرجّع تعليق مش خطأ — فكروت الحالة كانت
 * بتفضل «جاري التحميل» للأبد. الدالة `fetchWithDeadline` بترفض بخطأ
 * `fetch-timeout` بعد المهلة، وبتنقل الرد العادي زي ما هو.
 */
import assert from 'node:assert';

const { fetchWithDeadline, READ_FETCH_TIMEOUT_MS } = await import('../../src/lib/hubEndpoint.ts');

// ١) نداء معلّق للأبد: لازم يترفض بمهلة، مش يعلّق.
(globalThis as any).fetch = () => new Promise(() => {});
const t0 = Date.now();
await assert.rejects(fetchWithDeadline('/api/ai/status'), /fetch-timeout/);
const elapsed = Date.now() - t0;
assert.ok(
  elapsed >= READ_FETCH_TIMEOUT_MS - 500 && elapsed <= READ_FETCH_TIMEOUT_MS + 2000,
  `المهلة كانت ${elapsed}ms بدل ~${READ_FETCH_TIMEOUT_MS}ms`
);

// ٢) رد عادي: بيمر زي ما هو.
(globalThis as any).fetch = async () => new Response('{"success":true}', { status: 200 });
const res = await fetchWithDeadline('/api/ai/status');
assert.strictEqual(res.status, 200);
assert.strictEqual(await res.json().then((b: any) => b.success), true);

// ٣) الخطأ الحقيقي بيتنقل زي ما هو (مش بيتحوّل لمهلة).
(globalThis as any).fetch = async () => { throw new Error('offline'); };
await assert.rejects(fetchWithDeadline('/api/ai/status'), /offline/);

console.log(`READ_FETCH_DEADLINE_OK timeout=${READ_FETCH_TIMEOUT_MS}ms measured=${elapsed}ms`);
