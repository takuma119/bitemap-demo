import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import * as coreModule from './dev-review-core.mjs';
import * as pluginModule from './dev-review-plugin.mjs';

interface GitInfo {
  branch: string | null;
  headSha: string | null;
  isClean: boolean;
  isMainBranch: boolean;
}

interface ReviewState {
  status: string;
  round: number;
  agent: string | null;
  summary: string;
  updatedAt: string;
  locked: boolean;
  workingRoutes?: string[];
  branch: string | null;
  headSha: string | null;
  approvedRound: number | null;
}

interface RoundRecord {
  round: number;
  createdAt: string;
  agent: string | null;
  summary: string;
  branch: string | null;
  commitSha: string | null;
  parentSha: string | null;
  diffStat: string;
  filesChanged: string[];
  status: string;
  feedbackJsonPath: string | null;
  feedbackMdPath: string | null;
  prSummaryPath: string | null;
  approvedAt: string | null;
  revertedFromRound: number | null;
  workingRoutes?: string[];
  screenshots: Array<Record<string, unknown>>;
  hasPreviewBuild?: boolean;
}

interface Draft {
  round: number;
  updatedAt: string;
  generalNote: string;
  edits: unknown[];
  deletes: unknown[];
  pins: unknown[];
  additions: unknown[];
}

interface AddedShape {
  id: string;
  route: string;
  theme: 'light' | 'dark';
  shape: 'box' | 'pill' | 'circle' | 'text';
  rect: { x: number; y: number; width: number; height: number };
  label?: string;
}

interface Viewport {
  route: string;
  theme: string;
  updatedAt: string;
}

interface ScreenshotRecord {
  route: string;
  theme: string | null;
  beforePath: string | null;
  annotatedPath: string | null;
  commitSha?: string | null;
  capturedAt?: string | null;
}

interface DesignConceptOption {
  index: number;
  title: string;
  description: string;
  imagePath: string;
}

interface DesignConceptHistoryEntry {
  iteration: number;
  prompt: string;
  feedback: string | null;
  preferredOption: number | null;
  createdAt: string;
  options: DesignConceptOption[];
}

interface ConceptsState {
  id: string | null;
  status: string;
  target: string;
  iteration: number;
  route: string;
  theme: string;
  engine: string;
  prompt: string;
  feedback: string;
  preferredOption: number | null;
  selectedOption: number | null;
  selectionNote: string;
  options: DesignConceptOption[];
  partialOptions: DesignConceptOption[];
  history: DesignConceptHistoryEntry[];
  agent: string | null;
  updatedAt: string;
}

interface GalleryItem {
  id: string;
  caption: string;
  imagePath: string;
  route: string | null;
  source: string;
  agent: string | null;
  createdAt: string;
}

interface ListenerInfo {
  pid: number;
  agent: string;
  session: string | null;
  startedAt: string;
  lastSeenAt: string;
}

interface DevReviewCore {
  getReviewDir(repoRoot: string): string;
  getGitInfo(repoRoot: string): GitInfo;
  readState(repoRoot: string): ReviewState;
  readRounds(repoRoot: string): RoundRecord[];
  readDraft(repoRoot: string): Draft;
  saveDraft(repoRoot: string, draft: unknown): Draft;
  readViewport(repoRoot: string): Viewport;
  saveViewport(repoRoot: string, viewport: { route?: string; theme?: string }): Viewport;
  ensureCommitVersion(
    repoRoot: string,
    options?: { summary?: string },
  ): { round: number; record: RoundRecord; created: boolean; rounds: RoundRecord[] };
  recordRoundSnapshot(
    repoRoot: string,
    options: {
      round?: number;
      route?: string;
      theme?: string;
      dataUrl?: string;
      isBaseline?: boolean;
      summary?: string;
    },
  ): { round: number; screenshot: ScreenshotRecord & { route: string }; rounds: RoundRecord[] };
  startRound(
    repoRoot: string,
    options?: { summary?: string; agent?: string; routes?: string[] },
  ): { state: ReviewState; git: GitInfo };
  extractRoutesFromSummary(summary: string): string[];
  normalizeWorkingRoutes(value: unknown): string[];
  readyRound(
    repoRoot: string,
    options?: { summary?: string; agent?: string | null; noCommit?: boolean },
  ): { state: ReviewState; round: RoundRecord; git: GitInfo; warnings: string[] };
  unlockReview(repoRoot: string): { state: ReviewState };
  buildFeedbackMarkdown(feedback: Record<string, unknown>): string;
  buildAgentPrompt(input: {
    round: number;
    feedbackMdPath: string;
    feedbackJsonPath: string;
    summaryCounts?: Record<string, number>;
  }): string;
  submitFeedback(
    repoRoot: string,
    payload: Record<string, unknown>,
  ): {
    round: number;
    state: ReviewState;
    feedbackJsonPath: string;
    feedbackMdPath: string;
    screenshots: ScreenshotRecord[];
    agentPrompt: string;
  };
  approveRound(
    repoRoot: string,
    options?: { round?: number; note?: string },
  ): {
    round: number;
    state: ReviewState;
    prSummaryPath: string;
    prSummary: string;
    message: string;
  };
  revertToRound(
    repoRoot: string,
    targetRound: number,
  ): { newRound: number; commitSha: string | null; state: ReviewState; rounds: RoundRecord[] };
  getRoundDiff(
    repoRoot: string,
    roundNum: number,
  ): {
    round: number;
    commitSha: string | null;
    parentSha: string | null;
    diffStat: string;
    filesChanged: string[];
    diffText: string;
  };
  resolveSafeAssetPath(repoRoot: string, relPath: string): string;
  LISTENER_STALE_MS: number;
  DESIGN_CONCEPTS_SYSTEM_PROMPT_REL_PATH: string;
  readDesignConceptsSystemPrompt(repoRoot: string): string;
  writeListenerHeartbeat(
    repoRoot: string,
    options?: { pid?: number; agent?: string; session?: string | null },
  ): ListenerInfo;
  readListener(repoRoot: string, nowMs?: number): ListenerInfo | null;
  isListenerOwnedByOther(repoRoot: string, pid?: number, nowMs?: number): ListenerInfo | null;
  clearListener(repoRoot: string, pid?: number | null): void;
  readConcepts(repoRoot: string): ConceptsState;
  readGallery(repoRoot: string): GalleryItem[];
  addGalleryItem(
    repoRoot: string,
    input?: {
      imagePath?: string;
      caption?: string;
      title?: string;
      route?: string | null;
      source?: string;
      agent?: string | null;
    },
  ): { item: GalleryItem; items: GalleryItem[] };
  removeGalleryItem(repoRoot: string, id: string): { removed: boolean; items: GalleryItem[] };
  clearGallery(repoRoot: string): { items: GalleryItem[] };
  requestDesignConcepts(
    repoRoot: string,
    options: { prompt: string; route?: string; theme?: string; target?: string; engine?: string },
  ): { concepts: ConceptsState };
  submitDesignConcepts(
    repoRoot: string,
    options: {
      options: Array<{
        filePath?: string;
        dataUrl?: string;
        title?: string;
        description?: string;
      }>;
      agent?: string | null;
    },
  ): { concepts: ConceptsState };
  submitDesignConceptSlot(
    repoRoot: string,
    options: {
      index: number;
      image?: string;
      filePath?: string;
      dataUrl?: string;
      title?: string;
      description?: string;
      agent?: string | null;
    },
  ): { concepts: ConceptsState };
  submitConceptFeedback(
    repoRoot: string,
    options: { feedback: string; preferredOption?: number | null; engine?: string },
  ): { concepts: ConceptsState };
  selectDesignConcept(
    repoRoot: string,
    options: { option: number; note?: string },
  ): { concepts: ConceptsState };
  cancelDesignConcepts(repoRoot: string): { concepts: ConceptsState };
  resetDesignConcepts(repoRoot: string): { concepts: ConceptsState };
  getPreviewDistDir(repoRoot: string, roundNum: number): string;
  hasPreviewBuild(repoRoot: string, roundNum: number): boolean;
  prunePreviewBuilds(repoRoot: string, maxKeep?: number): number[];
  injectPreviewBootstrap(html: string, roundNum: number): string;
}

const core = coreModule as unknown as DevReviewCore;

interface DevReviewPluginResult {
  name: string;
  apply: string;
  configureServer(server: unknown): void;
}

const devReviewPlugin = (options: {
  repoRoot: string;
  webPort: number;
  autoCapture?: boolean;
}): DevReviewPluginResult =>
  (
    pluginModule as unknown as {
      devReviewPlugin(options: {
        repoRoot: string;
        webPort: number;
        autoCapture?: boolean;
      }): DevReviewPluginResult;
    }
  ).devReviewPlugin(options);

const CLI_PATH = join(dirname(fileURLToPath(import.meta.url)), 'dev-review.mjs');

const UI_FIRST_REMINDER =
  'UI/frontend only: do not implement backend (apps/server/) changes yet — use mock/placeholder data until the developer approves the UI.';
const APPROVAL_MESSAGE =
  'UI approved! You may now implement the backend/wiring (apps/server/, API/DB) so the approved UI works end-to-end, then run `pnpm check` and `pnpm e2e`.';

// 1x1 transparent PNG.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`;

let tempDirs: string[] = [];

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function makeRepo(branch = 'main'): string {
  const dir = mkdtempSync(join(tmpdir(), 'dev-review-'));
  tempDirs.push(dir);
  git(dir, ['init', '-b', branch, '-q']);
  git(dir, ['config', 'user.email', 'review@example.test']);
  git(dir, ['config', 'user.name', 'Review Test']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  writeFileIn(dir, 'base.txt', 'base\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'initial']);
  return dir;
}

function writeFileIn(repo: string, relPath: string, content: string): void {
  const target = join(repo, relPath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

/** Writes three distinct concept source images and returns their repo-relative paths. */
function writeConceptSources(repo: string, prefix = 'concept-src'): [string, string, string] {
  const paths: [string, string, string] = [
    `${prefix}/a.png`,
    `${prefix}/b.jpg`,
    `${prefix}/c.webp`,
  ];
  writeFileIn(repo, paths[0], 'concept-image-one');
  writeFileIn(repo, paths[1], 'concept-image-two');
  writeFileIn(repo, paths[2], 'concept-image-three');
  return paths;
}

/** Creates a fake pre-built preview bundle under `.dev-review/rounds/round-N/dist/`. */
function seedPreviewBuild(repo: string, roundNum: number): void {
  writeFileIn(
    repo,
    `.dev-review/rounds/round-${roundNum}/dist/index.html`,
    '<!doctype html><html><head><title>preview app</title></head><body><div id="root"></div></body></html>',
  );
  writeFileIn(
    repo,
    `.dev-review/rounds/round-${roundNum}/dist/assets/app.js`,
    'console.log("preview-app");\n',
  );
}

function headSha(repo: string): string {
  return git(repo, ['rev-parse', 'HEAD']);
}

function trackedFiles(repo: string): string[] {
  return git(repo, ['ls-files']).split('\n').filter(Boolean);
}

/** Writes `base.txt`, then startRound + readyRound (checkpoint commit). */
function checkpointRound(repo: string, summary: string, content: string): RoundRecord {
  writeFileIn(repo, 'base.txt', content);
  core.startRound(repo, { summary });
  return core.readyRound(repo, { summary }).round;
}

class FakeResponse {
  statusCode = 0;
  headersSent = false;
  chunks: string[] = [];
  responseHeaders: Record<string, string | number> = {};

  writeHead(status: number, headers?: Record<string, string | number>): void {
    this.statusCode = status;
    this.headersSent = true;
    this.responseHeaders = headers ?? {};
  }

  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return true;
  }

  end(chunk?: string): void {
    if (chunk !== undefined) this.chunks.push(chunk);
    this.headersSent = true;
  }

  on(): void {
    // Fake responses never emit close/error events.
  }

  text(): string {
    return this.chunks.join('');
  }
}

function createPluginHarness(
  repoRoot: string,
  webPort: number,
  options: { autoCapture?: boolean } = {},
) {
  let middleware: ((req: unknown, res: unknown) => Promise<void>) | undefined;
  let closeHandler: (() => void) | undefined;
  const server = {
    config: {
      logger: {
        warn: () => {},
        info: () => {},
        error: () => {},
      },
    },
    watcher: {
      on: () => {},
      off: () => {},
    },
    httpServer: {
      on: (event: string, handler: () => void) => {
        if (event === 'close') closeHandler = handler;
      },
    },
    middlewares: {
      use: (_path: string, handler: (req: unknown, res: unknown) => Promise<void>) => {
        middleware = handler;
      },
    },
  };
  devReviewPlugin({ repoRoot, webPort, autoCapture: options.autoCapture ?? false }).configureServer(
    server,
  );

  async function call(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) {
    const req = new PassThrough() as PassThrough & {
      method: string;
      url: string;
      headers: Record<string, string>;
    };
    req.method = method;
    req.url = path;
    req.headers = {
      'content-type': 'application/json',
      host: '127.0.0.1:5180',
      ...(headers ?? {}),
    };
    const res = new FakeResponse();
    if (body !== undefined) {
      req.end(JSON.stringify(body));
    } else {
      req.end();
    }
    if (!middleware) throw new Error('Plugin middleware was not registered.');
    await middleware(req, res);
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(res.text()) as Record<string, unknown>;
    } catch {
      // Non-JSON responses (preview HTML/JS) leave `json` empty.
      json = {};
    }
    return {
      status: res.statusCode,
      json,
      text: res.text(),
      headers: res.responseHeaders,
    };
  }

  return {
    call,
    cleanup: () => {
      closeHandler?.();
    },
  };
}

function runCli(repo: string, args: string[]) {
  return spawnSync('node', [CLI_PATH, ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, DEV_REVIEW_ROOT: repo },
  });
}

afterEach(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  tempDirs = [];
});

describe('getGitInfo and readState', () => {
  it('reports branch, head, cleanliness, and main-branch flag on a fresh repo', () => {
    const repo = makeRepo('main');
    const gitInfo = core.getGitInfo(repo);
    expect(gitInfo.branch).toBe('main');
    expect(gitInfo.headSha).toBe(headSha(repo));
    expect(gitInfo.isClean).toBe(true);
    expect(gitInfo.isMainBranch).toBe(true);
  });

  it('defaults state to idle/round 0/unlocked merged with fresh git info', () => {
    const repo = makeRepo('main');
    const state = core.readState(repo);
    expect(state.status).toBe('idle');
    expect(state.round).toBe(0);
    expect(state.locked).toBe(false);
    expect(state.branch).toBe('main');
    expect(state.headSha).toBe(headSha(repo));
  });

  it('handles detached HEAD gracefully (branch null, not main)', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-q', '--detach', 'HEAD']);
    const gitInfo = core.getGitInfo(repo);
    expect(gitInfo.branch).toBeNull();
    expect(gitInfo.isMainBranch).toBe(false);
    expect(gitInfo.headSha).toBe(headSha(repo));
  });

  it('round-trips a saved draft through readDraft', () => {
    const repo = makeRepo('main');
    core.saveDraft(repo, {
      round: 1,
      generalNote: 'draft note',
      edits: [{ component: 'MapHeader' }],
      deletes: [],
      pins: [{ type: 'Note', note: 'hi' }],
    });
    const draft = core.readDraft(repo);
    expect(draft.generalNote).toBe('draft note');
    expect(draft.edits).toHaveLength(1);
    expect(draft.pins).toHaveLength(1);
    expect(existsSync(join(repo, '.dev-review', 'draft.json'))).toBe(true);
  });
});

describe('round lifecycle', () => {
  it('walks idle -> working -> ready -> changes_requested -> working -> ready -> approved', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/review-test']);
    const initialSha = headSha(repo);

    const started = core.startRound(repo, { summary: 'tweak header', agent: 'agent-a' });
    expect(started.state.status).toBe('working');
    expect(started.state.locked).toBe(true);
    expect(started.state.round).toBe(1);
    expect(started.state.agent).toBe('agent-a');
    expect(started.state.summary).toBe('tweak header');

    // Resuming while working keeps the same round number.
    const resumed = core.startRound(repo, { summary: 'tweak header', agent: 'agent-a' });
    expect(resumed.state.round).toBe(1);

    writeFileIn(repo, 'base.txt', 'round one\n');
    const ready = core.readyRound(repo, { summary: 'tweak header' });
    expect(ready.state.status).toBe('ready');
    expect(ready.state.locked).toBe(false);
    expect(ready.state.round).toBe(1);
    expect(ready.round.commitSha).not.toBe(initialSha);
    expect(ready.round.parentSha).toBe(initialSha);
    expect(ready.round.filesChanged).toContain('base.txt');
    expect(ready.round.diffStat).toContain('base.txt');
    expect(git(repo, ['log', '-1', '--format=%s'])).toContain('chore(review): round 1');
    expect(trackedFiles(repo).some((file) => file.startsWith('.dev-review/'))).toBe(false);

    const feedback = core.submitFeedback(repo, {
      generalNote: 'move the header down',
      edits: [
        {
          route: '/map',
          component: 'MapHeader',
          selector: '.bm-map-header',
          dx: 0,
          dy: 24,
          dw: 0,
          dh: 0,
          beforeRect: { x: 0, y: 0, width: 402, height: 56 },
          afterRect: { x: 0, y: 24, width: 402, height: 56 },
        },
      ],
      deletes: [
        {
          route: '/map',
          component: 'OldBanner',
          selector: '.bm-old-banner',
          textSnippet: 'Big sale',
          reason: 'Clutter',
        },
      ],
      pins: [
        {
          route: '/map',
          type: 'Change',
          component: 'MapHeader',
          selector: '.bm-map-header',
          x: 100,
          y: 40,
          note: 'Add a gap above this',
        },
      ],
      screenshots: [
        {
          route: '/map',
          theme: 'light',
          beforeDataUrl: PNG_DATA_URL,
          annotatedDataUrl: PNG_DATA_URL,
        },
      ],
    });
    expect(feedback.round).toBe(1);
    expect(feedback.state.status).toBe('changes_requested');
    expect(feedback.state.locked).toBe(false);
    expect(feedback.feedbackMdPath).toBe('.dev-review/rounds/round-1/feedback.md');
    expect(feedback.agentPrompt).toContain('feedback.md');

    const roundDir = join(repo, '.dev-review', 'rounds', 'round-1');
    const parsed = JSON.parse(readFileSync(join(roundDir, 'feedback.json'), 'utf8')) as unknown as {
      round: number;
      generalNote: string;
      branch: string | null;
      commitSha: string | null;
      screenshots: ScreenshotRecord[];
    };
    expect(parsed.round).toBe(1);
    expect(parsed.generalNote).toBe('move the header down');
    expect(parsed.branch).toBe('feat/review-test');
    expect(parsed.commitSha).toBe(ready.round.commitSha);

    const markdown = readFileSync(join(roundDir, 'feedback.md'), 'utf8');
    expect(markdown).toContain('MapHeader');
    expect(markdown).toContain('dy 24');
    expect(markdown).toContain('OldBanner');
    expect(markdown).toContain('Big sale');
    expect(markdown).toContain('#1 [Change]');
    expect(markdown).toContain('(100, 40)');
    expect(markdown).toContain('.dev-review/rounds/round-1/before-map.png');
    expect(markdown).toContain('feat/review-test');

    const pngPath = join(roundDir, 'before-map.png');
    expect(existsSync(pngPath)).toBe(true);
    expect(readFileSync(pngPath).equals(Buffer.from(PNG_BASE64, 'base64'))).toBe(true);
    expect(parsed.screenshots).toHaveLength(1);
    expect(parsed.screenshots[0]?.beforePath).toBe('.dev-review/rounds/round-1/before-map.png');

    const afterFeedback = core.readRounds(repo);
    expect(afterFeedback).toHaveLength(1);
    expect(afterFeedback[0]?.status).toBe('changes_requested');
    expect(core.readDraft(repo).generalNote).toBe('');
    expect(core.readDraft(repo).edits).toHaveLength(0);

    const second = checkpointRound(repo, 'second pass', 'round two\n');
    expect(second.round).toBe(2);
    expect(second.parentSha).toBe(ready.round.commitSha);
    expect(core.readState(repo).status).toBe('ready');

    const approved = core.approveRound(repo, { note: 'Ship it' });
    expect(approved.round).toBe(2);
    expect(approved.state.status).toBe('approved');
    expect(approved.state.approvedRound).toBe(2);
    expect(approved.prSummaryPath).toBe('.dev-review/rounds/round-2/pr-summary.md');
    expect(approved.prSummary).toContain('feat/review-test');
    expect(approved.prSummary).toContain(second.commitSha as string);
    expect(approved.prSummary).toContain('Ship it');
    expect(approved.prSummary).toContain('base.txt');
    const prSummaryOnDisk = readFileSync(join(repo, approved.prSummaryPath), 'utf8');
    expect(prSummaryOnDisk).toContain('Ship it');
    const approvedRecord = core.readRounds(repo).find((entry) => entry.round === 2);
    expect(approvedRecord?.status).toBe('approved');
    expect(approvedRecord?.approvedAt).not.toBeNull();
  });

  it('unlockReview releases a working round and defaults the summary when empty', () => {
    const repo = makeRepo('main');
    core.startRound(repo, { summary: 'in progress' });
    const unlocked = core.unlockReview(repo);
    expect(unlocked.state.status).toBe('ready');
    expect(unlocked.state.locked).toBe(false);
    expect(unlocked.state.summary).toBe('in progress');

    const fresh = makeRepo('main');
    expect(core.unlockReview(fresh).state.summary).toBe('Unlocked manually');
  });

  it('submitFeedback on a fresh repo creates an ad-hoc changes_requested round', () => {
    const repo = makeRepo('main');
    const result = core.submitFeedback(repo, {
      generalNote: 'drive-by note',
      pins: [{ type: 'Note', note: 'check this corner', x: 1, y: 2 }],
    });
    expect(result.round).toBe(1);
    expect(core.readState(repo).status).toBe('changes_requested');
    const rounds = core.readRounds(repo);
    expect(rounds).toHaveLength(1);
    expect(rounds[0]?.status).toBe('changes_requested');
    const markdown = readFileSync(join(repo, result.feedbackMdPath), 'utf8');
    expect(markdown).toContain('#1 [Note]');
    expect(markdown).toContain('check this corner');
  });
});

