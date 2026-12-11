/**
 * "Design 3 Concepts" window (dev-only). The reviewer describes a screen
 * and the connected AI agent designs 3 frontend-only screenshots: request
 * → waiting (cancel always available) → pick one of the 3, give opinions
 * to regenerate, select one to send to the agent, or cancel at any time.
 * State comes from the `/__dev-review/concepts/*` backend (props, kept in
 * sync by the shell over SSE); every POST is bounded by a 15s
 * AbortController timeout and failures land in an inline error banner.
 * Closing the window never cancels an active generation; Escape closes
 * the zoom lightbox first, then the window.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';

import { getReviewStrings, useReviewLang } from './reviewI18n';
import type { ReviewLang } from './reviewI18n';
import type {
  DesignConceptOption,
  DesignConceptTarget,
  DesignConceptsState,
  ReviewListenerInfo,
  ReviewTheme,
} from './reviewTypes';

export interface DesignConceptsModalProps {
  /** Reviewer language; falls back to the stored choice when omitted. */
  lang?: ReviewLang;
  concepts: DesignConceptsState;
  /** Current iframe route, sent with a new design request. */
  route: string;
  /** Current studio theme, sent with a new design request. */
  theme: ReviewTheme;
  listener: ReviewListenerInfo | null;
  onClose: () => void;
  onConceptsChange: (next: DesignConceptsState) => void;
}

const CONCEPTS_REQUEST_URL = '/__dev-review/concepts/request';
const CONCEPTS_FEEDBACK_URL = '/__dev-review/concepts/feedback';
const CONCEPTS_SELECT_URL = '/__dev-review/concepts/select';
const CONCEPTS_CANCEL_URL = '/__dev-review/concepts/cancel';
const CONCEPTS_RESET_URL = '/__dev-review/concepts/reset';
const POST_TIMEOUT_MS = 15_000;

type BusyAction = 'request' | 'feedback' | 'select' | 'cancel' | 'reset' | null;

/** Asset URL for a concepts screenshot (same encoding as the shell's). */
function assetUrl(path: string, version?: string): string {
  const encoded = path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  const v = version !== undefined && version !== '' ? `&v=${encodeURIComponent(version)}` : '';
  return `/__dev-review/asset?path=${encoded}${v}`;
}

/** Server error message for a failed response, falling back to `fallback`. */
async function responseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (data !== null && typeof data === 'object' && 'error' in data) {
      const parsed = data as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error !== '') return parsed.error;
    }
  } catch {
    /* non-JSON error body: fall through to the fallback below */
  }
  return fallback;
}

/**
 * POSTs JSON to a concepts endpoint and returns the updated state when the
 * response carries one. Bounded by an AbortController timeout (15s) so a
 * stalled connection can never leave the caller hanging.
 */
async function postConcepts(
  url: string,
  body: unknown,
  fallback: string,
  timeoutMessage: string,
): Promise<DesignConceptsState | null> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, POST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(await responseErrorMessage(response, fallback));
    const data: unknown = await response.json().catch(() => null);
    const concepts =
      data !== null && typeof data === 'object'
        ? (data as { concepts?: DesignConceptsState }).concepts
        : undefined;
    return concepts ?? null;
  } catch (caught) {
    if (timedOut) throw new Error(timeoutMessage, { cause: caught });
    throw caught;
  } finally {
    clearTimeout(timer);
  }
}

/** The selected option's design, from the current set or the history. */
function findConceptOption(
  concepts: DesignConceptsState,
  index: 1 | 2 | 3,
): DesignConceptOption | null {
  const current = concepts.options.find((option) => option.index === index);
  if (current !== undefined) return current;
  for (let i = concepts.history.length - 1; i >= 0; i -= 1) {
    const iteration = concepts.history[i];
    if (iteration === undefined) continue;
    const found = iteration.options.find((option) => option.index === index);
    if (found !== undefined) return found;
  }
  return null;
}

