import { execFileSync } from 'node:child_process';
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

import { afterEach, describe, expect, it } from 'vitest';

import * as coreModule from './dev-review-core.mjs';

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
  screenshots: Array<Record<string, unknown>>;
}

interface Draft {
  round: number;
  updatedAt: string;
  generalNote: string;
  edits: unknown[];
  deletes: unknown[];
  pins: unknown[];
}

interface ScreenshotRecord {
  route: string;
  theme: string | null;
  beforePath: string | null;
  annotatedPath: string | null;
}

interface DevReviewCore {
  getReviewDir(repoRoot: string): string;
  getGitInfo(repoRoot: string): GitInfo;
  readState(repoRoot: string): ReviewState;
  readRounds(repoRoot: string): RoundRecord[];
  readDraft(repoRoot: string): Draft;
  saveDraft(repoRoot: string, draft: unknown): Draft;
  startRound(
    repoRoot: string,
    options?: { summary?: string; agent?: string },
  ): { state: ReviewState; git: GitInfo };
  readyRound(
    repoRoot: string,
    options?: { summary?: string; agent?: string | null; noCommit?: boolean },
  ): { state: ReviewState; round: RoundRecord; git: GitInfo };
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
  ): { round: number; state: ReviewState; prSummaryPath: string; prSummary: string };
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
}

const core = coreModule as unknown as DevReviewCore;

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
    expect(() => core.submitFeedback(repo, { round: 0 })).toThrow(/positive integer/);
    expect(() => core.approveRound(repo, { round: -2 })).toThrow(/positive integer/);
    expect(() => core.approveRound(repo, { round: 2.5 })).toThrow(/positive integer/);
    // Absent rounds still default, and an explicit positive round works.
    expect(core.submitFeedback(repo, { generalNote: 'ok' }).round).toBe(1);
    expect(core.approveRound(repo, { round: 1, note: 'ok' }).round).toBe(1);
  });
});
