import React from 'react';
import { Network, RefreshCw, AlertTriangle } from 'lucide-react';
import { fetchWithDeadline } from '../lib/hubEndpoint';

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
      const res = await fetchWithDeadline('/api/mesh/listen-options', { headers: { 'Cache-Control': 'no-store' } });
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
      const res = await fetchWithDeadline('/api/mesh/hub-port', {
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

  // جملة واحدة مفهومة للحالة الشغالة دلوقتي — بدل «سامع على أ:ب (المنفذ ج:د)».
  const listeningSentence = () => {
    const portNow = Number(listen.port) || 0;
    const addr = String(listen.address || '').trim();
    if (listen.error === 'LISTEN_ADDRESS_UNAVAILABLE') {
      return `المكتب مش سامع على ${addr || '(فاضي)'} — العنوان مش موجود على الجهاز.`;
    }
    if (!addr) {
      return `المكتب سامع على كل الشبكات بمنفذ ${portNow} — مفيش عنوان مختار لسه.`;
    }
    if (addr === '0.0.0.0') return `سامع على 0.0.0.0:${portNow} — متاح من كل الشبكات.`;
    const kind = options.find((o) => o.address === addr)?.kind;
    if (kind === 'tailscale') return `سامع على ${addr}:${portNow} — Tailscale بس.`;
    return `سامع على ${addr}:${portNow} — الشبكة المحلية بس.`;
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
              {options.map((opt) => {
                const on = address === opt.address;
                const kindLabel = opt.kind === 'tailscale' ? 'Tailscale' : 'شبكة محلية';
                return (
                  <label
                    key={`${opt.kind}-${opt.address}`}
                    data-listen-row={opt.address}
                    data-selected={on ? '1' : '0'}
                    className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 cursor-pointer transition ${
                      on
                        ? 'border-sky-400/70 bg-sky-500/15 ring-1 ring-sky-400/40'
                        : 'border-transparent hover:bg-white/[0.04]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="listen-address"
                      checked={on}
                      onChange={() => setAddress(opt.address)}
                      className="accent-sky-400"
                    />
                    <bdi className="font-mono text-slate-100 break-all" dir="ltr">{opt.address}</bdi>
                    <span className="text-slate-400">— {kindLabel} · {opt.name}</span>
                    {on && <span className="ms-auto text-[10px] font-bold text-sky-300">✓ المختار</span>}
                  </label>
                );
              })}
              {(() => {
                const on = address === '0.0.0.0';
                return (
                  <label
                    data-listen-row="0.0.0.0"
                    data-selected={on ? '1' : '0'}
                    className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 cursor-pointer transition ${
                      on ? 'border-sky-400/70 bg-sky-500/15 ring-1 ring-sky-400/40' : 'border-transparent hover:bg-white/[0.04]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="listen-address"
                      checked={on}
                      onChange={() => setAddress('0.0.0.0')}
                      className="accent-sky-400"
                    />
                    <bdi className="font-mono text-slate-100" dir="ltr">0.0.0.0</bdi>
                    <span className="text-slate-400">— كل الواجهات</span>
                    {on && <span className="ms-auto text-[10px] font-bold text-sky-300">✓ المختار</span>}
                  </label>
                );
              })()}
              {address === '0.0.0.0' && (
                <p data-listen-warning="all-interfaces" className="rounded-lg border border-amber-400/70 bg-amber-400/20 px-2.5 py-2 text-[11.5px] font-semibold leading-relaxed text-amber-100">
                  تحذير: البرنامج هيبقى متاح لأي جهاز على الشبكة، مش Tailscale بس.
                </p>
              )}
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

          <div data-listen-state="1" className="rounded-lg border border-slate-200/60 dark:border-white/10 px-2.5 py-2 space-y-1">
            <p className="text-[11px] font-bold text-slate-300">الحالة الفعلية دلوقتي</p>
            <p className="text-[11.5px] text-slate-200">{listeningSentence()}</p>
            <p className="text-[11px] text-slate-400">
              الـQR بيحمل <bdi className="font-mono text-slate-200 break-all" dir="ltr">{data?.qrUrl || `http://${listen.address || '127.0.0.1'}:${listen.port}`}</bdi>
            </p>
          </div>
        </>
      )}
    </div>
  );
};
