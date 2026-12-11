'use client';
import { useMemo, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Copy, FileSpreadsheet, Hand, Clock, Eraser, KeyRound, MousePointerClick, Table2, X, ScanText, Timer, Save, Circle,
  Pointer, Type, Link2, Upload, Download, CheckSquare, Globe, Keyboard, ScrollText, CornerUpLeft, XSquare, Workflow, Repeat, Rows3, ChevronsRight, Trash2, TextSearch,
} from 'lucide-react';
import { bridge } from '@/lib/bridge';
import { get, patch, post } from '@/lib/api';
import type { Dataset, Flow, Step } from '@/lib/types';
import { cssOf, defaultRowStart, repeatForItems, rowSelectorOf, undoRepeat, uid, unwrap, usesRow, wrapInLoop } from '@/lib/steps';
import { useDatasets } from './DataPanel';
import { StepCard } from './StepCard';
import type { AppCtx, Picked, RecData } from './Shell';

type Tool = { label: string; icon: React.ReactNode; title?: string; pick?: (p: Picked) => Partial<Step>; make?: () => Partial<Step> };

const ELEMENT_TOOLS: Tool[] = [
  { label: 'Click', icon: <MousePointerClick size={16} />, pick: () => ({ type: 'click' }) },
  { label: 'Hover', icon: <Pointer size={16} />, title: 'Move the mouse over it (menus that open on hover)', pick: () => ({ type: 'hover' }) },
  { label: 'Type text', icon: <Type size={16} />, pick: () => ({ type: 'type', value: '' }) },
  { label: 'Tick box', icon: <CheckSquare size={16} />, pick: () => ({ type: 'check', value: 'true' }) },
  { label: 'Read text', icon: <ScanText size={16} />, pick: (p) => ({ type: 'extract_text', name: 'text', sample: p.text }) },
  { label: 'Read link', icon: <Link2 size={16} />, title: 'Read the address a link points to', pick: () => ({ type: 'extract_text', name: 'link', attr: 'href' }) },
  { label: 'Upload file', icon: <Upload size={16} />, title: 'Pick the file field (or its "Choose file" button)', pick: () => ({ type: 'upload', value: '' }) },
  { label: 'Download', icon: <Download size={16} />, title: 'Pick the link/button that downloads the file', pick: () => ({ type: 'download', value: '' }) },
  { label: 'Wait for it', icon: <Clock size={16} />, pick: () => ({ type: 'wait' }) },
];

const OTHER_TOOLS: Tool[] = [
  { label: 'Open address', icon: <Globe size={16} />, make: () => ({ type: 'goto', url: 'https://' }) },
  { label: 'Wait', icon: <Timer size={16} />, make: () => ({ type: 'wait', ms: 2000 }) },
  { label: 'Wait for text', icon: <TextSearch size={16} />, make: () => ({ type: 'wait', text: '', ms: 20000 }) },
  { label: 'Press key', icon: <Keyboard size={16} />, make: () => ({ type: 'press', key: 'Enter' }) },
  { label: 'Scroll', icon: <ScrollText size={16} />, make: () => ({ type: 'scroll', value: '600' }) },
  { label: 'Go back', icon: <CornerUpLeft size={16} />, make: () => ({ type: 'back' }) },
  { label: 'Close tab', icon: <XSquare size={16} />, title: 'Close a pop-up / new tab and go back', make: () => ({ type: 'tab', value: 'close' }) },
  { label: 'Pause for me', icon: <Hand size={16} />, title: 'The run waits until you press Continue (CAPTCHA, SMS code, a check)', make: () => ({ type: 'pause', value: 'Solve the CAPTCHA or enter the code, then press Continue' }) },
  { label: 'Log in', icon: <KeyRound size={16} />, title: 'Fill username / password / 2FA of the account the flow runs as', make: () => ({ type: 'login' }) },
  { label: 'Run a flow', icon: <Workflow size={16} />, title: 'Use another saved flow as one step', make: () => ({ type: 'flow', value: '' }) },
];