export function DesignConceptsModal(props: DesignConceptsModalProps): ReactElement {
  const { concepts, route, theme, listener, onClose, onConceptsChange } = props;
  const [storedLang] = useReviewLang();
  const t = getReviewStrings(props.lang ?? storedLang);

  const [prompt, setPrompt] = useState(() => concepts.prompt);
  const [target, setTarget] = useState<DesignConceptTarget>(() => concepts.target ?? 'redesign');
  // Pick, feedback and zoom belong to one ready iteration: tag each with
  // the concepts key it was set under and derive the effective value, so
  // a fresh set of options (new key) drops stale local state by derivation
  // instead of resetting it in an effect. Zoom also keys on status, so
  // leaving `ready` closes the lightbox by derivation too.
  const readyKey = `${concepts.id ?? ''}:${concepts.iteration}`;
  const zoomKey = `${readyKey}:${concepts.status}`;
  const [feedbackState, setFeedbackState] = useState<{ key: string; text: string }>({
    key: '',
    text: '',
  });
  const feedback = feedbackState.key === readyKey ? feedbackState.text : '';
  const setFeedback = useCallback(
    (text: string): void => setFeedbackState({ key: readyKey, text }),
    [readyKey],
  );
  const [pickedState, setPickedState] = useState<{ key: string; value: 1 | 2 | 3 | null }>({
    key: '',
    value: null,
  });
  const pickedOption = pickedState.key === readyKey ? pickedState.value : null;
  const setPickedOption = useCallback(
    (value: 1 | 2 | 3 | null): void => setPickedState({ key: readyKey, value }),
    [readyKey],
  );
  const [zoomState, setZoomState] = useState<{
    key: string;
    option: DesignConceptOption | null;
  }>({ key: '', option: null });
  const zoomed = zoomState.key === zoomKey ? zoomState.option : null;
  const setZoomed = useCallback(
    (option: DesignConceptOption | null): void => setZoomState({ key: zoomKey, option }),
    [zoomKey],
  );
  const [busy, setBusy] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);

  // Escape closes the zoom lightbox first, then the window. Closing never
  // cancels an active generation (only the Cancel actions POST cancel).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      if (zoomed !== null) setZoomed(null);
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomed, onClose, setZoomed]);

  /** Runs one concepts POST; successes update the shell-held state. */
  const run = async (
    action: Exclude<BusyAction, null>,
    url: string,
    body: unknown,
    fallback: string,
    afterSuccess?: () => void,
  ): Promise<void> => {
    if (busy !== null) return;
    setBusy(action);
    setError(null);
    try {
      const next = await postConcepts(url, body, fallback, t.conceptsTimeout);
      if (next !== null) onConceptsChange(next);
      afterSuccess?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : fallback);
    } finally {
      setBusy(null);
    }
  };

  const handleGenerate = (): void => {
    const text = prompt.trim();
    if (text === '') return;
    void run(
      'request',
      CONCEPTS_REQUEST_URL,
      { prompt: text, route, theme, target },
      t.conceptsRequestFailed,
    );
  };

  const handleRegenerate = (): void => {
    const text = feedback.trim();
    if (text === '') return;
    void run(
      'feedback',
      CONCEPTS_FEEDBACK_URL,
      { feedback: text, preferredOption: pickedOption },
      t.conceptsFeedbackFailed,
      () => setFeedback(''),
    );
  };

  const handleSelect = (): void => {
    if (pickedOption === null) return;
    void run(
      'select',
      CONCEPTS_SELECT_URL,
      { option: pickedOption, note: feedback.trim() },
      t.conceptsSelectFailed,
    );
  };

  const handleCancelRun = (): void => {
    void run('cancel', CONCEPTS_CANCEL_URL, {}, t.conceptsCancelFailed, onClose);
  };

  const handleReset = (closeAfter: boolean): void => {
    void run('reset', CONCEPTS_RESET_URL, {}, t.conceptsResetFailed, () => {
      setPrompt('');
      setTarget('redesign');
      setFeedback('');
      setPickedOption(null);
      if (closeAfter) onClose();
    });
  };

  const status = concepts.status;
  const agent = listener?.agent ?? concepts.agent;
  const contextRoute = concepts.id !== null ? concepts.route : route;
  const contextTheme: ReviewTheme = concepts.id !== null ? concepts.theme : theme;
  const themeLabel = contextTheme === 'dark' ? t.dark : t.light;
  const isBusy = busy !== null;
  const selectedDesign =
    concepts.selectedOption !== null ? findConceptOption(concepts, concepts.selectedOption) : null;
  const waitingTitle =
    status === 'regenerating'
      ? agent !== null && agent !== ''
        ? t.conceptsRegeneratingWithAgent(agent)
        : t.conceptsRegenerating
      : agent !== null && agent !== ''
        ? t.conceptsDesigningWithAgent(agent)
        : t.conceptsDesigning;
  const promptStrip =
    concepts.prompt !== '' ? (
      <div className="bm-concepts-prompt-strip">
        <span className="bm-concepts-strip-label">{t.conceptsYourPrompt}</span>
        <span>{concepts.prompt}</span>
      </div>
    ) : null;
  return (
    <div className="bm-concepts-backdrop">
      <div
        className="bm-concepts-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t.conceptsTitle}
      >
        <div className="bm-concepts-head">
          <span className="bm-concepts-title">{t.conceptsTitle}</span>
          <span className="bm-concepts-context" title={`${contextRoute} · ${contextTheme}`}>
            {contextRoute} · {themeLabel}
          </span>
          {status !== 'idle' ? (
            <span className="bm-concepts-target-badge">
              {concepts.target === 'new_page'
                ? t.conceptsTargetBadgeNewPage
                : t.conceptsTargetBadgeRedesign(contextRoute)}
            </span>
          ) : null}
          {concepts.iteration > 0 ? (
            <span className="bm-concepts-iteration">{t.conceptsIteration(concepts.iteration)}</span>
          ) : null}
          <button
            type="button"
            className="bm-concepts-close"
            aria-label={t.conceptsCloseAria}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        {error !== null ? (
          <div className="bm-concepts-error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="bm-concepts-body">
          {status === 'idle' || status === 'cancelled' ? (
            <>
              {status === 'cancelled' ? (
                <p className="bm-concepts-hint">{t.conceptsCancelledHint}</p>
              ) : null}
              <span className="bm-concepts-label" id="bm-concepts-target-question">
                {t.conceptsTargetQuestion}
              </span>
              <div
                className="bm-concepts-targets"
                role="radiogroup"
                aria-labelledby="bm-concepts-target-question"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={target === 'redesign'}
                  className={`bm-concepts-target${target === 'redesign' ? ' is-selected' : ''}`}
                  onClick={() => setTarget('redesign')}
                >
                  <span className="bm-concepts-target-title">{t.conceptsTargetRedesign}</span>
                  <span className="bm-concepts-target-subtitle">{route}</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={target === 'new_page'}
                  className={`bm-concepts-target${target === 'new_page' ? ' is-selected' : ''}`}
                  onClick={() => setTarget('new_page')}
                >
                  <span className="bm-concepts-target-title">{t.conceptsTargetNewPage}</span>
                  <span className="bm-concepts-target-subtitle">
                    {t.conceptsTargetNewPageSubtitle}
                  </span>
                </button>
              </div>
              <label className="bm-concepts-label" htmlFor="bm-concepts-prompt">
                {t.conceptsPromptLabel}
              </label>
              <textarea
                id="bm-concepts-prompt"
                className="bm-concepts-textarea"
                rows={4}
                autoFocus
                value={prompt}
                placeholder={t.conceptsPromptPlaceholder}
                onChange={(event) => setPrompt(event.target.value)}
              />
              {listener !== null ? (
                <p className="bm-concepts-hint">{t.conceptsAgentConnected(listener.agent)}</p>
              ) : (
                <p className="bm-concepts-hint">{t.conceptsAiHint}</p>
              )}
            </>
          ) : null}
          {status === 'requested' || status === 'regenerating' ? (
            <>
              <div className="bm-concepts-waiting" role="status" aria-live="polite">
                <span className="bm-concepts-waiting-dot" aria-hidden="true" />
                <span className="bm-concepts-waiting-title">{waitingTitle}</span>
              </div>
              {promptStrip}
              {status === 'regenerating' && concepts.feedback !== '' ? (
                <div className="bm-concepts-prompt-strip">
                  <span className="bm-concepts-strip-label">{t.conceptsYourFeedback}</span>
                  <span>{concepts.feedback}</span>
                </div>
              ) : null}
              {listener === null ? <p className="bm-concepts-hint">{t.conceptsAiHint}</p> : null}
              <div className="bm-concepts-grid">
                {([1, 2, 3] as const).map((index) => {
                  const readyOption = (concepts.partialOptions ?? []).find(
                    (option) => option.index === index,
                  );
                  if (readyOption === undefined) {
                    return (
                      <article key={index} className="bm-concepts-card is-pending">
                        <span className="bm-concepts-card-top">
                          <span className="bm-concepts-option-badge">
                            {t.conceptsOptionLabel(index)}
                          </span>
                        </span>
                        <span className="bm-concepts-card-pending-frame">
                          <span className="bm-concepts-pending-dot" aria-hidden="true" />
                          <span>{t.conceptsSlotGenerating(index)}</span>
                        </span>
                      </article>
                    );
                  }
                  return (
                    <article key={index} className="bm-concepts-card">
                      <span className="bm-concepts-card-top">
                        <span className="bm-concepts-option-badge">
                          {t.conceptsOptionLabel(index)}
                        </span>
                      </span>
                      <span className="bm-concepts-card-imgwrap">
                        <img
                          src={assetUrl(readyOption.imagePath, concepts.updatedAt)}
                          alt={t.conceptsOptionImageAlt(index, readyOption.title)}
                          loading="lazy"
                        />
                      </span>
                      <span className="bm-concepts-card-title">{readyOption.title}</span>
                      {readyOption.description !== '' ? (
                        <span className="bm-concepts-card-desc">{readyOption.description}</span>
                      ) : null}
                      <button
                        type="button"
                        className="bm-concepts-zoom"
                        aria-label={t.conceptsZoomAria(index)}
                        onClick={() => setZoomed(readyOption)}
                      >
                        🔍 {t.conceptsZoom}
                      </button>
                    </article>
                  );
                })}
              </div>
              {status === 'regenerating' && concepts.options.length === 3 ? (
                <div className="bm-concepts-prev">
                  <span className="bm-concepts-label">{t.conceptsPreviousDesigns}</span>
                  <div className="bm-concepts-prev-row">
                    {concepts.options.map((option) => (
                      <figure key={option.index} className="bm-concepts-prev-item">
                        <img
                          src={assetUrl(option.imagePath, concepts.updatedAt)}
                          alt={t.conceptsOptionImageAlt(option.index, option.title)}
                          loading="lazy"
                        />
                        <figcaption>{t.conceptsOptionLabel(option.index)}</figcaption>
                      </figure>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
          {status === 'ready' ? (
            <>
              {promptStrip}
              <div className="bm-concepts-grid">
                {concepts.options.map((option) => {
                  const picked = pickedOption === option.index;
                  return (
                    <article
                      key={option.index}
                      className={`bm-concepts-card${picked ? ' is-picked' : ''}`}
                    >
                      <button
                        type="button"
                        className="bm-concepts-card-pick"
                        aria-pressed={picked}
                        aria-label={
                          picked
                            ? t.conceptsPickedAria(option.index)
                            : t.conceptsPickAria(option.index)
                        }
                        onClick={() => setPickedOption(picked ? null : option.index)}
                      >
                        <span className="bm-concepts-card-top">
                          <span className="bm-concepts-option-badge">
                            {t.conceptsOptionLabel(option.index)}
                          </span>
                          {picked ? (
                            <span className="bm-concepts-check" aria-hidden="true">
                              ✓
                            </span>
                          ) : null}
                        </span>
                        <span className="bm-concepts-card-imgwrap">
                          <img
                            src={assetUrl(option.imagePath, concepts.updatedAt)}
                            alt={t.conceptsOptionImageAlt(option.index, option.title)}
                            loading="lazy"
                          />
                        </span>
                        <span className="bm-concepts-card-title">{option.title}</span>
                        {option.description !== '' ? (
                          <span className="bm-concepts-card-desc">{option.description}</span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        className="bm-concepts-zoom"
                        aria-label={t.conceptsZoomAria(option.index)}
                        onClick={() => setZoomed(option)}
                      >
                        🔍 {t.conceptsZoom}
                      </button>
                    </article>
                  );
                })}
              </div>
              <div className="bm-concepts-none-row">
                <button
                  type="button"
                  className={`bm-concepts-none${pickedOption === null ? ' is-picked' : ''}`}
                  aria-pressed={pickedOption === null}
                  onClick={() => setPickedOption(null)}
                >
                  <span>{t.conceptsNoneOption}</span>
                  {pickedOption === null ? (
                    <span className="bm-concepts-check" aria-hidden="true">
                      ✓
                    </span>
                  ) : null}
                </button>
              </div>
              <div className="bm-concepts-feedback">
                <label className="bm-concepts-label" htmlFor="bm-concepts-feedback">
                  {t.conceptsFeedbackLabel}
                </label>
                <textarea
                  id="bm-concepts-feedback"
                  className="bm-concepts-textarea"
                  rows={3}
                  value={feedback}
                  placeholder={t.conceptsFeedbackPlaceholder}
                  onChange={(event) => setFeedback(event.target.value)}
                />
                {pickedOption !== null ? (
                  <p className="bm-concepts-hint">{t.conceptsPreferredNote(pickedOption)}</p>
                ) : (
                  <p className="bm-concepts-hint">{t.conceptsNoneSelectedNote}</p>
                )}
              </div>
            </>
          ) : null}
          {status === 'selected' ? (
            <div className="bm-concepts-selected">
              {selectedDesign !== null ? (
                <img
                  className="bm-concepts-selected-img"
                  src={assetUrl(selectedDesign.imagePath, concepts.updatedAt)}
                  alt={t.conceptsOptionImageAlt(selectedDesign.index, selectedDesign.title)}
                />
              ) : null}
              <div className="bm-concepts-selected-text">
                {selectedDesign !== null ? (
                  <span className="bm-concepts-selected-title">{selectedDesign.title}</span>
                ) : null}
                {concepts.selectedOption !== null ? (
                  <span className="bm-concepts-selected-msg">
                    {t.conceptsSelectedSent(concepts.selectedOption)}
                  </span>
                ) : null}
                {concepts.selectionNote !== '' ? (
                  <span className="bm-concepts-selected-note">{concepts.selectionNote}</span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
        <div className="bm-concepts-foot">
          {status === 'idle' || status === 'cancelled' ? (
            <>
              <button
                type="button"
                className="bm-devphone-btn"
                disabled={isBusy}
                onClick={() => {
                  if (status === 'cancelled') handleReset(true);
                  else onClose();
                }}
              >
                {t.cancel}
              </button>
              <span className="bm-concepts-foot-actions">
                <button
                  type="button"
                  className="bm-devphone-btn is-accent"
                  disabled={prompt.trim() === '' || isBusy}
                  onClick={handleGenerate}
                >
                  {t.conceptsGenerate}
                </button>
              </span>
            </>
          ) : status === 'requested' || status === 'regenerating' ? (
            <button
              type="button"
              className="bm-devphone-btn"
              disabled={isBusy}
              onClick={handleCancelRun}
            >
              {t.cancel}
            </button>
          ) : status === 'ready' ? (
            <>
              <button
                type="button"
                className="bm-devphone-btn"
                disabled={isBusy}
                onClick={handleCancelRun}
              >
                {t.cancel}
              </button>
              <span className="bm-concepts-foot-actions">
                <button
                  type="button"
                  className={`bm-devphone-btn${
                    pickedOption === null && feedback.trim() !== '' ? ' is-accent' : ''
                  }`}
                  disabled={feedback.trim() === '' || isBusy}
                  onClick={handleRegenerate}
                >
                  {t.conceptsRegenerate}
                </button>
                {pickedOption !== null ? (
                  <button
                    type="button"
                    className="bm-devphone-btn is-accent"
                    disabled={isBusy}
                    onClick={handleSelect}
                  >
                    {t.conceptsSelectOption(pickedOption)}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="bm-devphone-btn"
                    disabled={isBusy}
                    onClick={handleCancelRun}
                  >
                    {t.conceptsChooseNone}
                  </button>
                )}
              </span>
            </>
          ) : (
            <>
              <button type="button" className="bm-devphone-btn" disabled={isBusy} onClick={onClose}>
                {t.conceptsClose}
              </button>
              <span className="bm-concepts-foot-actions">
                <button
                  type="button"
                  className="bm-devphone-btn is-accent"
                  disabled={isBusy}
                  onClick={() => handleReset(false)}
                >
                  {t.conceptsStartNew}
                </button>
              </span>
            </>
          )}
        </div>
        {zoomed !== null ? (
          <div
            className="bm-concepts-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={t.conceptsZoomAria(zoomed.index)}
            onClick={() => setZoomed(null)}
          >
            <button
              type="button"
              className="bm-devphone-btn bm-concepts-lightbox-close"
              aria-label={t.conceptsCloseAria}
              onClick={() => setZoomed(null)}
            >
              ×
            </button>
            <figure
              className="bm-concepts-lightbox-figure"
              onClick={(event) => event.stopPropagation()}
            >
              <img
                className="bm-concepts-lightbox-img"
                src={assetUrl(zoomed.imagePath, concepts.updatedAt)}
                alt={t.conceptsOptionImageAlt(zoomed.index, zoomed.title)}
              />
              <figcaption className="bm-concepts-lightbox-cap">
                {t.conceptsOptionLabel(zoomed.index)} · {zoomed.title}
              </figcaption>
            </figure>
          </div>
        ) : null}
      </div>
    </div>
  );
}
