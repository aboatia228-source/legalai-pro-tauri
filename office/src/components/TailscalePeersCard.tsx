import React, { useEffect, useState } from 'react';
import { Network, RefreshCw } from 'lucide-react';
import { fetchWithDeadline } from '../lib/hubEndpoint';

/**
 * أجهزة Tailscale: قايمة الأجهزة اللي على نفس الشبكة الخاصة بالمكتب.
 * المصدر سيرفر المكتب (`/api/mesh/tailscale` → `tailscale status --json`)،
 * والتحديث كل 10 ثواني. لو Tailscale مش مسطّب أو مش شغال، بنقول السبب
 * بالعربي بدل قايمة فاضية.
 */
type Peer = {
  id: string;
  hostName: string;
  dnsName: string;
  os: string;
  tailscaleIp: string;
  online: boolean;
  lastSeen: string;
  exitNode: boolean;
};

type Payload = {
  success: boolean;
  message?: string;
  detail?: string;
  backendState?: string;
  self?: { hostName: string; tailscaleIp: string; online: boolean } | null;
  peers: Peer[];
  count: number;
  onlineCount: number;
};

const relativeTime = (iso: string): string => {
  if (!iso || iso.startsWith('0001-')) return '—';
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return '—';
  const diff = Date.now() - at;
  if (diff < 60_000) return 'دلوقتي';
  if (diff < 3_600_000) return `من ${Math.round(diff / 60_000)} دقيقة`;
  if (diff < 86_400_000) return `من ${Math.round(diff / 3_600_000)} ساعة`;
  return `من ${Math.round(diff / 86_400_000)} يوم`;
};

export const TailscalePeersCard: React.FC<{ officeBase?: string }> = ({ officeBase = '' }) => {
  const [data, setData] = useState<Payload | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  const load = React.useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchWithDeadline(`${officeBase}/api/mesh/tailscale`, { headers: { Accept: 'application/json' } });
      const body = (await res.json().catch(() => ({}))) as Payload;
      setData(body);
      setFailed(body.success ? '' : String(body.message || 'تعذّر قراءة حالة Tailscale.'));
    } catch (err: any) {
      setFailed(`تعذّر الوصول لسيرفر المكتب: ${String(err?.message || err)}`);
    } finally {
      setBusy(false);
    }
  }, [officeBase]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  const peers = data?.peers || [];
  return (
    <div className="liquid-glass liquid-glass-card app-card rounded-xl border border-slate-200/70 dark:border-white/10 p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-white/10">
        <div className="flex items-center gap-2">
          <Network className="w-4 h-4 text-amber-400" />
          <h3 className="text-sm font-bold text-slate-100">أجهزة Tailscale</h3>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-semibold">
          <span className="text-emerald-300">متصل: {data?.onlineCount ?? 0}</span>
          <span className="text-slate-400">الكل: {data?.count ?? 0}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="px-2 py-1 rounded-lg border border-white/15 hover:bg-white/10 flex items-center gap-1 cursor-pointer"
            title="تحديث القايمة"
          >
            <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} /> تحديث
          </button>
        </div>
      </div>

      {failed ? (
        <p className="text-[11.5px] leading-relaxed text-amber-300">{failed}</p>
      ) : null}

      {data?.success && peers.length === 0 ? (
        <p className="text-[11.5px] text-slate-400">مفيش أجهزة تانية على شبكة Tailscale.</p>
      ) : null}

      {peers.length > 0 ? (
        <ul className="divide-y divide-white/5 text-[11.5px]">
          {peers.map((peer) => (
            <li key={peer.id || peer.tailscaleIp} className="py-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 min-w-0">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${peer.online ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                <span className="font-bold text-slate-100 truncate">{peer.hostName || peer.dnsName || 'جهاز'}</span>
                {peer.exitNode ? <span className="text-[10px] text-amber-300">Exit node</span> : null}
              </span>
              <span className="flex items-center gap-3 text-slate-400 tabular-nums" dir="ltr">
                <span>{peer.tailscaleIp || '—'}</span>
                <span>{peer.online ? 'متصل' : `آخر ظهور ${relativeTime(peer.lastSeen)}`}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {data?.self ? (
        <p className="text-[10.5px] text-slate-500">
          الجهاز ده: {data.self.hostName} — {data.self.tailscaleIp || 'بدون عنوان'}
        </p>
      ) : null}
    </div>
  );
};
