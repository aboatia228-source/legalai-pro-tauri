/**
 * منظّم السحب: إشعار فوري من غير فيضان.
 *
 * القاعدة اللي بنثبتها هنا: إشعارين جوه نافذة الانتظار = سحب واحد. إشعار جاي
 * والسحب شغال = سحب إضافي واحد بس بعد ما يخلص، مهما جت إشعارات. والرفض في
 * السحب ما بيكسرش المنظّم.
 */
import assert from 'node:assert/strict';
import { createPullScheduler } from '../../src/lib/syncPullScheduler';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

/** مؤقتات مزيّفة: بنشغّل اللي مستني بإيدينا عشان الاختبار يبقى حتمي. */
const fakeTimers = () => {
  const pending = new Map<number, () => void>();
  let next = 1;
  return {
    api: {
      setTimeout: (handler: () => void, _ms: number) => {
        const id = next++;
        pending.set(id, handler);
        return id;
      },
      clearTimeout: (handle: any) => {
        pending.delete(Number(handle));
      },
    },
    flush: () => {
      const handlers = [...pending.values()];
      pending.clear();
      handlers.forEach((handler) => handler());
    },
    pendingCount: () => pending.size,
  };
};

/** سحب بيتحكم فيه الاختبار: بيفضل معلّق لحد ما نخلّصه. */
const deferredRun = () => {
  const calls: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
  const run = () =>
    new Promise<unknown>((resolve, reject) => {
      calls.push({ resolve: () => resolve(null), reject: (error) => reject(error) });
    });
  return { run, calls };
};

const main = async () => {
  // ١) إشعارين في نفس النافذة = سحب واحد.
  {
    const timers = fakeTimers();
    const deferred = deferredRun();
    const scheduler = createPullScheduler({ run: deferred.run, debounceMs: 300, timers: timers.api });
    scheduler.notify();
    scheduler.notify();
    scheduler.notify();
    check('التلات إشعارات جوه النافذة ما جدولوش غير مؤقت واحد', () => {
      assert.equal(timers.pendingCount(), 1);
    });
    timers.flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
    check('وبعد النافذة طلع سحب واحد بس', () => {
      assert.equal(deferred.calls.length, 1);
      assert.equal(scheduler.stats().pulls, 1);
    });
    deferred.calls[0].resolve();
    await scheduler.idle();
    scheduler.dispose();
  }

  // ٢) إشعار وسط السحب = سحب إضافي واحد، مش واحد لكل إشعار.
  {
    const timers = fakeTimers();
    const deferred = deferredRun();
    const scheduler = createPullScheduler({ run: deferred.run, debounceMs: 300, timers: timers.api });
    scheduler.notify();
    timers.flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
    scheduler.notify();
    scheduler.notify();
    scheduler.notify();
    check('إشعارات وسط السحب ما بتبدأش سحب جديد على طول', () => {
      assert.equal(deferred.calls.length, 1);
    });
    deferred.calls[0].resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));
    check('بعد ما السحب يخلص بيطلع سحب إضافي واحد بالظبط', () => {
      assert.equal(deferred.calls.length, 2);
      assert.equal(scheduler.stats().pulls, 2);
    });
    deferred.calls[1].resolve();
    await scheduler.idle();
    check('ومافيش سحب تالت بعد كده', () => {
      assert.equal(deferred.calls.length, 2);
    });
    scheduler.dispose();
  }

  // ٣) رفض في السحب ما بيكسرش المنظّم.
  {
    const timers = fakeTimers();
    const deferred = deferredRun();
    const errors: unknown[] = [];
    const scheduler = createPullScheduler({
      run: deferred.run,
      debounceMs: 300,
      timers: timers.api,
      onError: (error) => errors.push(error),
    });
    scheduler.notify();
    timers.flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
    deferred.calls[0].reject(new Error('hub down'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    check('الخطأ بيتسجل والمنظّم بيفضل شغال', () => {
      assert.equal(errors.length, 1);
      assert.equal(scheduler.stats().errors, 1);
    });
    scheduler.notify();
    timers.flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
    check('وإشعار جديد بعده بيعمل سحب جديد', () => {
      assert.equal(deferred.calls.length, 2);
    });
    deferred.calls[1].resolve();
    await scheduler.idle();
    scheduler.dispose();
  }

  // ٤) بعد الإغلاق مفيش سحب.
  {
    const timers = fakeTimers();
    const deferred = deferredRun();
    const scheduler = createPullScheduler({ run: deferred.run, debounceMs: 300, timers: timers.api });
    scheduler.notify();
    scheduler.dispose();
    timers.flush();
    check('بعد dispose المؤقت بيتلغي ومفيش سحب', () => {
      assert.equal(deferred.calls.length, 0);
      assert.equal(timers.pendingCount(), 0);
    });
  }

  console.log(`\n${passed} فحص نجحوا`);
};

main().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
