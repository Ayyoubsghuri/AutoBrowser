export type SelectorCandidate = { kind: string; value: string; score?: number };

export type Target = {
  selectors: SelectorCandidate[];
  tag?: string;
  text?: string;
  label?: string;
  frame?: string;
  rect?: { x: number; y: number; w: number; h: number };
  columns?: string[];
  row_selector?: string;
  sample?: Record<string, string>[];
};

export type StepType =
  | 'goto' | 'click' | 'type' | 'select' | 'check' | 'press' | 'scroll' | 'wait'
  | 'extract_table' | 'extract_text' | 'login' | 'loop' | 'if' | 'pause' | 'tab' | 'upload' | 'download' | 'hover' | 'back' | 'flow';

export type Step = {
  id: string;
  type: StepType;
  target?: Target;
  url?: string;
  value?: string;
  label?: string;
  key?: string;
  ms?: number;
  /** your own note */
  tip?: string;
  /** extract_text: read this attribute instead of the text (href, src, value…) */
  attr?: string;
  /** wait: until this text appears on the page */
  text?: string;
  name?: string;
  optional?: boolean;
  secret?: boolean;
  sample?: unknown;
  rowCount?: number;
  loop?: {
    over: string; selector?: string; max?: number; count?: number;
    // over: 'items' -> open every item of a list
    from?: string; open?: 'link' | 'click'; list_url?: string; row_selector?: string; click_target?: Target;
  };
  /** Set by the recorder when a click happened inside a repeated list (table rows, cards…). */
  in_list?: { row_selector: string; index: number; count: number; inner: string; link: string | null; list_url: string };
  /** The click a for-each-item loop replaced (to undo the conversion). */
  origin_click?: Step;
  /** typed while recording: encrypted value (passwords) kept in the local vault */
  secret_ref?: string;
  /** always type what was typed while recording, even if the account has a saved login */
  use_recorded?: boolean;
  /** download steps: folder to save into (default Downloads/AutoBrowser/<flow name>) */
  folder?: string;
  condition?: Record<string, unknown>;
  steps?: Step[];
  ts?: number;
};

export type Flow = {
  id: string;
  name: string;
  start_url?: string | null;
  description?: string | null;
  steps: Step[];
  data?: FlowData | null;
  created: number;
  updated: number;
};

export type Credential = {
  id: string; profile_id: string; site: string; username: string;
  has_password: boolean; has_totp: boolean; extra_keys: string[];
};

export type Profile = {
  id: string; name: string; color: string; proxy?: string | null; notes?: string | null;
  credentials: Credential[]; partition: string; engine?: Engine;
};

export type Engine = 'chromium' | 'firefox';

export type TabInfo = {
  id: number; engine?: Engine; profileId: string | null; title: string; url: string; favicon: string | null;
  loading: boolean; canGoBack: boolean; canGoForward: boolean;
};

export type RunLog = { runId: string; flowId: string; profileId: string | null; t: number; level: string; msg: string; step?: string };

export type Run = {
  id: string; flow_id: string | null; profile_id: string | null; mode: string; status: string;
  log: { t: number; level: string; msg: string }[]; output: { name: string; data: unknown }[];
  started: number; finished: number | null; dataset_id?: string | null;
};

export type Settings = {
  human_speed: number;
  stealth: boolean;
  default_engine?: Engine;
};

export type RunMode = 'exact';


export type Dataset = {
  id: string;
  name: string;
  kind: 'excel' | 'csv' | 'pdf';
  columns: string[];
  row_count: number;
  rows: Record<string, string>[];
  sheets: string[];
  sheet?: string | null;
  header_row: number;
  files: { name: string; pages?: number; form_fields: string[] }[];
  rules: PdfRule[];
  source_path?: string | null;
};

export type PdfRule = { name: string; kind: 'form_field' | 'after_label' | 'regex' | 'value'; pattern?: string; values?: Record<string, string> };

export type FilterOp = 'empty' | 'not_empty' | 'equals' | 'not_equals' | 'contains' | 'truthy' | 'falsy';

export type FlowData = {
  dataset_id: string;
  joins: { dataset_id: string; left: string; right: string; prefix?: string | null }[];
  filter?: { column: string; op: FilterOp; value?: string | null } | null;
  start_step_id?: string | null;
  stop_on_error?: boolean;
  skip_done?: boolean;
  first_row?: number;
  max_rows?: number | null;
};

export type RunPause = { runId: string; flowId: string; profileId: string | null; message: string; stepId?: string; row?: number | null };

export type RunProgress = { runId: string; flowId: string; done: number; total: number; ok: number; failed: number };
