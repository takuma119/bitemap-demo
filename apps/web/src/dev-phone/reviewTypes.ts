/**
 * Shared types for the dev-only interactive visual review loop. Everything
 * here mirrors the `/__dev-review/*` Vite plugin contract (see the brief):
 * the shell subscribes to state events, autosaves a draft, and submits
 * feedback/approvals through those endpoints. Dev-only: dynamically imported
 * behind `import.meta.env.DEV`, so this never reaches production.
 */

export type ReviewStatus = 'idle' | 'working' | 'ready' | 'changes_requested' | 'approved';

export type ReviewMode = 'use' | 'edit' | 'add' | 'pin';

/** Tabs of the right-hand review drawer (review notes, history, gallery). */
export type DrawerTab = 'review' | 'history' | 'gallery';

export type PinCategory = 'change' | 'remove' | 'keep' | 'note';

export type ReviewTheme = 'light' | 'dark';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ElementIdentity {
  selector: string;
  tagName: string;
  componentName: string | null;
  componentChain: string[];
  debugSource: string | null;
  classes: string[];
  testId: string | null;
  textSnippet: string;
}

export interface LayoutEdit {
  id: string;
  route: string;
  theme: ReviewTheme;
  target: ElementIdentity;
  before: Rect;
  after: Rect;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  note?: string;
}

export interface DeleteMark {
  id: string;
  route: string;
  theme: ReviewTheme;
  target: ElementIdentity;
  rect: Rect;
  note?: string;
}

export interface ReviewPin {
  id: string;
  number: number;
  route: string;
  theme: ReviewTheme;
  x: number;
  y: number;
  category: PinCategory;
  comment: string;
  target: ElementIdentity | null;
}

/** Basic wireframe shapes drawable in `add` review mode. */
export type BasicShapeKind = 'box' | 'pill' | 'circle' | 'text';

/** A basic shape placed on the phone overlay for the AI to design later. */
export interface AddedShape {
  id: string;
  route: string;
  theme: ReviewTheme;
  shape: BasicShapeKind;
  rect: Rect;
  label: string;
}

export interface ReviewDraft {
  round: number;
  updatedAt: string;
  generalNote: string;
  edits: LayoutEdit[];
  deletes: DeleteMark[];
  pins: ReviewPin[];
  additions: AddedShape[];
}

export interface ReviewState {
  status: ReviewStatus;
  round: number;
  agent: string | null;
  summary: string;
  updatedAt: string;
  locked: boolean;
  /** Normalized routes the agent is currently editing (empty = any route). */
  workingRoutes?: string[];
  branch: string;
  headSha: string | null;
  approvedRound: number | null;
}

export interface GitInfo {
  branch: string;
  headSha: string | null;
  isClean: boolean;
  isMainBranch: boolean;
}

export interface ScreenshotRecord {
  route: string;
  theme?: ReviewTheme;
  beforePath?: string | null;
  annotatedPath?: string | null;
  commitSha?: string | null;
  capturedAt?: string;
}

/** One screenshot pair posted with feedback (data URLs from the shell). */
export interface ScreenshotInput {
  route: string;
  theme: ReviewTheme;
  beforeDataUrl?: string | null;
  annotatedDataUrl?: string | null;
}

export interface RoundRecord {
  round: number;
  createdAt: string;
  agent: string | null;
  summary: string;
  branch: string;
  commitSha: string | null;
  parentSha: string | null;
  diffStat: string;
  filesChanged: string[];
  status: 'baseline' | 'ready' | 'changes_requested' | 'approved' | 'reverted';
  feedbackJsonPath: string | null;
  feedbackMdPath: string | null;
  prSummaryPath: string | null;
  approvedAt: string | null;
  revertedFromRound: number | null;
  screenshots: ScreenshotRecord[];
  hasPreviewBuild?: boolean;
}

/** Which draft item is selected in the overlay/drawer (shared selection). */
export type ReviewSelectionKind = 'edit' | 'delete' | 'addition' | 'pin';

/** The selected draft item, or null when nothing is selected. */
export type ReviewSelection = { kind: ReviewSelectionKind; id: string } | null;

/** An AI agent session actively listening via `pnpm review wait`. */
export interface ReviewListenerInfo {
  pid: number;
  agent: string;
  session: string | null;
  startedAt: string;
  lastSeenAt: string;
}