describe('workingRoutes', () => {
  it('startRound normalizes explicit routes (query stripped)', () => {
    const repo = makeRepo('main');
    const started = core.startRound(repo, { summary: 'work', routes: ['/me?foo=1'] });
    expect(started.state.locked).toBe(true);
    expect(started.state.workingRoutes).toEqual(['/me']);
    expect(core.readState(repo).workingRoutes).toEqual(['/me']);
  });

  it('startRound infers routes from the summary when routes are omitted', () => {
    const repo = makeRepo('main');
    const started = core.startRound(repo, { summary: 'Redesign /me page' });
    expect(started.state.workingRoutes).toEqual(['/me']);
  });

  it('extractRoutesFromSummary finds routes and ignores file paths', () => {
    expect(core.extractRoutesFromSummary('Redesign /me and /settings page')).toEqual([
      '/me',
      '/settings',
    ]);
    expect(core.extractRoutesFromSummary('Edit apps/web/src/screens/me on /rank')).toEqual([
      '/rank',
    ]);
    expect(core.extractRoutesFromSummary('Working in /home/someone/project on /passport')).toEqual([
      '/passport',
    ]);
    expect(core.normalizeWorkingRoutes(['/me?foo=1#top', '/me', 'me', ''])).toEqual(['/me']);
  });

  it('readState normalizes stored workingRoutes', () => {
    const repo = makeRepo('main');
    writeFileIn(
      repo,
      '.dev-review/state.json',
      `${JSON.stringify({
        status: 'working',
        locked: true,
        workingRoutes: ['/chat-home?x=1', '/chat-home', 'bad', '/rank#top'],
      })}\n`,
    );
    expect(core.readState(repo).workingRoutes).toEqual(['/chat-home', '/rank']);
  });

  it('readyRound and unlockReview clear workingRoutes back to []', () => {
    const repo = makeRepo('main');
    core.startRound(repo, { summary: 'work', routes: ['/me'] });
    const ready = core.readyRound(repo, { summary: 'work', noCommit: true });
    expect(ready.state.workingRoutes).toEqual([]);
    expect(core.readState(repo).workingRoutes).toEqual([]);

    const fresh = makeRepo('main');
    core.startRound(fresh, { summary: 'work', routes: ['/settings'] });
    const unlocked = core.unlockReview(fresh);
    expect(unlocked.state.workingRoutes).toEqual([]);
    expect(core.readState(fresh).workingRoutes).toEqual([]);
  });

  it('startRound carries routes from the latest changes_requested round', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/working-routes']);
    core.startRound(repo, { summary: 'work', routes: ['/me'] });
    core.readyRound(repo, { summary: 'work', noCommit: true });
    core.submitFeedback(repo, {
      generalNote: 'fix the me page',
      screenshots: [
        {
          route: '/me',
          theme: 'light',
          beforeDataUrl: PNG_DATA_URL,
          annotatedDataUrl: PNG_DATA_URL,
        },
      ],
    });
    expect(core.readState(repo).workingRoutes).toEqual([]);
    const restarted = core.startRound(repo, { summary: 'address feedback' });
    expect(restarted.state.workingRoutes).toEqual(['/me']);
  });

  it('CLI start --route (repeatable, comma-separated) prints Routes and status shows it', () => {
    const repo = makeRepo('main');
    const run = runCli(repo, [
      'start',
      'Redesign page',
      '--route',
      '/me,/settings',
      '--route',
      '/rank',
    ]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Routes:   /me, /settings, /rank');
    expect(core.readState(repo).workingRoutes).toEqual(['/me', '/settings', '/rank']);

    const statusRun = runCli(repo, ['status']);
    expect(statusRun.status).toBe(0);
    expect(statusRun.stdout).toContain('Routes:   /me, /settings, /rank');
  });
});

describe('main-branch protection', () => {
  it("readyRound refuses a checkpoint commit on 'main' with the exact message", () => {
    const repo = makeRepo('main');
    expect(() => core.readyRound(repo, { summary: 'nope' })).toThrow(
      "Refusing to create a review checkpoint commit on 'main'. Switch to a feature branch (e.g. git checkout -b feat/...) or pass --no-commit for local-only review.",
    );
  });

  it('readyRound with noCommit succeeds on main without creating a commit', () => {
    const repo = makeRepo('main');
    const before = headSha(repo);
    const result = core.readyRound(repo, { summary: 'local only', noCommit: true });
    expect(result.state.status).toBe('ready');
    expect(result.round.round).toBe(1);
    expect(result.round.commitSha).toBe(before);
    expect(headSha(repo)).toBe(before);
  });

  it('readyRound on a feature branch commits changes but excludes .dev-review/', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/checkpoint']);
    core.startRound(repo, { summary: 'checkpoint me' });
    expect(existsSync(join(repo, '.dev-review', 'state.json'))).toBe(true);
    writeFileIn(repo, 'base.txt', 'changed\n');
    writeFileIn(repo, 'new-file.txt', 'new\n');

    const beforeSha = headSha(repo);
    const result = core.readyRound(repo, { summary: 'checkpoint me' });
    expect(result.round.commitSha).not.toBe(beforeSha);
    expect(result.round.parentSha).toBe(beforeSha);
    expect(result.round.filesChanged).toContain('base.txt');
    expect(result.round.filesChanged).toContain('new-file.txt');
    expect(result.round.filesChanged.some((file) => file.startsWith('.dev-review/'))).toBe(false);
    expect(trackedFiles(repo).some((file) => file.startsWith('.dev-review/'))).toBe(false);
    expect(readFileSync(join(repo, 'base.txt'), 'utf8')).toBe('changed\n');
    // .dev-review exists on disk but stays out of git cleanliness checks.
    expect(core.getGitInfo(repo).isClean).toBe(true);
  });
});

describe('revertToRound', () => {
  it("non-destructively restores an earlier round's tree as a new commit", () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/revert-test']);

    writeFileIn(repo, 'app.txt', 'v1\n');
    core.startRound(repo, { summary: 'v1' });
    const round1 = core.readyRound(repo, { summary: 'v1' }).round;
    expect(round1.round).toBe(1);

    writeFileIn(repo, 'app.txt', 'v2\n');
    writeFileIn(repo, 'extra.txt', 'only in v2\n');
    core.startRound(repo, { summary: 'v2' });
    const round2 = core.readyRound(repo, { summary: 'v2' }).round;
    expect(round2.round).toBe(2);
    expect(existsSync(join(repo, 'extra.txt'))).toBe(true);

    const result = core.revertToRound(repo, 1);
    expect(result.newRound).toBe(3);
    expect(result.commitSha).not.toBe(round1.commitSha);
    expect(result.commitSha).not.toBe(round2.commitSha);
    expect(readFileSync(join(repo, 'app.txt'), 'utf8')).toBe('v1\n');
    expect(existsSync(join(repo, 'extra.txt'))).toBe(false);
    expect(readFileSync(join(repo, 'base.txt'), 'utf8')).toBe('base\n');
    expect(git(repo, ['log', '-1', '--format=%s'])).toBe('chore(review): revert UI to round 1');
    expect(result.state.status).toBe('ready');
    expect(result.state.round).toBe(3);
    const records = core.readRounds(repo);
    expect(records).toHaveLength(3);
    expect(records[2]?.revertedFromRound).toBe(1);
    expect(records[2]?.status).toBe('ready');
    expect(records[2]?.summary).toBe('Reverted to round 1');
  });

  it('refuses on a dirty tree', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/revert-dirty']);
    checkpointRound(repo, 'v1', 'v1\n');
    writeFileIn(repo, 'base.txt', 'uncommitted\n');
    expect(() => core.revertToRound(repo, 1)).toThrow(/uncommitted changes/);
  });

  it("refuses on 'main'", () => {
    const repo = makeRepo('main');
    core.readyRound(repo, { summary: 'local', noCommit: true });
    expect(() => core.revertToRound(repo, 1)).toThrow(/Refusing to revert UI on 'main'/);
  });

  it('throws for an unknown round', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/revert-missing']);
    expect(() => core.revertToRound(repo, 99)).toThrow(/not found/);
  });
});

describe('resolveSafeAssetPath', () => {
  it('allows valid assets under .dev-review/rounds/', () => {
    const repo = makeRepo('main');
    writeFileIn(repo, '.dev-review/rounds/round-1/before.png', 'png');
    expect(core.resolveSafeAssetPath(repo, '.dev-review/rounds/round-1/before.png')).toBe(
      join(repo, '.dev-review', 'rounds', 'round-1', 'before.png'),
    );
    expect(core.resolveSafeAssetPath(repo, 'rounds/round-1/feedback.json')).toBe(
      join(repo, '.dev-review', 'rounds', 'round-1', 'feedback.json'),
    );
    expect(core.resolveSafeAssetPath(repo, 'round-1/pr-summary.md')).toBe(
      join(repo, '.dev-review', 'rounds', 'round-1', 'pr-summary.md'),
    );
  });

  it('rejects traversal, absolute paths, and disallowed extensions', () => {
    const repo = makeRepo('main');
    expect(() => core.resolveSafeAssetPath(repo, '../state.json')).toThrow(/Unsafe/);
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/rounds/../../state.json')).toThrow(
      /Unsafe/,
    );
    expect(() =>
      core.resolveSafeAssetPath(repo, join(repo, '.dev-review', 'rounds', 'round-1', 'before.png')),
    ).toThrow(/absolute/);
    expect(() => core.resolveSafeAssetPath(repo, '/etc/passwd.png')).toThrow(/absolute/);
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/rounds/round-1/secret.txt')).toThrow(
      /only \.png, \.json and \.md/,
    );
    expect(() => core.resolveSafeAssetPath(repo, '')).toThrow(/Unsafe/);
  });

  it('accepts Windows backslash relative paths', () => {
    const repo = makeRepo('main');
    writeFileIn(repo, '.dev-review/rounds/round-1/before.png', 'png');
    expect(core.resolveSafeAssetPath(repo, '.dev-review\\rounds\\round-1\\before.png')).toBe(
      join(repo, '.dev-review', 'rounds', 'round-1', 'before.png'),
    );
    expect(core.resolveSafeAssetPath(repo, 'rounds\\round-1\\before.png')).toBe(
      join(repo, '.dev-review', 'rounds', 'round-1', 'before.png'),
    );
  });

  it('rejects Windows drive-letter absolute paths', () => {
    const repo = makeRepo('main');
    expect(() => core.resolveSafeAssetPath(repo, 'C:\\Windows\\system.ini')).toThrow(/absolute/);
    expect(() => core.resolveSafeAssetPath(repo, 'C:/Windows/system.ini')).toThrow(/absolute/);
  });

  it('rejects symlink escapes out of .dev-review/rounds/', () => {
    const repo = makeRepo('main');
    writeFileIn(repo, '.dev-review/rounds/round-1/before.png', 'png');
    writeFileIn(repo, 'outside.png', 'outside');
    symlinkSync(
      join(repo, 'outside.png'),
      join(repo, '.dev-review', 'rounds', 'round-1', 'escape.png'),
    );
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/rounds/round-1/escape.png')).toThrow(
      /symlink/,
    );
  });
});

describe('buildFeedbackMarkdown and buildAgentPrompt', () => {
  it('renders header, deltas, deletes, pins, and screenshots', () => {
    const markdown = core.buildFeedbackMarkdown({
      round: 3,
      branch: 'feat/x',
      commitSha: 'abc1234',
      createdAt: '2026-12-11T10:00:00.000Z',
      generalNote: 'overall hello',
      routes: [
        {
          route: '/home',
          edits: [
            {
              component: 'HeroCard',
              componentName: undefined,
              debugSource: 'HeroCard.tsx:12',
              selector: '.bm-hero',
              beforeRect: { x: 0, y: 0, width: 100, height: 50 },
              afterRect: { x: 4, y: 8, width: 120, height: 50 },
            },
          ],
          deletes: [],
          pins: [
            {
              type: 'Remove',
              component: 'HeroCard',
              selector: '.bm-hero',
              x: 10,
              y: 20,
              note: 'gone',
            },
            {
              type: 'Keep',
              component: 'HeroCard',
              selector: '.bm-hero',
              x: 30,
              y: 40,
              note: 'stay',
            },
          ],
          screenshots: [
            { beforePath: '.dev-review/rounds/round-3/before-home.png', annotatedPath: null },
          ],
        },
      ],
    });
    expect(markdown).toContain('Round: 3');
    expect(markdown).toContain('`feat/x`');
    expect(markdown).toContain('`abc1234`');
    expect(markdown).toContain('overall hello');
    expect(markdown).toContain('HeroCard.tsx:12');
    // Deltas derived from before/after rects: dx 4, dy 8, dw 20, dh 0.
    expect(markdown).toContain('dx 4, dy 8, dw 20, dh 0');
    expect(markdown).toContain('#1 [Remove]');
    expect(markdown).toContain('#2 [Keep]');
    expect(markdown).toContain('(30, 40)');
    expect(markdown).toContain('.dev-review/rounds/round-3/before-home.png');
  });

  it('renders the exact drawer payload shape (nested target identity and pin category)', () => {
    const markdown = core.buildFeedbackMarkdown({
      round: 5,
      branch: 'feat/dev-phone-review-loop',
      commitSha: '020ff76',
      createdAt: '2026-12-11T10:00:00.000Z',
      generalNote: 'drawer shape',
      edits: [
        {
          id: 'edit-1',
          route: '/map',
          theme: 'light',
          target: {
            selector: 'div.bm-map-header',
            tagName: 'div',
            componentName: 'MapHeader',
            componentChain: ['MapHeader'],
            debugSource: 'MapHeader.tsx:42',
            classes: ['bm-map-header'],
            testId: null,
            textSnippet: 'Header title',
          },
          before: { x: 0, y: 0, width: 402, height: 56 },
          after: { x: 0, y: 24, width: 402, height: 56 },
          dx: 0,
          dy: 24,
          dw: 0,
          dh: 0,
        },
      ],
      deletes: [
        {
          id: 'delete-1',
          route: '/map',
          theme: 'light',
          target: {
            selector: 'div.bm-old-banner',
            tagName: 'div',
            componentName: 'OldBanner',
            componentChain: ['OldBanner'],
            debugSource: 'OldBanner.tsx:7',
            classes: ['bm-old-banner'],
            testId: null,
            textSnippet: 'Big sale',
          },
          rect: { x: 0, y: 56, width: 402, height: 48 },
        },
      ],
      pins: [
        {
          id: 'pin-1',
          number: 1,
          route: '/map',
          theme: 'light',
          x: 100,
          y: 40,
          category: 'change',
          comment: 'Add a gap above this',
          target: {
            selector: 'div.bm-map-header',
            tagName: 'div',
            componentName: 'MapHeader',
            componentChain: ['MapHeader'],
            debugSource: 'MapHeader.tsx:42',
            classes: ['bm-map-header'],
            testId: null,
            textSnippet: 'Header title',
          },
        },
        {
          id: 'pin-2',
          number: 2,
          route: '/map',
          theme: 'light',
          x: 10,
          y: 20,
          category: 'remove',
          comment: 'gone',
          target: {
            selector: 'div.bm-old-banner',
            tagName: 'div',
            componentName: 'OldBanner',
            componentChain: ['OldBanner'],
            debugSource: 'OldBanner.tsx:7',
            classes: ['bm-old-banner'],
            testId: null,
            textSnippet: 'Big sale',
          },
        },
        {
          id: 'pin-3',
          number: 3,
          route: '/map',
          theme: 'light',
          x: 30,
          y: 40,
          category: 'keep',
          comment: 'stay',
          target: {
            selector: 'div.bm-map-header',
            tagName: 'div',
            componentName: 'MapHeader',
            componentChain: ['MapHeader'],
            debugSource: 'MapHeader.tsx:42',
            classes: ['bm-map-header'],
            testId: null,
            textSnippet: 'Header title',
          },
        },
        {
          id: 'pin-4',
          number: 4,
          route: '/map',
          theme: 'light',
          x: 50,
          y: 60,
          category: 'note',
          comment: 'check this corner',
          target: {
            selector: 'button.bm-map-tab',
            tagName: 'button',
            componentName: null,
            componentChain: [],
            debugSource: null,
            classes: ['bm-map-tab'],
            testId: null,
            textSnippet: 'Map tab',
          },
        },
      ],
    });
    expect(markdown).not.toContain('Unknown component');
    expect(markdown).toContain('MapHeader');
    expect(markdown).toContain('MapHeader.tsx:42');
    expect(markdown).toContain('div.bm-map-header');
    expect(markdown).toContain('dx 0, dy 24, dw 0, dh 0');
    expect(markdown).toContain('OldBanner');
    expect(markdown).toContain('div.bm-old-banner');
    expect(markdown).toContain('Big sale');
    expect(markdown).toContain('#1 [Change]');
    expect(markdown).toContain('#2 [Remove]');
    expect(markdown).toContain('#3 [Keep]');
    expect(markdown).toContain('#4 [Note]');
    expect(markdown).toContain('Add a gap above this');
    expect(markdown).toContain('check this corner');
    // A null componentName falls back to the target tag name (drawer parity).
    expect(markdown).toContain('**button**');
  });

  it('preserves global pin numbers across routes instead of renumbering after deletions', () => {
    const markdown = core.buildFeedbackMarkdown({
      round: 6,
      branch: 'feat/dev-phone-review-loop',
      commitSha: '020ff76',
      pins: [
        {
          id: 'pin-3',
          number: 3,
          route: '/home',
          theme: 'light',
          x: 1,
          y: 2,
          category: 'change',
          comment: 'home third',
          target: {
            selector: 'div.bm-hero',
            tagName: 'div',
            componentName: 'HeroCard',
            componentChain: ['HeroCard'],
            debugSource: null,
            classes: ['bm-hero'],
            testId: null,
            textSnippet: 'Hero',
          },
        },
        {
          id: 'pin-1',
          number: 1,
          route: '/map',
          theme: 'light',
          x: 3,
          y: 4,
          category: 'note',
          comment: 'map first',
          target: {
            selector: 'div.bm-map-header',
            tagName: 'div',
            componentName: 'MapHeader',
            componentChain: ['MapHeader'],
            debugSource: null,
            classes: ['bm-map-header'],
            testId: null,
            textSnippet: 'Header',
          },
        },
        {
          id: 'pin-5',
          number: 5,
          route: '/home',
          theme: 'light',
          x: 5,
          y: 6,
          category: 'keep',
          comment: 'home fifth',
          target: {
            selector: 'div.bm-hero',
            tagName: 'div',
            componentName: 'HeroCard',
            componentChain: ['HeroCard'],
            debugSource: null,
            classes: ['bm-hero'],
            testId: null,
            textSnippet: 'Hero',
          },
        },
        {
          id: 'pin-2',
          number: 2,
          route: '/map',
          theme: 'light',
          x: 7,
          y: 8,
          category: 'remove',
          comment: 'map second',
          target: {
            selector: 'div.bm-map-header',
            tagName: 'div',
            componentName: 'MapHeader',
            componentChain: ['MapHeader'],
            debugSource: null,
            classes: ['bm-map-header'],
            testId: null,
            textSnippet: 'Header',
          },
        },
      ],
    });
    expect(markdown).toContain('#3 [Change]');
    expect(markdown).toContain('#5 [Keep]');
    expect(markdown).toContain('#1 [Note]');
    expect(markdown).toContain('#2 [Remove]');
    // Route-grouped order: /home pins (#3, #5) render before /map pins (#1, #2),
    // each keeping its global badge number (pins #4 deleted, #1/#2 on /map).
    expect(markdown.indexOf('#3 [Change]')).toBeLessThan(markdown.indexOf('#5 [Keep]'));
    expect(markdown.indexOf('#5 [Keep]')).toBeLessThan(markdown.indexOf('#1 [Note]'));
    expect(markdown.indexOf('#1 [Note]')).toBeLessThan(markdown.indexOf('#2 [Remove]'));
    expect(markdown).not.toContain('#4');
  });

  it('falls back to sequential numbering for legacy pins without a valid number', () => {
    const markdown = core.buildFeedbackMarkdown({
      round: 7,
      branch: 'feat/dev-phone-review-loop',
      commitSha: '020ff76',
      pins: [
        { route: '/map', type: 'Change', component: 'MapHeader', x: 1, y: 2, note: 'one' },
        {
          route: '/map',
          number: 0,
          type: 'Remove',
          component: 'MapHeader',
          x: 3,
          y: 4,
          note: 'two',
        },
        {
          route: '/home',
          number: -4,
          type: 'Keep',
          component: 'HeroCard',
          x: 5,
          y: 6,
          note: 'three',
        },
        {
          route: '/home',
          number: Number.POSITIVE_INFINITY,
          type: 'Note',
          component: 'HeroCard',
          x: 7,
          y: 8,
          note: 'four',
        },
      ],
    });
    expect(markdown).toContain('#1 [Change]');
    expect(markdown).toContain('#2 [Remove]');
    expect(markdown).toContain('#3 [Keep]');
    expect(markdown).toContain('#4 [Note]');
  });

  it('buildAgentPrompt is a single paragraph naming the feedback files', () => {
    const prompt = core.buildAgentPrompt({
      round: 2,
      feedbackMdPath: '.dev-review/rounds/round-2/feedback.md',
      feedbackJsonPath: '.dev-review/rounds/round-2/feedback.json',
      summaryCounts: { edits: 1, deletes: 2, pins: 3, screenshots: 4 },
    });
    expect(prompt).not.toContain('\n');
    expect(prompt).toContain('round 2');
    expect(prompt).toContain('.dev-review/rounds/round-2/feedback.md');
    expect(prompt).toContain('1 layout moves');
    expect(prompt).toContain('3 comment pins');
  });
});

