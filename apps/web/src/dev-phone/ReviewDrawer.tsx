/**
 * Right-hand review studio drawer (360px, dev-only). Review tab: counts,
 * route-grouped moves/removals/added-shapes/pins with inline editing, the round
 * note, and sticky Approve / Send Feedback actions (screenshots are
 * captured and composited via `renderAnnotatedCanvas`). History tab:
 * rounds newest-first with lazy diff loading, before/annotated thumbnails,
 * and guarded revert. All backend calls fail gracefully into an inline
 * error banner — the drawer stays usable when the plugin is absent.
 */
import { useState } from 'react';
import type { ReactElement } from 'react';

import { renderAnnotatedCanvas } from './elementInspector';
import type {
  AddedShape,
  ElementIdentity,
  GitInfo,
  PinCategory,
  ReviewDraft,
  ReviewListenerInfo,
  ReviewPin,
  ReviewSelection,
  ReviewSelectionKind,
  ReviewTheme,
  RoundRecord,
  ScreenshotInput,
} from './reviewTypes';

export interface ReviewDrawerProps {
  tab: 'review' | 'history';
  onTabChange: (tab: 'review' | 'history') => void;
  onClose: () => void;
  draft: ReviewDraft;
  rounds: RoundRecord[];
  git: GitInfo;
  theme: ReviewTheme;
  currentRoute: string;
  selected: ReviewSelection;
  onSelect: (selection: ReviewSelection) => void;
  onNavigate: (route: string) => void;
  onGeneralNoteChange: (note: string) => void;
  onUpdatePin: (pin: ReviewPin) => void;
  onRemovePin: (id: string) => void;
  onRemoveEdit: (id: string) => void;
  onRemoveDelete: (id: string) => void;
  onUpdateAddition: (shape: AddedShape) => void;
  onRemoveAddition: (id: string) => void;
  onAfterRevert: () => void;
  onAgentPrompt: (prompt: string) => void;
  onFeedbackSubmitted?: (round: number) => void;
  listener?: ReviewListenerInfo | null;
}

interface FeedbackResponse {
  round: number;
  agentPrompt: string;
}

interface ApproveResponse {
  round: number;
  prSummary: string;
}

interface ScreenshotResponse {
  ok: boolean;
  dataUrl?: string;
  fallback?: boolean;
  reason?: string;
}

interface DiffInfo {
  round: number;
  commitSha: string | null;
  parentSha: string | null;
  diffStat: string;
  filesChanged: string[];
  diffText: string;
}

const PIN_CATEGORIES: PinCategory[] = ['change', 'remove', 'keep', 'note'];
type BusyAction = 'feedback' | 'approve' | 'revert' | null;

/** Server error message for a failed response, falling back to the status. */
async function responseErrorMessage(response: Response): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (data !== null && typeof data === 'object' && 'error' in data) {
      const parsed = data as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error !== '') return parsed.error;
    }
  } catch {
    /* non-JSON error body: fall through to the status below */
  }
  return `Request failed (${response.status})`;
}

/** POSTs JSON to a dev-review endpoint and returns the parsed body. */
async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await responseErrorMessage(response));
  return (await response.json()) as T;
}

/** GETs JSON from a dev-review endpoint and returns the parsed body. */
async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error(await responseErrorMessage(response));
  return (await response.json()) as T;
}

/** Signed delta label, e.g. `+12` / `-8`. */
function signed(value: number): string {
  return value > 0 ? `+${Math.round(value)}` : `${Math.round(value)}`;
}

/** Asset URL for a stored round screenshot (`before`/`annotated` paths). */
function assetUrl(path: string): string {
  const encoded = path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `/__dev-review/asset?path=${encoded}`;
}

/** Short commit SHA for display (7 chars), or an em dash when absent. */
function shortSha(sha: string | null): string {
  return sha !== null && sha !== '' ? sha.slice(0, 7) : '—';
}

/** Locale date-time label, falling back to the raw string. */
function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/** Display name for an edit/delete target identity. */
function targetLabel(target: ElementIdentity): string {
  return target.componentName ?? target.tagName;
}