/** A backend auto-capture in flight for one route/theme/version. */
export interface CapturingInfo {
  route: string;
  theme: ReviewTheme;
  round: number;
}

/** An interactive preview build in flight for one round. */
export interface BuildingPreviewInfo {
  round: number;
}

export type DesignConceptStatus =
  'idle' | 'requested' | 'ready' | 'regenerating' | 'selected' | 'cancelled';

export type DesignConceptTarget = 'redesign' | 'new_page';

/**
 * Which generator the reviewer asked for when requesting mockups. The backend
 * currently records the request text only; the choice is kept in the shell so
 * the reviewer's selection survives SSE state payloads.
 */
export type ConceptEngine = 'both' | 'neon-high' | 'nano-banana';

export interface DesignConceptOption {
  index: 1 | 2 | 3;
  title: string;
  description: string;
  imagePath: string;
}

export interface DesignConceptIteration {
  iteration: number;
  prompt: string;
  feedback: string | null;
  preferredOption: 1 | 2 | 3 | null;
  createdAt: string;
  options: DesignConceptOption[];
}

export interface DesignConceptsState {
  id: string | null;
  status: DesignConceptStatus;
  target: DesignConceptTarget;
  iteration: number;
  route: string;
  theme: ReviewTheme;
  prompt: string;
  feedback: string;
  /** Requested mockup generator (`both` asks for Neon High + Nano Banana). */
  engine?: ConceptEngine;
  preferredOption: 1 | 2 | 3 | null;
  selectedOption: 1 | 2 | 3 | null;
  selectionNote: string;
  options: DesignConceptOption[];
  /**
   * Options already published while a generation is still running
   * (`requested`/`regenerating`), streamed in by `concepts.partialOptions`.
   * The full `options` array only lands once the status is `ready`.
   */
  partialOptions?: DesignConceptOption[];
  history: DesignConceptIteration[];
  agent: string | null;
  updatedAt: string;
}

export const IDLE_CONCEPTS_STATE: DesignConceptsState = {
  id: null,
  status: 'idle',
  target: 'redesign',
  iteration: 0,
  route: '/',
  theme: 'light',
  prompt: '',
  feedback: '',
  engine: 'both',
  preferredOption: null,
  selectedOption: null,
  selectionNote: '',
  options: [],
  history: [],
  agent: null,
  updatedAt: '',
};

/** One generated mockup/design image in the reviewer's reference gallery. */
export interface GalleryItem {
  /** Short monotonic referable ID, e.g. "G1", "G2", "G3". */
  id: string;
  /** Optional human-readable caption. */
  caption: string;
  /** Relative path under `.dev-review/gallery/` served via `/__dev-review/asset?path=...`. */
  imagePath: string;
  /** Optional route context (e.g. "/me") or null. */
  route: string | null;
  /** Source: 'agent' (CLI/chat) or 'concepts' (Design Concepts modal). */
  source: 'agent' | 'concepts';
  /** Optional agent name that published it. */
  agent: string | null;
  /** ISO timestamp. */
  createdAt: string;
}

/** Response of `GET /__dev-review/state` and the SSE `state` event payload. */
export interface ReviewBackendState {
  state: ReviewState;
  rounds: RoundRecord[];
  draft: ReviewDraft;
  git: GitInfo;
  listener?: ReviewListenerInfo | null;
  capturing?: CapturingInfo | null;
  buildingPreview?: BuildingPreviewInfo | null;
  concepts?: DesignConceptsState;
  /** Generated mockup/design images published to the reviewer gallery. */
  gallery?: GalleryItem[];
}

/** Default state when the backend is unreachable (isolated shell, restart). */
export const IDLE_REVIEW_STATE: ReviewState = {
  status: 'idle',
  round: 0,
  agent: null,
  summary: '',
  updatedAt: '',
  locked: false,
  workingRoutes: [],
  branch: '',
  headSha: null,
  approvedRound: null,
};

/** Default git info when the backend is unreachable. */
export const DEFAULT_GIT_INFO: GitInfo = {
  branch: '',
  headSha: null,
  isClean: true,
  isMainBranch: false,
};

/** An empty draft for `round` (round 0 until the backend assigns one). */
export function emptyReviewDraft(round: number): ReviewDraft {
  return {
    round,
    updatedAt: new Date().toISOString(),
    generalNote: '',
    edits: [],
    deletes: [],
    pins: [],
    additions: [],
  };
}