describe('getRoundDiff', () => {
  it('returns checkpoint metadata and a capped patch for a round', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/diff-test']);
    const initialSha = headSha(repo);
    const record = checkpointRound(repo, 'diff me', 'diffable content\n');

    const diff = core.getRoundDiff(repo, 1);
    expect(diff.round).toBe(1);
    expect(diff.commitSha).toBe(record.commitSha);
    expect(diff.parentSha).toBe(initialSha);
    expect(diff.filesChanged).toContain('base.txt');
    expect(diff.diffText).toContain('diffable content');
    expect(diff.diffText.split('\n').length).toBeLessThanOrEqual(200);
    expect(() => core.getRoundDiff(repo, 99)).toThrow(/not found/);
  });
});

describe('screenshot payload contract and round validation', () => {
  it('writes before and annotated PNGs for the exact drawer payload shape', () => {
    const repo = makeRepo('main');
    const result = core.submitFeedback(repo, {
      round: 1,
      generalNote: 'drawer payload',
      edits: [],
      deletes: [],
      pins: [],
      screenshots: [
        {
          route: '/map',
          theme: 'light',
          beforeDataUrl: PNG_DATA_URL,
          annotatedDataUrl: PNG_DATA_URL,
        },
      ],
    });
    expect(result.round).toBe(1);
    expect(result.screenshots).toHaveLength(1);
    expect(result.screenshots[0]?.beforePath).toBe('.dev-review/rounds/round-1/before-map.png');
    expect(result.screenshots[0]?.annotatedPath).toBe(
      '.dev-review/rounds/round-1/annotated-map.png',
    );
    const roundDirPath = join(repo, '.dev-review', 'rounds', 'round-1');
    expect(existsSync(join(roundDirPath, 'before-map.png'))).toBe(true);
    expect(existsSync(join(roundDirPath, 'annotated-map.png'))).toBe(true);
    expect(
      readFileSync(join(roundDirPath, 'before-map.png')).equals(Buffer.from(PNG_BASE64, 'base64')),
    ).toBe(true);
    expect(
      readFileSync(join(roundDirPath, 'annotated-map.png')).equals(
        Buffer.from(PNG_BASE64, 'base64'),
      ),
    ).toBe(true);
    const parsed = JSON.parse(readFileSync(join(roundDirPath, 'feedback.json'), 'utf8')) as {
      screenshots: ScreenshotRecord[];
    };
    expect(parsed.screenshots).toHaveLength(1);
    expect(parsed.screenshots[0]?.beforePath).toBe('.dev-review/rounds/round-1/before-map.png');
    expect(parsed.screenshots[0]?.annotatedPath).toBe(
      '.dev-review/rounds/round-1/annotated-map.png',
    );
    expect(core.readRounds(repo)[0]?.screenshots).toHaveLength(1);
  });

  it('accepts legacy before/annotated screenshot keys for backwards compatibility', () => {
    const repo = makeRepo('main');
    const result = core.submitFeedback(repo, {
      screenshots: [
        { route: '/map', theme: 'dark', before: PNG_DATA_URL, annotated: PNG_DATA_URL },
      ],
    });
    expect(result.screenshots).toHaveLength(1);
    expect(result.screenshots[0]?.beforePath).toBe('.dev-review/rounds/round-1/before-map.png');
    expect(result.screenshots[0]?.annotatedPath).toBe(
      '.dev-review/rounds/round-1/annotated-map.png',
    );
  });

  it('rejects screenshot bytes without the PNG signature', () => {
    const notPng = `data:image/png;base64,${Buffer.from('this is not a png').toString('base64')}`;
    const repo = makeRepo('main');
    const result = core.submitFeedback(repo, {
      screenshots: [
        { route: '/map', theme: 'light', beforeDataUrl: notPng, annotatedDataUrl: PNG_DATA_URL },
      ],
    });
    expect(result.screenshots).toHaveLength(1);
    expect(result.screenshots[0]?.beforePath).toBeNull();
    expect(result.screenshots[0]?.annotatedPath).toBe(
      '.dev-review/rounds/round-1/annotated-map.png',
    );
    const roundDirPath = join(repo, '.dev-review', 'rounds', 'round-1');
    expect(existsSync(join(roundDirPath, 'before-map.png'))).toBe(false);
    expect(existsSync(join(roundDirPath, 'annotated-map.png'))).toBe(true);

    const bothBad = makeRepo('main');
    const badResult = core.submitFeedback(bothBad, {
      screenshots: [
        { route: '/map', theme: 'light', beforeDataUrl: notPng, annotatedDataUrl: notPng },
      ],
    });
    expect(badResult.screenshots).toHaveLength(0);
  });

  it('rejects negative and fractional explicit rounds', () => {
    const repo = makeRepo('main');
    expect(() => core.submitFeedback(repo, { round: -1 })).toThrow(/positive integer/);
    expect(() => core.submitFeedback(repo, { round: 1.5 })).toThrow(/positive integer/);
    expect(() => core.approveRound(repo, { round: -2 })).toThrow(/positive integer/);
    expect(() => core.approveRound(repo, { round: 2.5 })).toThrow(/positive integer/);
    // Absent rounds still default, and an explicit positive round works.
    expect(core.submitFeedback(repo, { generalNote: 'ok' }).round).toBe(1);
    expect(core.approveRound(repo, { round: 1, note: 'ok' }).round).toBe(1);
  });

  it('submitFeedback with round 0 resolves to the fallback instead of throwing', () => {
    const repo = makeRepo('main');
    const feedback = core.submitFeedback(repo, { round: 0, generalNote: 'idle draft' });
    expect(feedback.round).toBe(1);
    expect(feedback.state.round).toBe(1);
    expect(feedback.state.status).toBe('changes_requested');

    // With an active round, round 0 resolves to that round, not a new one.
    const active = makeRepo('main');
    git(active, ['checkout', '-b', 'feat/round-zero']);
    checkpointRound(active, 'round zero ui', 'ui v1\n');
    expect(core.submitFeedback(active, { round: 0, generalNote: 'idle again' }).round).toBe(1);
  });

  it('approveRound with round 0 resolves to the fallback instead of throwing', () => {
    const repo = makeRepo('main');
    const approved = core.approveRound(repo, { round: 0, note: 'idle approve' });
    expect(approved.round).toBe(1);
    expect(approved.state.round).toBe(1);
    expect(approved.state.status).toBe('approved');
  });
});

describe('additions (basic shape placeholders)', () => {
  const sampleAdditions: AddedShape[] = [
    {
      id: 'add-box-1',
      route: '/map',
      theme: 'light',
      shape: 'box',
      rect: { x: 16, y: 220, width: 160, height: 80 },
      label: 'Filter chip',
    },
    {
      id: 'add-pill-1',
      route: '/map',
      theme: 'dark',
      shape: 'pill',
      rect: { x: 16, y: 320, width: 120, height: 36 },
    },
    {
      id: 'add-circle-1',
      route: '/home',
      theme: 'light',
      shape: 'circle',
      rect: { x: 340, y: 24, width: 44, height: 44 },
      label: 'Avatar',
    },
    {
      id: 'add-text-1',
      route: '/home',
      theme: 'light',
      shape: 'text',
      rect: { x: 16, y: 96, width: 200, height: 24 },
      label: 'Coming soon heading',
    },
  ];

  it('preserves additions in saveDraft/readDraft and defaults to []', () => {
    const repo = makeRepo('main');
    core.saveDraft(repo, {
      round: 1,
      edits: [],
      deletes: [{ route: '/map', component: 'OldBanner' }],
      pins: [],
      additions: sampleAdditions,
    });
    const draft = core.readDraft(repo);
    expect(draft.additions).toEqual(sampleAdditions);
    // deletes stay tolerated for backward compatibility.
    expect(draft.deletes).toHaveLength(1);

    core.saveDraft(repo, { round: 1, generalNote: 'no additions here' });
    expect(core.readDraft(repo).additions).toEqual([]);
  });

  it('stores additions in feedback.json, renders them, and counts them in the prompt', () => {
    const repo = makeRepo('main');
    const result = core.submitFeedback(repo, {
      generalNote: 'please add these',
      additions: sampleAdditions,
    });
    expect(result.agentPrompt).toContain('4 added shapes');
    expect(result.agentPrompt).toContain(UI_FIRST_REMINDER);

    const parsed = JSON.parse(readFileSync(join(repo, result.feedbackJsonPath), 'utf8')) as {
      additions: AddedShape[];
    };
    expect(parsed.additions).toEqual(sampleAdditions);

    const markdown = readFileSync(join(repo, result.feedbackMdPath), 'utf8');
    expect(markdown).toContain('### Added components (basic shapes)');
    expect(markdown).toContain('- **[BOX]** `x=16, y=220, w=160, h=80` — "Filter chip"');
    expect(markdown).toContain('- **[PILL]** `x=16, y=320, w=120, h=36`');
    expect(markdown).toContain('- **[CIRCLE]** `x=340, y=24, w=44, h=44` — "Avatar"');
    expect(markdown).toContain('- **[TEXT]** `x=16, y=96, w=200, h=24` — "Coming soon heading"');
    expect(markdown).toContain('## Route `/map`');
    expect(markdown).toContain('## Route `/home`');

    // The draft resets for the next round, additions included.
    expect(core.readDraft(repo).additions).toEqual([]);
  });

  it('collects per-route additions in buildFeedbackMarkdown', () => {
    const markdown = core.buildFeedbackMarkdown({
      round: 5,
      branch: 'feat/x',
      commitSha: 'abc1234',
      routes: [
        {
          route: '/home',
          edits: [{ component: 'HeroCard', selector: '.bm-hero', dx: 1, dy: 2, dw: 0, dh: 0 }],
          additions: [
            {
              id: 'a1',
              route: '/home',
              theme: 'light',
              shape: 'box',
              rect: { x: 8, y: 40, width: 90, height: 30 },
              label: 'New card',
            },
          ],
        },
      ],
    });
    expect(markdown).toContain('### Layout moves & resizes');
    expect(markdown).toContain('### Added components (basic shapes)');
    expect(markdown).toContain('- **[BOX]** `x=8, y=40, w=90, h=30` — "New card"');
  });

  it('buildAgentPrompt counts additions only when positive', () => {
    const base = {
      round: 2,
      feedbackMdPath: '.dev-review/rounds/round-2/feedback.md',
      feedbackJsonPath: '.dev-review/rounds/round-2/feedback.json',
    };
    expect(core.buildAgentPrompt({ ...base, summaryCounts: { pins: 1, additions: 2 } })).toContain(
      '2 added shapes',
    );
    expect(
      core.buildAgentPrompt({ ...base, summaryCounts: { pins: 1, additions: 0 } }),
    ).not.toContain('added shapes');
    expect(core.buildAgentPrompt({ ...base, summaryCounts: { pins: 1 } })).not.toContain(
      'added shapes',
    );
  });
});

describe('UI-first workflow policy', () => {
  it('always includes the frontend-only reminder in buildAgentPrompt', () => {
    const prompt = core.buildAgentPrompt({
      round: 3,
      feedbackMdPath: '.dev-review/rounds/round-3/feedback.md',
      feedbackJsonPath: '.dev-review/rounds/round-3/feedback.json',
      summaryCounts: { edits: 1 },
    });
    expect(prompt).toContain(UI_FIRST_REMINDER);
    expect(prompt).not.toContain('\n');
  });

  it('approveRound returns and records the backend-phase message', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/approve-msg']);
    checkpointRound(repo, 'ship ui', 'ui v1\n');
    const approved = core.approveRound(repo, { note: 'looks good' });
    expect(approved.message).toBe(APPROVAL_MESSAGE);
    expect(approved.prSummary).toContain(APPROVAL_MESSAGE);
    expect(readFileSync(join(repo, approved.prSummaryPath), 'utf8')).toContain(APPROVAL_MESSAGE);
  });

  it('readyRound soft-warns on committed backend files before approval', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/backend-early']);
    core.startRound(repo, { summary: 'early backend' });
    writeFileIn(repo, 'apps/server/src/early.ts', 'export const early = true;\n');
    writeFileIn(repo, 'apps/web/src/ui.tsx', 'export const ui = true;\n');
    const result = core.readyRound(repo, { summary: 'early backend' });
    expect(result.round.filesChanged).toContain('apps/server/src/early.ts');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain(
      'Warning: backend files under apps/server/ were modified before UI approval',
    );
    expect(result.warnings[0]).toContain('apps/server/src/early.ts');
  });

  it('readyRound does not warn about backend files after approval', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/backend-after-approve']);
    checkpointRound(repo, 'ui only', 'ui v1\n');
    core.approveRound(repo, { note: 'approved' });
    core.startRound(repo, { summary: 'backend wiring' });
    writeFileIn(repo, 'apps/server/src/wiring.ts', 'export const wiring = true;\n');
    const result = core.readyRound(repo, { summary: 'backend wiring' });
    expect(result.round.filesChanged).toContain('apps/server/src/wiring.ts');
    expect(result.warnings).toEqual([]);
  });

  it('readyRound --no-commit warns from git status on uncommitted backend files', () => {
    const repo = makeRepo('main');
    writeFileIn(repo, 'apps/server/src/uncommitted.ts', 'export const x = 1;\n');
    const result = core.readyRound(repo, { summary: 'local only', noCommit: true });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('apps/server/src/uncommitted.ts');
  });

  it('CLI ready prints the backend warning to stderr', () => {
    const repo = makeRepo('main');
    writeFileIn(repo, 'apps/server/src/cli-early.ts', 'export const x = 1;\n');
    const run = runCli(repo, ['ready', 'backend early', '--no-commit']);
    expect(run.status).toBe(0);
    expect(run.stderr).toContain(
      'Warning: backend files under apps/server/ were modified before UI approval',
    );
    expect(run.stderr).toContain('apps/server/src/cli-early.ts');
  });

  it('CLI wait prints the approval message once approved', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/cli-wait']);
    checkpointRound(repo, 'wait ui', 'ui v1\n');
    core.approveRound(repo, { note: 'go' });
    const run = runCli(repo, ['wait', '--timeout', '5']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('approved');
    expect(run.stdout).toContain(APPROVAL_MESSAGE);
  });
});

