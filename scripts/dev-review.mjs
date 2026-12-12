#!/usr/bin/env node
/**
 * Portable CLI for the dev-only UI review loop (`pnpm review ...`).
 *
 * Commands: start / ready / wait / status / read / history / revert /
 * unlock / help. The repo root is the current working directory (or
 * `$DEV_REVIEW_ROOT` when set); review state lives in
 * `<repoRoot>/.dev-review/`. All logic lives in `dev-review-core.mjs`.
 * Execution is guarded to direct `node scripts/dev-review.mjs` runs.
 */
import { existsSync, readFileSync, watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  addGalleryItem,
  buildAgentPrompt,
  cancelDesignConcepts,
  clearGallery,
  clearListener,
  DESIGN_CONCEPTS_SYSTEM_PROMPT_REL_PATH,
  getGitInfo,
  getReviewDir,
  isListenerOwnedByOther,
  readConcepts,
  readDesignConceptsSystemPrompt,
  readGallery,
  readRounds,
  readState,
  readyRound,
  removeGalleryItem,
  revertToRound,
  startRound,
  submitDesignConceptSlot,
  submitDesignConcepts,
  unlockReview,
  writeListenerHeartbeat,
} from './dev-review-core.mjs';

const HELP = `BiteMap dev UI review loop

Usage: pnpm review <command> [args]

Commands:
  start "<summary>" [--agent <name>]        Begin a working round (locks the UI for editing)
      [--route <path>]                      Track route(s) being worked on (repeatable/comma-separated)
  ready "<summary>" [--agent <name>]        Checkpoint-commit and mark the round ready for review
      [--no-commit] [--screenshot]          --no-commit: local-only review, no commit (main-safe)
  wait [--timeout <seconds>] [--next]       Block until feedback is submitted or the round is approved
      [--agent <name>] [--session <id>]     --next: wait for the NEXT feedback/approval, even if one is already pending
  status [--json]                           Show current round status
  read [round] [--json]                     Print feedback.md (or feedback.json) for a round
  history [--json]                          List all rounds
  revert <round>                            Restore an earlier round as a new checkpoint commit
  unlock                                  Unlock a working round without committing
  concepts publish <img1> <img2> <img3>     Publish 3 design concept screenshots for the current request
      [--titles "T1|T2|T3"] [--descriptions "D1|D2|D3"] [--agent <name>]
  concepts publish-one <index 1|2|3> <imgPath>  Publish one concept slot as soon as it is ready
      [--title "..."] [--description "..."] [--agent <name>]
  concepts status [--json]                Show design concepts status
  concepts cancel                         Cancel the design concepts session
  gallery add <imgPath> [--caption "..."] [--title "..."]
      [--route <path>] [--agent <name>] [--json]
                                          Add an image to the Gallery
  gallery list [--json]                   List Gallery items (newest first)
  gallery remove <id> [--json]            Remove one Gallery item by id (e.g. G2)
  gallery clear [--json]                  Clear the Gallery and reset ids to G1
  help                                      Show this help

State lives in .dev-review/ (gitignored). Run from the repo root.`;

/**
 * Whether `argv1` (typically `process.argv[1]`, the entry script path)
 * refers to the module at `metaUrl` (`import.meta.url`). Windows-safe:
 * on `win32` the comparison is case-insensitive (drive-letter casing can
 * differ between argv and the file URL) and backslash-normalized, so
 * `pnpm review` never silently no-ops there.
 */
export function isDirectEntry(metaUrl, argv1 = process.argv[1], platform = process.platform) {
  if (!argv1) return false;
  let selfPath;
  try {
    selfPath = fileURLToPath(metaUrl);
  } catch {
    return false;
  }
  if (platform === 'win32') {
    const normalize = (value) =>
      String(value)
        .replace(/\\/g, '/')
        .replace(/^\/(?=[a-zA-Z]:\/)/, '')
        .toLowerCase();
    const entryRaw = String(argv1);
    const isWindowsAbsolute = /^[a-zA-Z]:[\\/]/.test(entryRaw) || entryRaw.startsWith('\\\\');
    const entryPath = isWindowsAbsolute ? entryRaw : path.resolve(entryRaw);
    return normalize(entryPath) === normalize(selfPath);
  }
  return path.resolve(String(argv1)) === selfPath;
}

