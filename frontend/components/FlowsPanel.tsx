'use client';
import { useEffect, useMemo, useState } from 'react';
import { Copy, Package, Pencil, Play, Square, Trash2, Upload, Workflow, X, ChevronLeft } from 'lucide-react';
import { bridge } from '@/lib/bridge';
import { del, get, post } from '@/lib/api';
import type { Flow } from '@/lib/types';
import { hostPath } from '@/lib/steps';
import { StepCard } from './StepCard';
import { FlowDataCard } from './FlowDataCard';
import type { AppCtx } from './Shell';

type PluginInfo = { name: string; flows: number; requires: { columns: string[]; login: boolean } };

export function FlowsPanel({ ctx, onClose, onEdit }: { ctx: AppCtx; onClose: () => void; onEdit: (f: Flow) => void }) {
  const b = bridge();
  const [selId, setSelId] = useState<string | null>(ctx.focusFlowId);
  const [accounts, setAccounts] = useState<(string | null)[]>([]);
  const [parallel, setParallel] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { ctx.reloadFlows(); ctx.reloadProfiles(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const flow = useMemo(() => ctx.flows.find((f) => f.id === selId) || null, [ctx.flows, selId]);
  const flowName = (id?: string) => ctx.flows.find((f) => f.id === id)?.name;

  const toggleAcc = (id: string | null) => setAccounts((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const run = async () => {
    if (!flow) return;
    setBusy('run');
    ctx.openPanel('runs');
    try { await b.runner.run({ flow, profileIds: accounts.length ? accounts : [null], mode: 'exact', parallel }); }
    catch (e: any) { ctx.toast(e.message, true); }
    finally { setBusy(null); }
  };

  const remove = async () => {
    if (!flow || !confirm(`Delete "${flow.name}"?`)) return;
    await del(`/flows/${flow.id}`); setSelId(null); ctx.reloadFlows();
  };

  const duplicate = async () => {
    if (!flow) return;
    const copy = await post<Flow>('/flows', { name: `${flow.name} (copy)`, start_url: flow.start_url, description: flow.description, steps: flow.steps, data: flow.data || undefined });
    await ctx.reloadFlows(); setSelId(copy.id); ctx.toast('Duplicated');
  };

  // A plugin file holds the flow and every flow it uses as a step, without passwords or local data files.
  const exportPlugin = async () => {
    if (!flow) return;
    try {
      const bundle = await get(`/flows/${flow.id}/plugin`);
      const where = await b.saveFile({ name: `${flow.name.replace(/[^\w-]+/g, '_')}.abflow`, content: JSON.stringify(bundle, null, 2) });
      if (where) ctx.toast(`Plugin saved: ${where}`);
    } catch (e: any) { ctx.toast(e.message, true); }
  };

  const importPlugin = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.abflow,.json';
    inp.onchange = async () => {
      const f = inp.files?.[0]; if (!f) return;
      try {
        const bundle = JSON.parse(await f.text());
        const res = await post<{ main_id: string; created: number; info: PluginInfo }>('/plugins/import', { bundle });
        await ctx.reloadFlows(); setSelId(res.main_id);
        const req = res.info.requires;
        ctx.toast(`Imported "${res.info.name}" (${res.created} flow${res.created > 1 ? 's' : ''})${req.columns.length ? ` · needs data columns: ${req.columns.join(', ')}` : ''}${req.login ? ' · needs a saved login' : ''}`);
      } catch (e: any) { ctx.toast(`Import failed: ${e.message}`, true); }
    };
    inp.click();
  };

  if (!flow) {
    return (
      <>
        <header>
          <h2>Saved flows</h2>
          <button className="btn sm" onClick={importPlugin} title="Import a flow plugin (.abflow)"><Upload size={13} /> Import plugin</button>
          <button className="iconbtn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>
        <div className="body">
          {ctx.flows.length === 0 && (
            <div className="empty"><div className="big"><Workflow size={26} /></div>No flows yet. Record one with the red Record button, or import a plugin.</div>
          )}
          {ctx.flows.map((f) => {
            const uses = f.steps.filter((s) => s.type === 'flow').length;
            return (
              <button key={f.id} className="card compact" style={{ textAlign: 'left' }} onClick={() => setSelId(f.id)}>
                <div className="row">
                  <Workflow size={16} color="var(--accent)" />
                  <div className="grow">
                    <div className="title ellipsis">{f.name}</div>
                    <div className="small muted ellipsis">{hostPath(f.start_url || '') || 'any site'} · {f.steps.length} steps{uses ? ` · uses ${uses} flow${uses > 1 ? 's' : ''}` : ''}</div>
                  </div>
                  {f.data && <span className="tag ok">data</span>}
                </div>
              </button>
            );
          })}
        </div>
      </>
    );
  }

  const usedBy = ctx.flows.filter((f) => f.id !== flow.id && f.steps.some((s) => s.type === 'flow' && s.value === flow.id));
  return (
    <>
      <header>
        <button className="iconbtn" onClick={() => setSelId(null)} aria-label="Back"><ChevronLeft size={18} /></button>
        <h2 className="ellipsis">{flow.name}</h2>
        <button className="iconbtn" onClick={() => onEdit(flow)} title="Edit steps" aria-label="Edit"><Pencil size={15} /></button>
        <button className="iconbtn" onClick={duplicate} title="Duplicate" aria-label="Duplicate"><Copy size={15} /></button>
        <button className="iconbtn" onClick={exportPlugin} title="Export as plugin (.abflow)" aria-label="Export as plugin"><Package size={15} /></button>
        <button className="iconbtn" onClick={remove} title="Delete" aria-label="Delete"><Trash2 size={15} /></button>
      </header>
      <div className="body">
        <div className="card">
          <div className="section" style={{ margin: 0 }}>Run as</div>
          <div className="row wrap">
            <button className={`check ${accounts.includes(null) ? 'on' : ''}`} onClick={() => toggleAcc(null)}>Default profile</button>
            {ctx.profiles.map((p) => (
              <button key={p.id} className={`check ${accounts.includes(p.id) ? 'on' : ''}`} onClick={() => toggleAcc(p.id)}>
                <span className="dot" style={{ background: p.color }} />{p.name}
              </button>
            ))}
          </div>
          {accounts.length > 1 && (
            <label className="small row"><input type="checkbox" checked={parallel} onChange={(e) => setParallel(e.target.checked)} /> Run accounts in parallel tabs</label>
          )}
          <div className="row">
            <button className="btn primary grow" onClick={run} disabled={busy === 'run'}><Play size={14} />{busy === 'run' ? 'Running…' : `Run${accounts.length > 1 ? ` × ${accounts.length}` : ''}`}</button>
            {busy === 'run' && <button className="btn" onClick={() => b.runner.stop()}><Square size={12} /> Stop</button>}
          </div>
          <div className="small muted">Everything runs on this computer.</div>
        </div>

        <FlowDataCard ctx={ctx} flow={flow} onSaved={() => {}} />

        {usedBy.length > 0 && (
          <div className="small muted">Used as a step in: {usedBy.map((f) => f.name).join(', ')}</div>
        )}

        <div className="section">Steps</div>
        {flow.steps.map((s, i) => (
          <StepCard key={s.id || i} step={s} index={i} readOnly flowName={flowName}
            rowStart={!!flow.data && (flow.data.start_step_id ? s.id === flow.data.start_step_id : i === 0)} />
        ))}
      </div>
    </>
  );
}