export function RecorderPanel({ ctx, rec, steps, setSteps, editingFlow, setEditingFlow, onClose, recData, setRecData }: {
  ctx: AppCtx;
  rec: { recording: boolean; mode?: string };
  steps: Step[];
  setSteps: React.Dispatch<React.SetStateAction<Step[]>>;
  editingFlow: Flow | null;
  setEditingFlow: (f: Flow | null) => void;
  onClose: () => void;
  recData: RecData;
  setRecData: (d: RecData) => void;
}) {
  const b = bridge();
  const datasets = useDatasets(ctx);
  const [rowStartId, setRowStartId] = useState<string | null>(editingFlow?.data?.start_step_id || null);
  const [name, setName] = useState(editingFlow?.name || '');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const columns = recData ? recData.dataset.columns : [];
  const sampleRow = recData ? recData.dataset.rows[recData.rowIndex] || null : null;
  const effectiveRowStart = recData || editingFlow?.data ? (rowStartId && steps.some((s) => s.id === rowStartId) ? rowStartId : defaultRowStart(steps)) : null;
  const usableFlows = useMemo(() => ctx.flows.filter((f) => f.id !== editingFlow?.id).map((f) => ({ id: f.id, name: f.name })), [ctx.flows, editingFlow?.id]);
  const flowName = (id?: string) => ctx.flows.find((f) => f.id === id)?.name;

  const mode = rec.recording ? rec.mode || 'record' : 'off';
  const setMode = (m: string) => b.recorder.setMode(mode === m ? 'record' : m);

  const pickData = async (id: string) => {
    if (!id) { setRecData(null); return; }
    try { setRecData({ dataset: await get<Dataset>(`/datasets/${id}?full=true`), rowIndex: 0 }); } catch (e: any) { ctx.toast(e.message, true); }
  };

  // ------------------------------------------------------------ editing
  const update = (i: number, s: Step) => setSteps((cur) => cur.map((x, j) => (j === i ? s : x)));
  const remove = (i: number) => setSteps((cur) => cur.filter((_, j) => j !== i));
  const move = (i: number, d: -1 | 1) => setSteps((cur) => {
    const j = i + d;
    if (j < 0 || j >= cur.length) return cur;
    const n = cur.slice(); [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const insert = (s: Partial<Step>) => {
    const step = { id: uid(), ts: Date.now(), ...s } as Step;
    setSteps((cur) => {
      const at = ctx.insertAt;
      if (at == null || at >= cur.length) return [...cur, step];
      ctx.setInsertAt(at + 1);
      return [...cur.slice(0, at), step, ...cur.slice(at)];
    });
  };
  const useTool = async (t: Tool) => {
    if (t.make) { insert(t.make()); return; }
    const p = await ctx.pickElement();
    if (p && t.pick) insert({ ...t.pick(p), target: p.target, in_list: p.in_list });
  };
  const pickCss = async () => { const p = await ctx.pickElement(); return p ? cssOf(p.target) : null; };

  const testStep = async (s: Step) => {
    const r = await b.runner.testStep({ step: s, profileId: ctx.activeTab?.profileId ?? null, row: sampleRow });
    const last = r.logs.length ? r.logs[r.logs.length - 1].msg : '';
    ctx.toast(r.ok ? `✓ Step works${last ? `: ${last}` : ''}` : `✗ ${r.error}`, !r.ok);
  };

  // ------------------------------------------------------------ loops around selected steps
  const toggleSel = (id: string, on: boolean) => setSelected((cur) => { const n = new Set(cur); if (on) n.add(id); else n.delete(id); return n; });
  const wrapRows = async () => {
    let sel = rowSelectorOf(steps, selected);
    if (!sel) {
      ctx.toast('Click any element inside one row of the list on the page');
      const p = await ctx.pickElement();
      sel = p?.in_list?.row_selector || null;
      if (!sel) { ctx.toast('That element is not inside a repeated list', true); return; }
    }
    setSteps((cur) => wrapInLoop(cur, selected, { over: 'rows', selector: sel!, max: 500 }));
    setSelected(new Set());
  };
  const wrapPages = async () => {
    ctx.toast('Click the “Next page” button on the page');
    const p = await ctx.pickElement();
    const css = p ? cssOf(p.target) : null;
    if (!css) return;
    setSteps((cur) => wrapInLoop(cur, selected, { over: 'until_missing', selector: css, max: 100 }));
    setSelected(new Set());
  };
  const wrapTimes = () => { setSteps((cur) => wrapInLoop(cur, selected, { over: 'count', count: 3, max: 1000 })); setSelected(new Set()); };
  const deleteSelected = () => { setSteps((cur) => cur.filter((s) => !selected.has(s.id))); setSelected(new Set()); };

  // ------------------------------------------------------------ save
  const startUrl = () => steps.find((s) => s.type === 'goto')?.url || ctx.activeTab?.url || '';
  const save = async () => {
    if (!steps.length) { ctx.toast('Record or add some steps first', true); return; }
    const flowName = name.trim() || `Flow on ${(() => { try { return new URL(startUrl()).host; } catch { return 'site'; } })()}`;
    setBusy(true);
    try {
      if (rec.recording) await b.recorder.stop();
      const dataCfg = recData
        ? { ...(editingFlow?.data || { joins: [], filter: null, stop_on_error: false, first_row: 1, max_rows: null }), dataset_id: recData.dataset.id, start_step_id: effectiveRowStart }
        : editingFlow?.data ? { ...editingFlow.data, start_step_id: effectiveRowStart } : undefined;
      const body = { name: flowName, start_url: startUrl(), steps, ...(dataCfg ? { data: dataCfg } : {}) };
      const flow: Flow = editingFlow ? await patch(`/flows/${editingFlow.id}`, body) : await post('/flows', body);
      setEditingFlow(flow);
      ctx.toast(`Saved "${flow.name}"`);
      await ctx.reloadFlows();
    } catch (e: any) {
      ctx.toast(e.message, true);
    } finally { setBusy(false); }
  };

  const clear = () => {
    if (steps.length && !confirm('Clear all recorded steps?')) return;
    setSteps([]); setEditingFlow(null); setName(''); setSelected(new Set()); ctx.setInsertAt(null);
  };

  return (
    <>
      <header>
        <h2>{editingFlow ? `Editing: ${editingFlow.name}` : 'Recorder'}</h2>
        {rec.recording && <span className="tag err"><Circle size={8} fill="currentColor" /> REC</span>}
        <button className="iconbtn" onClick={onClose} aria-label="Close"><X size={16} /></button>
      </header>
      <div className="body">
        {!rec.recording ? (
          <div className="card">
            <div className="small muted">
              Open a website, press <b>Record</b>, then use the site normally: every click and form fill becomes a step.
              Add anything else with the tools below, and use <b>Only if…</b> on a step or wrap steps in a loop.
            </div>
            <button className="btn primary" onClick={() => ctx.activeTab?.url ? b.recorder.start(ctx.activeTab.id) : ctx.toast('Open a website first', true)}>
              <Circle size={12} fill="currentColor" /> {steps.length ? 'Continue recording' : 'Start recording this tab'}
            </button>
          </div>
        ) : (
          <>
            <div className="section">Capture</div>
            <div className="toolgrid">
              <button className={`tool ${mode === 'record' ? 'on' : ''}`} onClick={() => b.recorder.setMode('record')}><MousePointerClick size={18} />Clicks & typing</button>
              <button className={`tool ${mode === 'pick-table' ? 'on' : ''}`} onClick={() => setMode('pick-table')}><Table2 size={18} />Pick table</button>
              <button className={`tool ${mode === 'pick-text' ? 'on' : ''}`} onClick={() => setMode('pick-text')}><ScanText size={18} />Pick text</button>
            </div>
            {mode.startsWith('pick-') && <div className="small muted">Hover the page: the highlighted element is what you&apos;ll get. Click to capture.</div>}
          </>
        )}

        <div className="section">Add a step{ctx.insertAt != null ? ` (after step ${ctx.insertAt})` : ''}</div>
        {ctx.insertAt != null && (
          <div className="small row">New steps go after step {ctx.insertAt}. <button className="btn sm" onClick={() => ctx.setInsertAt(null)}>Add at the end instead</button></div>
        )}
        <div className="small muted">On the page:</div>
        <div className="toolgrid">
          {ELEMENT_TOOLS.map((t) => <button key={t.label} className="tool" title={t.title} onClick={() => useTool(t)}>{t.icon}{t.label}</button>)}
        </div>
        <div className="small muted">Other:</div>
        <div className="toolgrid">
          {OTHER_TOOLS.map((t) => <button key={t.label} className="tool" title={t.title} onClick={() => useTool(t)}>{t.icon}{t.label}</button>)}
        </div>

        <div className="section">Data (optional)</div>
        <div className="card compact">
          <div className="row">
            <FileSpreadsheet size={15} color="var(--ok)" />
            <select className="select small grow" value={recData?.dataset.id || ''} onChange={(e) => pickData(e.target.value)}>
              <option value="">{editingFlow?.data ? 'Keep this flow’s data' : 'No data: record a one-off flow'}</option>
              {datasets.list.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.row_count} rows)</option>)}
            </select>
            <button className="btn sm" onClick={() => ctx.openPanel('data')}>Import</button>
          </div>
          {recData && (() => {
            const row = recData.dataset.rows[recData.rowIndex] || {};
            const n = recData.dataset.rows.length;
            return (
              <>
                <div className="row small">
                  <span className="grow muted">Record with row <b>{recData.rowIndex + 1}</b> of {n}. Type these values on the site; they turn into columns automatically.</span>
                  <button className="iconbtn" style={{ width: 26, height: 26 }} disabled={recData.rowIndex <= 0} onClick={() => setRecData({ ...recData, rowIndex: recData.rowIndex - 1 })} aria-label="Previous row"><ChevronLeft size={14} /></button>
                  <button className="iconbtn" style={{ width: 26, height: 26 }} disabled={recData.rowIndex >= n - 1} onClick={() => setRecData({ ...recData, rowIndex: recData.rowIndex + 1 })} aria-label="Next row"><ChevronRight size={14} /></button>
                </div>
                <div className="row wrap" style={{ gap: 4 }}>
                  {Object.entries(row).filter(([k]) => !k.startsWith('_')).map(([k, v]) => (
                    <button key={k} className="tag" style={{ border: 0, cursor: 'copy', maxWidth: '100%' }} title={`Copy ${k}`}
                      onClick={() => { navigator.clipboard.writeText(String(v ?? '')); ctx.toast(`Copied ${k}`); }}>
                      <span className="muted">{k}:</span>&nbsp;<span className="ellipsis" style={{ maxWidth: 150 }}>{String(v ?? '') || '—'}</span><Copy size={10} />
                    </button>
                  ))}
                </div>
              </>
            );
          })()}
          {(recData || editingFlow?.data) && steps.length > 0 && (
            <div className="small muted">Steps before <b>“repeats for each row”</b> (e.g. logging in) run once. Move it with the ↻ button on a step.
              {!steps.some(usesRow) && ' No step uses the data yet: type a value from the row, or pick a column on a step.'}</div>
          )}
        </div>

        <div className="section">Steps ({steps.length})</div>
        {selected.size > 0 && (
          <div className="card compact" style={{ borderColor: 'var(--accent)' }}>
            <div className="small"><b>{selected.size} selected</b>: repeat them…</div>
            <div className="row wrap" style={{ gap: 6 }}>
              <button className="btn sm" onClick={wrapRows} title="Do these steps once for every row of a list or table on the page"><Rows3 size={13} /> For each row on the page</button>
              <button className="btn sm" onClick={wrapPages} title="Do these steps, click Next, and again until there is no next page"><ChevronsRight size={13} /> On every page (pick Next)</button>
              <button className="btn sm" onClick={wrapTimes}><Repeat size={13} /> N times</button>
              <button className="btn sm danger" onClick={deleteSelected}><Trash2 size={13} /> Delete</button>
              <button className="btn sm" onClick={() => setSelected(new Set())}>Cancel</button>
            </div>
          </div>
        )}
        {steps.length === 0 ? (
          <div className="empty"><div className="big"><MousePointerClick size={26} /></div>No steps yet.</div>
        ) : (
          steps.map((s, i) => (
            <StepCard key={s.id} step={s} index={i} onChange={(n) => update(i, n)} onRemove={() => remove(i)} onMove={(d) => move(i, d)}
              columns={columns} sampleRow={sampleRow} rowStart={s.id === effectiveRowStart} onSetRowStart={effectiveRowStart ? () => setRowStartId(s.id) : undefined}
              flows={usableFlows} flowName={flowName}
              selected={selected.has(s.id)} onSelect={(on) => toggleSel(s.id, on)}
              onTest={() => testStep(s)} onInsertAfter={() => ctx.setInsertAt(i + 1)} onPickCss={pickCss}
              onUnwrap={s.type === 'loop' ? () => setSteps((cur) => unwrap(cur, i)) : undefined}
              onRepeatForItems={s.in_list && s.type === 'click' && i < steps.length - 1 ? () => setSteps((cur) => repeatForItems(cur, i)) : undefined}
              onUndoRepeat={s.origin_click ? () => setSteps((cur) => undoRepeat(cur, i)) : undefined} />
          ))
        )}
      </div>
      <footer>
        <input className="input" placeholder="Flow name, e.g. Export invoices" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="row">
          <button className="btn" onClick={clear} title="Clear"><Eraser size={14} /></button>
          <button className="btn primary grow" disabled={busy} onClick={save}><Save size={14} />{busy ? 'Saving…' : 'Save flow'}</button>
        </div>
      </footer>
    </>
  );
}
