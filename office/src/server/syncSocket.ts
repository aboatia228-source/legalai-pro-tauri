/**
 * طبقة السوكيت: الهب بيقول للتليفونات فورًا إن فيه جديد، والتليفون بيرد بتأكيد.
 *
 * القرار المتعمد: المزامنة نفسها تفضل HTTP زي ما هي (/api/sync). السوكيت مش
 * بينقل البيانات، هو بيقفل حاجتين بس:
 *   - الإحساس بالقطع: نبضة قلب كل 20 ثانية، وإعادة اتصال تلقائية بتأخير
 *     متزايد مع jitter، ومحاولات بلا حد.
 *   - التأخير في المعرفة: بدل ما التليفون يستنى دوره في الـpoll، الهب بيبعت
 *     «في جديد» لحظة ما تعديل يوصل، والباقي زي ما هو.
 *
 * وكمان connectionStateRecovery: لو القطع كان قصير (أقل من دقيقتين) والجهاز
 * رجع، socket.io بيبعت الرسايل اللي فاتته بدل ما تضيع.
 *
 * الهوية: نفس توكن الجهاز اللي المزامنة بتستخدمه. مفيش توكن صالح يعني مفيش
 * اتصال، والرفض بيوصل للجهاز برسالة مسمّاة زي باقي مسارات الهب.
 */
import type { Server as HttpServer } from 'node:http';
import type { Express, Request, Response, NextFunction } from 'express';
import { Server as SocketServer, type Socket } from 'socket.io';
import crashLog from '../../node-services/crashLog.cjs';

export const SYNC_SOCKET_PATH = '/socket.io';
/** مهلة استرجاع الرسايل الفايتة بعد قطعة قصيرة. */
export const RECOVERY_WINDOW_MS = 2 * 60_000;
export const PING_INTERVAL_MS = 20_000;
export const PING_TIMEOUT_MS = 25_000;

export interface SyncSocketHandshake {
  headers: Record<string, any>;
  auth: Record<string, any>;
  address?: string;
}

export interface SyncSocketIdentity {
  ok: boolean;
  deviceId?: string;
  error?: string;
  message?: string;
}

export interface SyncSocketOptions {
  httpServer: HttpServer;
  dataDir: string;
  /** نفس تحقق المزامنة: بيرجّع هوية الجهاز أو رفض مسمّى. */
  verifyDevice: (handshake: SyncSocketHandshake) => SyncSocketIdentity;
  path?: string;
  appVersion?: string;
}

export interface SyncChangeNotice {
  at: string;
  by?: string;
  entities?: string[];
  reason?: string;
}

const stats = {
  connected: 0,
  connects: 0,
  rejects: 0,
  disconnects: 0,
  notices: 0,
  lastNoticeAt: '',
  since: new Date().toISOString(),
};

/**
 * المستمعين على تغييرات المزامنة. السوكيت بيتسجّل هنا لما يقوم، والمراقب
 * اللي على مسار HTTP بيتسجّل قبل المسارات، فالترتيب بينهم ما بيفرقش.
 */
const listeners = new Set<(notice: SyncChangeNotice) => void>();

function publish(notice: SyncChangeNotice) {
  for (const listener of listeners) {
    try {
      listener(notice);
    } catch {
      /* مستمع وقع ما يوقّعش الباقي */
    }
  }
}

/**
 * بيتنادى قبل تسجيل المسارات (لازم، لأن الميدلوير اللي بعد مسار بيرد ما
 * بيشتغلش خالص). بيرصد أي POST ناجح على /api/sync ويبعت إشعار.
 */
export function watchHttpSync(app: Express) {
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST') return next();
    const route = String(req.path || req.url || '');
    if (!route.startsWith('/api/sync')) return next();
    res.on('finish', () => {
      if (res.statusCode < 200 || res.statusCode >= 300) return;
      const by = String(
        req.headers['x-legalai-device-id'] || req.headers['x-device-id'] || ''
      ).trim();
      publish({ at: new Date().toISOString(), by: by || undefined, reason: route });
    });
    next();
  });
}

export function syncSocketStats() {
  return { ...stats };
}

export interface SyncSocketHandle {
  io: SocketServer;
  /** بيبلّغ كل الأجهزة المتصلة ما عدا الجهاز اللي عمل التعديل. */
  notifyChange: (notice: SyncChangeNotice) => void;
  stats: typeof syncSocketStats;
  close: () => Promise<void>;
}