function repoRoot() {
  const override = process.env.DEV_REVIEW_ROOT?.trim();
  return override ? path.resolve(override) : process.cwd();
}

function parseArgs(argv) {
  const positional = [];
  const flags = {
    json: false,
    noCommit: false,
    screenshot: false,
    next: false,
    agent: undefined,
    route: [],
    session: undefined,
    timeout: undefined,
    titles: undefined,
    descriptions: undefined,
    title: undefined,
    description: undefined,
    caption: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      flags.json = true;
    } else if (arg === '--no-commit') {
      flags.noCommit = true;
    } else if (arg === '--screenshot') {
      flags.screenshot = true;
    } else if (arg === '--next') {
      flags.next = true;
    } else if (arg === '--session') {
      i += 1;
      flags.session = argv[i];
    } else if (arg.startsWith('--session=')) {
      flags.session = arg.slice('--session='.length);
    } else if (arg === '--agent') {
      i += 1;
      flags.agent = argv[i];
    } else if (arg.startsWith('--agent=')) {
      flags.agent = arg.slice('--agent='.length);
    } else if (arg === '--route') {
      i += 1;
      if (typeof argv[i] === 'string') flags.route.push(argv[i]);
    } else if (arg.startsWith('--route=')) {
      flags.route.push(arg.slice('--route='.length));
    } else if (arg === '--timeout') {
      i += 1;
      flags.timeout = argv[i];
    } else if (arg.startsWith('--timeout=')) {
      flags.timeout = arg.slice('--timeout='.length);
    } else if (arg === '--titles') {
      i += 1;
      flags.titles = argv[i];
    } else if (arg.startsWith('--titles=')) {
      flags.titles = arg.slice('--titles='.length);
    } else if (arg === '--descriptions') {
      i += 1;
      flags.descriptions = argv[i];
    } else if (arg.startsWith('--descriptions=')) {
      flags.descriptions = arg.slice('--descriptions='.length);
    } else if (arg === '--title') {
      i += 1;
      flags.title = argv[i];
    } else if (arg.startsWith('--title=')) {
      flags.title = arg.slice('--title='.length);
    } else if (arg === '--description') {
      i += 1;
      flags.description = argv[i];
    } else if (arg.startsWith('--description=')) {
      flags.description = arg.slice('--description='.length);
    } else if (arg === '--caption') {
      i += 1;
      flags.caption = argv[i];
    } else if (arg.startsWith('--caption=')) {
      flags.caption = arg.slice('--caption='.length);
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown flag ${arg}. Run \`pnpm review help\` for usage.`);
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

/**
 * Resolves as soon as anything under the review dir changes (feedback and
 * approvals rewrite `state.json` there), or after `ms` at the latest. The
 * timer fallback covers a missing review dir and filesystems where watch
 * events are unreliable, so the wait loop still polls.
 */
async function waitForNextTick(root, ms) {
  let watcher;
  let timer;
  try {
    await new Promise((resolve) => {
      const done = () => resolve(undefined);
      try {
        watcher = watch(getReviewDir(root), done);
        watcher.on('error', done);
      } catch {
        // Review dir not created yet: the timer below still wakes the loop.
      }
      timer = setTimeout(done, ms);
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    try {
      watcher?.close();
    } catch {
      // Best effort: a watcher that already errored may throw on close.
    }
  }
}

function shortSha(sha) {
  return typeof sha === 'string' && sha !== '' ? sha.slice(0, 7) : '(no commit)';
}

async function cmdWait(root, flags) {
  const parsed = flags.timeout === undefined ? 3600 : Number(flags.timeout);
  const timeoutSeconds = Number.isFinite(parsed) && parsed >= 0 ? parsed : 3600;
  const deadline = Date.now() + timeoutSeconds * 1000;
  const initialState = readState(root);
  const initialUpdatedAt = initialState.updatedAt;
  const initialRound = initialState.round;
  const initialConcepts = readConcepts(root);
  const initialConceptsUpdatedAt = initialConcepts.updatedAt;
  const waitForNext = flags.next === true;

  const heartbeat = () => {
    try {
      writeListenerHeartbeat(root, { agent: flags.agent, session: flags.session });
    } catch {
      // Presence is best-effort; waiting continues without it.
    }
  };
  // Claim listener.json for this session immediately.
  heartbeat();
  const heartbeatTimer = setInterval(() => {
    const other = isListenerOwnedByOther(root, process.pid);
    if (other !== null) {
      // A newer session took over: stop heartbeating and never overwrite its
      // file. The wait loop's own check prints the message and exits cleanly.
      clearInterval(heartbeatTimer);
      return;
    }
    heartbeat();
  }, 2000);
  heartbeatTimer.unref?.();

  const clearListenerQuietly = () => {
    try {
      clearListener(root);
    } catch {
      // Best effort on shutdown paths.
    }
  };
  const onSignal = (signal) => {
    clearListenerQuietly();
    process.exit(signal === 'SIGTERM' ? 143 : 130);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    for (;;) {
      const other = isListenerOwnedByOther(root, process.pid);
      if (other !== null) {
        console.log(`Listener superseded by pid ${other.pid} (${other.agent}). Exiting.`);
        return 0;
      }
      const state = readState(root);
      const isTerminal = state.status === 'changes_requested' || state.status === 'approved';
      const isNewUpdate =
        !waitForNext || state.updatedAt !== initialUpdatedAt || state.round !== initialRound;
      if (isTerminal && isNewUpdate) {
        const rounds = readRounds(root);
        const record = rounds.find((entry) => entry.round === state.round);
        if (state.status === 'approved') {
          const prPath =
            record?.prSummaryPath ?? `.dev-review/rounds/round-${state.round}/pr-summary.md`;
          console.log(`Round ${state.round} approved.`);
          console.log(`PR summary: ${prPath}`);
          console.log(
            'UI approved! You may now implement the backend/wiring (apps/server/, API/DB) so the approved UI works end-to-end, then run `pnpm check` and `pnpm e2e`.',
          );
        } else {
          const feedbackPath =
            record?.feedbackMdPath ?? `.dev-review/rounds/round-${state.round}/feedback.md`;
          const prompt = buildAgentPrompt({
            round: state.round,
            feedbackMdPath: feedbackPath,
            feedbackJsonPath:
              record?.feedbackJsonPath ?? `.dev-review/rounds/round-${state.round}/feedback.json`,
            summaryCounts: undefined,
          });
          console.log(`Feedback ready for round ${state.round}.`);
          console.log(`Read: ${feedbackPath}`);
          console.log(prompt);
        }
        return 0;
      }
      const concepts = readConcepts(root);
      const conceptActionableStatuses = ['requested', 'regenerating', 'selected', 'cancelled'];
      const isNewConceptUpdate = !waitForNext || concepts.updatedAt !== initialConceptsUpdatedAt;
      if (conceptActionableStatuses.includes(concepts.status) && isNewConceptUpdate) {
        if (concepts.status === 'requested' || concepts.status === 'regenerating') {
          console.log(
            concepts.status === 'requested'
              ? 'Design concepts requested.'
              : 'Design concepts feedback received — regenerating requested.',
          );
          console.log(`Iteration: ${concepts.iteration}`);
          console.log(`Route: ${concepts.route}`);
          console.log(`Theme: ${concepts.theme}`);
          console.log(`Engine: ${concepts.engine}`);
          console.log(
            `Target: ${concepts.target === 'new_page' ? 'Design a new page' : `Redesign current page (${concepts.route})`}`,
          );
          console.log(`Prompt: ${concepts.prompt}`);
          if (concepts.status === 'regenerating' && concepts.feedback !== '') {
            console.log(`Feedback: ${concepts.feedback}`);
          }
          if (concepts.preferredOption !== null && concepts.preferredOption !== undefined) {
            console.log(`Preferred option: ${concepts.preferredOption}`);
          }
          if (Array.isArray(concepts.options) && concepts.options.length > 0) {
            for (const option of concepts.options) {
              console.log(`Previous option ${option.index}: ${option.imagePath}`);
            }
          }
          console.log('Request details: .dev-review/concepts/request.md');
          console.log(`System prompt: ${DESIGN_CONCEPTS_SYSTEM_PROMPT_REL_PATH}`);
          const systemPrompt = readDesignConceptsSystemPrompt(root);
          if (systemPrompt !== '') {
            console.log('--- DESIGN SYSTEM PROMPT (FOLLOW STRICTLY) ---');
            console.log(systemPrompt);
            console.log('--- END DESIGN SYSTEM PROMPT ---');
          }
          console.log(
            'Design 3 frontend-only screenshots (402x874, no backend changes), then run: pnpm review concepts publish <img1.png> <img2.png> <img3.png> --titles "Title 1|Title 2|Title 3" --descriptions "Desc 1|Desc 2|Desc 3" && pnpm review wait --next',
          );
        } else if (concepts.status === 'selected') {
          const selectedOption = Array.isArray(concepts.options)
            ? concepts.options.find((entry) => entry.index === concepts.selectedOption)
            : undefined;
          console.log(`Design concept selected: option ${concepts.selectedOption ?? '(none)'}.`);
          if (selectedOption?.title) console.log(`Title: ${selectedOption.title}`);
          if (selectedOption?.description)
            console.log(`Description: ${selectedOption.description}`);
          if (selectedOption?.imagePath) console.log(`Image: ${selectedOption.imagePath}`);
          console.log(
            `Target: ${concepts.target === 'new_page' ? 'Design a new page' : `Redesign current page (${concepts.route})`}`,
          );
          console.log(`Prompt: ${concepts.prompt}`);
          if (concepts.selectionNote !== '') {
            console.log(`Selection note: ${concepts.selectionNote}`);
          }
          console.log('Selection details: .dev-review/concepts/selection.md');
        } else if (concepts.status === 'cancelled') {
          console.log('The user cancelled the design concepts session.');
        }
        return 0;
      }
      if (Date.now() >= deadline) {
        console.error(
          `Timed out after ${timeoutSeconds}s waiting for review feedback (status: ${state.status}). ` +
            'Submit feedback from the dev phone or approve the round, then run `pnpm review wait` again.',
        );
        return 2;
      }
      await waitForNextTick(root, 250);
    }
  } finally {
    clearInterval(heartbeatTimer);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    clearListenerQuietly();
  }
}

function splitPipeFlag(value) {
  if (typeof value !== 'string') return [];
  return value.split('|');
}

function cmdConcepts(root, positional, flags) {
  const subcommand = positional[0];
  if (subcommand === 'publish') {
    const images = positional.slice(1);
    if (images.length !== 3) {
      console.error(
        'Usage: pnpm review concepts publish <img1> <img2> <img3> [--titles "T1|T2|T3"] [--descriptions "D1|D2|D3"] [--agent <name>]',
      );
      return 2;
    }
    const titles = splitPipeFlag(flags.titles);
    const descriptions = splitPipeFlag(flags.descriptions);
    const options = images.map((filePath, index) => ({
      filePath,
      title:
        titles[index] !== undefined && titles[index].trim() !== ''
          ? titles[index].trim()
          : `Option ${index + 1}`,
      description: descriptions[index] !== undefined ? descriptions[index] : '',
    }));
    const { concepts } = submitDesignConcepts(root, {
      options,
      agent: flags.agent ?? null,
    });
    console.log(
      `Published ${concepts.options.length} design concepts (iteration ${concepts.iteration}, status: ${concepts.status}).`,
    );
    for (const option of concepts.options) {
      console.log(`  Option ${option.index}: ${option.title} (${option.imagePath})`);
      if (option.description !== '') console.log(`    ${option.description}`);
    }
    return 0;
  }
  if (subcommand === 'publish-one') {
    const rest = positional.slice(1);
    const index = Number(rest[0]);
    const image = rest[1];
    if (rest.length !== 2 || ![1, 2, 3].includes(index) || typeof image !== 'string') {
      console.error(
        'Usage: pnpm review concepts publish-one <index 1|2|3> <imgPath> [--title "..."] [--description "..."] [--agent <name>]',
      );
      return 2;
    }
    const { concepts } = submitDesignConceptSlot(root, {
      index,
      image,
      title: flags.title ?? undefined,
      description: flags.description ?? undefined,
      agent: flags.agent ?? null,
    });
    if (concepts.status === 'ready') {
      console.log(`Published concept option ${index} (3/3 — now ready for review)`);
      const published = concepts.options.find((option) => option.index === index);
      if (published) {
        console.log(`  Option ${published.index}: ${published.title} (${published.imagePath})`);
        if (published.description !== '') console.log(`    ${published.description}`);
      }
    } else {
      const readyCount = Array.isArray(concepts.partialOptions)
        ? concepts.partialOptions.length
        : 0;
      console.log(`Published concept option ${index} (${readyCount}/3 ready)`);
      const published = (concepts.partialOptions ?? []).find((option) => option.index === index);
      if (published) {
        console.log(`  Option ${published.index}: ${published.title} (${published.imagePath})`);
        if (published.description !== '') console.log(`    ${published.description}`);
      }
    }
    return 0;
  }
  if (subcommand === 'status') {
    const concepts = readConcepts(root);
    if (flags.json) {
      console.log(JSON.stringify({ concepts }, null, 2));
      return 0;
    }
    console.log('Design concepts:');
    console.log(`Status:     ${concepts.status}`);
    console.log(`Iteration:  ${concepts.iteration}`);
    if (concepts.id) console.log(`Session:    ${concepts.id}`);
    console.log(`Route:      ${concepts.route}`);
    console.log(`Theme:      ${concepts.theme}`);
    console.log(`Engine: ${concepts.engine}`);
    console.log(
      `Target: ${concepts.target === 'new_page' ? 'Design a new page' : `Redesign current page (${concepts.route})`}`,
    );
    if (concepts.prompt !== '') console.log(`Prompt:     ${concepts.prompt}`);
    if (concepts.feedback !== '') console.log(`Feedback:   ${concepts.feedback}`);
    if (concepts.preferredOption !== null) {
      console.log(`Preferred:  option ${concepts.preferredOption}`);
    }
    if (concepts.selectedOption !== null) {
      console.log(`Selected:   option ${concepts.selectedOption}`);
    }
    if (concepts.selectionNote !== '') console.log(`Note:       ${concepts.selectionNote}`);
    if (concepts.agent) console.log(`Agent:      ${concepts.agent}`);
    if (concepts.options.length > 0) {
      console.log('Options:');
      for (const option of concepts.options) {
        console.log(`  Option ${option.index}: ${option.title} (${option.imagePath})`);
        if (option.description !== '') console.log(`    ${option.description}`);
      }
    }
    return 0;
  }
  if (subcommand === 'cancel') {
    const { concepts } = cancelDesignConcepts(root);
    console.log(`Design concepts cancelled (status: ${concepts.status}).`);
    return 0;
  }
  console.error(
    'Usage: pnpm review concepts <publish|publish-one|status|cancel> [args]. Run `pnpm review help` for usage.',
  );
  return 2;
}

function cmdGallery(root, positional, flags) {
  const subcommand = positional[0];
  if (subcommand === 'add') {
    const image = positional[1];
    if (typeof image !== 'string' || image === '') {
      console.error(
        'Usage: pnpm review gallery add <imgPath> [--caption "..."] [--title "..."] [--route <path>] [--agent <name>] [--json]',
      );
      return 2;
    }
    const { item, items } = addGalleryItem(root, {
      imagePath: image,
      caption: flags.caption,
      title: flags.title,
      route: flags.route.length > 0 ? flags.route[0] : undefined,
      agent: flags.agent ?? null,
    });
    if (flags.json) {
      console.log(JSON.stringify({ item, items }, null, 2));
      return 0;
    }
    console.log(`Added gallery item ${item.id} (${item.imagePath}).`);
    if (item.caption !== '') console.log(`Caption: ${item.caption}`);
    if (item.route !== null) console.log(`Route:   ${item.route}`);
    if (item.agent !== null) console.log(`Agent:   ${item.agent}`);
    return 0;
  }
  if (subcommand === 'list') {
    const items = readGallery(root);
    if (flags.json) {
      console.log(JSON.stringify({ items }, null, 2));
      return 0;
    }
    if (items.length === 0) {
      console.log('Gallery is empty.');
      return 0;
    }
    for (const item of items) {
      const parts = [item.id];
      if (item.caption !== '') parts.push(item.caption);
      if (item.route !== null) parts.push(item.route);
      parts.push(item.imagePath);
      console.log(parts.join('  '));
    }
    return 0;
  }
  if (subcommand === 'remove') {
    const id = positional[1];
    if (typeof id !== 'string' || id === '') {
      console.error('Usage: pnpm review gallery remove <id> [--json]');
      return 2;
    }
    const { removed, items } = removeGalleryItem(root, id);
    if (flags.json) {
      console.log(JSON.stringify({ removed, items }, null, 2));
      return 0;
    }
    console.log(removed ? `Removed gallery item ${id}.` : `Gallery item ${id} not found.`);
    return 0;
  }
  if (subcommand === 'clear') {
    const { items } = clearGallery(root);
    if (flags.json) {
      console.log(JSON.stringify({ items }, null, 2));
      return 0;
    }
    console.log('Gallery cleared.');
    return 0;
  }
  console.error(
    'Usage: pnpm review gallery <add|list|remove|clear> [args]. Run `pnpm review help` for usage.',
  );
  return 2;
}

function cmdStatus(root, flags) {
  const state = readState(root);
  if (flags.json) {
    console.log(
      JSON.stringify({ state, rounds: readRounds(root), git: getGitInfo(root) }, null, 2),
    );
    return 0;
  }
  console.log(`Round:    ${state.round}`);
  console.log(`Status:   ${state.status}`);
  console.log(`Locked:   ${state.locked}`);
  console.log(`Branch:   ${state.branch ?? '(detached)'}`);
  console.log(`Head:     ${shortSha(state.headSha)}`);
  if (state.agent) console.log(`Agent:    ${state.agent}`);
  if (state.summary) console.log(`Summary:  ${state.summary}`);
  if (state.workingRoutes?.length > 0) console.log(`Routes:   ${state.workingRoutes.join(', ')}`);
  if (state.approvedRound !== null) console.log(`Approved: round ${state.approvedRound}`);
  return 0;
}

function cmdRead(root, positional, flags) {
  const state = readState(root);
  const rounds = readRounds(root);
  const requested = positional.length > 0 ? Number(positional[0]) : undefined;
  const roundNum = requested ?? (rounds.length > 0 ? rounds.at(-1).round : state.round);
  if (!roundNum || roundNum <= 0) {
    console.error('No review rounds yet. Run `pnpm review start "<summary>"` first.');
    return 1;
  }
  const dir = path.join(getReviewDir(root), 'rounds', `round-${roundNum}`);
  if (flags.json) {
    const jsonPath = path.join(dir, 'feedback.json');
    if (!existsSync(jsonPath)) {
      console.error(`No feedback.json for round ${roundNum}.`);
      return 1;
    }
    console.log(readFileSync(jsonPath, 'utf8').trimEnd());
    return 0;
  }
  const mdPath = path.join(dir, 'feedback.md');
  if (existsSync(mdPath)) {
    console.log(readFileSync(mdPath, 'utf8').trimEnd());
    return 0;
  }
  const prPath = path.join(dir, 'pr-summary.md');
  if (existsSync(prPath)) {
    console.log(readFileSync(prPath, 'utf8').trimEnd());
    return 0;
  }
  const record = rounds.find((entry) => entry.round === roundNum);
  if (!record) {
    console.error(`Round ${roundNum} not found. Run \`pnpm review history\` to list rounds.`);
    return 1;
  }
  console.error(
    `Round ${roundNum} has no feedback yet (status: ${record.status}). ` +
      'Review it in the dev phone and submit feedback first.',
  );
  return 1;
}

function cmdHistory(root, flags) {
  const rounds = readRounds(root);
  if (flags.json) {
    console.log(JSON.stringify(rounds, null, 2));
    return 0;
  }
  if (rounds.length === 0) {
    console.log('No review rounds yet.');
    return 0;
  }
  const header = ['ROUND', 'STATUS', 'COMMIT', 'SUMMARY'];
  const rows = rounds.map((record) => [
    String(record.round),
    record.status,
    shortSha(record.commitSha),
    record.summary || '',
  ]);
  const widths = header.map((title, idx) =>
    Math.max(title.length, ...rows.map((row) => row[idx].length)),
  );
  const formatRow = (cols) =>
    cols
      .map((col, idx) => col.padEnd(widths[idx]))
      .join('  ')
      .trimEnd();
  console.log(formatRow(header));
  for (const row of rows) console.log(formatRow(row));
  return 0;
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    console.log(HELP);
    return command === undefined ? 2 : 0;
  }

  const root = repoRoot();
  const { positional, flags } = parseArgs(rest);
  const summary = positional.join(' ').trim();

  switch (command) {
    case 'start': {
      const options = { summary, routes: flags.route };
      if (flags.agent !== undefined) options.agent = flags.agent;
      const { state } = startRound(root, options);
      console.log(
        `Round ${state.round} started (working, locked). Agent: ${state.agent ?? 'ai-agent'}`,
      );
      if (state.summary) console.log(`Summary: ${state.summary}`);
      if (state.workingRoutes?.length > 0) {
        console.log(`Routes:   ${state.workingRoutes.join(', ')}`);
      }
      console.log('Edit the UI, then run `pnpm review ready "<summary>"`.');
      return 0;
    }
    case 'ready': {
      const result = readyRound(root, {
        summary,
        agent: flags.agent ?? null,
        noCommit: flags.noCommit,
      });
      console.log(
        `Round ${result.round.round} ready (${shortSha(result.round.commitSha)}) on ${result.git.branch ?? '(detached HEAD)'}.`,
      );
      if (result.round.filesChanged.length > 0) {
        console.log(`Files changed: ${result.round.filesChanged.join(', ')}`);
      }
      if (Array.isArray(result.warnings)) {
        for (const warning of result.warnings) {
          console.warn(warning);
        }
      }
      console.log('Open the dev phone to review, then `pnpm review wait` for feedback.');
      return 0;
    }
    case 'wait':
      return cmdWait(root, flags);
    case 'status':
      return cmdStatus(root, flags);
    case 'read':
      return cmdRead(root, positional, flags);
    case 'history':
      return cmdHistory(root, flags);
    case 'revert': {
      const target = Number(positional[0]);
      if (!Number.isFinite(target)) {
        console.error('Usage: pnpm review revert <round>');
        return 2;
      }
      const result = revertToRound(root, target);
      console.log(
        `Reverted to round ${target} as new round ${result.newRound} (${shortSha(result.commitSha)}).`,
      );
      return 0;
    }
    case 'concepts':
      return cmdConcepts(root, positional, flags);
    case 'gallery':
      return cmdGallery(root, positional, flags);
    case 'unlock': {
      const { state } = unlockReview(root);
      console.log(`Round ${state.round} unlocked (status: ${state.status}).`);
      return 0;
    }
    default:
      console.error(`Unknown command ${command}.`);
      console.error(HELP);
      return 2;
  }
}

const isMain = isDirectEntry(import.meta.url);
if (isMain) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error?.message ?? String(error));
      process.exit(1);
    },
  );
}
