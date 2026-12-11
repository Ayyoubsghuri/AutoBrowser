'use client';
import { useEffect, useState } from 'react';
import { Check, Download, Gauge, Globe, HardDrive, Loader2, ShieldCheck, X } from 'lucide-react';
import { bridge } from '@/lib/bridge';
import { put } from '@/lib/api';
import type { AppCtx } from './Shell';

export function SettingsPanel({ ctx, onClose }: { ctx: AppCtx; onClose: () => void }) {
  const s = ctx.settings;
  const [info, setInfo] = useState<{ chrome: string; version: string } | null>(null);
  const [ff, setFf] = useState<{ installed: boolean; busy: boolean; line: string }>({ installed: false, busy: false, line: '' });
  useEffect(() => {
    const b = bridge();
    b.backend().then(setInfo).catch(() => {});
    b.engine.status().then((st) => setFf((c) => ({ ...c, installed: st.firefoxInstalled }))).catch(() => {});
    return b.on('engine:progress', ({ line }) => setFf((c) => ({ ...c, line })));
  }, []);

  const save = async (body: Record<string, unknown>, msg = 'Saved') => {
    try { await put('/settings', body); await ctx.reloadSettings(); ctx.toast(msg); } catch (e: any) { ctx.toast(e.message, true); }
  };
  const installFirefox = async () => {
    setFf((c) => ({ ...c, busy: true, line: 'Starting download…' }));
    try { await bridge().engine.installFirefox(); setFf({ installed: true, busy: false, line: '' }); ctx.toast('Firefox engine installed'); }
    catch (e: any) { setFf((c) => ({ ...c, busy: false })); ctx.toast(e.message, true); }
  };

  return (
    <>
      <header>
        <h2>Settings</h2>
        <button className="iconbtn" onClick={onClose} aria-label="Close"><X size={16} /></button>
      </header>
      <div className="body">
        <div className="card compact row">
          <HardDrive size={16} color="var(--ok)" />
          <div className="small grow">
            <b>Everything runs on this computer.</b> Flows, data files, logins and results are stored locally;
            nothing is sent to any outside service.
          </div>
        </div>

        <div className="card">
          <div className="row"><Globe size={16} color="var(--accent)" /><div className="title grow">Browser engine</div></div>
          <div className="segmented">
            <button className={(s?.default_engine || 'chromium') === 'chromium' ? 'on' : ''} onClick={() => save({ default_engine: 'chromium' }, 'New tabs use the built-in browser')}>Built-in (Chromium)</button>
            <button className={s?.default_engine === 'firefox' ? 'on' : ''} disabled={!ff.installed}
              onClick={() => save({ default_engine: 'firefox' }, 'New tabs open in Firefox')}>Firefox</button>
          </div>
          <div className="small muted">
            Default for tabs without an account; each account can choose its own browser (Accounts). Firefox opens in its own
            window next to AutoBrowser. Recording, runs and data work the same in both.
          </div>
          {ff.installed ? (
            <div className="small row" style={{ color: 'var(--ok)' }}><Check size={13} /> Firefox engine installed</div>
          ) : (
            <>
              <button className="btn sm" disabled={ff.busy} onClick={installFirefox}>
                {ff.busy ? <Loader2 size={13} className="spin" /> : <Download size={13} />} {ff.busy ? 'Downloading Firefox…' : 'Install Firefox engine (~95 MB)'}
              </button>
              {ff.busy && ff.line && <div className="small muted mono ellipsis">{ff.line}</div>}
            </>
          )}
        </div>

        <div className="card">
          <div className="row"><Gauge size={16} color="var(--accent)" /><div className="title grow">Human-like speed</div><span className="small muted">{(s?.human_speed ?? 1).toFixed(1)}×</span></div>
          <input type="range" min={0.3} max={3} step={0.1} value={s?.human_speed ?? 1} onChange={(e) => save({ human_speed: Number(e.target.value) }, 'Speed updated')} />
          <div className="small muted">Delay multiplier for mouse movement, clicks and typing. Higher = slower and more natural.</div>
        </div>

        <div className="card">
          <div className="row"><ShieldCheck size={16} color="var(--accent)" /><div className="title grow">Look like regular Chrome</div>
            <input type="checkbox" checked={s?.stealth ?? true} onChange={(e) => save({ stealth: e.target.checked }, 'Applies to newly loaded pages')} /></div>
          <div className="small muted">
            Consistent Chrome user-agent and client hints, no webdriver flag, no DevTools protocol, real (trusted) mouse &amp;
            keyboard input with natural timing, and one isolated profile per account. No tool is undetectable — respect each site&apos;s terms.
          </div>
        </div>

        {info && <div className="small muted" style={{ textAlign: 'center' }}>AutoBrowser {info.version} · Chromium {info.chrome}</div>}
      </div>
    </>
  );
}