describe('viewport and round snapshots', () => {
  it('defaults viewport to / light and round-trips a saved viewport', () => {
    const repo = makeRepo('main');
    const initial = core.readViewport(repo);
    expect(initial.route).toBe('/');
    expect(initial.theme).toBe('light');

    const saved = core.saveViewport(repo, { route: '/map', theme: 'dark' });
    expect(saved.route).toBe('/map');
    expect(saved.theme).toBe('dark');
    expect(typeof saved.updatedAt).toBe('string');
    expect(existsSync(join(repo, '.dev-review', 'viewport.json'))).toBe(true);

    const reread = core.readViewport(repo);
    expect(reread.route).toBe('/map');
    expect(reread.theme).toBe('dark');

    // A partial save keeps the previously saved field.
    core.saveViewport(repo, { route: '/home' });
    expect(core.readViewport(repo).route).toBe('/home');
    expect(core.readViewport(repo).theme).toBe('dark');
  });

  it('recordRoundSnapshot creates the round 0 baseline record and PNG', () => {
    const repo = makeRepo('main');
    const result = core.recordRoundSnapshot(repo, {
      isBaseline: true,
      route: '/',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    expect(result.round).toBe(0);
    expect(result.screenshot.route).toBe('/');
    expect(result.screenshot.theme).toBe('light');
    expect(result.screenshot.beforePath).toBe('.dev-review/rounds/round-0/snapshot-home-light.png');
    expect(result.screenshot.annotatedPath).toBeNull();

    const pngPath = join(repo, '.dev-review', 'rounds', 'round-0', 'snapshot-home-light.png');
    expect(existsSync(pngPath)).toBe(true);
    expect(readFileSync(pngPath).equals(Buffer.from(PNG_BASE64, 'base64'))).toBe(true);

    const rounds = core.readRounds(repo);
    expect(rounds).toHaveLength(1);
    expect(rounds[0]?.round).toBe(0);
    expect(rounds[0]?.status).toBe('baseline');
    expect(rounds[0]?.summary).toBe('Baseline (before AI changes)');
    expect(rounds[0]?.commitSha).toBe(headSha(repo));
    expect(rounds[0]?.screenshots).toHaveLength(1);
    expect(result.rounds).toEqual(rounds);

    // The baseline does not consume the first AI round number.
    core.startRound(repo, { summary: 'first pass' });
    expect(core.readState(repo).round).toBe(1);
  });

  it('recordRoundSnapshot with round 0 creates the baseline and honours a custom summary', () => {
    const repo = makeRepo('main');
    const result = core.recordRoundSnapshot(repo, {
      round: 0,
      route: '/map',
      theme: 'dark',
      dataUrl: PNG_DATA_URL,
      summary: 'Custom baseline',
    });
    expect(result.round).toBe(0);
    expect(result.screenshot.beforePath).toBe('.dev-review/rounds/round-0/snapshot-map-dark.png');
    expect(core.readRounds(repo)[0]?.summary).toBe('Custom baseline');
  });

  it('upserts same route+theme snapshots and appends new themes', () => {
    const repo = makeRepo('main');
    core.recordRoundSnapshot(repo, {
      isBaseline: true,
      route: '/map',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    core.recordRoundSnapshot(repo, {
      round: 0,
      route: '/map',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    expect(core.readRounds(repo)[0]?.screenshots).toHaveLength(1);

    core.recordRoundSnapshot(repo, {
      round: 0,
      route: '/map',
      theme: 'dark',
      dataUrl: PNG_DATA_URL,
    });
    const shots = core.readRounds(repo)[0]?.screenshots ?? [];
    expect(shots).toHaveLength(2);
    expect(shots.map((shot) => shot.theme).sort()).toEqual(['dark', 'light']);
  });

  it('recordRoundSnapshot updates round N and creates a minimal record when missing', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/snapshots']);
    const record = checkpointRound(repo, 'snap ui', 'snap v1\n');
    expect(record.screenshots).toEqual([]);

    const updated = core.recordRoundSnapshot(repo, {
      round: 1,
      route: '/map',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    expect(updated.round).toBe(1);
    expect(updated.screenshot.beforePath).toBe('.dev-review/rounds/round-1/snapshot-map-light.png');
    const round1 = core.readRounds(repo).find((entry) => entry.round === 1);
    expect(round1?.screenshots).toHaveLength(1);
    expect(round1?.status).toBe('ready');

    const created = core.recordRoundSnapshot(repo, {
      round: 7,
      route: '/home',
      theme: 'dark',
      dataUrl: PNG_DATA_URL,
    });
    expect(created.round).toBe(7);
    const round7 = core.readRounds(repo).find((entry) => entry.round === 7);
    expect(round7?.status).toBe('ready');
    expect(round7?.screenshots).toHaveLength(1);
  });

  it('recordRoundSnapshot rejects invalid PNG data URLs with a 400-style error', () => {
    const repo = makeRepo('main');
    const notPng = `data:image/png;base64,${Buffer.from('nope').toString('base64')}`;
    expect(() =>
      core.recordRoundSnapshot(repo, { round: 1, route: '/', theme: 'light', dataUrl: notPng }),
    ).toThrow(/Invalid PNG data URL/);
    expect(() =>
      core.recordRoundSnapshot(repo, { round: 1, route: '/', theme: 'light', dataUrl: 'junk' }),
    ).toThrow(/Invalid PNG data URL/);
  });

  it('submitFeedback preserves snapshot screenshots when submitting none', () => {
    const repo = makeRepo('main');
    core.recordRoundSnapshot(repo, {
      round: 1,
      route: '/map',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    const result = core.submitFeedback(repo, {
      round: 1,
      generalNote: 'no new screenshots',
      pins: [{ type: 'Note', note: 'hi', x: 1, y: 2 }],
    });
    expect(result.screenshots).toHaveLength(0);
    const record = core.readRounds(repo).find((entry) => entry.round === 1);
    expect(record?.screenshots).toHaveLength(1);
    expect(record?.screenshots[0]?.beforePath).toBe(
      '.dev-review/rounds/round-1/snapshot-map-light.png',
    );
  });
});

describe('plugin viewport and snapshot routes', () => {
  it('POST /__dev-review/viewport saves and returns the viewport', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991);
    try {
      const response = await harness.call('POST', '/viewport', {
        route: '/map',
        theme: 'dark',
      });
      expect(response.status).toBe(200);
      expect(response.json.ok).toBe(true);
      const viewport = response.json.viewport as Viewport;
      expect(viewport.route).toBe('/map');
      expect(viewport.theme).toBe('dark');
      expect(core.readViewport(repo).route).toBe('/map');
      expect(core.readViewport(repo).theme).toBe('dark');
    } finally {
      harness.cleanup();
    }
  });

  it('POST /__dev-review/viewport with an empty body keeps the defaults', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991);
    try {
      const response = await harness.call('POST', '/viewport', {});
      expect(response.status).toBe(200);
      expect(response.json.ok).toBe(true);
      const viewport = response.json.viewport as Viewport;
      expect(viewport.route).toBe('/');
      expect(viewport.theme).toBe('light');
    } finally {
      harness.cleanup();
    }
  });

  it('POST /__dev-review/snapshot falls back gracefully when capture fails', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991);
    try {
      const response = await harness.call('POST', '/snapshot', {
        round: 1,
        route: '/map',
        theme: 'dark',
      });
      expect(response.status).toBe(200);
      expect(response.json.ok).toBe(false);
      expect(response.json.fallback).toBe(true);
      expect(typeof response.json.reason).toBe('string');
      expect(String(response.json.reason).length).toBeGreaterThan(0);
    } finally {
      harness.cleanup();
    }
  }, 30000);

  it('autoCapture:false keeps draft broadcasts from creating a baseline', async () => {
    const repo = makeRepo('main');
    core.startRound(repo, { summary: 'working' });
    const harness = createPluginHarness(repo, 53991);
    try {
      const response = await harness.call('POST', '/draft', {
        draft: { round: 1, generalNote: 'hi', additions: [] },
      });
      expect(response.status).toBe(200);
      expect(response.json.ok).toBe(true);
      expect(core.readRounds(repo).some((entry) => entry.round === 0)).toBe(false);
    } finally {
      harness.cleanup();
    }
  });
});

describe('listener presence', () => {
  const listenerPathOf = (repo: string) => join(repo, '.dev-review', 'listener.json');

  it('readListener returns null when no heartbeat file exists', () => {
    const repo = makeRepo('main');
    expect(core.readListener(repo)).toBeNull();
  });

  it('writeListenerHeartbeat writes a fresh heartbeat with defaults and preserves startedAt', () => {
    const repo = makeRepo('main');
    const first = core.writeListenerHeartbeat(repo, { agent: 'agent-x', session: 'sess-1' });
    expect(first.pid).toBe(process.pid);
    expect(first.agent).toBe('agent-x');
    expect(first.session).toBe('sess-1');
    expect(typeof first.startedAt).toBe('string');
    expect(first.lastSeenAt).toBe(first.startedAt);
    expect(existsSync(listenerPathOf(repo))).toBe(true);

    const read = core.readListener(repo);
    expect(read).not.toBeNull();
    expect(read?.pid).toBe(process.pid);
    expect(read?.agent).toBe('agent-x');
    expect(read?.session).toBe('sess-1');
    expect(read?.startedAt).toBe(first.startedAt);

    const second = core.writeListenerHeartbeat(repo, { agent: 'agent-x', session: 'sess-1' });
    expect(second.startedAt).toBe(first.startedAt);

    const defaulted = makeRepo('main');
    const bare = core.writeListenerHeartbeat(defaulted);
    expect(bare.agent).toBe('ai-agent');
    expect(bare.session).toBeNull();
    expect(bare.pid).toBe(process.pid);
  });

  it('readListener treats heartbeats older than LISTENER_STALE_MS as stale', () => {
    const repo = makeRepo('main');
    const written = core.writeListenerHeartbeat(repo, { agent: 'agent-x' });
    const lastSeenMs = Date.parse(written.lastSeenAt);
    expect(Number.isFinite(lastSeenMs)).toBe(true);
    expect(core.LISTENER_STALE_MS).toBe(8000);
    // Exactly at the boundary the heartbeat is still fresh; beyond it, stale.
    expect(core.readListener(repo, lastSeenMs + core.LISTENER_STALE_MS)).not.toBeNull();
    expect(core.readListener(repo, lastSeenMs + core.LISTENER_STALE_MS + 1)).toBeNull();

    // A manually written stale or invalid file also reads as null.
    const staleAt = new Date(Date.now() - core.LISTENER_STALE_MS - 1000).toISOString();
    writeFileIn(
      repo,
      '.dev-review/listener.json',
      JSON.stringify({
        pid: 4242,
        agent: 'old-agent',
        session: null,
        startedAt: staleAt,
        lastSeenAt: staleAt,
      }),
    );
    expect(core.readListener(repo)).toBeNull();
    writeFileIn(repo, '.dev-review/listener.json', 'not json');
    expect(core.readListener(repo)).toBeNull();
  });

  it('clearListener removes only its own (or a stale/unreadable) heartbeat', () => {
    const repo = makeRepo('main');
    core.writeListenerHeartbeat(repo, { pid: 1111, agent: 'agent-x' });
    // A fresh heartbeat owned by another pid is kept.
    core.clearListener(repo, 2222);
    expect(existsSync(listenerPathOf(repo))).toBe(true);
    // The owning pid clears it.
    core.clearListener(repo, 1111);
    expect(existsSync(listenerPathOf(repo))).toBe(false);
    // Clearing a missing file is a no-op.
    core.clearListener(repo, 1111);
    expect(existsSync(listenerPathOf(repo))).toBe(false);

    // A stale file is cleared even by a different pid.
    const staleAt = new Date(Date.now() - core.LISTENER_STALE_MS - 1000).toISOString();
    writeFileIn(
      repo,
      '.dev-review/listener.json',
      JSON.stringify({
        pid: 3333,
        agent: 'old-agent',
        session: null,
        startedAt: staleAt,
        lastSeenAt: staleAt,
      }),
    );
    core.clearListener(repo, 4444);
    expect(existsSync(listenerPathOf(repo))).toBe(false);

    // An unreadable file is cleared too.
    writeFileIn(repo, '.dev-review/listener.json', 'garbage');
    core.clearListener(repo, 5555);
    expect(existsSync(listenerPathOf(repo))).toBe(false);
  });

  it('writeListenerHeartbeat resets startedAt when a new pid takes over', () => {
    const repo = makeRepo('main');
    const seededStartedAt = '2000-01-01T00:00:00.000Z';
    const seededLastSeenAt = new Date(Date.now() - 1000).toISOString();
    writeFileIn(
      repo,
      '.dev-review/listener.json',
      JSON.stringify({
        pid: 1111,
        agent: 'old-agent',
        session: null,
        startedAt: seededStartedAt,
        lastSeenAt: seededLastSeenAt,
      }),
    );

    // The same pid refreshing keeps the original startedAt.
    const refreshed = core.writeListenerHeartbeat(repo, { pid: 1111, agent: 'old-agent' });
    expect(refreshed.startedAt).toBe(seededStartedAt);

    // A new pid taking over gets a fresh startedAt instead of inheriting it.
    const beforeTakeover = Date.now();
    const takenOver = core.writeListenerHeartbeat(repo, { pid: 2222, agent: 'new-agent' });
    expect(takenOver.pid).toBe(2222);
    expect(takenOver.startedAt).not.toBe(seededStartedAt);
    expect(Date.parse(takenOver.startedAt)).toBeGreaterThanOrEqual(beforeTakeover);
    expect(takenOver.startedAt).toBe(takenOver.lastSeenAt);
    expect(core.readListener(repo)?.startedAt).toBe(takenOver.startedAt);
  });

  it('isListenerOwnedByOther is null for the own pid and stale files, and returns a newer listener', () => {
    const repo = makeRepo('main');
    // No heartbeat file at all.
    expect(core.isListenerOwnedByOther(repo, 1000)).toBeNull();

    // Own pid: not owned by another listener.
    core.writeListenerHeartbeat(repo, { pid: 1000, agent: 'agent-a' });
    expect(core.isListenerOwnedByOther(repo, 1000)).toBeNull();

    // A different pid sees this fresh listener as the owner.
    const seenByOther = core.isListenerOwnedByOther(repo, 2000);
    expect(seenByOther?.pid).toBe(1000);
    expect(seenByOther?.agent).toBe('agent-a');

    // A newer session takes over: the old pid now reports the other listener,
    // while the new owner reports null for itself.
    core.writeListenerHeartbeat(repo, { pid: 2000, agent: 'agent-b' });
    const takenOver = core.isListenerOwnedByOther(repo, 1000);
    expect(takenOver?.pid).toBe(2000);
    expect(takenOver?.agent).toBe('agent-b');
    expect(core.isListenerOwnedByOther(repo, 2000)).toBeNull();

    // Once the heartbeat is stale (or past the stale horizon), nobody owns it.
    const lastSeenMs = Date.parse(core.readListener(repo)?.lastSeenAt ?? '');
    expect(
      core.isListenerOwnedByOther(repo, 1000, lastSeenMs + core.LISTENER_STALE_MS),
    ).not.toBeNull();
    expect(
      core.isListenerOwnedByOther(repo, 1000, lastSeenMs + core.LISTENER_STALE_MS + 1),
    ).toBeNull();

    const staleAt = new Date(Date.now() - core.LISTENER_STALE_MS - 1000).toISOString();
    writeFileIn(
      repo,
      '.dev-review/listener.json',
      JSON.stringify({
        pid: 3000,
        agent: 'ghost-agent',
        session: null,
        startedAt: staleAt,
        lastSeenAt: staleAt,
      }),
    );
    expect(core.isListenerOwnedByOther(repo, 1000)).toBeNull();
    expect(core.isListenerOwnedByOther(repo, 3000)).toBeNull();
  });

  it('GET /__dev-review/state includes the live listener', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991);
    try {
      const before = await harness.call('GET', '/state');
      expect(before.status).toBe(200);
      expect(before.json.listener).toBeNull();

      core.writeListenerHeartbeat(repo, { pid: 6666, agent: 'live-agent', session: 'sess-9' });
      const after = await harness.call('GET', '/state');
      expect(after.status).toBe(200);
      const listener = after.json.listener as ListenerInfo;
      expect(listener.pid).toBe(6666);
      expect(listener.agent).toBe('live-agent');
      expect(listener.session).toBe('sess-9');
    } finally {
      harness.cleanup();
    }
  });

  it('CLI wait --next ignores the already-pending approval and waits for a new update', async () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/wait-next']);
    checkpointRound(repo, 'wait next ui', 'ui v1\n');
    core.approveRound(repo, { note: 'first approval' });

    const child = spawn(
      'node',
      [
        CLI_PATH,
        'wait',
        '--next',
        '--timeout',
        '20',
        '--agent',
        'wait-agent',
        '--session',
        'sess-w',
      ],
      {
        cwd: repo,
        env: { ...process.env, DEV_REVIEW_ROOT: repo },
      },
    );
    let stdout = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    const exited = new Promise<number | null>((resolve) => {
      child.on('exit', (code) => resolve(code));
    });
    try {
      // The live heartbeat appears while wait --next is blocked.
      const deadline = Date.now() + 10000;
      let listener: ListenerInfo | null = null;
      while (Date.now() < deadline) {
        listener = core.readListener(repo);
        if (listener !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(listener?.agent).toBe('wait-agent');
      expect(listener?.session).toBe('sess-w');
      expect(child.exitCode).toBeNull();

      // A NEW approval update unblocks wait --next.
      await new Promise((resolve) => setTimeout(resolve, 50));
      core.approveRound(repo, { note: 'second approval' });
      const code = await Promise.race([
        exited,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 10000)),
      ]);
      expect(code).toBe(0);
      expect(stdout).toContain('approved');
      // The heartbeat is cleared when wait returns.
      expect(existsSync(listenerPathOf(repo))).toBe(false);
    } finally {
      if (child.exitCode === null && !child.killed) child.kill();
    }
  }, 30000);

  it('CLI wait without --next returns immediately for a pending approval and clears the listener', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/wait-immediate']);
    checkpointRound(repo, 'wait immediate ui', 'ui v1\n');
    core.approveRound(repo, { note: 'already approved' });
    const run = runCli(repo, ['wait', '--timeout', '5']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('approved');
    expect(existsSync(listenerPathOf(repo))).toBe(false);
  });
});

describe('ensureCommitVersion', () => {
  it('creates a v0 baseline on first call and reuses it for the same commit', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/auto-version']);
    const sha = headSha(repo);

    const first = core.ensureCommitVersion(repo);
    expect(first.created).toBe(true);
    expect(first.round).toBe(0);
    expect(first.record.round).toBe(0);
    expect(first.record.status).toBe('baseline');
    expect(first.record.commitSha).toBe(sha);
    expect(first.record.parentSha).toBeNull();
    expect(first.record.branch).toBe('feat/auto-version');
    expect(first.record.summary).toBe('initial');
    expect(first.record.diffStat).toBe('');
    expect(first.record.filesChanged).toEqual([]);
    expect(first.record.screenshots).toEqual([]);
    expect(core.readRounds(repo)).toHaveLength(1);
    expect(first.rounds).toEqual(core.readRounds(repo));

    const second = core.ensureCommitVersion(repo);
    expect(second.created).toBe(false);
    expect(second.round).toBe(0);
    expect(second.record.commitSha).toBe(sha);
    expect(core.readRounds(repo)).toHaveLength(1);
  });

  it('auto-creates v1 with diffStat, filesChanged, and the commit subject when a new commit lands', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/auto-version-2']);
    const baseline = core.ensureCommitVersion(repo);
    expect(baseline.created).toBe(true);

    writeFileIn(repo, 'feature.txt', 'feature\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', 'add feature panel']);

    const created = core.ensureCommitVersion(repo);
    expect(created.created).toBe(true);
    expect(created.round).toBe(1);
    expect(created.record.round).toBe(1);
    expect(created.record.status).toBe('ready');
    expect(created.record.summary).toBe('add feature panel');
    expect(created.record.commitSha).toBe(headSha(repo));
    expect(created.record.parentSha).toBe(baseline.record.commitSha);
    expect(created.record.filesChanged).toContain('feature.txt');
    expect(created.record.diffStat).toContain('feature.txt');
    expect(core.readRounds(repo)).toHaveLength(2);

    const repeat = core.ensureCommitVersion(repo);
    expect(repeat.created).toBe(false);
    expect(repeat.round).toBe(1);
    expect(core.readRounds(repo)).toHaveLength(2);
  });

  it('honours an explicit summary for a new commit version', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/auto-version-summary']);
    core.ensureCommitVersion(repo, { summary: 'My baseline' });
    expect(core.readRounds(repo)[0]?.summary).toBe('My baseline');

    writeFileIn(repo, 'feature.txt', 'feature\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', 'add feature panel']);
    const created = core.ensureCommitVersion(repo, { summary: 'Custom version' });
    expect(created.created).toBe(true);
    expect(created.record.summary).toBe('Custom version');
  });

  it('allocates a unique baseline round on a second branch instead of a duplicate round 0', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/branch-a']);
    const shaA = headSha(repo);

    const baselineA = core.ensureCommitVersion(repo);
    expect(baselineA.created).toBe(true);
    expect(baselineA.round).toBe(0);
    expect(baselineA.record.status).toBe('baseline');
    expect(baselineA.record.branch).toBe('feat/branch-a');
    expect(baselineA.record.commitSha).toBe(shaA);

    const snapshotA = core.recordRoundSnapshot(repo, {
      round: baselineA.round,
      route: '/map',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    expect(snapshotA.round).toBe(0);
    expect(snapshotA.screenshot.beforePath).toBe(
      '.dev-review/rounds/round-0/snapshot-map-light.png',
    );

    git(repo, ['checkout', '-q', '-b', 'feat/branch-b']);
    writeFileIn(repo, 'branch-b.txt', 'branch b\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', 'branch b work']);
    const shaB = headSha(repo);

    const baselineB = core.ensureCommitVersion(repo);
    expect(baselineB.created).toBe(true);
    expect(baselineB.round).toBeGreaterThan(0);
    expect(baselineB.record.round).toBe(baselineB.round);
    expect(baselineB.record.status).toBe('baseline');
    expect(baselineB.record.branch).toBe('feat/branch-b');
    expect(baselineB.record.commitSha).toBe(shaB);

    const afterEnsure = core.readRounds(repo);
    expect(afterEnsure).toHaveLength(2);
    expect(afterEnsure.map((entry) => entry.round)).toEqual([0, baselineB.round]);
    const recordAAfterEnsure = afterEnsure.find((entry) => entry.round === 0);
    expect(recordAAfterEnsure?.branch).toBe('feat/branch-a');
    expect(recordAAfterEnsure?.commitSha).toBe(shaA);
    expect(recordAAfterEnsure?.status).toBe('baseline');

    const snapshotB = core.recordRoundSnapshot(repo, {
      round: baselineB.round,
      route: '/map',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    expect(snapshotB.round).toBe(baselineB.round);
    expect(snapshotB.screenshot.beforePath).toBe(
      `.dev-review/rounds/round-${baselineB.round}/snapshot-map-light.png`,
    );

    const afterSnapshot = core.readRounds(repo);
    expect(afterSnapshot).toHaveLength(2);
    expect(afterSnapshot.map((entry) => entry.round)).toEqual([0, baselineB.round]);

    const recordA = afterSnapshot.find((entry) => entry.round === 0);
    expect(recordA?.branch).toBe('feat/branch-a');
    expect(recordA?.commitSha).toBe(shaA);
    expect(recordA?.status).toBe('baseline');
    expect(recordA?.screenshots).toHaveLength(1);
    expect(recordA?.screenshots[0]?.route).toBe('/map');
    expect(recordA?.screenshots[0]?.beforePath).toBe(
      '.dev-review/rounds/round-0/snapshot-map-light.png',
    );

    const recordB = afterSnapshot.find((entry) => entry.round === baselineB.round);
    expect(recordB?.branch).toBe('feat/branch-b');
    expect(recordB?.commitSha).toBe(shaB);
    expect(recordB?.status).toBe('baseline');
    expect(recordB?.screenshots).toHaveLength(1);
    expect(recordB?.screenshots[0]?.route).toBe('/map');
    expect(recordB?.screenshots[0]?.beforePath).toBe(
      `.dev-review/rounds/round-${baselineB.round}/snapshot-map-light.png`,
    );
    expect(
      existsSync(join(repo, '.dev-review', 'rounds', 'round-0', 'snapshot-map-light.png')),
    ).toBe(true);
    expect(
      existsSync(
        join(repo, '.dev-review', 'rounds', `round-${baselineB.round}`, 'snapshot-map-light.png'),
      ),
    ).toBe(true);

    const repeat = core.ensureCommitVersion(repo);
    expect(repeat.created).toBe(false);
    expect(repeat.round).toBe(baselineB.round);
    expect(core.readRounds(repo)).toHaveLength(2);
  });

  it('readRounds deduplicates legacy duplicate round numbers preferring the last entry', () => {
    const repo = makeRepo('main');
    writeFileIn(
      repo,
      '.dev-review/rounds.json',
      `${JSON.stringify(
        [
          {
            round: 0,
            branch: 'feat/branch-a',
            commitSha: 'aaa',
            status: 'baseline',
            summary: 'old a',
          },
          {
            round: 1,
            branch: 'feat/branch-a',
            commitSha: 'bbb',
            status: 'ready',
            summary: 'round one',
          },
          {
            round: 0,
            branch: 'feat/branch-b',
            commitSha: 'ccc',
            status: 'baseline',
            summary: 'new b',
          },
        ],
        null,
        2,
      )}\n`,
    );

    const rounds = core.readRounds(repo);
    expect(rounds.map((entry) => entry.round)).toEqual([0, 1]);
    expect(rounds[0]?.branch).toBe('feat/branch-b');
    expect(rounds[0]?.commitSha).toBe('ccc');
    expect(rounds[0]?.summary).toBe('new b');
    expect(rounds[0]?.status).toBe('baseline');
  });
});

