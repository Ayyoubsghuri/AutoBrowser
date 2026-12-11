'use client';
import {
  ArrowDown, ArrowUp, Clock, Globe, Keyboard, KeyRound, List, MousePointerClick, Repeat, ScrollText, Table2, Trash2, Type, GitBranch, ChevronDown, ScanText, CheckSquare, Repeat1, Hand, Upload, Download, FolderOpen, Play, Plus, Workflow, Undo2, Pointer, CornerUpLeft, Crosshair,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { bridge } from '@/lib/bridge';
import type { Step } from '@/lib/types';
import { bestSelector, stepTitle } from '@/lib/steps';

const ICONS: Record<string, React.ComponentType<{ size?: number }>> = {
  goto: Globe, click: MousePointerClick, type: Type, select: ChevronDown, press: Keyboard, scroll: ScrollText,
  check: CheckSquare, pause: Hand, tab: Globe, upload: Upload, download: Download, hover: Pointer, back: CornerUpLeft, flow: Workflow, wait: Clock, extract_table: Table2, extract_text: ScanText, login: KeyRound, loop: Repeat, if: GitBranch,
};

const FORMATS: { label: string; filter: string }[] = [
  { label: 'Date → 31/12/2024', filter: 'date:DD/MM/YYYY' },
  { label: 'Date → 2024-12-31', filter: 'date:YYYY-MM-DD' },
  { label: 'Date → 12/31/2024', filter: 'date:MM/DD/YYYY' },
  { label: 'UPPER CASE', filter: 'upper' },
  { label: 'lower case', filter: 'lower' },
  { label: 'Title Case', filter: 'title' },
  { label: 'Digits only', filter: 'digits' },
  { label: 'No spaces', filter: 'nospace' },
  { label: 'First word', filter: 'first' },
  { label: 'Last word', filter: 'last' },
  { label: 'Number, 2 decimals', filter: 'number:2' },
  { label: 'If empty → …', filter: 'default:"-"' },
];

/** Adds a formatting filter to the last {{…}} in a value. */
function addFormat(value: string, filter: string) {
  const i = value.lastIndexOf('}}');
  if (i < 0) return value;
  return `${value.slice(0, i).trimEnd()} | ${filter}}}${value.slice(i + 2)}`;
}

function FormatPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  if (!/\{\{/.test(value)) return null;
  return (
    <select className="select small" style={{ width: 92, flex: 'none' }} value="" title="Format the value (date, case, digits…)"
      onChange={(e) => e.target.value && onChange(addFormat(value, e.target.value))}>
      <option value="">ƒ format…</option>
      {FORMATS.map((f) => <option key={f.filter} value={f.filter}>{f.label}</option>)}
    </select>
  );
}

/** Shows what a template turns into for the sample row. */
function ValuePreview({ value, sampleRow }: { value?: string; sampleRow?: Record<string, unknown> | null }) {
  const [out, setOut] = useState<{ text?: string; error?: string } | null>(null);
  useEffect(() => {
    if (!value || !/\{\{/.test(value)) { setOut(null); return; }
    let alive = true;
    bridge().previewTemplate(value, { row: sampleRow || {}, account: { username: '(your saved username)', password: '••••••', totp: '••••••' } })
      .then((r) => alive && setOut(r)).catch(() => {});
    return () => { alive = false; };
  }, [value, sampleRow]);
  if (!out) return null;
  return out.error
    ? <div className="small" style={{ color: 'var(--rec)' }}>⚠ {out.error}</div>
    : <div className="small muted ellipsis" title={out.text}>→ <span style={{ color: 'var(--ink)' }}>{out.text || '(empty)'}</span></div>;
}

type Cond = Record<string, any> | undefined;
const COND_KINDS: { id: string; label: string }[] = [
  { id: '', label: 'Always' },
  { id: 'exists', label: 'Only if an element is on the page' },
  { id: 'missing', label: 'Only if an element is NOT on the page' },
  { id: 'text_contains', label: 'Only if the page shows text…' },
  { id: 'url_contains', label: 'Only if the address contains…' },
  { id: 'row', label: 'Only if a data column…' },
];
const ROW_OPS = [['not_empty', 'is not empty'], ['empty', 'is empty'], ['truthy', 'is yes / x / 1'], ['falsy', 'is not yes'], ['equals', 'equals'], ['not_equals', 'is not'], ['contains', 'contains']];
const condKind = (c: Cond) => (!c ? '' : c.row ? 'row' : c.exists ? 'exists' : c.missing ? 'missing' : c.text_contains != null ? 'text_contains' : c.url_contains != null ? 'url_contains' : c.captcha ? 'captcha' : '');

/** "Only if…": run a step only when something is true. */
function ConditionEditor({ cond, onChange, columns, onPickCss }: {
  cond: Cond; onChange: (c: Cond) => void; columns: string[]; onPickCss?: () => Promise<string | null>;
}) {
  const kind = condKind(cond);
  if (kind === 'captcha') return null; // pause steps have their own checkbox
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      <select className="select small" style={{ width: 'auto', flex: kind ? 'none' : 1 }} value={kind}
        onChange={(e) => {
          const k = e.target.value;
          onChange(!k ? undefined : k === 'row' ? { row: columns[0] || '', op: 'not_empty' } : { [k]: '' });
        }}>
        {COND_KINDS.filter((k) => k.id !== 'row' || columns.length).map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
      </select>
      {(kind === 'exists' || kind === 'missing') && (
        <>
          <input className="input small grow mono" placeholder="CSS selector, e.g. .error or #captcha" value={cond![kind] || ''} onChange={(e) => onChange({ [kind]: e.target.value })} />
          {onPickCss && <button className="btn sm" title="Pick the element on the page" onClick={async () => { const css = await onPickCss(); if (css) onChange({ [kind]: css }); }}><Crosshair size={13} /></button>}
        </>
      )}
      {(kind === 'text_contains' || kind === 'url_contains') && (
        <input className="input small grow" placeholder={kind === 'text_contains' ? 'e.g. No results' : 'e.g. /login'} value={cond![kind] || ''} onChange={(e) => onChange({ [kind]: e.target.value })} />
      )}
      {kind === 'row' && (
        <>
          <select className="select small grow" value={cond!.row} onChange={(e) => onChange({ ...cond, row: e.target.value })}>
            {columns.filter((c) => !c.startsWith('_')).map((c) => <option key={c}>{c}</option>)}
          </select>
          <select className="select small" style={{ width: 'auto' }} value={cond!.op || 'not_empty'} onChange={(e) => onChange({ ...cond, op: e.target.value })}>
            {ROW_OPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {['equals', 'not_equals', 'contains'].includes(cond!.op) && (
            <input className="input small" style={{ width: 110 }} value={cond!.value || ''} onChange={(e) => onChange({ ...cond, value: e.target.value })} />
          )}
        </>
      )}
    </div>
  );
}

function conditionText(c: Cond): string | null {
  const k = condKind(c);
  if (!k) return null;
  if (k === 'captcha') return 'only when a CAPTCHA is on the page';
  if (k === 'row') return `only if ${c!.row} ${(ROW_OPS.find(([v]) => v === (c!.op || 'not_empty')) || [0, ''])[1]}${c!.value ? ` “${c!.value}”` : ''}`;
  if (k === 'exists') return `only if ${c!.exists} is on the page`;
  if (k === 'missing') return `only if ${c!.missing} is not on the page`;
  if (k === 'text_contains') return `only if the page shows “${c!.text_contains}”`;
  return `only if the address contains “${c!.url_contains}”`;
}

/** Lets a value come from a column of the current data row. */
function ColumnPicker({ columns, onPick }: { columns: string[]; onPick: (tpl: string) => void }) {
  if (!columns.length) return null;
  return (
    <select className="select small" style={{ width: 120, flex: 'none' }} value="" title="Use a column of your data"
      onChange={(e) => e.target.value && onPick(`{{row.${e.target.value}}}`)}>
      <option value="">↳ column…</option>
      {columns.filter((c) => !c.startsWith('_')).map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  );
}

export function StepCard({ step, index, onChange, onRemove, onMove, readOnly = false, columns = [], sampleRow = null, rowStart = false, onSetRowStart, onRepeatForItems, onUndoRepeat,
  flows = [], flowName, selected, onSelect, onTest, onInsertAfter, onUnwrap, onPickCss }: {
  step: Step; index: number;
  onChange?: (s: Step) => void; onRemove?: () => void; onMove?: (dir: -1 | 1) => void; readOnly?: boolean;
  columns?: string[]; sampleRow?: Record<string, unknown> | null; rowStart?: boolean; onSetRowStart?: () => void;
  onRepeatForItems?: () => void; onUndoRepeat?: () => void;
  /** flows that can be used as a step (id, name) */
  flows?: { id: string; name: string }[]; flowName?: (id?: string) => string | undefined;
  selected?: boolean; onSelect?: (on: boolean) => void;
  onTest?: () => void; onInsertAfter?: () => void; onUnwrap?: () => void;
  onPickCss?: () => Promise<string | null>;
}) {
  const Icon = ICONS[step.type] || List;
  const set = (patch: Partial<Step>) => onChange?.({ ...step, ...patch });
  const sel = bestSelector(step);
  return (
    <div className="card compact step" style={rowStart ? { borderColor: 'color-mix(in srgb, var(--ok) 55%, transparent)' } : undefined}>
      {rowStart && <div className="small row" style={{ color: 'var(--ok)', fontWeight: 600 }}><Repeat1 size={13} /> Repeats for each data row from here</div>}
      <div className="row">
        {onSelect && <input type="checkbox" checked={!!selected} onChange={(e) => onSelect(e.target.checked)} title="Select (to wrap steps in a loop)" aria-label="Select step" />}
        <span className="num">{index + 1}</span>
        <span className="ico"><Icon size={16} /></span>
        <div className="grow">
          <div className="title ellipsis" title={stepTitle(step)}>{step.type === 'flow' && (flowName?.(step.value) || flows.find((f) => f.id === step.value)?.name) ? `Run flow “${flowName?.(step.value) || flows.find((f) => f.id === step.value)?.name}”` : stepTitle(step)}</div>
          {sel && <div className="mono muted ellipsis" title={sel}>{sel}</div>}
          {step.type === 'goto' && !sel && <div className="mono muted ellipsis">{step.url}</div>}
        </div>
        {step.optional && <span className="tag">optional</span>}
        {step.tip ? <span className="tag" title={step.tip}>note</span> : null}
        {conditionText(step.condition) && step.type !== 'pause' ? <span className="tag warn" title={conditionText(step.condition)!}>if</span> : null}
        {!readOnly && (
          <div className="acts">
            {onTest && <button className="iconbtn" onClick={onTest} title="Test this step on the current page" aria-label="Test step"><Play size={13} /></button>}
            {onInsertAfter && <button className="iconbtn" onClick={onInsertAfter} title="Add a step after this one" aria-label="Insert after"><Plus size={14} /></button>}
            <button className="iconbtn" onClick={() => onMove?.(-1)} aria-label="Move up"><ArrowUp size={14} /></button>
            <button className="iconbtn" onClick={() => onMove?.(1)} aria-label="Move down"><ArrowDown size={14} /></button>
            {onSetRowStart && !rowStart && <button className="iconbtn" onClick={onSetRowStart} title="Repeat for each data row from this step" aria-label="Repeat from here"><Repeat1 size={14} /></button>}
            <button className="iconbtn" onClick={onRemove} aria-label="Delete step"><Trash2 size={14} /></button>
          </div>
        )}
      </div>

      {/* editable details */}
      {!readOnly && (step.type === 'type' || step.type === 'select') && (
        <div className="row" style={{ gap: 6 }}>
          <input className="input small grow" value={step.value ?? ''} onChange={(e) => set({ value: e.target.value })}
            placeholder="Value — supports {{account.username}}, {{today}}, {{row.col}}" type={step.secret && !String(step.value).includes('{{') ? 'password' : 'text'} />
          <ColumnPicker columns={columns} onPick={(tpl) => set({ value: tpl })} />
          <FormatPicker value={step.value ?? ''} onChange={(v) => set({ value: v })} />
        </div>
      )}
      {!readOnly && (step.type === 'type' || step.type === 'select') && !step.secret && <ValuePreview value={step.value} sampleRow={sampleRow} />}
      {!readOnly && step.type === 'type' && /\{\{\s*account\.(username|password)/.test(step.value || '') && (() => {
        const isPw = /account\.password/.test(step.value || '');
        const recorded = isPw ? (step.secret_ref ? '•••••••• (encrypted on this computer)' : '') : String(step.sample ?? '');
        return (
          <div className="card compact" style={{ background: 'var(--input-bg)', gap: 4 }}>
            <div className="small">
              Types the {isPw ? 'password' : 'username'} saved for the account the flow runs as.
              {recorded
                ? <> If that account has none, it types what you typed while recording: <b className="mono">{recorded}</b>.</>
                : <> {isPw ? 'No password was kept from the recording. Record it again, or save a login under Accounts.' : ''}</>}
            </div>
            {recorded && (
              <label className="small row" style={{ gap: 6 }}>
                <input type="checkbox" checked={!!step.use_recorded} onChange={(e) => set({ use_recorded: e.target.checked || undefined })} />
                Always type what I typed while recording
              </label>
            )}
          </div>
        );
      })()}
      {!readOnly && step.type === 'check' && (
        <div className="row" style={{ gap: 6 }}>
          <select className="select small grow" value={['true', 'false'].includes(step.value || '') ? step.value : 'col'}
            onChange={(e) => e.target.value !== 'col' && set({ value: e.target.value })}>
            <option value="true">Always tick</option>
            <option value="false">Always untick</option>
            <option value="col" disabled={!/\{\{/.test(step.value || '')}>From column: {step.value}</option>
          </select>
          <ColumnPicker columns={columns} onPick={(tpl) => set({ value: tpl })} />
        </div>
      )}
      {!readOnly && step.type === 'check' && columns.length > 0 && (
        <div className="small muted">With a column: ticked when the cell is yes / x / 1 / true / oui, unticked otherwise.</div>
      )}
      {!readOnly && step.type === 'goto' && (
        <input className="input small mono" value={step.url ?? ''} onChange={(e) => set({ url: e.target.value })} />
      )}
      {!readOnly && (step.type === 'extract_table' || step.type === 'extract_text') && (
        <input className="input small" value={step.name ?? ''} onChange={(e) => set({ name: e.target.value.replace(/\s+/g, '_') })} placeholder="Output name, e.g. orders" />
      )}
      {!readOnly && step.type === 'wait' && !step.target && (
        <div className="row" style={{ gap: 6 }}>
          <select className="select small" style={{ width: 'auto' }} value={step.text != null ? 'text' : 'time'}
            onChange={(e) => set(e.target.value === 'text' ? { text: '', ms: 20000 } : { text: undefined, ms: 1000 })}>
            <option value="time">Wait (ms)</option>
            <option value="text">Until the page shows</option>
          </select>
          {step.text != null
            ? <input className="input small grow" value={step.text} onChange={(e) => set({ text: e.target.value })} placeholder="e.g. Saved successfully" />
            : <input className="input small grow" type="number" min={100} step={100} value={step.ms ?? 1000} onChange={(e) => set({ ms: Number(e.target.value) })} />}
        </div>
      )}
      {!readOnly && step.type === 'press' && (
        <input className="input small mono" value={step.key ?? 'Enter'} onChange={(e) => set({ key: e.target.value })}
          placeholder="Enter, Tab, Escape, Control+A, Shift+Tab, ArrowDown…" />
      )}
      {!readOnly && step.type === 'extract_text' && (
        <select className="select small" value={step.attr || ''} onChange={(e) => set({ attr: e.target.value || undefined })}>
          <option value="">Read the visible text</option>
          <option value="href">Read the link address (href)</option>
          <option value="src">Read the image / file address (src)</option>
          <option value="value">Read the field value</option>
          <option value="title">Read the tooltip (title)</option>
        </select>
      )}
      {!readOnly && step.type === 'flow' && (
        <select className="select small" value={step.value || ''} onChange={(e) => set({ value: e.target.value })}>
          <option value="">Choose the flow to run here…</option>
          {flows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      )}
      {!readOnly && step.type === 'tab' && (
        <select className="select small" value={step.value || 'close'} onChange={(e) => set({ value: e.target.value })}>
          <option value="close">Close this tab and go back to the previous one</option>
          <option value="back">Go back to the previous tab (keep this one open)</option>
        </select>
      )}
      {!readOnly && step.type === 'loop' && step.loop?.over === 'count' && (
        <label className="small row" style={{ gap: 6 }}>Times <input className="input small" style={{ width: 80 }} type="number" min={1} value={step.loop.count || 1}
          onChange={(e) => set({ loop: { ...step.loop!, count: Math.max(1, Number(e.target.value)) } })} /></label>
      )}
      {!readOnly && step.type === 'loop' && step.loop?.over === 'until_missing' && (
        <label className="label">“Next” button (the loop stops when it is gone or disabled)
          <input className="input small mono" value={step.loop.selector || ''} onChange={(e) => set({ loop: { ...step.loop!, selector: e.target.value } })} />
        </label>
      )}
      {!readOnly && step.type === 'loop' && step.loop?.over === 'rows' && (
        <label className="label">Rows
          <input className="input small mono" value={step.loop.selector || ''} onChange={(e) => set({ loop: { ...step.loop!, selector: e.target.value } })} />
        </label>
      )}
      {!readOnly && step.type === 'loop' && step.loop?.over !== 'items' && onUnwrap && (
        <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={onUnwrap}><Undo2 size={12} /> Unwrap (keep the steps, remove the loop)</button>
      )}
      {!readOnly && step.type === 'upload' && (
        <>
          <div className="row" style={{ gap: 6 }}>
            <input className="input small grow mono" value={step.value ?? ''} onChange={(e) => set({ value: e.target.value })}
              placeholder="C:\\Docs\\file.pdf or {{row.file_path}} (several: separate with ;)" />
            <button className="btn sm" title="Choose files" onClick={async () => { const f = await bridge().pickFiles({ multiple: true }); if (f.length) set({ value: f.join('; ') }); }}><FolderOpen size={13} /></button>
            <ColumnPicker columns={columns} onPick={(tpl) => set({ value: tpl })} />
          </div>
          {!/[\\/]/.test(step.value || '') && !/\{\{/.test(step.value || '') && step.value && (
            <div className="small" style={{ color: 'var(--warn)' }}>Only the file name was recorded: choose the file (📂), give a full path, or use a column.</div>
          )}
        </>
      )}
      {!readOnly && step.type === 'download' && (
        <>
          <div className="row" style={{ gap: 6 }}>
            <input className="input small grow mono" value={step.value ?? ''} onChange={(e) => set({ value: e.target.value })}
              placeholder="Save as, e.g. receipt_{{row.Case ID}}.pdf (empty = site's name)" />
            <ColumnPicker columns={columns} onPick={(tpl) => set({ value: `${(step.value || '').replace(/\.[^.]*$/, '')}_${tpl}` })} />
          </div>
          <input className="input small mono" value={step.folder ?? ''} onChange={(e) => set({ folder: e.target.value || undefined })}
            placeholder="Folder (default: Downloads\\AutoBrowser\\<flow name>)" />
        </>
      )}
      {!readOnly && step.type === 'pause' && (
        <>
          <input className="input small" value={step.value ?? ''} onChange={(e) => set({ value: e.target.value })}
            placeholder="What should you do? e.g. Enter the SMS code, then press Continue" />
          <label className="small row" style={{ gap: 6 }}>
            <input type="checkbox" checked={!!(step.condition && (step.condition as any).captcha)}
              onChange={(e) => set({ condition: e.target.checked ? { captcha: true } : undefined })} />
            Only when a CAPTCHA is on the page
          </label>
        </>
      )}

      {step.type === 'extract_table' && step.target?.sample && step.target.sample.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="minitable">
            <thead><tr>{(step.target.columns || Object.keys(step.target.sample[0])).slice(0, 5).map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>
              {step.target.sample.map((r, i) => (
                <tr key={i}>{(step.target!.columns || Object.keys(r)).slice(0, 5).map((c) => <td key={c}>{r[c]}</td>)}</tr>
              ))}
            </tbody>
          </table>
          {step.rowCount ? <div className="small muted">{step.rowCount} rows on page</div> : null}
        </div>
      )}

      {readOnly && step.tip && <div className="small muted">Note: {step.tip}</div>}
      {readOnly && conditionText(step.condition) && <div className="small muted">{conditionText(step.condition)}</div>}

      {!readOnly && step.type !== 'pause' && (
        <ConditionEditor cond={step.condition} columns={columns} onPickCss={onPickCss} onChange={(c) => set({ condition: c })} />
      )}
      {!readOnly && (
        <div className="row">
          <input className="input tipbox grow" value={step.tip ?? ''} onChange={(e) => set({ tip: e.target.value })}
            placeholder="Note (optional)" />
          <label className="small muted row" style={{ gap: 4, flex: 'none' }} title="Skip instead of failing if this step can't be done">
            <input type="checkbox" checked={!!step.optional} onChange={(e) => set({ optional: e.target.checked })} /> opt.
          </label>
        </div>
      )}

      {!readOnly && onRepeatForItems && step.type === 'click' && step.in_list && (
        <button className="btn sm" style={{ justifyContent: 'flex-start', height: 'auto', padding: '6px 10px', whiteSpace: 'normal', textAlign: 'left' }} onClick={onRepeatForItems}
          title="The steps after this click run for every item of the list">
          <Repeat size={13} style={{ flex: 'none' }} /> This click opened item {step.in_list.index + 1} of {step.in_list.count} in a list. Repeat the next steps for every item
        </button>
      )}
      {step.type === 'loop' && step.loop?.over === 'items' && (
        <div className="small muted">
          Opens each item {step.loop.open === 'link' ? 'by its link' : 'by clicking its row on the list page'} and runs the steps below there.
          Results go to <b>{step.name}</b>{step.loop.from ? <> with the columns of <b>{step.loop.from}</b></> : null}.
          {!readOnly && onUndoRepeat && <> <button className="btn sm" style={{ height: 22 }} onClick={onUndoRepeat}>Undo</button></>}
        </div>
      )}
      {step.steps && step.steps.length > 0 && (
        <div className="children">
          {step.steps.map((c, i) => (
            <StepCard key={c.id || i} step={c} index={i} readOnly={readOnly} columns={columns} sampleRow={sampleRow} flows={flows} flowName={flowName} onPickCss={onPickCss}
              onChange={(n) => set({ steps: step.steps!.map((x, j) => (j === i ? n : x)) })}
              onRemove={() => set({ steps: step.steps!.filter((_, j) => j !== i) })}
              onMove={(d) => { const a = step.steps!.slice(); const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set({ steps: a }); }} />
          ))}
        </div>
      )}
    </div>
  );
}
