/**
 * تشغيل شغل تقيل في عملية منفصلة (طفل) بدل عملية الهب.
 *
 * السبب: worker_threads (piscina وأخواتها) بيحمي من الاستثناءات بس، مش من
 * استهلاك الذاكرة ولا من انهيار موديول native، لأنهم نفس العملية. العملية
 * المنفصلة هي الوحيدة اللي لو ماتت ماتت لوحدها، والهب بيسجلها ويكمّل.
 *
 * النمط هو نفسه اللي النسخ الاحتياطي بيستخدمه في الريبو (backupChild.cjs مع
 * hostCommon.cjs): الشغل بيوصل على stdin كـJSON، والطفل بيرد سطور JSON على
 * stdout: {type:'progress'} في النص، و{type:'result'} أو {type:'error'} في الآخر.
 *
 * الضمانات اللي الملف ده بيقدمها للهب:
 *  - الطفل مات أو اتقتل: بنرجع نتيجة فاشلة بكود الخروج، والعملية الأم مابتتأثرش.
 *  - الطفل علّق: بنقتله بعد المهلة ونرجع فشل مسمّى.
 *  - الطفل طبع حاجة مش JSON: بتتسجل كسطر تقدم مجهول، مش بتوقّع الاستدعاء.
 */
import { spawn, type ChildProcess } from 'node:child_process';

export const DEFAULT_CHILD_JOB_TIMEOUT_MS = 5 * 60_000;

export interface ChildJobResult<T = any> {
  ok: boolean;
  result?: T;
  error?: string;
  /** كود الخروج لو الطفل خلص من غير نتيجة (وقع، اتقتل، أو انتهت مهلته). */
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  timedOut?: boolean;
  ms: number;
}

export interface ChildJobOptions {
  /** مسار سكربت الطفل (cjs) على القرص. */
  script: string;
  job: unknown;
  nodePath?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  onProgress?: (progress: any) => void;
}

/**
 * بيشغّل الطفل ويرجّع نتيجة. ما بيرميش أبدًا: كل فشل بيترجع في الكائن، عشان
 * المستدعي ما يحتاجش try/catch عشان الهب يفضل واقف.
 */
export function runChildJob<T = any>(options: ChildJobOptions): Promise<ChildJobResult<T>> {
  const started = Date.now();
  const timeoutMs = Number(options.timeoutMs || DEFAULT_CHILD_JOB_TIMEOUT_MS);
  const nodePath = options.nodePath || process.execPath;

  return new Promise<ChildJobResult<T>>((resolve) => {
    let settled = false;
    let child: ChildProcess;
    let timer: NodeJS.Timeout | undefined;
    const finish = (value: Omit<ChildJobResult<T>, 'ms'>) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ ...value, ms: Date.now() - started });
    };

    try {
      child = spawn(nodePath, [options.script], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...(options.env || {}) },
        cwd: options.cwd,
        windowsHide: true,
      });
    } catch (err: any) {
      finish({ ok: false, error: `تعذر تشغيل العملية المنفصلة: ${err?.message || err}` });
      return;
    }

    timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* العملية خلصت خلاص */
      }
      finish({ ok: false, error: `العملية المنفصلة أخدت أكتر من ${Math.round(timeoutMs / 1000)} ثانية واتقتلت`, timedOut: true });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    let buffer = '';
    let stderrTail = '';
    let gotResult = false;

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) {
          try {
            const message = JSON.parse(line);
            if (message?.type === 'progress') {
              try {
                options.onProgress?.(message);
              } catch {
                /* تقدّم الطفل ما يوقّعش الاستدعاء */
              }
            } else if (message?.type === 'result') {
              gotResult = true;
              finish({ ok: true, result: (message.result ?? message) as T });
            } else if (message?.type === 'error') {
              finish({ ok: false, error: String(message.message || 'خطأ غير معروف') });
            }
          } catch {
            // سطر مش JSON: بنحتفظ بآخره للمساعدة في التشخيص بس.
            stderrTail = `${stderrTail}${line}\n`.slice(-2000);
          }
        }
        index = buffer.indexOf('\n');
      }
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrTail = `${stderrTail}${chunk}`.slice(-2000);
    });

    child.on('error', (err: any) => {
      finish({ ok: false, error: `خطأ في العملية المنفصلة: ${err?.message || err}` });
    });

    child.on('close', (code, signal) => {
      // الطفل خلص من غير ما يبعت نتيجة: وقع، اتقتل، أو خرج بكود خطأ.
      finish({
        ok: false,
        error: gotResult
          ? 'العملية المنفصلة خلصت بعد النتيجة'
          : `العملية المنفصلة انتهت بدون نتيجة (code=${code ?? 'null'}${signal ? `, signal=${signal}` : ''})${stderrTail ? `: ${stderrTail.trim().split('\n').slice(-3).join(' | ')}` : ''}`,
        exitCode: code,
        signal,
      });
    });

    try {
      child.stdin?.end(JSON.stringify(options.job ?? {}));
    } catch {
      /* الطفل قفل المدخل قبل ما نكتب: close هي اللي هتحسم النتيجة */
    }
  });
}