describe('recordRoundSnapshot per-page metadata', () => {
  it('saves per-route snapshots on the same round without overwriting other routes and records commitSha and capturedAt', () => {
    const repo = makeRepo('main');
    const sha = headSha(repo);

    const first = core.recordRoundSnapshot(repo, {
      round: 1,
      route: '/map',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    expect(first.screenshot.commitSha).toBe(sha);
    expect(typeof first.screenshot.capturedAt).toBe('string');
    expect(Number.isFinite(Date.parse(first.screenshot.capturedAt as string))).toBe(true);
    expect(first.screenshot.beforePath).toBe('.dev-review/rounds/round-1/snapshot-map-light.png');

    const second = core.recordRoundSnapshot(repo, {
      round: 1,
      route: '/home',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    expect(second.screenshot.route).toBe('/home');
    expect(second.screenshot.commitSha).toBe(sha);

    const record = core.readRounds(repo).find((entry) => entry.round === 1);
    expect(record?.screenshots).toHaveLength(2);
    expect(record?.screenshots.map((shot) => shot.route).sort()).toEqual(['/home', '/map']);
    const mapShot = record?.screenshots.find((shot) => shot.route === '/map');
    expect(mapShot?.commitSha).toBe(sha);
    expect(typeof mapShot?.capturedAt).toBe('string');
    expect(mapShot?.beforePath).toBe('.dev-review/rounds/round-1/snapshot-map-light.png');
    expect(
      existsSync(join(repo, '.dev-review', 'rounds', 'round-1', 'snapshot-home-light.png')),
    ).toBe(true);
    expect(
      existsSync(join(repo, '.dev-review', 'rounds', 'round-1', 'snapshot-map-light.png')),
    ).toBe(true);

    // Re-saving the same route+theme replaces only that entry.
    core.recordRoundSnapshot(repo, {
      round: 1,
      route: '/map',
      theme: 'light',
      dataUrl: PNG_DATA_URL,
    });
    const afterResave = core.readRounds(repo).find((entry) => entry.round === 1);
    expect(afterResave?.screenshots).toHaveLength(2);
    expect(afterResave?.screenshots.map((shot) => shot.route).sort()).toEqual(['/home', '/map']);
  });
});

describe('plugin auto-snapshotting', () => {
  it('GET /__dev-review/state returns capturing:null when idle', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991, { autoCapture: true });
    try {
      const response = await harness.call('GET', '/state');
      expect(response.status).toBe(200);
      expect(response.json.capturing).toBeNull();
      expect(response.json.state).toBeDefined();
      expect(response.json.rounds).toBeDefined();
    } finally {
      harness.cleanup();
    }
  });

  it('POST /__dev-review/viewport creates the baseline version for the current git commit', async () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/viewport-baseline']);
    const sha = headSha(repo);
    const harness = createPluginHarness(repo, 53991, { autoCapture: true });
    try {
      const response = await harness.call('POST', '/viewport', {
        route: '/map',
        theme: 'light',
      });
      expect(response.status).toBe(200);
      expect(response.json.ok).toBe(true);
      const viewport = response.json.viewport as Viewport;
      expect(viewport.route).toBe('/map');
      expect(viewport.theme).toBe('light');

      const rounds = core.readRounds(repo);
      expect(rounds).toHaveLength(1);
      expect(rounds[0]?.round).toBe(0);
      expect(rounds[0]?.status).toBe('baseline');
      expect(rounds[0]?.commitSha).toBe(sha);
      expect(rounds[0]?.branch).toBe('feat/viewport-baseline');
    } finally {
      harness.cleanup();
    }
  }, 30000);
});

describe('preview build helpers', () => {
  it('readyRound succeeds cleanly when .dev-review is gitignored', () => {
    const repo = makeRepo('main');
    git(repo, ['checkout', '-b', 'feat/gitignore-ready']);
    writeFileIn(repo, '.gitignore', '.dev-review/\n');
    git(repo, ['add', '.gitignore']);
    git(repo, ['commit', '-q', '-m', 'ignore dev-review']);

    writeFileIn(repo, 'base.txt', 'gitignored round\n');
    core.startRound(repo, { summary: 'gitignored round' });
    const ready = core.readyRound(repo, { summary: 'gitignored round' });

    expect(ready.state.status).toBe('ready');
    expect(ready.round.round).toBe(1);
    expect(git(repo, ['log', '-1', '--format=%s'])).toContain('chore(review): round 1');
    expect(trackedFiles(repo).some((file) => file.startsWith('.dev-review/'))).toBe(false);
  });

  it('hasPreviewBuild and prunePreviewBuilds preserve round-0 plus the newest builds', () => {
    const repo = makeRepo('main');
    for (const roundNum of [0, 1, 2, 3, 4, 5]) {
      writeFileIn(
        repo,
        `.dev-review/rounds/round-${roundNum}/dist/index.html`,
        `<html>v${roundNum}</html>`,
      );
    }
    // An incomplete bundle (no index.html) never counts as a preview build.
    writeFileIn(repo, '.dev-review/rounds/round-6/dist/app.js', 'incomplete\n');

    expect(core.getPreviewDistDir(repo, 3)).toBe(
      join(repo, '.dev-review', 'rounds', 'round-3', 'dist'),
    );
    expect(core.hasPreviewBuild(repo, 3)).toBe(true);
    expect(core.hasPreviewBuild(repo, 6)).toBe(false);
    expect(core.hasPreviewBuild(repo, 99)).toBe(false);

    // maxKeep 3 keeps round-0 plus the newest two builds (4, 5).
    const pruned = core.prunePreviewBuilds(repo, 3);
    expect(pruned).toEqual([1, 2, 3, 6]);
    expect(core.hasPreviewBuild(repo, 0)).toBe(true);
    expect(core.hasPreviewBuild(repo, 4)).toBe(true);
    expect(core.hasPreviewBuild(repo, 5)).toBe(true);
    expect(core.hasPreviewBuild(repo, 1)).toBe(false);
    expect(existsSync(join(repo, '.dev-review', 'rounds', 'round-2', 'dist'))).toBe(false);
    expect(existsSync(join(repo, '.dev-review', 'rounds', 'round-6', 'dist'))).toBe(false);

    // A second pass within the limit prunes nothing.
    expect(core.prunePreviewBuilds(repo, 3)).toEqual([]);
  });

  it('injectPreviewBootstrap injects the strip-prefix, devPhone and message-listener script into <head>', () => {
    const html =
      '<!doctype html><html><head><title>app</title></head><body><div id="root"></div></body></html>';
    const out = core.injectPreviewBootstrap(html, 3);

    expect(out.indexOf('<head>')).toBeLessThan(out.indexOf('devPhone'));
    expect(out.indexOf('<script>')).toBeLessThan(out.indexOf('<title>'));
    expect(out).toContain('/__dev-review/preview/v3');
    expect(out).toContain(
      "window.history.replaceState(null, '', nextPath + window.location.search + window.location.hash)",
    );
    expect(out).toContain("document.documentElement.dataset.devPhone = '1'");
    expect(out).toContain("document.documentElement.classList.toggle('dark', isDark)");
    expect(out).toContain("localStorage.getItem('bm.theme')");
    expect(out).toContain('navigator.serviceWorker.register = () => Promise.resolve({})');
    expect(out).toContain("window.addEventListener('message', (e) => {");
    expect(out).toContain('e.origin !== window.location.origin');
    expect(out).toContain('bm:set-theme');
    expect(out).toContain('bm:navigate');
    expect(out).toContain('PopStateEvent');
    expect(out).not.toContain('as any');

    // A `<head>` with attributes is matched too, and documents without one
    // get the script prepended.
    const withAttrs = core.injectPreviewBootstrap('<html><head lang="en"><title>t</title>', 1);
    expect(withAttrs.indexOf('<head lang="en">')).toBeLessThan(withAttrs.indexOf('<script>'));
    expect(withAttrs.indexOf('<script>')).toBeLessThan(withAttrs.indexOf('<title>'));
    expect(core.injectPreviewBootstrap('<div>hi</div>', 0).startsWith('<script>')).toBe(true);
  });
});

describe('interactive preview serving', () => {
  it('GET /preview/v0/rank serves the bootstrapped SPA fallback', async () => {
    const repo = makeRepo('main');
    core.ensureCommitVersion(repo);
    seedPreviewBuild(repo, 0);
    const harness = createPluginHarness(repo, 53991);
    try {
      const res = await harness.call('GET', '/preview/v0/rank');
      expect(res.status).toBe(200);
      expect(res.headers['Content-Type']).toContain('text/html');
      expect(res.headers['Cache-Control']).toBe('no-store');
      expect(res.text).toContain('<title>preview app</title>');
      expect(res.text).toContain('/__dev-review/preview/v0');
      expect(res.text).toContain('devPhone');
      expect(res.text).toContain('bm:navigate');
    } finally {
      harness.cleanup();
    }
  });

  it('GET /preview/v0/assets/app.js serves the asset with JS content type, and traversal is rejected', async () => {
    const repo = makeRepo('main');
    core.ensureCommitVersion(repo);
    seedPreviewBuild(repo, 0);
    const harness = createPluginHarness(repo, 53991);
    try {
      const asset = await harness.call('GET', '/preview/v0/assets/app.js');
      expect(asset.status).toBe(200);
      expect(asset.headers['Content-Type']).toBe('application/javascript; charset=utf-8');
      expect(asset.headers['Cache-Control']).toBe('public, max-age=31536000, immutable');
      expect(asset.text).toContain('preview-app');

      const encodedTraversal = await harness.call('GET', '/preview/v0/%2e%2e/rounds.json');
      expect(encodedTraversal.status).toBe(404);

      const literalTraversal = await harness.call('GET', '/preview/v0/assets/../../rounds.json');
      expect(literalTraversal.status).toBe(404);

      const missing = await harness.call('GET', '/preview/v9/rank');
      expect(missing.status).toBe(404);
      expect(missing.json.error).toBe('Preview build not available.');
    } finally {
      harness.cleanup();
    }
  });

  it('POST /preview-build returns ready when dist/index.html exists', async () => {
    const repo = makeRepo('main');
    core.ensureCommitVersion(repo);
    seedPreviewBuild(repo, 0);
    const harness = createPluginHarness(repo, 53991);
    try {
      const res = await harness.call('POST', '/preview-build', { round: 0 });
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({ ok: true, ready: true, round: 0 });

      const unknown = await harness.call('POST', '/preview-build', { round: 99 });
      expect(unknown.status).toBe(404);
    } finally {
      harness.cleanup();
    }
  });

  it('GET /state enriches rounds with hasPreviewBuild and buildingPreview', async () => {
    const repo = makeRepo('main');
    core.ensureCommitVersion(repo);
    seedPreviewBuild(repo, 0);
    const harness = createPluginHarness(repo, 53991);
    try {
      const res = await harness.call('GET', '/state');
      expect(res.status).toBe(200);
      expect(res.json.buildingPreview).toBeNull();
      const rounds = res.json.rounds as Array<Record<string, unknown>>;
      expect(rounds).toHaveLength(1);
      expect(rounds[0]?.round).toBe(0);
      expect(rounds[0]?.hasPreviewBuild).toBe(true);
    } finally {
      harness.cleanup();
    }
  });
});

describe('design concepts core', () => {
  it('readConcepts defaults to idle when missing or corrupt', () => {
    const repo = makeRepo('main');
    const missing = core.readConcepts(repo);
    expect(missing.id).toBeNull();
    expect(missing.status).toBe('idle');
    expect(missing.target).toBe('redesign');
    expect(missing.iteration).toBe(0);
    expect(missing.route).toBe('/');
    expect(missing.theme).toBe('light');
    expect(missing.engine).toBe('both');
    expect(missing.prompt).toBe('');
    expect(missing.feedback).toBe('');
    expect(missing.preferredOption).toBeNull();
    expect(missing.selectedOption).toBeNull();
    expect(missing.selectionNote).toBe('');
    expect(missing.options).toEqual([]);
    expect(missing.history).toEqual([]);
    expect(missing.agent).toBeNull();
    expect(Number.isFinite(Date.parse(missing.updatedAt))).toBe(true);

    writeFileIn(repo, '.dev-review/concepts.json', 'not json');
    const corrupt = core.readConcepts(repo);
    expect(corrupt.status).toBe('idle');
    expect(corrupt.iteration).toBe(0);
    expect(corrupt.options).toEqual([]);
  });

  it('readDesignConceptsSystemPrompt loads the shipped prompt via fallback in a temp repo', () => {
    const repo = makeRepo('main');
    expect(core.DESIGN_CONCEPTS_SYSTEM_PROMPT_REL_PATH).toBe(
      'scripts/dev-review-concepts-system-prompt.md',
    );
    const prompt = core.readDesignConceptsSystemPrompt(repo);
    expect(prompt).toContain('Zero AI-Slop Policy');
    expect(prompt).toContain('402×874');
    expect(prompt).toContain('Grayscale Silhouette Test');
    expect(prompt.length).toBeGreaterThan(0);
    expect(prompt).toBe(prompt.trim());
  });

  it('readDesignConceptsSystemPrompt prefers a repo-local prompt file', () => {
    const repo = makeRepo('main');
    writeFileIn(
      repo,
      'scripts/dev-review-concepts-system-prompt.md',
      '\n  custom repo prompt \n\n',
    );
    expect(core.readDesignConceptsSystemPrompt(repo)).toBe('custom repo prompt');
  });

  it('requestDesignConcepts and submitConceptFeedback embed the design system prompt in request.md', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'prompt ideas', route: '/', theme: 'light' });

    let requestMd = readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8');
    expect(requestMd).toContain('- System prompt: `scripts/dev-review-concepts-system-prompt.md`');
    expect(requestMd).toContain('## Design System Prompt');
    expect(requestMd).toContain('Zero AI-Slop Policy');
    expect(requestMd).toContain('402×874');
    expect(requestMd).toContain('Grayscale Silhouette Test');
    expect(requestMd).toContain('prompt ideas');

    core.submitDesignConcepts(repo, {
      options: [{ filePath: a }, { filePath: b }, { filePath: c }],
    });
    core.submitConceptFeedback(repo, { feedback: 'warmer please', preferredOption: 2 });

    requestMd = readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8');
    expect(requestMd).toContain('- System prompt: `scripts/dev-review-concepts-system-prompt.md`');
    expect(requestMd).toContain('## Design System Prompt');
    expect(requestMd).toContain('Zero AI-Slop Policy');
    expect(requestMd).toContain('402×874');
    expect(requestMd).toContain('Grayscale Silhouette Test');
    expect(requestMd).toContain('warmer please');
  });

  it('requestDesignConcepts validates the prompt and writes concepts.json plus request.md', () => {
    const repo = makeRepo('main');
    expect(() => core.requestDesignConcepts(repo, { prompt: '' })).toThrow(/prompt/i);
    expect(() => core.requestDesignConcepts(repo, { prompt: '   ' })).toThrow(/prompt/i);

    const { concepts } = core.requestDesignConcepts(repo, {
      prompt: '  a calmer map header  ',
      route: '/map',
      theme: 'dark',
    });
    expect(concepts.status).toBe('requested');
    expect(concepts.target).toBe('redesign');
    expect(concepts.iteration).toBe(1);
    expect(concepts.route).toBe('/map');
    expect(concepts.theme).toBe('dark');
    expect(concepts.prompt).toBe('a calmer map header');
    expect(concepts.feedback).toBe('');
    expect(concepts.preferredOption).toBeNull();
    expect(concepts.selectedOption).toBeNull();
    expect(concepts.selectionNote).toBe('');
    expect(concepts.options).toEqual([]);
    expect(concepts.history).toEqual([]);
    expect(typeof concepts.id).toBe('string');
    expect((concepts.id as string).length).toBeGreaterThan(0);

    expect(existsSync(join(repo, '.dev-review', 'concepts.json'))).toBe(true);
    expect(core.readConcepts(repo)).toEqual(concepts);
    const requestMd = readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8');
    expect(requestMd).toContain('a calmer map header');
    expect(requestMd).toContain('/map');
    expect(requestMd).toContain('dark');
    expect(requestMd).toContain('Target: Redesign current page (/map)');
    expect(requestMd).toContain('Iteration: 1');
  });

  it('requestDesignConcepts defaults route and theme and resets a previous session', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'first idea' });
    core.submitDesignConcepts(repo, {
      options: [{ filePath: a }, { filePath: b }, { filePath: c }],
    });
    core.selectDesignConcept(repo, { option: 1, note: 'chosen' });

    const fresh = core.requestDesignConcepts(repo, { prompt: 'second idea' }).concepts;
    expect(fresh.status).toBe('requested');
    expect(fresh.target).toBe('redesign');
    expect(fresh.iteration).toBe(1);
    expect(fresh.route).toBe('/');
    expect(fresh.theme).toBe('light');
    expect(fresh.prompt).toBe('second idea');
    expect(fresh.options).toEqual([]);
    expect(fresh.history).toEqual([]);
    expect(fresh.selectedOption).toBeNull();
    expect(fresh.selectionNote).toBe('');
    expect(fresh.feedback).toBe('');
  });

  it('requestDesignConcepts stores target new_page, falls back to redesign, and preserves target', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);

    const newPage = core.requestDesignConcepts(repo, {
      prompt: 'brand new onboarding flow',
      route: '/rank',
      theme: 'light',
      target: 'new_page',
    }).concepts;
    expect(newPage.target).toBe('new_page');
    expect(core.readConcepts(repo).target).toBe('new_page');
    const newPageMd = readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8');
    expect(newPageMd).toContain('Target: Design a new page');

    // The target survives publish + regeneration feedback.
    core.submitDesignConcepts(repo, {
      options: [{ filePath: a }, { filePath: b }, { filePath: c }],
    });
    expect(core.readConcepts(repo).target).toBe('new_page');
    const regenerating = core.submitConceptFeedback(repo, { feedback: 'warmer' }).concepts;
    expect(regenerating.target).toBe('new_page');
    const regenMd = readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8');
    expect(regenMd).toContain('Target: Design a new page');

    // Explicit redesign and invalid/missing targets normalize to redesign.
    const redesign = core.requestDesignConcepts(repo, {
      prompt: 'redo the rank page',
      route: '/rank',
      target: 'redesign',
    }).concepts;
    expect(redesign.target).toBe('redesign');
    expect(readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8')).toContain(
      'Target: Redesign current page (/rank)',
    );

    const invalid = core.requestDesignConcepts(repo, {
      prompt: 'bogus target idea',
      route: '/rank',
      target: 'bogus',
    }).concepts;
    expect(invalid.target).toBe('redesign');
    expect(core.readConcepts(repo).target).toBe('redesign');
  });

  it('engine defaults to both, accepts neon-high and nano-banana, and writes Engine into request.md', () => {
    const repo = makeRepo('main');
    expect(core.readConcepts(repo).engine).toBe('both');

    const fallback = core.requestDesignConcepts(repo, { prompt: 'default engine idea' }).concepts;
    expect(fallback.engine).toBe('both');
    expect(core.readConcepts(repo).engine).toBe('both');
    expect(readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8')).toContain(
      'Engine: Both (Gemini 4 Neon High + Nano Banana)',
    );

    const neon = core.requestDesignConcepts(repo, {
      prompt: 'neon idea',
      engine: 'neon-high',
    }).concepts;
    expect(neon.engine).toBe('neon-high');
    expect(core.readConcepts(repo).engine).toBe('neon-high');
    expect(readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8')).toContain(
      'Engine: Gemini 4 Neon (High)',
    );

    const nano = core.requestDesignConcepts(repo, {
      prompt: 'nano idea',
      engine: 'nano-banana',
    }).concepts;
    expect(nano.engine).toBe('nano-banana');
    expect(readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8')).toContain(
      'Engine: Nano Banana',
    );

    const bogus = core.requestDesignConcepts(repo, {
      prompt: 'bogus engine idea',
      engine: 'bogus',
    }).concepts;
    expect(bogus.engine).toBe('both');

    // Regeneration keeps the engine unless one is provided.
    const kept = core.submitConceptFeedback(repo, { feedback: 'keep the engine' }).concepts;
    expect(kept.engine).toBe('both');
    const switched = core.submitConceptFeedback(repo, {
      feedback: 'switch to nano',
      engine: 'nano-banana',
    }).concepts;
    expect(switched.engine).toBe('nano-banana');
    expect(core.readConcepts(repo).engine).toBe('nano-banana');
    expect(readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8')).toContain(
      'Engine: Nano Banana',
    );
  });

  it('submitDesignConcepts copies exactly 3 images into iter-1 and records history', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'three directions', route: '/', theme: 'light' });

    const { concepts } = core.submitDesignConcepts(repo, {
      options: [
        { filePath: a, title: 'Alpha', description: 'first direction' },
        { filePath: b, title: 'Beta', description: 'second direction' },
        { filePath: c },
      ],
      agent: 'agent-a',
    });
    expect(concepts.status).toBe('ready');
    expect(concepts.iteration).toBe(1);
    expect(concepts.agent).toBe('agent-a');
    expect(concepts.options).toEqual([
      {
        index: 1,
        title: 'Alpha',
        description: 'first direction',
        imagePath: '.dev-review/concepts/iter-1/option-1.png',
      },
      {
        index: 2,
        title: 'Beta',
        description: 'second direction',
        imagePath: '.dev-review/concepts/iter-1/option-2.jpg',
      },
      {
        index: 3,
        title: 'Option 3',
        description: '',
        imagePath: '.dev-review/concepts/iter-1/option-3.webp',
      },
    ]);
    expect(
      readFileSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-1.png'), 'utf8'),
    ).toBe('concept-image-one');
    expect(
      readFileSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-2.jpg'), 'utf8'),
    ).toBe('concept-image-two');
    expect(
      readFileSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-3.webp'), 'utf8'),
    ).toBe('concept-image-three');
    expect(concepts.history).toHaveLength(1);
    expect(concepts.history[0]?.iteration).toBe(1);
    expect(concepts.history[0]?.prompt).toBe('three directions');
    expect(concepts.history[0]?.feedback).toBeNull();
    expect(concepts.history[0]?.preferredOption).toBeNull();
    expect(concepts.history[0]?.options).toEqual(concepts.options);
    expect(core.readConcepts(repo)).toEqual(concepts);
  });

  it('submitDesignConcepts validates count, existence and extension', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'validate me' });
    writeFileIn(repo, 'concept-src/d.gif', 'gif-bytes');

    expect(() =>
      core.submitDesignConcepts(repo, { options: [{ filePath: a }, { filePath: b }] }),
    ).toThrow(/exactly 3/);
    expect(() =>
      core.submitDesignConcepts(repo, {
        options: [{ filePath: a }, { filePath: b }, { filePath: c }, { filePath: a }],
      }),
    ).toThrow(/exactly 3/);
    expect(() =>
      core.submitDesignConcepts(repo, {
        options: [{ filePath: a }, { filePath: b }, { filePath: 'concept-src/missing.png' }],
      }),
    ).toThrow(/not found/);
    expect(() =>
      core.submitDesignConcepts(repo, {
        options: [{ filePath: a }, { filePath: b }, { filePath: 'concept-src/d.gif' }],
      }),
    ).toThrow(/extension|only \.png/i);
    expect(() =>
      core.submitDesignConcepts(repo, {
        options: [{ filePath: a }, { filePath: b }, { title: 'no file' }],
      }),
    ).toThrow(/filePath|dataUrl/);
    // Failed publishes leave the session untouched.
    expect(core.readConcepts(repo).status).toBe('requested');
    expect(core.readConcepts(repo).options).toEqual([]);
  });

  it('submitDesignConcepts accepts absolute paths, jpeg and data URLs', () => {
    const repo = makeRepo('main');
    writeFileIn(repo, 'src/one.png', 'abs-one');
    writeFileIn(repo, 'src/two.jpeg', 'jpeg-two');
    core.requestDesignConcepts(repo, { prompt: 'mixed sources' });

    const { concepts } = core.submitDesignConcepts(repo, {
      options: [
        { filePath: join(repo, 'src', 'one.png'), title: 'Abs' },
        { filePath: 'src/two.jpeg', title: 'Jpeg' },
        { dataUrl: PNG_DATA_URL, title: 'Data' },
      ],
    });
    expect(concepts.options.map((option) => option.imagePath)).toEqual([
      '.dev-review/concepts/iter-1/option-1.png',
      '.dev-review/concepts/iter-1/option-2.jpeg',
      '.dev-review/concepts/iter-1/option-3.png',
    ]);
    expect(
      readFileSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-3.png')).equals(
        Buffer.from(PNG_BASE64, 'base64'),
      ),
    ).toBe(true);
  });

  it('submitConceptFeedback bumps iteration, preserves options/history and rewrites request.md', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'original idea', route: '/rank', theme: 'dark' });
    const submitted = core.submitDesignConcepts(repo, {
      options: [
        { filePath: a, title: 'Alpha', description: 'first' },
        { filePath: b, title: 'Beta', description: 'second' },
        { filePath: c, title: 'Gamma', description: 'third' },
      ],
    }).concepts;

    expect(() => core.submitConceptFeedback(repo, { feedback: '  ' })).toThrow(/feedback/i);
    expect(() =>
      core.submitConceptFeedback(repo, { feedback: 'more coral', preferredOption: 4 }),
    ).toThrow(/preferredOption/);
    expect(() =>
      core.submitConceptFeedback(repo, { feedback: 'more coral', preferredOption: 0 }),
    ).toThrow(/preferredOption/);

    const { concepts } = core.submitConceptFeedback(repo, {
      feedback: '  make Beta calmer, keep the coral accent  ',
      preferredOption: 2,
    });
    expect(concepts.status).toBe('regenerating');
    expect(concepts.iteration).toBe(2);
    expect(concepts.feedback).toBe('make Beta calmer, keep the coral accent');
    expect(concepts.preferredOption).toBe(2);
    expect(concepts.selectedOption).toBeNull();
    expect(concepts.prompt).toBe('original idea');
    expect(concepts.options).toEqual(submitted.options);
    expect(concepts.history).toEqual(submitted.history);
    expect(concepts.history).toHaveLength(1);

    const requestMd = readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8');
    expect(requestMd).toContain('original idea');
    expect(requestMd).toContain('make Beta calmer');
    expect(requestMd).toContain('Preferred option: 2');
    expect(requestMd).toContain('.dev-review/concepts/iter-1/option-2.jpg');
  });

  it('regenerating then publishing writes iter-2 and appends a history entry with the feedback', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'loop idea' });
    core.submitDesignConcepts(repo, {
      options: [{ filePath: a }, { filePath: b }, { filePath: c }],
    });
    core.submitConceptFeedback(repo, { feedback: 'warmer please', preferredOption: 3 });

    const secondSources = writeConceptSources(repo, 'concept-src-2');
    const [d, e, f] = secondSources;
    const { concepts } = core.submitDesignConcepts(repo, {
      options: [
        { filePath: d, title: 'Delta' },
        { filePath: e, title: 'Echo' },
        { filePath: f, title: 'Foxtrot' },
      ],
    });
    expect(concepts.status).toBe('ready');
    expect(concepts.iteration).toBe(2);
    expect(concepts.options.map((option) => option.imagePath)).toEqual([
      '.dev-review/concepts/iter-2/option-1.png',
      '.dev-review/concepts/iter-2/option-2.jpg',
      '.dev-review/concepts/iter-2/option-3.webp',
    ]);
    expect(existsSync(join(repo, '.dev-review', 'concepts', 'iter-2', 'option-1.png'))).toBe(true);
    expect(concepts.history).toHaveLength(2);
    expect(concepts.history[1]?.iteration).toBe(2);
    expect(concepts.history[1]?.feedback).toBe('warmer please');
    expect(concepts.history[1]?.preferredOption).toBe(3);
    expect(concepts.history[1]?.options).toEqual(concepts.options);
    // The first iteration's files stay in place.
    expect(existsSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-1.png'))).toBe(true);
  });

  it('selectDesignConcept marks the choice, trims the note and writes selection.md', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'pick one direction' });
    core.submitDesignConcepts(repo, {
      options: [
        { filePath: a, title: 'Alpha', description: 'first direction' },
        { filePath: b, title: 'Beta', description: 'second direction' },
        { filePath: c, title: 'Gamma', description: 'third direction' },
      ],
    });

    expect(() => core.selectDesignConcept(repo, { option: 0 })).toThrow(/1, 2 or 3/);
    expect(() => core.selectDesignConcept(repo, { option: 4 })).toThrow(/1, 2 or 3/);

    const { concepts } = core.selectDesignConcept(repo, { option: 2, note: '  this one  ' });
    expect(concepts.status).toBe('selected');
    expect(concepts.selectedOption).toBe(2);
    expect(concepts.selectionNote).toBe('this one');

    const selectionMd = readFileSync(join(repo, '.dev-review', 'concepts', 'selection.md'), 'utf8');
    expect(selectionMd).toContain('Beta');
    expect(selectionMd).toContain('second direction');
    expect(selectionMd).toContain('.dev-review/concepts/iter-1/option-2.jpg');
    expect(selectionMd).toContain('pick one direction');
    expect(selectionMd).toContain('this one');
  });

  it('selectDesignConcept rejects an option that was never published', () => {
    const repo = makeRepo('main');
    core.requestDesignConcepts(repo, { prompt: 'nothing published' });
    expect(() => core.selectDesignConcept(repo, { option: 1 })).toThrow(/does not exist/);
  });

  it('cancelDesignConcepts and resetDesignConcepts persist their states', () => {
    const repo = makeRepo('main');
    core.requestDesignConcepts(repo, { prompt: 'cancel me' });
    const cancelled = core.cancelDesignConcepts(repo).concepts;
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.iteration).toBe(1);
    expect(core.readConcepts(repo).status).toBe('cancelled');

    const reset = core.resetDesignConcepts(repo).concepts;
    expect(reset.status).toBe('idle');
    expect(reset.id).toBeNull();
    expect(reset.iteration).toBe(0);
    expect(reset.prompt).toBe('');
    expect(reset.options).toEqual([]);
    expect(reset.partialOptions).toEqual([]);
    expect(reset.history).toEqual([]);
    expect(core.readConcepts(repo)).toEqual(reset);
  });

  it('submitDesignConceptSlot publishes slot 2 first, then 1, then completes on 3', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'progressive idea', route: '/', theme: 'light' });

    // 1. Slot 2 first: status stays requested, partialOptions holds only slot 2.
    const first = core.submitDesignConceptSlot(repo, {
      index: 2,
      image: b,
      title: 'Beta',
      description: 'second direction',
      agent: 'agent-slot',
    }).concepts;
    expect(first.status).toBe('requested');
    expect(first.agent).toBe('agent-slot');
    expect(first.options).toEqual([]);
    expect(first.partialOptions).toEqual([
      {
        index: 2,
        title: 'Beta',
        description: 'second direction',
        imagePath: '.dev-review/concepts/iter-1/option-2.jpg',
      },
    ]);
    expect(core.readConcepts(repo).partialOptions).toEqual(first.partialOptions);
    expect(
      readFileSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-2.jpg'), 'utf8'),
    ).toBe('concept-image-two');

    // 2. Slot 1 second: still requested, slots 1 & 2 sorted in partialOptions.
    const second = core.submitDesignConceptSlot(repo, {
      index: 1,
      image: a,
      title: 'Alpha',
      description: 'first direction',
    }).concepts;
    expect(second.status).toBe('requested');
    expect(second.agent).toBe('agent-slot');
    expect(second.options).toEqual([]);
    expect(second.partialOptions.map((option) => option.index)).toEqual([1, 2]);
    expect(second.partialOptions[0]).toEqual({
      index: 1,
      title: 'Alpha',
      description: 'first direction',
      imagePath: '.dev-review/concepts/iter-1/option-1.png',
    });
    expect(second.history).toEqual([]);

    // 3. Slot 3 completes the set: ready, options populated, partial cleared, history appended.
    const third = core.submitDesignConceptSlot(repo, {
      index: 3,
      image: c,
    }).concepts;
    expect(third.status).toBe('ready');
    expect(third.partialOptions).toEqual([]);
    expect(third.options.map((option) => option.index)).toEqual([1, 2, 3]);
    expect(third.options[2]).toEqual({
      index: 3,
      title: 'Option 3',
      description: '',
      imagePath: '.dev-review/concepts/iter-1/option-3.webp',
    });
    expect(third.history).toHaveLength(1);
    expect(third.history[0]?.iteration).toBe(1);
    expect(third.history[0]?.prompt).toBe('progressive idea');
    expect(third.history[0]?.feedback).toBeNull();
    expect(third.history[0]?.preferredOption).toBeNull();
    expect(third.history[0]?.options).toEqual(third.options);
    expect(
      readFileSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-3.webp'), 'utf8'),
    ).toBe('concept-image-three');
    expect(core.readConcepts(repo)).toEqual(third);
  });

  it('submitDesignConceptSlot validates index, existence and extension and accepts data URLs', () => {
    const repo = makeRepo('main');
    const [, b] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'validate slots' });
    writeFileIn(repo, 'concept-src/bad.gif', 'gif-bytes');

    expect(() => core.submitDesignConceptSlot(repo, { index: 0, image: b })).toThrow(/1, 2 or 3/);
    expect(() => core.submitDesignConceptSlot(repo, { index: 4, image: b })).toThrow(/1, 2 or 3/);
    expect(() =>
      core.submitDesignConceptSlot(repo, { index: 1, image: 'concept-src/missing.png' }),
    ).toThrow(/not found/);
    expect(() =>
      core.submitDesignConceptSlot(repo, { index: 1, image: 'concept-src/bad.gif' }),
    ).toThrow(/extension|only \.png/i);
    expect(() => core.submitDesignConceptSlot(repo, { index: 1 })).toThrow(/image|filePath/);
    expect(core.readConcepts(repo).status).toBe('requested');
    expect(core.readConcepts(repo).partialOptions).toEqual([]);

    const viaDataUrl = core.submitDesignConceptSlot(repo, {
      index: 1,
      image: PNG_DATA_URL,
      title: 'Data',
    }).concepts;
    expect(viaDataUrl.status).toBe('requested');
    expect(viaDataUrl.partialOptions).toEqual([
      {
        index: 1,
        title: 'Data',
        description: '',
        imagePath: '.dev-review/concepts/iter-1/option-1.png',
      },
    ]);
    expect(
      readFileSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-1.png')).equals(
        Buffer.from(PNG_BASE64, 'base64'),
      ),
    ).toBe(true);
  });

  it('submitDesignConceptSlot does not mix previous-iteration options when regenerating', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'loop in slots' });
    core.submitDesignConcepts(repo, {
      options: [
        { filePath: a, title: 'Alpha' },
        { filePath: b, title: 'Beta' },
        { filePath: c, title: 'Gamma' },
      ],
    });
    const previousOptions = core.readConcepts(repo).options;
    core.submitConceptFeedback(repo, { feedback: 'warmer please', preferredOption: 2 });

    const [d, e, f] = writeConceptSources(repo, 'concept-src-regen');
    const partial = core.submitDesignConceptSlot(repo, {
      index: 3,
      image: f,
      title: 'Foxtrot',
    }).concepts;
    expect(partial.status).toBe('regenerating');
    expect(partial.iteration).toBe(2);
    expect(partial.options).toEqual(previousOptions);
    expect(partial.partialOptions).toEqual([
      {
        index: 3,
        title: 'Foxtrot',
        description: '',
        imagePath: '.dev-review/concepts/iter-2/option-3.webp',
      },
    ]);

    core.submitDesignConceptSlot(repo, { index: 1, image: d, title: 'Delta' });
    const done = core.submitDesignConceptSlot(repo, { index: 2, image: e, title: 'Echo' }).concepts;
    expect(done.status).toBe('ready');
    expect(done.partialOptions).toEqual([]);
    expect(done.options.map((option) => option.imagePath)).toEqual([
      '.dev-review/concepts/iter-2/option-1.png',
      '.dev-review/concepts/iter-2/option-2.jpg',
      '.dev-review/concepts/iter-2/option-3.webp',
    ]);
    expect(done.history).toHaveLength(2);
    expect(done.history[1]?.iteration).toBe(2);
    expect(done.history[1]?.feedback).toBe('warmer please');
    expect(done.history[1]?.preferredOption).toBe(2);
    expect(done.history[1]?.options).toEqual(done.options);
  });

  it('requestDesignConcepts and submitConceptFeedback reset partialOptions to []', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'reset partial idea' });
    expect(core.readConcepts(repo).partialOptions).toEqual([]);

    core.submitDesignConceptSlot(repo, { index: 2, image: b, title: 'Beta' });
    expect(core.readConcepts(repo).partialOptions).toHaveLength(1);

    // A fresh request resets the partial set.
    const fresh = core.requestDesignConcepts(repo, { prompt: 'brand new idea' }).concepts;
    expect(fresh.partialOptions).toEqual([]);
    expect(core.readConcepts(repo).partialOptions).toEqual([]);

    core.submitDesignConceptSlot(repo, { index: 1, image: a });
    expect(core.readConcepts(repo).partialOptions).toHaveLength(1);

    // Feedback bumps the iteration and also resets the partial set.
    core.submitDesignConcepts(repo, {
      options: [{ filePath: a }, { filePath: b }, { filePath: c }],
    });
    expect(core.readConcepts(repo).partialOptions).toEqual([]);
    core.submitDesignConceptSlot(repo, { index: 2, image: b });
    // Slot-only publish after ready starts a new partial set; feedback clears it.
    const regenerating = core.submitConceptFeedback(repo, { feedback: 'try again' }).concepts;
    expect(regenerating.partialOptions).toEqual([]);
    expect(core.readConcepts(repo).partialOptions).toEqual([]);

    // Cancel also clears any partial slots.
    const [d] = writeConceptSources(repo, 'concept-src-cancel');
    core.submitDesignConceptSlot(repo, { index: 1, image: d });
    expect(core.readConcepts(repo).partialOptions).toHaveLength(1);
    const cancelled = core.cancelDesignConcepts(repo).concepts;
    expect(cancelled.partialOptions).toEqual([]);
  });
});