export function ReviewDrawer(props: ReviewDrawerProps): ReactElement {
  const {
    tab,
    onTabChange,
    onClose,
    draft,
    rounds,
    git,
    theme,
    currentRoute,
    selected,
    onSelect,
    onNavigate,
    onGeneralNoteChange,
    onUpdatePin,
    onRemovePin,
    onRemoveEdit,
    onRemoveDelete,
    onUpdateAddition,
    onRemoveAddition,
    onAfterRevert,
    onAgentPrompt,
    onFeedbackSubmitted,
    listener,
  } = props;

  const [busy, setBusy] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedbackPrompt, setFeedbackPrompt] = useState<string | null>(null);
  const [feedbackDirect, setFeedbackDirect] = useState(false);
  const [approveSummary, setApproveSummary] = useState<string | null>(null);
  const [copied, setCopied] = useState<'prompt' | 'pr' | null>(null);
  const [expandedRound, setExpandedRound] = useState<number | null>(null);
  const [diffs, setDiffs] = useState<Record<number, DiffInfo>>({});
  const [diffLoading, setDiffLoading] = useState<number | null>(null);
  const [confirmRevertRound, setConfirmRevertRound] = useState<number | null>(null);

  const isSelected = (kind: ReviewSelectionKind, id: string): boolean =>
    selected !== null && selected.kind === kind && selected.id === id;

  /** Jumps the iframe to the item's route and selects/focuses it. */
  const focusItem = (kind: ReviewSelectionKind, id: string, route: string): void => {
    if (route !== currentRoute) onNavigate(route);
    onSelect({ kind, id });
  };

  const copyText = (text: string, kind: 'prompt' | 'pr'): void => {
    setError(null);
    const clipboard = navigator.clipboard;
    if (clipboard === undefined) {
      setError('Clipboard unavailable in this browser.');
      return;
    }
    clipboard
      .writeText(text)
      .then(() => setCopied(kind))
      .catch(() => setError('Copy failed — the browser refused clipboard access.'));
  };

  const sendFeedback = async (): Promise<void> => {
    setBusy('feedback');
    setError(null);
    setCopied(null);
    setFeedbackDirect(false);
    try {
      const additions = draft.additions ?? [];
      const routes = [
        ...new Set([
          ...draft.edits.map((edit) => edit.route),
          ...(draft.deletes ?? []).map((del) => del.route),
          ...additions.map((addition) => addition.route),
          ...draft.pins.map((pin) => pin.route),
        ]),
      ];
      const touchedRoutes = routes.length > 0 ? routes : [currentRoute];
      const screenshots: ScreenshotInput[] = [];
      for (const route of touchedRoutes) {
        let before: string | null = null;
        try {
          const shot = await postJson<ScreenshotResponse>('/__dev-review/screenshot', {
            route,
            theme,
          });
          if (shot.ok && shot.dataUrl !== undefined) before = shot.dataUrl;
        } catch {
          before = null;
        }
        const annotated = await renderAnnotatedCanvas(before, {
          edits: draft.edits,
          deletes: draft.deletes ?? [],
          pins: draft.pins,
          additions,
          route,
        });
        screenshots.push({
          route,
          theme,
          beforeDataUrl: before ?? annotated,
          annotatedDataUrl: annotated,
        });
      }
      const result = await postJson<FeedbackResponse>('/__dev-review/feedback', {
        round: draft.round > 0 ? draft.round : undefined,
        generalNote: draft.generalNote,
        edits: draft.edits,
        deletes: draft.deletes ?? [],
        additions,
        pins: draft.pins,
        screenshots,
      });
      setFeedbackPrompt(result.agentPrompt);
      setFeedbackDirect(listener !== null && listener !== undefined);
      onAgentPrompt(result.agentPrompt);
      onFeedbackSubmitted?.(result.round);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sending feedback failed.');
    } finally {
      setBusy(null);
    }
  };

  const approveRound = async (): Promise<void> => {
    setBusy('approve');
    setError(null);
    setCopied(null);
    try {
      const result = await postJson<ApproveResponse>('/__dev-review/approve', {
        round: draft.round > 0 ? draft.round : undefined,
      });
      setApproveSummary(result.prSummary);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Approving the round failed.');
    } finally {
      setBusy(null);
    }
  };

  const loadDiff = (round: number): void => {
    setDiffLoading(round);
    setError(null);
    getJson<DiffInfo>(`/__dev-review/diff?round=${round}`)
      .then((diff) => setDiffs((prev) => ({ ...prev, [round]: diff })))
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : 'Loading the diff failed.'),
      )
      .finally(() => setDiffLoading(null));
  };

  const toggleRound = (round: number): void => {
    if (expandedRound === round) {
      setExpandedRound(null);
      return;
    }
    setExpandedRound(round);
    setConfirmRevertRound(null);
    if (diffs[round] === undefined) loadDiff(round);
  };

  const revertRound = (round: number): void => {
    setBusy('revert');
    setError(null);
    postJson<unknown>('/__dev-review/revert', { round })
      .then(() => {
        setConfirmRevertRound(null);
        onAfterRevert();
      })
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : 'Reverting failed.'),
      )
      .finally(() => setBusy(null));
  };

  const additions = draft.additions ?? [];
  const routes = [
    ...new Set([
      ...draft.edits.map((edit) => edit.route),
      ...(draft.deletes ?? []).map((del) => del.route),
      ...additions.map((addition) => addition.route),
      ...draft.pins.map((pin) => pin.route),
    ]),
  ];
  const hasItems =
    draft.edits.length + (draft.deletes ?? []).length + additions.length + draft.pins.length > 0;
  const sortedRounds = [...rounds].sort((a, b) => b.round - a.round);
  const revertBlockedReason = !git.isClean
    ? 'Working tree has uncommitted changes.'
    : git.isMainBranch
      ? 'Cannot revert while on the main branch.'
      : null;

  return (
    <aside className="bm-rev-drawer" aria-label="Visual review">
      <div className="bm-rev-drawer-head">
        <div className="bm-rev-tabs" role="tablist" aria-label="Review drawer">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'review'}
            className={tab === 'review' ? 'is-active' : undefined}
            onClick={() => onTabChange('review')}
          >
            Review
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            className={tab === 'history' ? 'is-active' : undefined}
            onClick={() => onTabChange('history')}
          >
            History
          </button>
        </div>
        <button
          type="button"
          className="bm-rev-icon-btn"
          aria-label="Close drawer"
          onClick={onClose}
        >
          ✕
        </button>
      </div>

      {tab === 'review' ? (
        <>
          <div className="bm-rev-drawer-body">
            <div className="bm-rev-counts" role="status">
              <span>{draft.edits.length} moves/resizes</span>
              <span aria-hidden="true">·</span>
              <span>{(draft.deletes ?? []).length} removals</span>
              <span aria-hidden="true">·</span>
              <span>{additions.length} added shapes</span>
              <span aria-hidden="true">·</span>
              <span>{draft.pins.length} pins</span>
            </div>

            {!hasItems ? (
              <p className="bm-rev-empty">
                No moves/resizes, removals, added shapes or pins yet. Press <strong>E</strong> to
                move, resize or remove elements, <strong>A</strong> to add a basic shape,{' '}
                <strong>P</strong> to drop a pin.
              </p>
            ) : (
              routes.map((route) => (
                <section key={route} className="bm-rev-route-group">
                  <h3 className="bm-rev-route-title" title={route}>
                    {route}
                  </h3>
                  {draft.edits
                    .filter((edit) => edit.route === route)
                    .map((edit) => (
                      <div
                        key={edit.id}
                        className={`bm-rev-item${isSelected('edit', edit.id) ? ' is-selected' : ''}`}
                      >
                        <button
                          type="button"
                          className="bm-rev-item-main"
                          onClick={() => focusItem('edit', edit.id, route)}
                        >
                          <span className="bm-rev-item-name">{targetLabel(edit.target)}</span>
                          <span className="bm-rev-item-meta" title={edit.target.selector}>
                            {edit.target.selector}
                          </span>
                          <span className="bm-rev-item-delta">
                            {`dx:${signed(edit.dx)} dy:${signed(edit.dy)} dw:${signed(edit.dw)} dh:${signed(edit.dh)}`}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="bm-rev-item-remove"
                          aria-label={`Remove edit on ${targetLabel(edit.target)}`}
                          onClick={() => {
                            onRemoveEdit(edit.id);
                            if (isSelected('edit', edit.id)) onSelect(null);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  {(draft.deletes ?? []).filter((del) => del.route === route).length > 0 ? (
                    <h4 className="bm-rev-route-title">Marked for removal</h4>
                  ) : null}
                  {(draft.deletes ?? [])
                    .filter((del) => del.route === route)
                    .map((del) => (
                      <div
                        key={del.id}
                        className={`bm-rev-item is-delete${isSelected('delete', del.id) ? ' is-selected' : ''}`}
                      >
                        <button
                          type="button"
                          className="bm-rev-item-main"
                          onClick={() => focusItem('delete', del.id, route)}
                        >
                          <span className="bm-rev-item-name">
                            {targetLabel(del.target)}{' '}
                            <span className="bm-rev-tag-remove">REMOVE</span>
                          </span>
                          <span className="bm-rev-item-meta" title={del.target.selector}>
                            {del.target.selector}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="bm-rev-item-remove"
                          aria-label={`Undo removal of ${targetLabel(del.target)}`}
                          onClick={() => {
                            onRemoveDelete(del.id);
                            if (isSelected('delete', del.id)) onSelect(null);
                          }}
                        >
                          Undo
                        </button>
                      </div>
                    ))}
                  {additions
                    .filter((addition) => addition.route === route)
                    .map((addition) => (
                      <div
                        key={addition.id}
                        className={`bm-rev-item is-addition${isSelected('addition', addition.id) ? ' is-selected' : ''}`}
                      >
                        <span className="bm-rev-shape-badge">
                          ADD {addition.shape.toUpperCase()}
                        </span>
                        <button
                          type="button"
                          className="bm-rev-item-main"
                          onClick={() => focusItem('addition', addition.id, route)}
                        >
                          <span className="bm-rev-item-name">
                            {addition.label.trim() !== ''
                              ? addition.label
                              : `Added ${addition.shape}`}
                          </span>
                          <span className="bm-rev-item-meta">
                            {`${Math.round(addition.rect.x)}, ${Math.round(addition.rect.y)} · ${Math.round(addition.rect.width)}×${Math.round(addition.rect.height)}`}
                          </span>
                        </button>
                        <input
                          key={addition.id}
                          type="text"
                          className="bm-rev-addition-label-input"
                          defaultValue={addition.label}
                          placeholder="What should the AI design here?"
                          aria-label={`Purpose for added ${addition.shape}`}
                          onBlur={(event) => {
                            if (event.target.value !== addition.label) {
                              onUpdateAddition({ ...addition, label: event.target.value });
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="bm-rev-item-remove"
                          aria-label={`Delete added ${addition.shape}`}
                          onClick={() => {
                            onRemoveAddition(addition.id);
                            if (isSelected('addition', addition.id)) onSelect(null);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  {draft.pins
                    .filter((pin) => pin.route === route)
                    .map((pin) => (
                      <div
                        key={pin.id}
                        className={`bm-rev-item is-pin${isSelected('pin', pin.id) ? ' is-selected' : ''}`}
                      >
                        <span className="bm-rev-pin-badge is-static" data-category={pin.category}>
                          {pin.number}
                        </span>
                        <button
                          type="button"
                          className="bm-rev-item-main"
                          onClick={() => focusItem('pin', pin.id, route)}
                        >
                          <span className="bm-rev-item-name">
                            {pin.target?.componentName ?? pin.target?.tagName ?? 'Pin'}
                          </span>
                          <span className="bm-rev-item-meta">
                            {pin.target?.selector ?? `${Math.round(pin.x)}, ${Math.round(pin.y)}`}
                          </span>
                        </button>
                        <select
                          aria-label={`Category for pin ${pin.number}`}
                          value={pin.category}
                          onChange={(event) =>
                            onUpdatePin({
                              ...pin,
                              category: event.target.value as PinCategory,
                            })
                          }
                        >
                          {PIN_CATEGORIES.map((category) => (
                            <option key={category} value={category}>
                              {category[0]?.toUpperCase()}
                              {category.slice(1)}
                            </option>
                          ))}
                        </select>
                        <input
                          key={pin.id}
                          type="text"
                          defaultValue={pin.comment}
                          placeholder="Comment…"
                          aria-label={`Comment for pin ${pin.number}`}
                          onBlur={(event) => {
                            if (event.target.value !== pin.comment) {
                              onUpdatePin({ ...pin, comment: event.target.value });
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="bm-rev-item-remove"
                          aria-label={`Delete pin ${pin.number}`}
                          onClick={() => {
                            onRemovePin(pin.id);
                            if (isSelected('pin', pin.id)) onSelect(null);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                </section>
              ))
            )}

            <label className="bm-rev-note-label" htmlFor="bm-rev-general-note">
              Round notes
            </label>
            <textarea
              id="bm-rev-general-note"
              className="bm-rev-note"
              rows={3}
              value={draft.generalNote}
              placeholder="Notes for the agent (applies to the whole round)…"
              onChange={(event) => onGeneralNoteChange(event.target.value)}
            />
          </div>

          <div className="bm-rev-drawer-foot">
            {listener !== null && listener !== undefined ? (
              <div className="bm-rev-listener-status" role="status">
                <span className="bm-rev-listener-dot" aria-hidden="true" />
                {`Connected to AI session (${listener.agent}) — Send Feedback delivers directly`}
              </div>
            ) : (
              <p className="bm-rev-listener-hint bm-rev-hint">
                Copy prompt to paste into your AI chat, or have your agent run pnpm review wait
                --next
              </p>
            )}
            {error !== null ? (
              <div className="bm-rev-banner is-error" role="alert">
                {error}
              </div>
            ) : null}
            {feedbackPrompt !== null ? (
              <div className="bm-rev-banner is-success">
                <span>
                  {feedbackDirect
                    ? 'Sent directly to your AI session!'
                    : `Feedback sent (Round ${draft.round}).`}
                </span>
                <button type="button" onClick={() => copyText(feedbackPrompt, 'prompt')}>
                  {copied === 'prompt' ? 'Copied ✓' : 'Copy Agent Prompt'}
                </button>
              </div>
            ) : null}
            {approveSummary !== null ? (
              <div className="bm-rev-banner is-success">
                <span>Round {draft.round} approved.</span>
                <button type="button" onClick={() => copyText(approveSummary, 'pr')}>
                  {copied === 'pr' ? 'Copied ✓' : 'Copy PR Summary'}
                </button>
              </div>
            ) : null}
            <button
              type="button"
              className="bm-rev-btn is-approve"
              disabled={busy !== null}
              onClick={() => void approveRound()}
            >
              {busy === 'approve' ? 'Approving…' : 'Approve Round'}
            </button>
            <button
              type="button"
              className="bm-rev-btn is-primary"
              disabled={busy !== null}
              onClick={() => void sendFeedback()}
            >
              {busy === 'feedback' ? 'Sending…' : 'Send Feedback'}
            </button>
          </div>
        </>
      ) : (
        <div className="bm-rev-drawer-body">
          {error !== null ? (
            <div className="bm-rev-banner is-error" role="alert">
              {error}
            </div>
          ) : null}
          {sortedRounds.length === 0 ? (
            <p className="bm-rev-empty">No rounds yet. Send feedback to start round 1.</p>
          ) : (
            sortedRounds.map((round) => {
              const expanded = expandedRound === round.round;
              const diff = diffs[round.round];
              return (
                <section key={round.round} className="bm-rev-round">
                  <button
                    type="button"
                    className="bm-rev-round-head"
                    aria-expanded={expanded}
                    onClick={() => toggleRound(round.round)}
                  >
                    <span className="bm-rev-round-badge" data-status={round.status}>
                      {round.status}
                    </span>
                    <span className="bm-rev-round-main">
                      <span className="bm-rev-round-title">Round {round.round}</span>
                      <span className="bm-rev-round-summary">
                        {round.summary || 'No summary yet'}
                      </span>
                      <span className="bm-rev-round-meta">
                        {round.agent ?? '—'} · {shortSha(round.commitSha)} ·{' '}
                        {formatWhen(round.createdAt)}
                      </span>
                    </span>
                    <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
                  </button>
                  {expanded ? (
                    <div className="bm-rev-round-detail">
                      {diffLoading === round.round ? (
                        <p className="bm-rev-empty">Loading diff…</p>
                      ) : diff !== undefined ? (
                        <>
                          {diff.diffStat !== '' ? (
                            <pre className="bm-rev-diffstat">{diff.diffStat}</pre>
                          ) : null}
                          {diff.filesChanged.length > 0 ? (
                            <ul className="bm-rev-files">
                              {diff.filesChanged.map((file) => (
                                <li key={file}>{file}</li>
                              ))}
                            </ul>
                          ) : (
                            <p className="bm-rev-empty">No file changes recorded.</p>
                          )}
                          {diff.diffText !== '' ? (
                            <details>
                              <summary>Full diff</summary>
                              <pre className="bm-rev-difftext">{diff.diffText}</pre>
                            </details>
                          ) : null}
                        </>
                      ) : (
                        <p className="bm-rev-empty">Diff unavailable.</p>
                      )}

                      {round.screenshots.length > 0 ? (
                        <div className="bm-rev-shots">
                          {round.screenshots.map((shot, index) => (
                            <div key={`${shot.route}-${index}`} className="bm-rev-shot-pair">
                              <div className="bm-rev-shot-caption">
                                {shot.route}
                                {shot.theme !== undefined ? ` · ${shot.theme}` : ''}
                              </div>
                              <div className="bm-rev-shot-row">
                                {shot.beforePath ? (
                                  <button
                                    type="button"
                                    className="bm-rev-shot"
                                    onClick={() =>
                                      window.open(assetUrl(shot.beforePath ?? ''), '_blank')
                                    }
                                  >
                                    <img
                                      src={assetUrl(shot.beforePath)}
                                      alt={`Before — ${shot.route}`}
                                    />
                                    <span>Before</span>
                                  </button>
                                ) : (
                                  <span className="bm-rev-shot is-missing">No before shot</span>
                                )}
                                {shot.annotatedPath ? (
                                  <button
                                    type="button"
                                    className="bm-rev-shot"
                                    onClick={() =>
                                      window.open(assetUrl(shot.annotatedPath ?? ''), '_blank')
                                    }
                                  >
                                    <img
                                      src={assetUrl(shot.annotatedPath)}
                                      alt={`Annotated — ${shot.route}`}
                                    />
                                    <span>Annotated</span>
                                  </button>
                                ) : (
                                  <span className="bm-rev-shot is-missing">No annotated shot</span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="bm-rev-empty">No screenshots for this round.</p>
                      )}

                      {confirmRevertRound === round.round ? (
                        <div className="bm-rev-revert-confirm">
                          <span>Revert the branch to Round {round.round}?</span>
                          <button
                            type="button"
                            className="is-danger"
                            disabled={busy !== null}
                            onClick={() => revertRound(round.round)}
                          >
                            {busy === 'revert' ? 'Reverting…' : 'Confirm revert'}
                          </button>
                          <button type="button" onClick={() => setConfirmRevertRound(null)}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="bm-rev-btn is-danger-ghost"
                            disabled={revertBlockedReason !== null || busy !== null}
                            title={revertBlockedReason ?? undefined}
                            onClick={() => setConfirmRevertRound(round.round)}
                          >
                            Revert to Round {round.round}
                          </button>
                          {revertBlockedReason !== null ? (
                            <span className="bm-rev-hint">{revertBlockedReason}</span>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </section>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
}
