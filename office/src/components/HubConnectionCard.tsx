import React from 'react';
import { Network, RefreshCw, AlertTriangle } from 'lucide-react';

/**
 * عنوان ومنفذ الاستماع: إعدادات صريحة بيكتبها المستخدم — مش استنتاج.
 *
 * المصدر الوحيد: `listenAddress:listenPort` في المخزن، والسيرفر بيسمع عليهم
 * بالظبط. الشاشة والـQR و`/api/health` كلهم بيقروا نفس القيم من نفس المصدر،
 * ومفيش رقم بيتحسب هنا. لو العنوان المحفوظ مش موجود على الجهاز، السيرفر
 * بيقول `LISTEN_ADDRESS_UNAVAILABLE` والشاشة بتعرضه — مفيش رجوع صامت لعنوان تاني.
 */
type Option = { address: string; kind: 'lan' | 'tailscale' | 'all'; name: string; status: string };

export const HubConnectionCard: React.FC<{ onNotify?: (message: string) => void; officeMode?: boolean }> = ({ onNotify }) => {
  const [data, setData] = React.useState<any>(null);
  const [status, setStatus] = React.useState<'reading' | 'ok' | 'failed'>('reading');
  const [failure, setFailure] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [port, setPort] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [saved, setSaved] = React.useState('');
  const [needConfirm, setNeedConfirm] = React.useState<null | { paired: number; message: string }>(null);

  const load = React.useCallback(async () => {
    setStatus('reading');
    setFailure('');
    try {
      const res = await fetch('/api/mesh/listen-options', { headers: { 'Cache-Control': 'no-store' } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(String(body?.message || `المكتب رد ${res.status}`));
      setData(body);
      setAddress(String(body?.saved?.address || ''));
      setPort(String(body?.saved?.port || body?.current?.port || ''));
      setStatus('ok');
    } catch (err: any) {
      setStatus('failed');
      setFailure(String(err?.message || err));
    }
  }, []);
  React.useEffect(() => { void load(); }, [load]);

  const save = async (confirm = false) => {
    const value = Number(port);
    setBusy(true);
    setSaved('');
    try {
      const res = await fetch('/api/mesh/hub-port', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, port: value, ...(confirm ? { confirm: true } : {}) }),
      });
      const body = await res.json().catch(() => null);
      if (res.status === 409 && String(body?.error) === 'LISTEN_CHANGE_NEEDS_CONFIRM') {
        setNeedConfirm({ paired: Number(body?.pairedDevices || 0), message: String(body?.message || '') });
        return;
      }
      if (!res.ok || !body?.success) {
        onNotify?.(String(body?.message || 'مش ممكن حفظ الإعداد.'));
        return;
      }
      setNeedConfirm(null);
      setSaved(
        body.restartRequired
          ? `اتحفظ: ${body.address || '0.0.0.0'}:${body.port}. اقفل البرنامج وافتحه تاني — الربط والـQR هيبقوا على القيمة الجديدة.`
          : `الإعداد الحالي شغّال دلوقتي: ${body.address || '0.0.0.0'}:${body.port}.`
      );
      await load();
    } finally {
      setBusy(false);
    }
  };

  const listen = data?.current || {};
  const options: Option[] = Array.isArray(data?.options) ? data.options : [];

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/[0.03] p-3 space-y-3">
      <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
        <Network className="w-4 h-4 text-sky-400" />
        <span>عنوان ومنفذ الاستماع (اللي الـQR بيحمله)</span>
      </div>

      {status === 'reading' && <p className="text-[11px] text-slate-400">بقرا إعدادات المكتب…</p>}
      {status === 'failed' && <p className="text-[11px] text-rose-300">{failure}</p>}

      {status === 'ok' && (
        <>
          {listen.error === 'LISTEN_ADDRESS_UNAVAILABLE' && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                المكتب مش سامع على العنوان المحفوظ <bdi className="font-mono" dir="ltr">{listen.address || '(فاضي)'}</bdi> —
                العنوان ده مش موجود على الجهاز دلوقتي، والكتابة مرفوضة بكود <bdi className="font-mono" dir="ltr">LISTEN_ADDRESS_UNAVAILABLE</bdi> لحد ما تختار عنوان موجود.
              </span>
            </div>
          )}

          <div className="space-y-1">
            <p className="text-[11px] font-bold text-slate-300">العنوان اللي المكتب يسمع عليه</p>
            <div className="grid gap-1">
              {options.map((opt) => (
                <label key={`${opt.kind}-${opt.address}`} className="flex items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="radio"
                    name="listen-address"
                    checked={address === opt.address}
                    onChange={() => setAddress(opt.address)}
                    className="accent-sky-400"
                  />
                  <bdi className="font-mono text-slate-100 break-all" dir="ltr">{opt.address}</bdi>
                  <span className="text-slate-500">— {opt.kind === 'tailscale' ? 'Tailscale' : 'شبكة محلية'} · {opt.name}</span>
                </label>
              ))}
              <label className="flex items-center gap-2 text-[11px] text-slate-300">
                <input
                  type="radio"
                  name="listen-address"
                  checked={address === '0.0.0.0'}
                  onChange={() => setAddress('0.0.0.0')}
                  className="accent-sky-400"
                />
                <bdi className="font-mono text-slate-100" dir="ltr">0.0.0.0</bdi>
                <span className="text-slate-500">— كل الواجهات</span>
              </label>
              {options.length === 0 && (
                <p className="text-[11px] text-amber-200">مفيش عنوان شبكة ظاهر على الجهاز غير 127.0.0.1 — الربط من جهاز تاني مش هينفع دلوقتي.</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] text-slate-300">المنفذ</label>
            <input
              dir="ltr"
              inputMode="numeric"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="w-24 liquid-glass-input rounded-lg px-3 py-1.5 text-slate-100 font-mono tabular-nums focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void save(false)}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/30 text-sky-200 text-[11px] font-bold hover:bg-sky-500/30 disabled:opacity-60"
            >
              {busy ? '...' : 'احفظ الإعداد'}
            </button>
            <button
              type="button"
              onClick={() => void load()}
              className="px-2 py-1.5 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-400 text-[11px]"
              title="اقرأ من المكتب من جديد"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {needConfirm && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 space-y-2">
              <p className="text-[11px] text-amber-100">
                {needConfirm.message || `فيه ${needConfirm.paired} جهاز مربوط على العنوان الحالي.`} كل جهاز هيتوجه للعنوان الجديد ويحتاج QR جديد.
              </p>
              <button
                type="button"
                onClick={() => void save(true)}
                disabled={busy}
                className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-100 text-[11px] font-bold"
              >
                متأكد — غيّر العنوان ({address || '0.0.0.0'}:{port})
              </button>
            </div>
          )}

          {saved && <p className="text-[11px] text-amber-200">{saved}</p>}

          <div className="rounded-lg border border-slate-200/60 dark:border-white/10 px-2.5 py-2 space-y-1">
            <p className="text-[11px] font-bold text-slate-300">الحالة الفعلية دلوقتي</p>
            <p className="text-[11px] text-slate-400">
              سامع على <bdi className="font-mono text-slate-200" dir="ltr">{listen.listening || '127.0.0.1'}</bdi> بمنفذ{' '}
              <bdi className="font-mono text-slate-200" dir="ltr">{listen.port}</bdi>
              {' '}· الـQR بيحمل <bdi className="font-mono text-slate-200 break-all" dir="ltr">{data?.qrUrl || `http://${listen.address || '127.0.0.1'}:${listen.port}`}</bdi>
            </p>
          </div>
        </>
      )}
    </div>
  );
};