describe('resolveSafeAssetPath for design concepts', () => {
  it('allows concept images and markdown under .dev-review/concepts/', () => {
    const repo = makeRepo('main');
    writeFileIn(repo, '.dev-review/concepts/iter-1/option-1.png', 'png');
    writeFileIn(repo, '.dev-review/concepts/iter-1/option-2.jpg', 'jpg');
    writeFileIn(repo, '.dev-review/concepts/iter-1/option-3.webp', 'webp');
    writeFileIn(repo, '.dev-review/concepts/request.md', 'request');
    writeFileIn(repo, '.dev-review/concepts/data.json', '{}');

    expect(core.resolveSafeAssetPath(repo, '.dev-review/concepts/iter-1/option-1.png')).toBe(
      join(repo, '.dev-review', 'concepts', 'iter-1', 'option-1.png'),
    );
    expect(core.resolveSafeAssetPath(repo, 'concepts/iter-1/option-2.jpg')).toBe(
      join(repo, '.dev-review', 'concepts', 'iter-1', 'option-2.jpg'),
    );
    expect(core.resolveSafeAssetPath(repo, '.dev-review/concepts/iter-1/option-3.webp')).toBe(
      join(repo, '.dev-review', 'concepts', 'iter-1', 'option-3.webp'),
    );
    expect(core.resolveSafeAssetPath(repo, '.dev-review/concepts/request.md')).toBe(
      join(repo, '.dev-review', 'concepts', 'request.md'),
    );
    expect(core.resolveSafeAssetPath(repo, 'concepts/data.json')).toBe(
      join(repo, '.dev-review', 'concepts', 'data.json'),
    );
    expect(core.resolveSafeAssetPath(repo, '.dev-review/concepts/iter-1/option-1.jpeg')).toBe(
      join(repo, '.dev-review', 'concepts', 'iter-1', 'option-1.jpeg'),
    );
  });

  it('rejects traversal, absolute paths and disallowed extensions under concepts/', () => {
    const repo = makeRepo('main');
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/concepts/../state.json')).toThrow(
      /Unsafe/,
    );
    expect(() =>
      core.resolveSafeAssetPath(repo, '.dev-review/concepts/iter-1/../../secret.png'),
    ).toThrow(/Unsafe/);
    expect(() =>
      core.resolveSafeAssetPath(
        repo,
        join(repo, '.dev-review', 'concepts', 'iter-1', 'option-1.png'),
      ),
    ).toThrow(/absolute/);
    expect(() => core.resolveSafeAssetPath(repo, '/etc/passwd.png')).toThrow(/absolute/);
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/concepts/iter-1/secret.txt')).toThrow(
      /only \.png, \.jpg, \.jpeg, \.webp, \.json and \.md/,
    );
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/concepts/iter-1/anim.gif')).toThrow(
      /Unsafe/,
    );
    expect(() => core.resolveSafeAssetPath(repo, '')).toThrow(/Unsafe/);
    // Rounds assets stay restricted to png/json/md (no jpg under rounds/).
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/rounds/round-1/photo.jpg')).toThrow(
      /only \.png, \.json and \.md/,
    );
  });

  it('rejects symlink escapes out of .dev-review/concepts/', () => {
    const repo = makeRepo('main');
    writeFileIn(repo, '.dev-review/concepts/iter-1/option-1.png', 'png');
    writeFileIn(repo, 'outside.png', 'outside');
    symlinkSync(
      join(repo, 'outside.png'),
      join(repo, '.dev-review', 'concepts', 'iter-1', 'escape.png'),
    );
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/concepts/iter-1/escape.png')).toThrow(
      /symlink/,
    );
  });
});

