import type { Step, Target } from './types';

export const uid = () => Math.random().toString(36).slice(2, 9);

export function stepTitle(s: Step): string {
  const t = s.target;
  const what = t?.text ? `"${t.text}"` : t?.label ? `"${t.label}"` : t?.tag ? `<${t.tag}>` : '';
  switch (s.type) {
    case 'goto': return `Open ${hostPath(s.url || s.value || '')}`;
    case 'click': return `Click ${what}`;
    case 'type': return `Type into ${t?.label || t?.tag || 'field'}`;
    case 'select': return `Choose "${s.label || s.value}"`;
    case 'check': return `Set ${t?.label || t?.text || 'checkbox'} → ${s.value === 'true' ? 'on' : s.value === 'false' ? 'off' : s.value}`;
    case 'press': return `Press ${s.key}`;
    case 'scroll': return 'Scroll';
    case 'wait': return s.text ? `Wait until the page shows “${s.text}”` : t ? `Wait for ${what}` : `Wait ${(s.ms || 1000) / 1000}s`;
    case 'hover': return `Hover ${what}`;
    case 'back': return 'Go back';
    case 'flow': return 'Run another flow';
    case 'extract_table': return `Extract table → ${s.name || 'table'}`;
    case 'extract_text': return s.attr ? `Read ${s.attr === 'href' ? 'link address' : s.attr} → ${s.name || 'text'}` : `Extract text → ${s.name || 'text'}`;
    case 'login': return 'Log in with saved account';
    case 'loop': return s.loop?.over === 'rows' ? 'For each row on the page' : s.loop?.over === 'until_missing' ? 'On every page (until Next is gone)' : s.loop?.over === 'count' ? `Repeat ${s.loop.count || 1} times` : s.loop?.over === 'items' ? `For each item${s.loop.from ? ` in “${s.loop.from}”` : ' in the list'}` : `Repeat (${s.loop?.over || 'count'})`;
    case 'if': return 'If…';
    case 'upload': return `Upload ${s.value ? `“${s.value.length > 40 ? `${s.value.slice(0, 40)}…` : s.value}”` : 'a file'}`;
    case 'download': return `Download${s.value ? ` as “${s.value}”` : ''}`;
    case 'tab': return s.value === 'back' ? 'Back to the previous tab' : 'Close this tab, back to the previous one';
    case 'pause': return `Pause for you${s.condition && (s.condition as any).captcha ? ' (only if CAPTCHA)' : ''}`;
    default: return s.type;
  }
}

export function hostPath(u: string) {
  try { const x = new URL(u); return x.host + (x.pathname === '/' ? '' : x.pathname); } catch { return u; }
}

export function bestSelector(s: Step) {
  return s.target?.selectors?.[0]?.value;
}

// Merge a recorded navigation into the step list: navigations caused by the
// previous action are implicit; others become explicit "goto" steps.
export function shouldAddGoto(steps: Step[], url: string, ts: number) {
  const last = steps[steps.length - 1];
  if (!last) return true;
  if (last.type === 'goto' && last.url === url) return false;
  if (last.ts && ts - last.ts < 2500 && ['click', 'press', 'type', 'select', 'login'].includes(last.type)) return false;
  return true;
}

