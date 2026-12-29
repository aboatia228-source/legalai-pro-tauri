/**
 * عميل السوكيت في الواجهة (الكمبيوتر والتليفون نفس الكود).
 *
 * دوره: يخلّي الواجهة تعرف فورًا إن فيه جديد على الهب، وتعرض حالة الاتصال
 * الحقيقية. المزامنة نفسها لسه HTTP زي ما هي.
 *
 * إعادة الاتصال مش مكتوبة هنا: socket.io بيعملها بنفسه (محاولات بلا حد،
 * تأخير يبدأ من ثانية ويوصل 5 ثواني، مع jitter عشان كل الأجهزة ما تحاولش في
 * نفس اللحظة). إحنا بس بنترجم حالته لحالة تعرضها الواجهة.
 */
import { io, type Socket } from 'socket.io-client';

export type SyncSocketState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface SyncChangeNotice {
  at: string;
  by?: string;
  entities?: string[];
  reason?: string;
}

export interface SyncSocketOptions {
  /** عنوان الهب، مثال http://100.x.y.z:3000 أو http://127.0.0.1:3000 */
  url: string;
  token: string;
  deviceId: string;
  onChanged?: (notice: SyncChangeNotice) => void;
  onState?: (state: SyncSocketState, detail?: { recovered?: boolean; error?: string }) => void;
}

export interface SyncSocketHandle {
  socket: Socket;
  /** نبضة بتأكيد: بترجّع زمن الرحلة بالمللي ثانية، أو null لو مفيش اتصال. */
  ping: (timeoutMs?: number) => Promise<number | null>;
  close: () => void;
}

export const SYNC_SOCKET_PATH = '/socket.io';

export function openSyncSocket(options: SyncSocketOptions): SyncSocketHandle {
  const socket = io(options.url, {
    path: SYNC_SOCKET_PATH,
    // WebSocket الأول، والـpolling احتياطي لو الشبكة بتمنع الـupgrade.
    transports: ['websocket', 'polling'],
    auth: { token: options.token, deviceId: options.deviceId },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    randomizationFactor: 0.5,
    timeout: 10000,
    autoConnect: true,
  });

  socket.on('connect', () => {
    options.onState?.('connected', { recovered: socket.recovered });
  });
  socket.io.on('reconnect_attempt', (attempt: number) => {
    options.onState?.('reconnecting', { recovered: false, error: `attempt ${attempt}` });
  });
  socket.on('disconnect', () => {
    options.onState?.('offline');
  });
  socket.on('connect_error', (err: Error) => {
    options.onState?.('offline', { error: err?.message || 'connect_error' });
  });
  socket.on('sync:changed', (notice: SyncChangeNotice) => {
    options.onChanged?.(notice);
  });

  const ping = (timeoutMs = 5000) =>
    new Promise<number | null>((resolve) => {
      if (!socket.connected) return resolve(null);
      const started = Date.now();
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(null);
      }, timeoutMs);
      socket.emit('sync:ping', { at: new Date().toISOString() }, () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(Date.now() - started);
      });
    });

  return {
    socket,
    ping,
    close: () => {
      socket.removeAllListeners();
      socket.disconnect();
    },
  };
}