describe('plugin design concepts routes', () => {
  it('GET /state includes concepts (idle by default, then the requested session)', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991);
    try {
      const before = await harness.call('GET', '/state');
      expect(before.status).toBe(200);
      const idle = before.json.concepts as ConceptsState;
      expect(idle.status).toBe('idle');
      expect(idle.iteration).toBe(0);

      const requested = await harness.call('POST', '/concepts/request', {
        prompt: 'plugin idea',
        route: '/home',
        theme: 'dark',
        target: 'new_page',
      });
      expect(requested.status).toBe(200);
      expect(requested.json.ok).toBe(true);
      const concepts = requested.json.concepts as ConceptsState;
      expect(concepts.status).toBe('requested');
      expect(concepts.target).toBe('new_page');
      expect(concepts.prompt).toBe('plugin idea');
      expect(concepts.route).toBe('/home');
      expect(concepts.theme).toBe('dark');

      const after = await harness.call('GET', '/state');
      expect((after.json.concepts as ConceptsState).status).toBe('requested');
      expect((after.json.concepts as ConceptsState).prompt).toBe('plugin idea');
    } finally {
      harness.cleanup();
    }
  });

  it('POST /concepts/request rejects an empty prompt with 400', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991);
    try {
      const empty = await harness.call('POST', '/concepts/request', { prompt: '   ' });
      expect(empty.status).toBe(400);
      expect(empty.json.ok).toBe(false);
      expect(String(empty.json.error)).toMatch(/prompt/i);
      const missing = await harness.call('POST', '/concepts/request', {});
      expect(missing.status).toBe(400);
    } finally {
      harness.cleanup();
    }
  });

  it('POST /concepts/feedback regenerates and validates its inputs', async () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'feedback loop' });
    core.submitDesignConcepts(repo, {
      options: [{ filePath: a }, { filePath: b }, { filePath: c }],
    });
    const harness = createPluginHarness(repo, 53991);
    try {
      const ok = await harness.call('POST', '/concepts/feedback', {
        feedback: 'softer shadows',
        preferredOption: 3,
      });
      expect(ok.status).toBe(200);
      expect(ok.json.ok).toBe(true);
      const concepts = ok.json.concepts as ConceptsState;
      expect(concepts.status).toBe('regenerating');
      expect(concepts.iteration).toBe(2);
      expect(concepts.feedback).toBe('softer shadows');
      expect(concepts.preferredOption).toBe(3);

      const empty = await harness.call('POST', '/concepts/feedback', { feedback: '' });
      expect(empty.status).toBe(400);
      const badPreferred = await harness.call('POST', '/concepts/feedback', {
        feedback: 'anything',
        preferredOption: 7,
      });
      expect(badPreferred.status).toBe(400);
    } finally {
      harness.cleanup();
    }
  });

  it('POST /concepts/request and /concepts/regenerate persist the engine selector', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991);
    try {
      const fallback = await harness.call('POST', '/concepts/request', {
        prompt: 'default engine via plugin',
      });
      expect(fallback.status).toBe(200);
      expect((fallback.json.concepts as ConceptsState).engine).toBe('both');
      expect(readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8')).toContain(
        'Engine: Both (Gemini 4 Neon High + Nano Banana)',
      );

      const neon = await harness.call('POST', '/concepts/request', {
        prompt: 'neon via plugin',
        engine: 'neon-high',
      });
      expect(neon.status).toBe(200);
      expect((neon.json.concepts as ConceptsState).engine).toBe('neon-high');
      expect(core.readConcepts(repo).engine).toBe('neon-high');
      expect(readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8')).toContain(
        'Engine: Gemini 4 Neon (High)',
      );

      const nano = await harness.call('POST', '/concepts/request', {
        prompt: 'nano via plugin',
        engine: 'nano-banana',
      });
      expect(nano.status).toBe(200);
      expect((nano.json.concepts as ConceptsState).engine).toBe('nano-banana');
      expect(readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8')).toContain(
        'Engine: Nano Banana',
      );

      const regen = await harness.call('POST', '/concepts/regenerate', {
        feedback: 'back to neon',
        engine: 'neon-high',
      });
      expect(regen.status).toBe(200);
      expect((regen.json.concepts as ConceptsState).status).toBe('regenerating');
      expect((regen.json.concepts as ConceptsState).engine).toBe('neon-high');
      expect(readFileSync(join(repo, '.dev-review', 'concepts', 'request.md'), 'utf8')).toContain(
        'Engine: Gemini 4 Neon (High)',
      );

      const kept = await harness.call('POST', '/concepts/regenerate', {
        feedback: 'keep the engine',
      });
      expect(kept.status).toBe(200);
      expect((kept.json.concepts as ConceptsState).engine).toBe('neon-high');
      expect(core.readConcepts(repo).engine).toBe('neon-high');
    } finally {
      harness.cleanup();
    }
  });

  it('POST /concepts/select records the selection and validates the option', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991);
    try {
      const tooEarly = await harness.call('POST', '/concepts/select', { option: 1 });
      expect(tooEarly.status).toBe(400);

      const [a, b, c] = writeConceptSources(repo);
      core.requestDesignConcepts(repo, { prompt: 'select via plugin' });
      core.submitDesignConcepts(repo, {
        options: [
          { filePath: a, title: 'Alpha', description: 'first' },
          { filePath: b, title: 'Beta', description: 'second' },
          { filePath: c, title: 'Gamma', description: 'third' },
        ],
      });
      const ok = await harness.call('POST', '/concepts/select', { option: 2, note: 'winner' });
      expect(ok.status).toBe(200);
      const concepts = ok.json.concepts as ConceptsState;
      expect(concepts.status).toBe('selected');
      expect(concepts.selectedOption).toBe(2);
      expect(concepts.selectionNote).toBe('winner');

      const bad = await harness.call('POST', '/concepts/select', { option: 9 });
      expect(bad.status).toBe(400);
    } finally {
      harness.cleanup();
    }
  });

  it('POST /concepts/cancel and /concepts/reset transition the session', async () => {
    const repo = makeRepo('main');
    const harness = createPluginHarness(repo, 53991);
    try {
      await harness.call('POST', '/concepts/request', { prompt: 'cancel via plugin' });
      const cancelled = await harness.call('POST', '/concepts/cancel', {});
      expect(cancelled.status).toBe(200);
      expect(cancelled.json.ok).toBe(true);
      expect((cancelled.json.concepts as ConceptsState).status).toBe('cancelled');
      expect(core.readConcepts(repo).status).toBe('cancelled');

      const reset = await harness.call('POST', '/concepts/reset', {});
      expect(reset.status).toBe(200);
      const resetConcepts = reset.json.concepts as ConceptsState;
      expect(resetConcepts.status).toBe('idle');
      expect(resetConcepts.iteration).toBe(0);
      expect(resetConcepts.prompt).toBe('');
    } finally {
      harness.cleanup();
    }
  });

  it('GET /asset serves concept images with the right content types', async () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'serve me' });
    core.submitDesignConcepts(repo, {
      options: [{ filePath: a }, { filePath: b }, { filePath: c }],
    });
    const harness = createPluginHarness(repo, 53991);
    try {
      const png = await harness.call(
        'GET',
        `/asset?path=${encodeURIComponent('.dev-review/concepts/iter-1/option-1.png')}`,
      );
      expect(png.status).toBe(200);
      expect(png.headers['Content-Type']).toBe('image/png');
      expect(png.text).toContain('concept-image-one');

      const jpg = await harness.call(
        'GET',
        `/asset?path=${encodeURIComponent('.dev-review/concepts/iter-1/option-2.jpg')}`,
      );
      expect(jpg.status).toBe(200);
      expect(jpg.headers['Content-Type']).toBe('image/jpeg');

      const webp = await harness.call(
        'GET',
        `/asset?path=${encodeURIComponent('concepts/iter-1/option-3.webp')}`,
      );
      expect(webp.status).toBe(200);
      expect(webp.headers['Content-Type']).toBe('image/webp');
    } finally {
      harness.cleanup();
    }
  });
});

describe('CLI design concepts', () => {
  it('help documents concepts publish/status/cancel', () => {
    const repo = makeRepo('main');
    const run = runCli(repo, ['help']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('concepts publish');
    expect(run.stdout).toContain('concepts status');
    expect(run.stdout).toContain('concepts cancel');
  });

  it('concepts publish copies 3 images with pipe-split titles/descriptions and agent', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'cli publish idea' });

    const run = runCli(repo, [
      'concepts',
      'publish',
      a,
      b,
      c,
      '--titles',
      'Alpha|Beta|Gamma',
      '--descriptions',
      'First|Second|Third',
      '--agent',
      'cli-agent',
    ]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Published');
    expect(run.stdout).toContain('Alpha');
    expect(run.stdout).toContain('.dev-review/concepts/iter-1/option-1.png');

    const concepts = core.readConcepts(repo);
    expect(concepts.status).toBe('ready');
    expect(concepts.agent).toBe('cli-agent');
    expect(concepts.options.map((option) => option.title)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(concepts.options.map((option) => option.description)).toEqual([
      'First',
      'Second',
      'Third',
    ]);
    expect(existsSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-2.jpg'))).toBe(true);
  });

  it('concepts publish defaults titles/descriptions and supports --titles= form', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'cli defaults' });

    const run = runCli(repo, ['concepts', 'publish', a, b, c]);
    expect(run.status).toBe(0);
    expect(core.readConcepts(repo).options.map((option) => option.title)).toEqual([
      'Option 1',
      'Option 2',
      'Option 3',
    ]);
    expect(core.readConcepts(repo).options.map((option) => option.description)).toEqual([
      '',
      '',
      '',
    ]);

    const [d, e, f] = writeConceptSources(repo, 'concept-src-eq');
    core.submitConceptFeedback(repo, { feedback: 'again with equals form' });
    const runEq = runCli(repo, [
      'concepts',
      'publish',
      d,
      e,
      f,
      '--titles=One|Two|Three',
      '--descriptions=Uno|Dos|Tres',
    ]);
    expect(runEq.status).toBe(0);
    expect(core.readConcepts(repo).options.map((option) => option.title)).toEqual([
      'One',
      'Two',
      'Three',
    ]);
    expect(core.readConcepts(repo).iteration).toBe(2);
  });

  it('concepts publish rejects a wrong image count and bad extensions', () => {
    const repo = makeRepo('main');
    const [a, b] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'cli reject' });

    const tooFew = runCli(repo, ['concepts', 'publish', a, b]);
    expect(tooFew.status).toBe(2);
    expect(tooFew.stderr).toContain('concepts publish');

    writeFileIn(repo, 'concept-src/bad.gif', 'gif');
    const badExt = runCli(repo, ['concepts', 'publish', a, b, 'concept-src/bad.gif']);
    expect(badExt.status).not.toBe(0);
    expect(badExt.stderr).toMatch(/extension|only \.png/i);
  });

  it('concepts status prints human and JSON output', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'cli status idea', route: '/map' });
    core.submitDesignConcepts(repo, {
      options: [
        { filePath: a, title: 'Alpha' },
        { filePath: b, title: 'Beta' },
        { filePath: c, title: 'Gamma' },
      ],
    });

    const human = runCli(repo, ['concepts', 'status']);
    expect(human.status).toBe(0);
    expect(human.stdout).toContain('ready');
    expect(human.stdout).toContain('Target: Redesign current page (/map)');
    expect(human.stdout).toContain('cli status idea');
    expect(human.stdout).toContain('Beta');

    const jsonRun = runCli(repo, ['concepts', 'status', '--json']);
    expect(jsonRun.status).toBe(0);
    const parsed = JSON.parse(jsonRun.stdout) as { concepts: ConceptsState };
    expect(parsed.concepts.status).toBe('ready');
    expect(parsed.concepts.prompt).toBe('cli status idea');
    expect(parsed.concepts.options).toHaveLength(3);
  });

  it('concepts status prints the engine', () => {
    const repo = makeRepo('main');
    core.requestDesignConcepts(repo, { prompt: 'status engine idea', engine: 'neon-high' });
    const run = runCli(repo, ['concepts', 'status']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Engine: neon-high');
  });

  it('concepts cancel marks the session cancelled', () => {
    const repo = makeRepo('main');
    core.requestDesignConcepts(repo, { prompt: 'cancel via cli' });
    const run = runCli(repo, ['concepts', 'cancel']);
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/cancelled/i);
    expect(core.readConcepts(repo).status).toBe('cancelled');
  });

  it('help documents concepts publish-one next to concepts publish', () => {
    const repo = makeRepo('main');
    const run = runCli(repo, ['help']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('concepts publish-one');
    expect(run.stdout).toContain('concepts publish');
    const publishIndex = run.stdout.indexOf('concepts publish ');
    const publishOneIndex = run.stdout.indexOf('concepts publish-one');
    expect(publishIndex).toBeGreaterThanOrEqual(0);
    expect(publishOneIndex).toBeGreaterThan(publishIndex);
  });

  it('concepts publish-one publishes slots progressively and completes on the third', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'cli progressive idea' });

    const first = runCli(repo, [
      'concepts',
      'publish-one',
      '2',
      b,
      '--title',
      'Beta',
      '--description',
      'second direction',
      '--agent',
      'cli-slot-agent',
    ]);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('Published concept option 2 (1/3 ready)');
    expect(core.readConcepts(repo).status).toBe('requested');
    expect(core.readConcepts(repo).partialOptions.map((option) => option.index)).toEqual([2]);
    expect(core.readConcepts(repo).agent).toBe('cli-slot-agent');

    const second = runCli(repo, [
      'concepts',
      'publish-one',
      '1',
      a,
      '--title=Alpha',
      '--description=first direction',
    ]);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain('Published concept option 1 (2/3 ready)');
    expect(core.readConcepts(repo).status).toBe('requested');
    expect(core.readConcepts(repo).partialOptions.map((option) => option.index)).toEqual([1, 2]);
    expect(core.readConcepts(repo).partialOptions.map((option) => option.title)).toEqual([
      'Alpha',
      'Beta',
    ]);

    const third = runCli(repo, ['concepts', 'publish-one', '3', c]);
    expect(third.status).toBe(0);
    expect(third.stdout).toContain('Published concept option 3 (3/3 — now ready for review)');
    const concepts = core.readConcepts(repo);
    expect(concepts.status).toBe('ready');
    expect(concepts.partialOptions).toEqual([]);
    expect(concepts.options.map((option) => option.index)).toEqual([1, 2, 3]);
    expect(concepts.options.map((option) => option.title)).toEqual(['Alpha', 'Beta', 'Option 3']);
    expect(concepts.history).toHaveLength(1);
    expect(existsSync(join(repo, '.dev-review', 'concepts', 'iter-1', 'option-1.png'))).toBe(true);
  });

  it('concepts publish-one rejects a bad index and missing image', () => {
    const repo = makeRepo('main');
    const [a] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'cli publish-one reject' });

    const badIndex = runCli(repo, ['concepts', 'publish-one', '4', a]);
    expect(badIndex.status).toBe(2);
    expect(badIndex.stderr).toContain('concepts publish-one');

    const missing = runCli(repo, ['concepts', 'publish-one', '1']);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('concepts publish-one');

    const missingFile = runCli(repo, ['concepts', 'publish-one', '1', 'concept-src/missing.png']);
    expect(missingFile.status).not.toBe(0);
    expect(missingFile.stderr).toMatch(/not found/);
    expect(core.readConcepts(repo).partialOptions).toEqual([]);
  });
});