/** Steps that read the current data row. */
export const usesRow = (s: Step) => /\{\{\s*row\./.test(`${s.value || ''} ${s.url || ''} ${s.text || ''}`);

/** Default "repeat from here": the last page load before the first step that uses row data. */
export function defaultRowStart(steps: Step[]): string | null {
  const first = steps.findIndex(usesRow);
  if (first < 0) return steps[0]?.id ?? null;
  const lastLogin = steps.reduce((acc, s, i) => (/\{\{\s*account\./.test(s.value || '') || s.type === 'login' ? i : acc), -1);
  for (let i = first; i > lastLogin + 1; i--) if (steps[i - 1].type === 'goto') return steps[i - 1].id;
  return steps[first].id;
}

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

/** If a recorded value equals a cell of the current row, return {{row.<column>}}. */
export function matchColumn(value: string | undefined, row: Record<string, unknown> | null): string | null {
  if (!row || value == null || !norm(value) || /\{\{/.test(value)) return null;
  const flat: [string, unknown][] = [];
  for (const [k, v] of Object.entries(row)) {
    if (k.startsWith('_')) continue;
    if (v && typeof v === 'object') for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) flat.push([`${k}.${k2}`, v2]);
    else flat.push([k, v]);
  }
  const hit = flat.find(([, v]) => norm(v) === norm(value));
  return hit ? `{{row.${hit[0]}}}` : null;
}

/**
 * Turn "click one item of a list, then do things on its page" into a loop over every item.
 * Steps after the click become the loop body; the click itself becomes "open each item".
 */
export function repeatForItems(steps: Step[], clickIndex: number): Step[] {
  const click = steps[clickIndex];
  const ctxList = click.in_list;
  if (!ctxList) return steps;
  // a Pick-table step on the same list page gives the item data + links
  const table = [...steps.slice(0, clickIndex)].reverse().find((s) => s.type === 'extract_table' && (!s.url || s.url === ctxList.list_url));
  const from = table ? table.name || 'table' : undefined;
  const loop: Step = {
    id: uid(),
    type: 'loop',
    name: `${from || 'items'}_details`,
    loop: {
      over: 'items',
      from,
      open: ctxList.link ? 'link' : 'click',
      list_url: ctxList.list_url,
      row_selector: ctxList.row_selector,
      click_target: { selectors: [
        { kind: 'css', value: `{{row}} ${ctxList.inner}`.trim() },
        { kind: 'css', value: '{{row}} a[href]' },
      ] },
      max: 500,
    },
    steps: steps.slice(clickIndex + 1),
    origin_click: click,
    ts: click.ts,
  };
  return [...steps.slice(0, clickIndex), loop];
}

export function undoRepeat(steps: Step[], loopIndex: number): Step[] {
  const loop = steps[loopIndex];
  if (!loop.origin_click) return steps;
  return [...steps.slice(0, loopIndex), loop.origin_click, ...(loop.steps || []), ...steps.slice(loopIndex + 1)];
}

// ------------------------------------------------------------------ building flows by hand

/** A CSS selector the runner can use directly (for loops / conditions). */
export function cssOf(t?: Target | null): string | null {
  const c = (t?.selectors || []).find((x) => ['testid', 'id', 'name', 'aria', 'placeholder', 'css'].includes(x.kind));
  return c ? c.value : null;
}

function rangeOf(steps: Step[], ids: Set<string>): [number, number] | null {
  const idx = steps.map((s, i) => (ids.has(s.id) ? i : -1)).filter((i) => i >= 0);
  return idx.length ? [Math.min(...idx), Math.max(...idx)] : null;
}

/** Wrap the selected steps (top level, first to last selected) in a loop. */
export function wrapInLoop(steps: Step[], ids: Set<string>, loop: NonNullable<Step['loop']>): Step[] {
  const r = rangeOf(steps, ids);
  if (!r) return steps;
  let children = steps.slice(r[0], r[1] + 1);
  if (loop.over === 'rows' && loop.selector) {
    // steps recorded on one row: make them find their element inside the current row
    children = children.map((c) => {
      if (!c.target || !c.in_list || c.in_list.row_selector !== loop.selector) return c;
      const rel = { kind: 'css', value: `{{row}} ${c.in_list.inner}`.trim(), score: 1 };
      return { ...c, target: { ...c.target, selectors: [rel, ...(c.target.selectors || [])] } };
    });
  }
  const wrapped: Step = { id: uid(), type: 'loop', loop, steps: children, ts: Date.now() };
  return [...steps.slice(0, r[0]), wrapped, ...steps.slice(r[1] + 1)];
}

/** Put a loop's / condition's steps back in place of it. */
export function unwrap(steps: Step[], index: number): Step[] {
  const s = steps[index];
  if (!s || !s.steps) return steps;
  const children = s.steps.map((c) => (c.target ? { ...c, target: { ...c.target, selectors: c.target.selectors.filter((x) => !String(x.value).startsWith('{{row}}')) } } : c));
  return [...steps.slice(0, index), ...children, ...steps.slice(index + 1)];
}

export function rowSelectorOf(steps: Step[], ids: Set<string>): string | null {
  for (const s of steps) if (ids.has(s.id) && s.in_list?.row_selector) return s.in_list.row_selector;
  return null;
}
