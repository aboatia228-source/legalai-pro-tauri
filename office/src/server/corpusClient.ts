/**
 * عميل الموسوعة في الهب: بيسأل الطفل اللي شايل الفهرس، مش الهب.
 *
 * الطفل بيفضل شغال (تحميل الفهرس بياخد ثواني ومئات الميجا، فمش معقول نعمله
 * لكل سؤال). الأسئلة بتتصف على stdin، والردود بترجع بنفس الـid.
 *
 * أهم حاجة هنا: لو الطفل مات (نفاد ذاكرة، انهيار موديول)، الطلبات اللي كانت
 * معلّقة عنده بترجع فشل مسمّى فورًا، والطلب اللي بعده بيقوم الطفل من جديد.
 * الهب نفسه ما بيتأثرش.
 */
import { spawn, type ChildProcess } from 'node:child_process';

export interface CorpusAnswer<T = any> {
  ok: boolean;
  result?: T;
  error?: string;
  /** السؤال ده قام بعد ما الطفل كان واقع. */
  restarted?: boolean;
  ms: number;
}

export interface CorpusClientOptions {
  /** مسار سكربت الطفل (dist/corpus-child.cjs في النسخة المبنية). */
  scriptPath: string;
  nodePath?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  onLog?: (line: string) => void;
}

export interface CorpusClient {
  ask<T = any>(request: Record<string, any>): Promise<CorpusAnswer<T>>;
  stats: () => { requests: number; restarts: number; failures: number; deaths: number };
  isRunning: () => boolean;
  close: () => void;
}

interface Pending {
  resolve: (value: CorpusAnswer) => void;
  timer: NodeJS.Timeout;
  startedAt: number;
  /** جيل الطفل اللي الطلب ده اتبعت له: موت طفل قديم ما بيفشلش طلبات الجديد. */
  generation: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export function createCorpusClient(options: CorpusClientOptions): CorpusClient {
  const timeoutMs = Number(options.timeoutMs || DEFAULT_TIMEOUT_MS);
  const nodePath = options.nodePath || process.execPath;
  const counters = { requests: 0, restarts: 0, failures: 0, deaths: 0 };
  const pending = new Map<string, Pending>();
  let child: ChildProcess | null = null;
  let buffer = '';
  let nextId = 1;
  let generation = 0;

  const failAll = (reason: string, onlyGeneration?: number) => {
    for (const [id, entry] of pending) {
      if (onlyGeneration !== undefined && entry.generation !== onlyGeneration) continue;
      clearTimeout(entry.timer);
      pending.delete(id);
      counters.failures += 1;
      entry.resolve({ ok: false, error: reason, ms: Date.now() - entry.startedAt });
    }
  };

  const ensureChild = (): ChildProcess | null => {
    if (child && !child.killed) return child;
    try {
      child = spawn(nodePath, [options.scriptPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...(options.env || {}) },
        windowsHide: true,
      });
    } catch (err: any) {
      options.onLog?.(`corpus child failed to start: ${err?.message || err}`);
      child = null;
      return null;
    }
    buffer = '';
    generation += 1;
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
            const entry = pending.get(String(message.id));
            if (entry) {
              pending.delete(String(message.id));
              clearTimeout(entry.timer);
              if (message.ok) entry.resolve({ ok: true, result: message.result, ms: Date.now() - entry.startedAt });
              else {
                counters.failures += 1;
                entry.resolve({ ok: false, error: String(message.error || 'child error'), ms: Date.now() - entry.startedAt });
              }
            }
          } catch {
            options.onLog?.(`corpus child said something unreadable: ${line.slice(0, 200)}`);
          }
        }
        index = buffer.indexOf('\n');
      }
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => options.onLog?.(`corpus child stderr: ${String(chunk).trim().slice(0, 300)}`));
    const spawned = child;
    const spawnedGeneration = generation;
    child.on('exit', (code, signal) => {
      counters.deaths += 1;
      // بنمسح المرجع بس لو لسه هو نفسه: ممكن يكون واحد جديد قام قبله.
      if (child === spawned) child = null;
      // وبنفشل طلبات الجيل ده بس، مش طلبات الطفل الجديد.
      failAll(
        `العملية اللي شايلة فهرس الموسوعة وقفت (code=${code ?? 'null'}${signal ? `, signal=${signal}` : ''})`,
        spawnedGeneration
      );
    });
    child.on('error', (err: any) => {
      options.onLog?.(`corpus child error: ${err?.message || err}`);
    });
    return child;
  };

  const ask = <T = any>(request: Record<string, any>): Promise<CorpusAnswer<T>> => {
    counters.requests += 1;
    const wasRunning = Boolean(child);
    const target = ensureChild();
    if (!target) {
      counters.failures += 1;
      return Promise.resolve({ ok: false, error: 'تعذر تشغيل عملية فهرس الموسوعة', ms: 0 });
    }
    if (!wasRunning && counters.requests > 1) {
      // الطفل قام من جديد بعد موت: بنعدّها ونقولها للمستدعي.
      counters.restarts += 1;
    }
    const restarted = !wasRunning && counters.requests > 1;
    const id = String(nextId++);
    return new Promise<CorpusAnswer<T>>((resolve) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        counters.failures += 1;
        resolve({ ok: false, error: `سؤال الموسوعة أخد أكتر من ${Math.round(timeoutMs / 1000)} ثانية`, ms: Date.now() - startedAt, restarted });
        // الطفل اللي علّق بيتقتل، والمرجع بيتمسح على طول عشان السؤال اللي
        // بعده يقوم واحد جديد بدل ما يكتب في عملية بتموت.
        const dying = child;
        child = null;
        try {
          dying?.kill('SIGKILL');
        } catch {
          /* خلص خلاص */
        }
      }, timeoutMs);
      const startedAt = Date.now();
      pending.set(id, { resolve: resolve as (value: CorpusAnswer) => void, timer, startedAt, generation });
      try {
        target.stdin?.write(`${JSON.stringify({ id, ...request })}\n`);
      } catch (err: any) {
        clearTimeout(timer);
        pending.delete(id);
        counters.failures += 1;
        resolve({ ok: false, error: `تعذر إرسال السؤال للطفل: ${err?.message || err}`, ms: Date.now() - startedAt, restarted });
      }
    });
  };

  return {
    ask,
    stats: () => ({ ...counters }),
    isRunning: () => Boolean(child && !child.killed),
    close: () => {
      failAll('عميل الموسوعة اتقفل');
      try {
        child?.kill();
      } catch {
        /* already gone */
      }
      child = null;
    },
  };
}