describe('CLI wait wakes on design concepts', () => {
  const PUBLISH_INSTRUCTION =
    'Design 3 frontend-only screenshots (402x874, no backend changes), then run: pnpm review concepts publish <img1.png> <img2.png> <img3.png> --titles "Title 1|Title 2|Title 3" --descriptions "Desc 1|Desc 2|Desc 3" && pnpm review wait --next';

  function spawnWaitNext(repo: string, agent: string) {
    const child = spawn('node', [CLI_PATH, 'wait', '--next', '--timeout', '20', '--agent', agent], {
      cwd: repo,
      env: { ...process.env, DEV_REVIEW_ROOT: repo },
    });
    const collected = { text: '' };
    child.stdout?.on('data', (chunk: Buffer) => {
      collected.text += chunk.toString('utf8');
    });
    const exited = new Promise<number | null>((resolve) => {
      child.on('exit', (code) => resolve(code));
    });
    return { child, collected, exited };
  }

  async function waitForListener(repo: string): Promise<ListenerInfo | null> {
    const deadline = Date.now() + 10000;
    let listener: ListenerInfo | null = null;
    while (Date.now() < deadline) {
      listener = core.readListener(repo);
      if (listener !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return listener;
  }

  it('wait returns immediately for an already-requested concepts session', () => {
    const repo = makeRepo('main');
    core.requestDesignConcepts(repo, {
      prompt: 'wait for these concepts',
      route: '/rank',
      theme: 'dark',
    });
    const run = runCli(repo, ['wait', '--timeout', '5']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('wait for these concepts');
    expect(run.stdout).toContain('Target: Redesign current page (/rank)');
    expect(run.stdout).toContain('Iteration: 1');
    expect(run.stdout).toContain('/rank');
    expect(run.stdout).toContain('dark');
    expect(run.stdout).toContain('.dev-review/concepts/request.md');
    expect(run.stdout).toContain(PUBLISH_INSTRUCTION);
  });

  it('wait prints the engine for a requested concepts session', () => {
    const repo = makeRepo('main');
    core.requestDesignConcepts(repo, {
      prompt: 'wait engine idea',
      route: '/rank',
      theme: 'light',
      engine: 'nano-banana',
    });
    const run = runCli(repo, ['wait', '--timeout', '5']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Engine: nano-banana');
  });

  it('wait output announces a new-page target', () => {
    const repo = makeRepo('main');
    core.requestDesignConcepts(repo, {
      prompt: 'a brand new page idea',
      route: '/rank',
      theme: 'light',
      target: 'new_page',
    });
    const run = runCli(repo, ['wait', '--timeout', '5']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Target: Design a new page');
    expect(run.stdout).toContain('a brand new page idea');
  });

  it('wait prints the design system prompt for a requested concepts session', () => {
    const repo = makeRepo('main');
    core.requestDesignConcepts(repo, {
      prompt: 'print the system prompt',
      route: '/rank',
      theme: 'light',
    });
    const run = runCli(repo, ['wait', '--timeout', '5']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('System prompt: scripts/dev-review-concepts-system-prompt.md');
    expect(run.stdout).toContain('--- DESIGN SYSTEM PROMPT (FOLLOW STRICTLY) ---');
    expect(run.stdout).toContain('Zero AI-Slop Policy');
    expect(run.stdout).toContain('402×874');
    expect(run.stdout).toContain('Grayscale Silhouette Test');
    expect(run.stdout).toContain('--- END DESIGN SYSTEM PROMPT ---');
    expect(run.stdout).toContain(PUBLISH_INSTRUCTION);
    const requestIndex = run.stdout.indexOf('Request details: .dev-review/concepts/request.md');
    const systemPromptIndex = run.stdout.indexOf(
      'System prompt: scripts/dev-review-concepts-system-prompt.md',
    );
    const blockIndex = run.stdout.indexOf('--- DESIGN SYSTEM PROMPT (FOLLOW STRICTLY) ---');
    const instructionIndex = run.stdout.indexOf(PUBLISH_INSTRUCTION);
    expect(requestIndex).toBeGreaterThanOrEqual(0);
    expect(systemPromptIndex).toBeGreaterThan(requestIndex);
    expect(blockIndex).toBeGreaterThan(systemPromptIndex);
    expect(instructionIndex).toBeGreaterThan(blockIndex);
  });

  it('wait --next wakes when a concepts request arrives', async () => {
    const repo = makeRepo('main');
    const { child, collected, exited } = spawnWaitNext(repo, 'concepts-wait-agent');
    try {
      const listener = await waitForListener(repo);
      expect(listener?.agent).toBe('concepts-wait-agent');
      expect(child.exitCode).toBeNull();

      core.requestDesignConcepts(repo, { prompt: 'arriving while waiting' });
      const code = await Promise.race([
        exited,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 10000)),
      ]);
      expect(code).toBe(0);
      expect(collected.text).toContain('arriving while waiting');
      expect(collected.text).toContain(PUBLISH_INSTRUCTION);
    } finally {
      if (child.exitCode === null && !child.killed) child.kill();
    }
  }, 30000);

  it('wait --next wakes on regeneration feedback with the preferred option', async () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'feedback wake idea' });
    core.submitDesignConcepts(repo, {
      options: [{ filePath: a }, { filePath: b }, { filePath: c }],
    });

    const { child, collected, exited } = spawnWaitNext(repo, 'feedback-wait-agent');
    try {
      const listener = await waitForListener(repo);
      expect(listener?.agent).toBe('feedback-wait-agent');
      expect(child.exitCode).toBeNull();

      core.submitConceptFeedback(repo, { feedback: 'raise the contrast', preferredOption: 2 });
      const code = await Promise.race([
        exited,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 10000)),
      ]);
      expect(code).toBe(0);
      expect(collected.text).toContain('raise the contrast');
      expect(collected.text).toContain('Preferred option: 2');
      expect(collected.text).toContain('Iteration: 2');
      expect(collected.text).toContain(PUBLISH_INSTRUCTION);
    } finally {
      if (child.exitCode === null && !child.killed) child.kill();
    }
  }, 30000);

  it('wait returns for a selected concept with option details', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'select wake idea' });
    core.submitDesignConcepts(repo, {
      options: [
        { filePath: a, title: 'Alpha', description: 'first' },
        { filePath: b, title: 'Beta', description: 'second' },
        { filePath: c, title: 'Gamma', description: 'third' },
      ],
    });
    core.selectDesignConcept(repo, { option: 2, note: 'ship Beta' });

    const run = runCli(repo, ['wait', '--timeout', '5']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('option 2');
    expect(run.stdout).toContain('Beta');
    expect(run.stdout).toContain('.dev-review/concepts/iter-1/option-2.jpg');
    expect(run.stdout).toContain('select wake idea');
    expect(run.stdout).toContain('ship Beta');
    expect(run.stdout).toContain('.dev-review/concepts/selection.md');
  });

  it('wait returns when the concepts session is cancelled', () => {
    const repo = makeRepo('main');
    core.requestDesignConcepts(repo, { prompt: 'cancel wake idea' });
    core.cancelDesignConcepts(repo);

    const run = runCli(repo, ['wait', '--timeout', '5']);
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/cancelled/i);
    expect(run.stdout).toContain('design concepts session');
  });
});

describe('gallery core', () => {
  it('readGallery returns [] when missing and addGalleryItem assigns monotonic ids', () => {
    const repo = makeRepo('main');
    expect(core.readGallery(repo)).toEqual([]);
    const [a, b, c] = writeConceptSources(repo);

    const first = core.addGalleryItem(repo, {
      imagePath: a,
      caption: '  First shot  ',
      route: 'me',
      agent: 'agent-a',
    });
    expect(first.item.id).toBe('G1');
    expect(first.item.caption).toBe('First shot');
    expect(first.item.route).toBe('/me');
    expect(first.item.source).toBe('agent');
    expect(first.item.agent).toBe('agent-a');
    expect(first.item.imagePath).toMatch(/^\.dev-review\/gallery\/G1-\d+\.png$/);
    expect(typeof first.item.createdAt).toBe('string');
    expect(existsSync(join(repo, first.item.imagePath))).toBe(true);
    expect(readFileSync(join(repo, first.item.imagePath), 'utf8')).toBe('concept-image-one');

    const second = core.addGalleryItem(repo, { imagePath: b, title: 'Second title' });
    expect(second.item.id).toBe('G2');
    expect(second.item.caption).toBe('Second title');
    expect(second.item.route).toBeNull();
    expect(second.item.agent).toBeNull();
    expect(second.item.imagePath).toMatch(/^\.dev-review\/gallery\/G2-\d+\.jpg$/);

    const third = core.addGalleryItem(repo, { imagePath: c, caption: 'Third', route: '' });
    expect(third.item.id).toBe('G3');
    expect(third.item.route).toBeNull();

    // Newest first, both from the return value and a fresh read.
    expect(third.items.map((item) => item.id)).toEqual(['G3', 'G2', 'G1']);
    expect(core.readGallery(repo).map((item) => item.id)).toEqual(['G3', 'G2', 'G1']);
    expect(core.readGallery(repo)).toEqual(third.items);
  });

  it('removeGalleryItem deletes the file, keeps nextNumber monotonic, and clearGallery resets to G1', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    const first = core.addGalleryItem(repo, { imagePath: a, caption: 'One' }).item;
    const second = core.addGalleryItem(repo, { imagePath: b, caption: 'Two' }).item;
    core.addGalleryItem(repo, { imagePath: c, caption: 'Three' });

    // Case-insensitive removal; the image file is deleted.
    const removed = core.removeGalleryItem(repo, 'g2');
    expect(removed.removed).toBe(true);
    expect(removed.items.map((item) => item.id)).toEqual(['G3', 'G1']);
    expect(existsSync(join(repo, second.imagePath))).toBe(false);
    expect(existsSync(join(repo, first.imagePath))).toBe(true);

    // Unknown ids remove nothing.
    const missing = core.removeGalleryItem(repo, 'G99');
    expect(missing.removed).toBe(false);
    expect(missing.items.map((item) => item.id)).toEqual(['G3', 'G1']);

    // The persisted counter did not reuse G2.
    const stored = JSON.parse(readFileSync(join(repo, '.dev-review', 'gallery.json'), 'utf8')) as {
      nextNumber: number;
      items: GalleryItem[];
    };
    expect(stored.nextNumber).toBe(4);

    const fourth = core.addGalleryItem(repo, { imagePath: a, caption: 'Four' });
    expect(fourth.item.id).toBe('G4');

    const cleared = core.clearGallery(repo);
    expect(cleared).toEqual({ items: [] });
    expect(core.readGallery(repo)).toEqual([]);
    expect(existsSync(join(repo, fourth.item.imagePath))).toBe(false);
    expect(existsSync(join(repo, first.imagePath))).toBe(false);

    const afterClear = core.addGalleryItem(repo, { imagePath: b, caption: 'Restart' });
    expect(afterClear.item.id).toBe('G1');
  });

  it('addGalleryItem validates existence and extension', () => {
    const repo = makeRepo('main');
    writeConceptSources(repo);
    writeFileIn(repo, 'concept-src/bad.gif', 'gif-bytes');

    expect(() => core.addGalleryItem(repo, { imagePath: 'concept-src/missing.png' })).toThrow(
      /not found/,
    );
    expect(() => core.addGalleryItem(repo, { imagePath: 'concept-src/bad.gif' })).toThrow(
      /extension|only \.png/i,
    );
    expect(() => core.addGalleryItem(repo, {})).toThrow(/imagePath/);
    expect(core.readGallery(repo)).toEqual([]);
  });

  it('submitDesignConcepts auto-publishes all 3 options into the gallery', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'gallery batch idea', route: '/map' });
    core.submitDesignConcepts(repo, {
      options: [
        { filePath: a, title: 'Alpha' },
        { filePath: b, title: 'Beta' },
        { filePath: c, title: 'Gamma' },
      ],
      agent: 'batch-agent',
    });

    const items = core.readGallery(repo);
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.id)).toEqual(['G3', 'G2', 'G1']);
    expect(items.map((item) => item.caption)).toEqual(['Gamma', 'Beta', 'Alpha']);
    for (const item of items) {
      expect(item.source).toBe('concepts');
      expect(item.route).toBe('/map');
      expect(item.agent).toBe('batch-agent');
      expect(item.imagePath).toMatch(/^\.dev-review\/gallery\/G\d+-\d+\.(png|jpg|webp)$/);
      expect(existsSync(join(repo, item.imagePath))).toBe(true);
    }
    expect(readFileSync(join(repo, items[2]!.imagePath), 'utf8')).toBe('concept-image-one');
    expect(readFileSync(join(repo, items[1]!.imagePath), 'utf8')).toBe('concept-image-two');
    expect(readFileSync(join(repo, items[0]!.imagePath), 'utf8')).toBe('concept-image-three');
  });

  it('submitDesignConceptSlot auto-publishes only the new slot, without duplicates on completion', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);
    core.requestDesignConcepts(repo, { prompt: 'gallery slot idea', route: '/rank' });

    core.submitDesignConceptSlot(repo, {
      index: 1,
      image: a,
      title: 'Alpha',
      agent: 'slot-agent',
    });
    let items = core.readGallery(repo);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 'G1',
      caption: 'Alpha',
      route: '/rank',
      source: 'concepts',
      agent: 'slot-agent',
    });

    core.submitDesignConceptSlot(repo, { index: 2, image: b, title: 'Beta' });
    items = core.readGallery(repo);
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.id)).toEqual(['G2', 'G1']);
    expect(items[0]).toMatchObject({ caption: 'Beta', source: 'concepts', agent: 'slot-agent' });

    // Completing the set must not re-add slots 1 and 2.
    core.submitDesignConceptSlot(repo, { index: 3, image: c });
    items = core.readGallery(repo);
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.id)).toEqual(['G3', 'G2', 'G1']);
    expect(new Set(items.map((item) => item.id)).size).toBe(3);
    expect(items.map((item) => item.caption)).toEqual(['Option 3', 'Beta', 'Alpha']);
    for (const item of items) {
      expect(item.source).toBe('concepts');
      expect(item.route).toBe('/rank');
    }
  });

  it('resolveSafeAssetPath allows gallery images and rejects traversal and bad extensions', () => {
    const repo = makeRepo('main');
    writeFileIn(repo, '.dev-review/gallery/G1-1.png', 'png');
    writeFileIn(repo, '.dev-review/gallery/G2-2.jpg', 'jpg');

    expect(core.resolveSafeAssetPath(repo, '.dev-review/gallery/G1-1.png')).toBe(
      join(repo, '.dev-review', 'gallery', 'G1-1.png'),
    );
    expect(core.resolveSafeAssetPath(repo, 'gallery/G2-2.jpg')).toBe(
      join(repo, '.dev-review', 'gallery', 'G2-2.jpg'),
    );
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/gallery/../state.json')).toThrow(
      /Unsafe/,
    );
    expect(() => core.resolveSafeAssetPath(repo, '.dev-review/gallery/G1-1.txt')).toThrow(/Unsafe/);
  });
});

describe('plugin gallery routes', () => {
  it('state and /gallery expose items, remove and clear mutate them, and /asset serves gallery images', async () => {
    const repo = makeRepo('main');
    const [a, b] = writeConceptSources(repo);
    const first = core.addGalleryItem(repo, { imagePath: a, caption: 'One' }).item;
    const second = core.addGalleryItem(repo, { imagePath: b, caption: 'Two' }).item;

    const harness = createPluginHarness(repo, 53991);
    try {
      const state = await harness.call('GET', '/state');
      expect(state.status).toBe(200);
      expect(((state.json.gallery as GalleryItem[]) ?? []).map((item) => item.id)).toEqual([
        'G2',
        'G1',
      ]);

      const list = await harness.call('GET', '/gallery');
      expect(list.status).toBe(200);
      expect(list.json.ok).toBe(true);
      expect(((list.json.items as GalleryItem[]) ?? []).map((item) => item.id)).toEqual([
        'G2',
        'G1',
      ]);

      const asset = await harness.call('GET', `/asset?path=${encodeURIComponent(first.imagePath)}`);
      expect(asset.status).toBe(200);
      expect(asset.headers['Content-Type']).toBe('image/png');
      expect(asset.text).toContain('concept-image-one');

      const noId = await harness.call('POST', '/gallery/remove', {});
      expect(noId.status).toBe(400);
      expect(noId.json.ok).toBe(false);

      const unknown = await harness.call('POST', '/gallery/remove', { id: 'G99' });
      expect(unknown.status).toBe(200);
      expect(unknown.json.removed).toBe(false);

      const removed = await harness.call('POST', '/gallery/remove', { id: 'g1' });
      expect(removed.status).toBe(200);
      expect(removed.json.ok).toBe(true);
      expect(removed.json.removed).toBe(true);
      expect(((removed.json.items as GalleryItem[]) ?? []).map((item) => item.id)).toEqual(['G2']);
      expect(existsSync(join(repo, first.imagePath))).toBe(false);
      expect(existsSync(join(repo, second.imagePath))).toBe(true);

      const cleared = await harness.call('POST', '/gallery/clear', {});
      expect(cleared.status).toBe(200);
      expect(cleared.json.ok).toBe(true);
      expect(cleared.json.items).toEqual([]);
      expect(core.readGallery(repo)).toEqual([]);
      expect(existsSync(join(repo, second.imagePath))).toBe(false);
    } finally {
      harness.cleanup();
    }
  });
});

describe('CLI gallery', () => {
  it('help documents gallery add/list/remove/clear', () => {
    const repo = makeRepo('main');
    const run = runCli(repo, ['help']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('gallery add');
    expect(run.stdout).toContain('gallery list');
    expect(run.stdout).toContain('gallery remove');
    expect(run.stdout).toContain('gallery clear');
  });

  it('gallery add/list/remove/clear work end to end', () => {
    const repo = makeRepo('main');
    const [a, b, c] = writeConceptSources(repo);

    const added = runCli(repo, [
      'gallery',
      'add',
      a,
      '--caption',
      'CLI shot',
      '--route',
      'me',
      '--agent',
      'cli-agent',
      '--json',
    ]);
    expect(added.status).toBe(0);
    const addedJson = JSON.parse(added.stdout) as { item: GalleryItem; items: GalleryItem[] };
    expect(addedJson.item.id).toBe('G1');
    expect(addedJson.item.caption).toBe('CLI shot');
    expect(addedJson.item.route).toBe('/me');
    expect(addedJson.item.agent).toBe('cli-agent');
    expect(addedJson.items).toHaveLength(1);

    const listed = runCli(repo, ['gallery', 'list', '--json']);
    expect(listed.status).toBe(0);
    const listedJson = JSON.parse(listed.stdout) as { items: GalleryItem[] };
    expect(listedJson.items.map((item) => item.id)).toEqual(['G1']);

    const human = runCli(repo, ['gallery', 'list']);
    expect(human.status).toBe(0);
    expect(human.stdout).toContain('G1');
    expect(human.stdout).toContain('CLI shot');

    const removed = runCli(repo, ['gallery', 'remove', 'G1', '--json']);
    expect(removed.status).toBe(0);
    expect((JSON.parse(removed.stdout) as { removed: boolean }).removed).toBe(true);
    expect(core.readGallery(repo)).toEqual([]);

    // Removal kept the counter monotonic, so the next add is G2...
    const secondAdd = runCli(repo, ['gallery', 'add', b, '--title', 'By title']);
    expect(secondAdd.status).toBe(0);
    expect(core.readGallery(repo)[0]?.id).toBe('G2');
    expect(core.readGallery(repo)[0]?.caption).toBe('By title');

    // ...until clear resets numbering back to G1.
    const cleared = runCli(repo, ['gallery', 'clear', '--json']);
    expect(cleared.status).toBe(0);
    expect((JSON.parse(cleared.stdout) as { items: GalleryItem[] }).items).toEqual([]);
    const thirdAdd = runCli(repo, ['gallery', 'add', c]);
    expect(thirdAdd.status).toBe(0);
    expect(core.readGallery(repo)[0]?.id).toBe('G1');
  });
});