export function createSyncSocketServer(options: SyncSocketOptions): SyncSocketHandle {
  const dataDir = String(options.dataDir || process.cwd());
  const path = options.path || SYNC_SOCKET_PATH;

  const io = new SocketServer(options.httpServer, {
    path,
    // النبضة: الهب بيسأل كل 20 ثانية، وبيدي 25 ثانية للرد. أقصر من مهلة
    // الشبكة الافتراضية في ويندوز وأندرويد، فالقطع بيبان بسرعة والإعادة تبدأ.
    pingInterval: PING_INTERVAL_MS,
    pingTimeout: PING_TIMEOUT_MS,
    // قطع قصير (تبديل شبكة، نوم قصير): الرسايل الفايتة بتتبعت تاني.
    connectionStateRecovery: {
      maxDisconnectionDuration: RECOVERY_WINDOW_MS,
      skipMiddlewares: false,
    },
    cors: { origin: '*' },
    maxHttpBufferSize: 1e6,
  });

  io.use((socket, next) => {
    const identity = options.verifyDevice({
      headers: socket.handshake.headers as Record<string, any>,
      auth: (socket.handshake.auth || {}) as Record<string, any>,
      address: socket.handshake.address,
    });
    if (!identity.ok) {
      stats.rejects += 1;
      crashLog.appendCrash(
        dataDir,
        'hub',
        `socket rejected from ${socket.handshake.address}: ${identity.error || 'UNAUTHENTICATED'}`
      );
      return next(new Error(identity.error || 'UNAUTHENTICATED'));
    }
    (socket.data as any).deviceId = String(identity.deviceId || '');
    return next();
  });

  io.on('connection', (socket: Socket) => {
    const deviceId = String((socket.data as any).deviceId || '');
    stats.connects += 1;
    stats.connected = io.engine.clientsCount;
    socket.join('devices');
    if (deviceId) socket.join(`device:${deviceId}`);
    crashLog.appendCrash(
      dataDir,
      'hub',
      `socket connected device=${deviceId || 'office'} recovered=${socket.recovered} from=${socket.handshake.address}`
    );

    // تحية بتقول للجهاز مين هو ومين الهب، وبتخلي الواجهة تعرض «متصل» من
    // غير ما تطلب أي مسار تاني.
    socket.emit('hub:hello', {
      deviceId,
      at: new Date().toISOString(),
      version: options.appVersion || '',
      recovered: socket.recovered,
      pingIntervalMs: PING_INTERVAL_MS,
      pingTimeoutMs: PING_TIMEOUT_MS,
    });

    // نبضة بتأكيد: الجهاز بيبعت، والهب بيرد. ده مقياس التأخير الحقيقي على
    // الشبكة اللي الجهاز شايفها، مش تقدير.
    socket.on('sync:ping', (payload: any, ack?: (reply: any) => void) => {
      const reply = { ok: true, at: new Date().toISOString(), echo: payload ?? null };
      if (typeof ack === 'function') ack(reply);
      else socket.emit('sync:pong', reply);
    });

    socket.on('disconnect', (reason) => {
      stats.disconnects += 1;
      stats.connected = io.engine.clientsCount;
      crashLog.appendCrash(dataDir, 'hub', `socket disconnected device=${deviceId || 'office'} reason=${reason}`);
    });
  });

  const notifyChange = (notice: SyncChangeNotice) => {
    const payload: SyncChangeNotice = { ...notice, at: notice.at || new Date().toISOString() };
    stats.notices += 1;
    stats.lastNoticeAt = payload.at;
    // الجهاز اللي عمل التعديل عنده البيانات أصلًا، فمايتبعتلوش إشعار.
    const target = payload.by ? io.to('devices').except(`device:${payload.by}`) : io.to('devices');
    target.emit('sync:changed', payload);
  };

  /**
   * المسار الحالي للمزامنة بيفضل زي ما هو. بنعلّق على نجاحه بس: أي POST رجع
   * 2xx على /api/sync معناه في تعديل اتطبق، فباقي الأجهزة تعرف فورًا.
   * كده مفيش سطر واحد اتغير جوه مسار المزامنة نفسه.
   */
  listeners.add(notifyChange);

  return {
    io,
    notifyChange,
    stats: syncSocketStats,
    close: () =>
      new Promise<void>((resolve) => {
        listeners.delete(notifyChange);
        io.close(() => resolve());
      }),
  };
}
