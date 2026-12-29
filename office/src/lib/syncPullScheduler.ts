/**
 * منظّم السحب بعد إشعار السوكيت: كل تعديل بيوصل فورًا، من غير ما يبقى فيضان.
 *
 * القاعدة اللي محمد طلبها: التعديل بيوصل على طول، ما يستناش الدورة الجاية.
 * والخطر المقابل إن عشرة أجهزة بتعدّل في نفس اللحظة، فالتليفون يعمل عشرة
 * سحبات متتالية ويعلّق نفسه. عشان كده:
 *   - الإشعارات اللي بتيجي في نفس نافذة الانتظار (300 مللي) بتتجمّع في سحب واحد.
 *   - سحب واحد بس شغال في أي لحظة.
 *   - إشعار جاي والسحب شغال = سحب إضافي واحد بس بعد ما يخلص، مهما جت إشعارات.
 *
 * المنطق هنا مفصول عن React وعن السوكيت عشان يتختبر بالظبط: بتديله دالة سحب
 * ومؤقتات، وبتشوف كم مرة اتنادات.
 */
export interface PullSchedulerTimers {
  setTimeout: (handler: () => void, ms: number) => any;
  clearTimeout: (handle: any) => void;
}

export interface PullSchedulerOptions {
  /** السحب الحقيقي. أي رفض بيتبلع وبيتسجل، عشان المنظّم ما يتكسرش. */
  run: () => Promise<unknown>;
  /** نافذة تجميع الإشعارات. */
  debounceMs?: number;
  timers?: PullSchedulerTimers;
  onError?: (error: unknown) => void;
}

export interface PullScheduler {
  /** إشعار واحد: بيجدول سحب أو بيحجز سحب إضافي لو فيه واحد شغال. */
  notify: () => void;
  /** بيوقف المؤقت وينتظر أي سحب شغال (للاختبار وللإغلاق). */
  idle: () => Promise<void>;
  stats: () => { pulls: number; coalesced: number; followUps: number; errors: number };
  /** بيلغي المؤقت المعلّق. السحب الشغال بيكمّل. */
  dispose: () => void;
}

const DEFAULT_DEBOUNCE_MS = 300;

export function createPullScheduler(options: PullSchedulerOptions): PullScheduler {
  const debounceMs = Number.isFinite(options.debounceMs as number)
    ? Number(options.debounceMs)
    : DEFAULT_DEBOUNCE_MS;
  const timers: PullSchedulerTimers = options.timers || {
    setTimeout: (handler, ms) => setTimeout(handler, ms),
    clearTimeout: (handle) => clearTimeout(handle),
  };

  let timer: any = null;
  let running: Promise<void> | null = null;
  let followUp = false;
  let disposed = false;
  const counters = { pulls: 0, coalesced: 0, followUps: 0, errors: 0 };

  const start = (): Promise<void> => {
    counters.pulls += 1;
    running = Promise.resolve()
      .then(() => options.run())
      .catch((error) => {
        counters.errors += 1;
        try {
          options.onError?.(error);
        } catch {
          /* معالج الخطأ نفسه ما يوقّعش السحب اللي بعده */
        }
      })
      .then(() => {
        running = null;
        if (followUp && !disposed) {
          followUp = false;
          counters.followUps += 1;
          return start();
        }
        return undefined;
      });
    return running;
  };

  const notify = () => {
    if (disposed) return;
    if (running) {
      // سحب شغال: بنحجز واحد بس، وأي إشعار زيادة بيتجمع معاه.
      if (followUp) counters.coalesced += 1;
      followUp = true;
      return;
    }
    if (timer !== null) {
      // إشعار تاني في نفس النافذة: نفس السحب المعلّق بيكفيهم.
      counters.coalesced += 1;
      return;
    }
    timer = timers.setTimeout(() => {
      timer = null;
      if (disposed) return;
      void start();
    }, debounceMs);
  };

  const idle = async () => {
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
    while (running) {
      await running.catch(() => undefined);
    }
  };

  const dispose = () => {
    disposed = true;
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
  };

  return { notify, idle, stats: () => ({ ...counters }), dispose };
}
