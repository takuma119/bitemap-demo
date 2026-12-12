/**
 * Reviewer language for the dev-only visual review studio (EN / zh-TW / ja).
 * The chosen language persists in `localStorage` under `bm.devphone.lang`
 * (default `en`) and is broadcast to every mounted review surface through a
 * window event, so the shell, drawer and iframe overlay switch together.
 */
import { useCallback, useEffect, useState } from 'react';

export type ReviewLang = 'en' | 'zh-TW' | 'ja';

export const REVIEW_LANG_STORAGE_KEY = 'bm.devphone.lang';

const REVIEW_LANG_EVENT = 'bm:review-lang';

export interface ReviewLangOption {
  code: ReviewLang;
  label: string;
}

export const REVIEW_LANG_OPTIONS: ReviewLangOption[] = [
  { code: 'en', label: 'EN' },
  { code: 'zh-TW', label: '繁中' },
  { code: 'ja', label: '日本語' },
];

/** True for a supported reviewer language code. */
function isReviewLang(value: string | null): value is ReviewLang {
  return value === 'en' || value === 'zh-TW' || value === 'ja';
}

/** Stored reviewer language (default `en` when unset or unavailable). */
export function readStoredReviewLang(): ReviewLang {
  try {
    const stored = window.localStorage.getItem(REVIEW_LANG_STORAGE_KEY);
    if (isReviewLang(stored)) return stored;
  } catch {
    /* storage unavailable: fall through to the default */
  }
  return 'en';
}

/** Persists the reviewer language and notifies every mounted surface. */
export function storeReviewLang(lang: ReviewLang): void {
  try {
    window.localStorage.setItem(REVIEW_LANG_STORAGE_KEY, lang);
  } catch {
    /* storage unavailable: the in-memory choice still applies via the event */
  }
  try {
    window.dispatchEvent(new CustomEvent<ReviewLang>(REVIEW_LANG_EVENT, { detail: lang }));
  } catch {
    /* no window (SSR/tests without DOM): nothing to notify */
  }
}

/**
 * Shared reviewer-language state: initialised from storage and kept in
 * sync across the shell, drawer and overlay (same document) and across
 * tabs (the `storage` event).
 */
export function useReviewLang(): [ReviewLang, (lang: ReviewLang) => void] {
  const [lang, setLang] = useState<ReviewLang>(() => readStoredReviewLang());

  useEffect(() => {
    const onEvent = (event: Event): void => {
      const detail = (event as CustomEvent<unknown>).detail;
      const value = typeof detail === 'string' ? detail : null;
      if (isReviewLang(value)) setLang(value);
    };
    const onStorage = (event: StorageEvent): void => {
      if (event.key === REVIEW_LANG_STORAGE_KEY && isReviewLang(event.newValue)) {
        setLang(event.newValue);
      }
    };
    window.addEventListener(REVIEW_LANG_EVENT, onEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(REVIEW_LANG_EVENT, onEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const changeLang = useCallback((next: ReviewLang): void => {
    setLang(next);
    storeReviewLang(next);
  }, []);

  return [lang, changeLang];
}

/** Every user-visible reviewer string, in one typed dictionary per language. */
export interface ReviewStrings {
  // Toolbar status pills
  live: string;
  reconnecting: string;
  agentWorking: string;
  unlock: string;
  readyRound: (round: number) => string;
  changesRequestedRound: (round: number) => string;
  approvedRound: (round: number) => string;
  idle: string;
  aiConnected: string;
  aiConnectedTitle: (agent: string) => string;
  updating: string;
  buildingVersion: (round: number) => string;
  snapshottingRoute: (route: string) => string;
  // Toolbar buttons
  light: string;
  dark: string;
  fit: string;
  reload: string;
  compare: string;
  single: string;
  devSignIn: string;
  signingIn: string;
  signInFailed: (code: string) => string;
  reviewEdit: string;
  reviewEditTitle: string;
  reviewEditLockedTitle: string;
  history: string;
  toolbarAria: string;
  reviewToolsAria: string;
  compareTitle: string;
  // Review subbar modes and shapes
  modeUse: string;
  modeEdit: string;
  modeAdd: string;
  modePin: string;
  shapeBox: string;
  shapePill: string;
  shapeCircle: string;
  shapeText: string;
  shapePickerAria: string;
  undo: string;
  redo: string;
  resetAll: string;
  reviewPanel: string;
  // Versions sidebar
  versions: string;
  versionsAria: string;
  expandVersions: string;
  collapseVersions: string;
  thisPage: string;
  allScope: string;
  versionScopeAria: string;
  baselineVersion: string;
  versionLive: string;
  versionBuilding: string;
  versionCapturing: string;
  noShotForPage: string;
  noVersionsForRoute: (route: string) => string;
  autoCapturingRoute: (route: string) => string;
  statusBaseline: string;
  statusReady: string;
  statusChangesRequested: string;
  statusApproved: string;
  statusReverted: string;
  // Compare stage
  latestLive: string;
  noPreviousVersion: string;
  interactiveBadge: string;
  buildingInteractivePreview: string;
  buildingInteractivePreviewFor: (round: number) => string;
  autoCapturingSnapshot: (route: string) => string;
  noSnapshotForRoute: (route: string) => string;
  synced: string;
  unlinked: string;
  syncRouteTitle: string;
  // Review drawer: chrome and counts
  drawerAria: string;
  drawerTabsAria: string;
  closeDrawer: string;
  tabReview: string;
  tabHistory: string;
  tabMockups: string;
  // Review drawer: mockup studio (engine selector, gallery, approvals)
  mockupsNewRequest: string;
  mockupsEngineLabel: string;
  mockupsEngineBoth: string;
  mockupsEngineNeonHigh: string;
  mockupsEngineNanoBanana: string;
  mockupsTargetLabel: string;
  mockupsPromptLabel: string;
  mockupsPromptPlaceholder: string;
  mockupsGenerate: string;
  mockupsGenerating: string;
  mockupsProgress: (ready: number, total: number) => string;
  mockupsCancel: string;
  mockupsGalleryTitle: string;
  mockupsIteration: (iteration: number) => string;
  mockupsApprove: string;
  mockupsPrefer: string;
  mockupsPreferred: string;
  mockupsReject: string;
  mockupsRegenerate: string;
  mockupsRegenerating: string;
  mockupsFeedbackLabel: string;
  mockupsFeedbackPlaceholder: string;
  mockupsViewFull: string;
  mockupsImageAlt: (index: number, title: string) => string;
  mockupsEmpty: string;
  mockupsLightboxLabel: (index: number) => string;
  movesCount: (count: number) => string;
  removalsCount: (count: number) => string;
  addedShapesCount: (count: number) => string;
  pinsCount: (count: number) => string;
  emptyReview: string;
  // Review drawer: sections and items
  sectionLayoutMoves: string;
  sectionMarkedRemoval: string;
  sectionAddedShapes: string;
  sectionCommentPins: string;
  removeTag: string;
  undoRemoval: string;
  addedBadge: (shapeLabel: string) => string;
  addedFallback: (shapeLabel: string) => string;
  shapePurposePlaceholder: string;
  pinCommentPlaceholder: string;
  generalNoteLabel: string;
  generalNotePlaceholder: string;
  pinFallback: string;
  pinCategoryChange: string;
  pinCategoryRemove: string;
  pinCategoryKeep: string;
  pinCategoryNote: string;
  removeEditAria: (name: string) => string;
  undoRemovalAria: (name: string) => string;
  deleteAddedAria: (shapeLabel: string) => string;
  purposeForAddedAria: (shapeLabel: string) => string;
  categoryForPinAria: (number: number) => string;
  commentForPinAria: (number: number) => string;
  deletePinAria: (number: number) => string;
  // Review drawer: footer, feedback and double-confirm approve
  listenerConnected: (agent: string) => string;
  feedbackSentDirect: string;
  feedbackSentRound: (round: number) => string;
  approvedBanner: (round: number) => string;
  copied: string;
  copyPrSummary: string;
  approveUi: string;
  approving: string;
  sendFeedback: string;
  sending: string;
  approveDialogTitle: string;
  approveDialogBody: string;
  roundLabel: string;
  branchLabel: string;
  commitLabel: string;
  cancel: string;
  confirmApprove: string;
  // Review drawer: errors
  sendingFeedbackFailed: string;
  approvingFailed: string;
  loadingDiffFailed: string;
  revertingFailed: string;
  clipboardUnavailable: string;
  copyFailed: string;
  // Review drawer: history
  noRoundsYet: string;
  roundTitle: (round: number) => string;
  noSummaryYet: string;
  loadingDiff: string;
  noFileChanges: string;
  fullDiff: string;
  diffUnavailable: string;
  beforeShot: string;
  annotatedShot: string;
  noBeforeShot: string;
  noAnnotatedShot: string;
  noScreenshotsForRound: string;
  revertToRound: (round: number) => string;
  revertConfirmPrompt: (round: number) => string;
  confirmRevert: string;
  reverting: string;
  revertBlockedDirty: string;
  revertBlockedMain: string;
  // Iframe overlay popovers and actions
  parent: string;
  child: string;
  removeElement: string;
  restoreElement: string;
  resetElement: string;
  deleteElement: string;
  done: string;
  save: string;
  pinCategoryAria: string;
  pinAria: (number: number, categoryLabel: string) => string;
  pinChangePlaceholder: string;
  addedShapePurposeAria: string;
  // Design 3 Concepts modal
  designConcepts: string;
  conceptsTitle: string;
  conceptsClose: string;
  conceptsCloseAria: string;
  conceptsIteration: (iteration: number) => string;
  conceptsPromptLabel: string;
  conceptsPromptPlaceholder: string;
  conceptsGenerate: string;
  conceptsDesigning: string;
  conceptsDesigningWithAgent: (agent: string) => string;
  conceptsRegenerating: string;
  conceptsRegeneratingWithAgent: (agent: string) => string;
  conceptsAgentConnected: (agent: string) => string;
  conceptsAiHint: string;
  conceptsYourPrompt: string;
  conceptsYourFeedback: string;
  conceptsPreviousDesigns: string;
  conceptsOptionLabel: (index: number) => string;
  conceptsSlotGenerating: (index: number) => string;
  conceptsOptionImageAlt: (index: number, title: string) => string;
  conceptsZoom: string;
  conceptsZoomAria: (index: number) => string;
  conceptsPickedAria: (index: number) => string;
  conceptsPickAria: (index: number) => string;
  conceptsFeedbackLabel: string;
  conceptsFeedbackPlaceholder: string;
  conceptsPreferredNote: (index: number) => string;
  conceptsNoneOption: string;
  conceptsNoneSelectedNote: string;
  conceptsChooseNone: string;
  conceptsRegenerate: string;
  conceptsSelectOption: (index: number) => string;
  conceptsSelectPrompt: string;
  conceptsSelectedSent: (index: number) => string;
  conceptsStartNew: string;
  conceptsCancelledHint: string;
  conceptsRequestFailed: string;
  conceptsFeedbackFailed: string;
  conceptsSelectFailed: string;
  conceptsCancelFailed: string;
  conceptsResetFailed: string;
  conceptsTimeout: string;
  // Floating "Generate 3 Designs" bubble on the right side of the stage
  conceptsBubbleGenerate: string;
  conceptsBubbleDesigning: string;
  conceptsBubbleReady: string;
  conceptsBubbleTitle: string;
  // Compose target choice: redesign the current page vs a new page
  conceptsTargetQuestion: string;
  conceptsTargetRedesign: string;
  conceptsTargetNewPage: string;
  conceptsTargetNewPageSubtitle: string;
  conceptsTargetBadgeNewPage: string;
  conceptsTargetBadgeRedesign: (route: string) => string;
}

const EN_STRINGS: ReviewStrings = {
  live: 'Live',
  reconnecting: 'Reconnecting…',
  agentWorking: 'Agent working…',
  unlock: 'Unlock',
  readyRound: (round) => `Ready · Round ${round}`,
  changesRequestedRound: (round) => `Changes requested · Round ${round}`,
  approvedRound: (round) => `Approved · Round ${round}`,
  idle: 'Idle',
  aiConnected: 'AI Connected',
  aiConnectedTitle: (agent) => `AI session connected (${agent})`,
  updating: 'Updating…',
  buildingVersion: (round) => `Building v${round}…`,
  snapshottingRoute: (route) => `Snapshotting ${route}…`,
  light: 'Light',
  dark: 'Dark',
  fit: 'Fit',
  reload: 'Reload',
  compare: 'Compare',
  single: 'Single',
  devSignIn: 'Dev Sign-In',
  signingIn: 'Signing in…',
  signInFailed: (code) => `Sign-in failed (${code}) — is OTP_FIXED_CODE=123456 set?`,
  reviewEdit: 'Review & Edit',
  reviewEditTitle: 'Review & edit the UI',
  reviewEditLockedTitle: 'Locked while AI agent is editing UI',
  history: 'History',
  toolbarAria: 'Dev phone preview controls',
  reviewToolsAria: 'Review tools',
  compareTitle: 'Previous version → Latest (live)',
  modeUse: 'Use',
  modeEdit: 'Edit',
  modeAdd: 'Add',
  modePin: 'Pin',
  shapeBox: 'Box',
  shapePill: 'Pill',
  shapeCircle: 'Circle',
  shapeText: 'Text',
  shapePickerAria: 'Basic shape to add',
  undo: 'Undo',
  redo: 'Redo',
  resetAll: 'Reset All',
  reviewPanel: 'Review Panel',
  versions: 'Versions',
  versionsAria: 'Session versions',
  expandVersions: 'Expand versions',
  collapseVersions: 'Collapse versions',
  thisPage: 'This page',
  allScope: 'All',
  versionScopeAria: 'Version scope',
  baselineVersion: 'v0 · Baseline',
  versionLive: 'Live',
  versionBuilding: 'Building…',
  versionCapturing: 'Capturing…',
  noShotForPage: 'No shot for page',
  noVersionsForRoute: (route) => `No versions for ${route} yet`,
  autoCapturingRoute: (route) => `Auto-capturing ${route}…`,
  statusBaseline: 'baseline',
  statusReady: 'ready',
  statusChangesRequested: 'changes_requested',
  statusApproved: 'approved',
  statusReverted: 'reverted',
  latestLive: 'Latest (Live)',
  noPreviousVersion: 'No previous version',
  interactiveBadge: 'Interactive',
  buildingInteractivePreview: 'Building interactive preview…',
  buildingInteractivePreviewFor: (round) => `Building interactive preview for v${round}…`,
  autoCapturingSnapshot: (route) => `Auto-capturing snapshot of ${route}…`,
  noSnapshotForRoute: (route) => `No snapshot of ${route} for this version yet`,
  synced: 'Synced',
  unlinked: 'Unlinked',
  syncRouteTitle: 'Sync the route between the Previous and Latest phones',
  drawerAria: 'Visual review',
  drawerTabsAria: 'Review drawer',
  closeDrawer: 'Close drawer',
  tabReview: 'Review',
  tabHistory: 'History',
  tabMockups: 'Mockups',
  mockupsNewRequest: 'New mockup request',
  mockupsEngineLabel: 'Generator',
  mockupsEngineBoth: 'Both (Neon High + Nano Banana)',
  mockupsEngineNeonHigh: 'Gemini 4 Neon (High)',
  mockupsEngineNanoBanana: 'Nano Banana',
  mockupsTargetLabel: 'Target',
  mockupsPromptLabel: 'What should the mockup show?',
  mockupsPromptPlaceholder:
    'Describe the UI change or redesign to mockup first, before any implementation…',
  mockupsGenerate: 'Generate Mockups',
  mockupsGenerating: 'Generating mockups…',
  mockupsProgress: (ready, total) => `${ready}/${total} mockups arrived…`,
  mockupsCancel: 'Cancel',
  mockupsGalleryTitle: 'Generated mockups',
  mockupsIteration: (iteration) => `Iteration ${iteration}`,
  mockupsApprove: 'Approve & Implement',
  mockupsPrefer: 'Prefer',
  mockupsPreferred: 'Preferred',
  mockupsReject: 'Reject',
  mockupsRegenerate: 'Regenerate',
  mockupsRegenerating: 'Regenerating…',
  mockupsFeedbackLabel: 'Feedback & regenerate',
  mockupsFeedbackPlaceholder:
    'Tell the AI what to change, e.g. keep option 2’s header and use option 3’s palette…',
  mockupsViewFull: 'View Full',
  mockupsImageAlt: (index, title) => `Mockup option ${index}: ${title}`,
  mockupsEmpty: 'No mockups yet — generate a first round from the form above.',
  mockupsLightboxLabel: (index) => `Mockup option ${index} enlarged`,
  movesCount: (count) => `${count} moves/resizes`,
  removalsCount: (count) => `${count} removals`,
  addedShapesCount: (count) => `${count} added shapes`,
  pinsCount: (count) => `${count} pins`,
  emptyReview:
    'No moves/resizes, removals, added shapes or pins yet. Press E to move, resize or remove elements, A to add a basic shape, P to drop a pin.',
  sectionLayoutMoves: 'Layout moves & resizes',
  sectionMarkedRemoval: 'Marked for removal',
  sectionAddedShapes: 'Added shapes',
  sectionCommentPins: 'Comment pins',
  removeTag: 'REMOVE',
  undoRemoval: 'Undo',
  addedBadge: (shapeLabel) => `ADD ${shapeLabel.toUpperCase()}`,
  addedFallback: (shapeLabel) => `Added ${shapeLabel.toLowerCase()}`,
  shapePurposePlaceholder: 'What should the AI design here?',
  pinCommentPlaceholder: 'Comment…',
  generalNoteLabel: 'Overall note',
  generalNotePlaceholder: 'Notes for the agent (applies to the whole round)…',
  pinFallback: 'Pin',
  pinCategoryChange: 'Change',
  pinCategoryRemove: 'Remove',
  pinCategoryKeep: 'Keep',
  pinCategoryNote: 'Note',
  removeEditAria: (name) => `Remove edit on ${name}`,
  undoRemovalAria: (name) => `Undo removal of ${name}`,
  deleteAddedAria: (shapeLabel) => `Delete added ${shapeLabel}`,
  purposeForAddedAria: (shapeLabel) => `Purpose for added ${shapeLabel}`,
  categoryForPinAria: (number) => `Category for pin ${number}`,
  commentForPinAria: (number) => `Comment for pin ${number}`,
  deletePinAria: (number) => `Delete pin ${number}`,
  listenerConnected: (agent) =>
    `Connected to AI session (${agent}) — Send Feedback delivers directly`,
  feedbackSentDirect: 'Sent directly to your AI session!',
  feedbackSentRound: (round) => `Feedback sent (Round ${round}).`,
  approvedBanner: (round) => `Round ${round} approved.`,
  copied: 'Copied ✓',
  copyPrSummary: 'Copy PR Summary',
  approveUi: 'Approve UI',
  approving: 'Approving…',
  sendFeedback: 'Send Feedback',
  sending: 'Sending…',
  approveDialogTitle: 'Confirm UI Approval',
  approveDialogBody:
    'Approving finalizes this UI review round and unlocks backend and API implementation for the approved design.',
  roundLabel: 'Round',
  branchLabel: 'Branch',
  commitLabel: 'Commit',
  cancel: 'Cancel',
  confirmApprove: 'Confirm Approve',
  sendingFeedbackFailed: 'Sending feedback failed.',
  approvingFailed: 'Approving the round failed.',
  loadingDiffFailed: 'Loading the diff failed.',
  revertingFailed: 'Reverting failed.',
  clipboardUnavailable: 'Clipboard unavailable in this browser.',
  copyFailed: 'Copy failed — the browser refused clipboard access.',
  noRoundsYet: 'No rounds yet. Send feedback to start round 1.',
  roundTitle: (round) => `Round ${round}`,
  noSummaryYet: 'No summary yet',
  loadingDiff: 'Loading diff…',
  noFileChanges: 'No file changes recorded.',
  fullDiff: 'Full diff',
  diffUnavailable: 'Diff unavailable.',
  beforeShot: 'Before',
  annotatedShot: 'Annotated',
  noBeforeShot: 'No before shot',
  noAnnotatedShot: 'No annotated shot',
  noScreenshotsForRound: 'No screenshots for this round.',
  revertToRound: (round) => `Revert to Round ${round}`,
  revertConfirmPrompt: (round) => `Revert the branch to Round ${round}?`,
  confirmRevert: 'Confirm revert',
  reverting: 'Reverting…',
  revertBlockedDirty: 'Working tree has uncommitted changes.',
  revertBlockedMain: 'Cannot revert while on the main branch.',
  parent: '↑ Parent',
  child: '↓ Child',
  removeElement: 'Remove',
  restoreElement: 'Restore',
  resetElement: 'Reset',
  deleteElement: 'Delete',
  done: 'Done',
  save: 'Save',
  pinCategoryAria: 'Pin category',
  pinAria: (number, categoryLabel) => `Pin ${number}: ${categoryLabel}`,
  pinChangePlaceholder: 'What should change here?',
  addedShapePurposeAria: 'Added shape purpose',
  designConcepts: '3 Designs',
  conceptsTitle: '3 Frontend Designs',
  conceptsClose: 'Close',
  conceptsCloseAria: 'Close design window',
  conceptsIteration: (iteration) => `Iteration ${iteration}`,
  conceptsPromptLabel: 'What do you want designed?',
  conceptsPromptPlaceholder:
    'Describe the screen, layout, vibe, or component you want 3 frontend screenshots for…',
  conceptsGenerate: 'Generate 3 Designs',
  conceptsDesigning: 'AI agent is designing 3 frontend-only screenshots…',
  conceptsDesigningWithAgent: (agent) =>
    `AI agent (${agent}) is designing 3 frontend-only screenshots…`,
  conceptsRegenerating: 'AI agent is regenerating 3 designs from your opinions…',
  conceptsRegeneratingWithAgent: (agent) =>
    `AI agent (${agent}) is regenerating 3 designs from your opinions…`,
  conceptsAgentConnected: (agent) => `Connected to AI agent (${agent})`,
  conceptsAiHint:
    'No AI agent is connected yet — run pnpm review wait so an agent can receive your design request.',
  conceptsYourPrompt: 'Your request',
  conceptsYourFeedback: 'Your opinions',
  conceptsPreviousDesigns: 'Previous 3 designs',
  conceptsOptionLabel: (index) => `Option ${index}`,
  conceptsSlotGenerating: (index) => `Designing Option ${index}…`,
  conceptsOptionImageAlt: (index, title) => `Option ${index} screenshot: ${title}`,
  conceptsZoom: 'Zoom',
  conceptsZoomAria: (index) => `Zoom option ${index}`,
  conceptsPickedAria: (index) => `Option ${index} picked as your starting point`,
  conceptsPickAria: (index) => `Pick option ${index}`,
  conceptsFeedbackLabel: 'Opinions & Regenerate',
  conceptsFeedbackPlaceholder:
    'Give opinions to regenerate 3 new designs, e.g. combine Option 1’s header with Option 2’s colors…',
  conceptsPreferredNote: (index) => `Option ${index} will be sent as your starting point.`,
  conceptsNoneOption: 'None of these',
  conceptsNoneSelectedNote:
    'None selected — enter opinions to regenerate 3 fresh directions, or choose none to dismiss.',
  conceptsChooseNone: 'Choose None',
  conceptsRegenerate: 'Regenerate 3 Designs',
  conceptsSelectOption: (index) => `Select Option ${index}`,
  conceptsSelectPrompt: 'Select an option first',
  conceptsSelectedSent: (index) => `Option ${index} selected and sent to your AI agent!`,
  conceptsStartNew: 'Start New Design',
  conceptsCancelledHint:
    'The previous design run was cancelled. Describe a new screen to start again.',
  conceptsRequestFailed: 'Requesting designs failed.',
  conceptsFeedbackFailed: 'Sending your opinions failed.',
  conceptsSelectFailed: 'Sending your selection failed.',
  conceptsCancelFailed: 'Cancelling failed.',
  conceptsResetFailed: 'Resetting failed.',
  conceptsTimeout: 'Request timed out — please retry.',
  conceptsBubbleGenerate: 'Generate 3 Designs',
  conceptsBubbleDesigning: 'Designing 3...',
  conceptsBubbleReady: '3 Designs Ready',
  conceptsBubbleTitle: 'Generate 3 design concepts with the AI agent',
  conceptsTargetQuestion: 'What would you like to design?',
  conceptsTargetRedesign: 'Redesign current page',
  conceptsTargetNewPage: 'Design a new page',
  conceptsTargetNewPageSubtitle: 'Start fresh from scratch',
  conceptsTargetBadgeNewPage: 'New Page',
  conceptsTargetBadgeRedesign: (route) => `Redesign ${route}`,
};

const ZH_TW_STRINGS: ReviewStrings = {
  live: '即時連線',
  reconnecting: '重新連線中…',
  agentWorking: 'AI 處理中…',
  unlock: '解鎖',
  readyRound: (round) => `已就緒 · 第 ${round} 輪`,
  changesRequestedRound: (round) => `已要求變更 · 第 ${round} 輪`,
  approvedRound: (round) => `已核准 · 第 ${round} 輪`,
  idle: '閒置中',
  aiConnected: 'AI 已連線',
  aiConnectedTitle: (agent) => `AI 工作階段已連線（${agent}）`,
  updating: '更新中…',
  buildingVersion: (round) => `建置 v${round} 中…`,
  snapshottingRoute: (route) => `擷取 ${route} 畫面中…`,
  light: '淺色',
  dark: '深色',
  fit: '符合畫面',
  reload: '重新載入',
  compare: '對照比較',
  single: '單一視圖',
  devSignIn: '開發者登入',
  signingIn: '登入中…',
  signInFailed: (code) => `登入失敗（${code}）— 是否已設定 OTP_FIXED_CODE=123456？`,
  reviewEdit: '審查與編輯',
  reviewEditTitle: '審查並編輯 UI',
  reviewEditLockedTitle: 'AI 正在編輯 UI，暫時鎖定',
  history: '歷史紀錄',
  toolbarAria: '開發手機預覽控制',
  reviewToolsAria: '審查工具',
  compareTitle: '上一版 → 最新（即時）',
  modeUse: '使用',
  modeEdit: '編輯',
  modeAdd: '新增',
  modePin: '圖釘',
  shapeBox: '方框',
  shapePill: '膠囊',
  shapeCircle: '圓形',
  shapeText: '文字',
  shapePickerAria: '要新增的基本圖形',
  undo: '復原上一步',
  redo: '重做',
  resetAll: '全部重置',
  reviewPanel: '審查面板',
  versions: '版本',
  versionsAria: '工作階段版本',
  expandVersions: '展開版本',
  collapseVersions: '收合版本',
  thisPage: '本頁面',
  allScope: '全部',
  versionScopeAria: '版本範圍',
  baselineVersion: 'v0 · 基準版',
  versionLive: '即時預覽',
  versionBuilding: '建置中…',
  versionCapturing: '擷取中…',
  noShotForPage: '本頁面尚無截圖',
  noVersionsForRoute: (route) => `${route} 尚無版本`,
  autoCapturingRoute: (route) => `自動擷取 ${route} 中…`,
  statusBaseline: '基準版',
  statusReady: '已就緒',
  statusChangesRequested: '已要求變更',
  statusApproved: '已核准',
  statusReverted: '已還原',
  latestLive: '最新（即時）',
  noPreviousVersion: '尚無上一版',
  interactiveBadge: '可互動',
  buildingInteractivePreview: '正在建置可互動預覽…',
  buildingInteractivePreviewFor: (round) => `正在為 v${round} 建置可互動預覽…`,
  autoCapturingSnapshot: (route) => `自動擷取 ${route} 畫面中…`,
  noSnapshotForRoute: (route) => `此版本尚無 ${route} 快照`,
  synced: '已同步',
  unlinked: '未連結',
  syncRouteTitle: '同步上一版與最新版手機的頁面',
  drawerAria: '視覺審查',
  drawerTabsAria: '審查抽屜',
  closeDrawer: '關閉抽屜',
  tabReview: '審查',
  tabHistory: '歷史紀錄',
  tabMockups: '設計提案',
  mockupsNewRequest: '新的設計需求',
  mockupsEngineLabel: '生成引擎',
  mockupsEngineBoth: '雙引擎（Neon High + Nano Banana）',
  mockupsEngineNeonHigh: 'Gemini 4 Neon（高思考）',
  mockupsEngineNanoBanana: 'Nano Banana',
  mockupsTargetLabel: '目標頁面',
  mockupsPromptLabel: '想設計什麼？',
  mockupsPromptPlaceholder: '描述要調整的 UI 或想重新設計的畫面，先出設計圖再實作…',
  mockupsGenerate: '生成設計圖',
  mockupsGenerating: '正在生成設計圖…',
  mockupsProgress: (ready, total) => `已收到 ${ready}/${total} 張設計圖…`,
  mockupsCancel: '取消',
  mockupsGalleryTitle: '已生成的設計圖',
  mockupsIteration: (iteration) => `第 ${iteration} 輪`,
  mockupsApprove: '核准並實作',
  mockupsPrefer: '優先採用',
  mockupsPreferred: '已設為優先',
  mockupsReject: '拒絕',
  mockupsRegenerate: '重新生成',
  mockupsRegenerating: '重新生成中…',
  mockupsFeedbackLabel: '意見與重新生成',
  mockupsFeedbackPlaceholder: '告訴 AI 如何調整，例如：保留方案 2 的頁首、改用方案 3 的配色…',
  mockupsViewFull: '放大檢視',
  mockupsImageAlt: (index, title) => `設計圖方案 ${index}：${title}`,
  mockupsEmpty: '尚無設計圖 — 用上方表單生成第一組提案。',
  mockupsLightboxLabel: (index) => `設計圖方案 ${index} 放大檢視`,
  movesCount: (count) => `${count} 項移動/調整`,
  removalsCount: (count) => `${count} 項移除`,
  addedShapesCount: (count) => `${count} 個新增圖形`,
  pinsCount: (count) => `${count} 個圖釘`,
  emptyReview:
    '尚無移動/調整、移除、新增圖形或圖釘。按 E 移動、調整或移除元素，按 A 新增基本圖形，按 P 放置圖釘。',
  sectionLayoutMoves: '版面移動與調整',
  sectionMarkedRemoval: '標記為移除',
  sectionAddedShapes: '新增圖形',
  sectionCommentPins: '留言圖釘',
  removeTag: '移除',
  undoRemoval: '復原',
  addedBadge: (shapeLabel) => `新增 ${shapeLabel}`,
  addedFallback: (shapeLabel) => `已新增的${shapeLabel}`,
  shapePurposePlaceholder: 'AI 應該在這裡設計什麼？',
  pinCommentPlaceholder: '留言…',
  generalNoteLabel: '整體備註',
  generalNotePlaceholder: '給 AI 的備註（適用於整輪審查）…',
  pinFallback: '圖釘',
  pinCategoryChange: '變更',
  pinCategoryRemove: '移除',
  pinCategoryKeep: '保留',
  pinCategoryNote: '備註',
  removeEditAria: (name) => `移除 ${name} 的編輯`,
  undoRemovalAria: (name) => `復原 ${name} 的移除`,
  deleteAddedAria: (shapeLabel) => `刪除新增的${shapeLabel}`,
  purposeForAddedAria: (shapeLabel) => `新增${shapeLabel}的用途`,
  categoryForPinAria: (number) => `圖釘 ${number} 的分類`,
  commentForPinAria: (number) => `圖釘 ${number} 的留言`,
  deletePinAria: (number) => `刪除圖釘 ${number}`,
  listenerConnected: (agent) => `已連線至 AI 工作階段（${agent}）— 送出回饋將直接交付`,
  feedbackSentDirect: '已直接送至你的 AI 工作階段！',
  feedbackSentRound: (round) => `回饋已送出（第 ${round} 輪）。`,
  approvedBanner: (round) => `第 ${round} 輪已核准。`,
  copied: '已複製 ✓',
  copyPrSummary: '複製 PR 摘要',
  approveUi: '核准 UI',
  approving: '核准中…',
  sendFeedback: '送出回饋',
  sending: '送出中…',
  approveDialogTitle: '確認核准 UI 變更',
  approveDialogBody: '核准即代表定稿此輪 UI 審查，並解鎖已核准設計的後端與 API 實作。',
  roundLabel: '輪次',
  branchLabel: '分支',
  commitLabel: '交版',
  cancel: '取消',
  confirmApprove: '確認核准',
  sendingFeedbackFailed: '送出回饋失敗。',
  approvingFailed: '核准此輪失敗。',
  loadingDiffFailed: '載入差異失敗。',
  revertingFailed: '還原失敗。',
  clipboardUnavailable: '此瀏覽器無法存取剪貼簿。',
  copyFailed: '複製失敗 — 瀏覽器拒絕了剪貼簿存取。',
  noRoundsYet: '尚無任何輪次。送出回饋即可開始第 1 輪。',
  roundTitle: (round) => `第 ${round} 輪`,
  noSummaryYet: '尚無摘要',
  loadingDiff: '載入差異中…',
  noFileChanges: '未記錄任何檔案變更。',
  fullDiff: '完整差異',
  diffUnavailable: '差異不可用。',
  beforeShot: '變更前',
  annotatedShot: '標註版',
  noBeforeShot: '尚無變更前截圖',
  noAnnotatedShot: '尚無標註截圖',
  noScreenshotsForRound: '此輪尚無截圖。',
  revertToRound: (round) => `還原至第 ${round} 輪`,
  revertConfirmPrompt: (round) => `確定要將分支還原至第 ${round} 輪嗎？`,
  confirmRevert: '確認還原',
  reverting: '還原中…',
  revertBlockedDirty: '工作區尚有未提交的變更。',
  revertBlockedMain: '無法在 main 分支上還原。',
  parent: '↑ 上層',
  child: '↓ 下層',
  removeElement: '移除',
  restoreElement: '還原',
  resetElement: '重置',
  deleteElement: '刪除',
  done: '完成',
  save: '儲存',
  pinCategoryAria: '圖釘分類',
  pinAria: (number, categoryLabel) => `圖釘 ${number}：${categoryLabel}`,
  pinChangePlaceholder: '這裡應該做什麼變更？',
  addedShapePurposeAria: '新增圖形的用途',
  designConcepts: '3 方案設計',
  conceptsTitle: '3 方案設計',
  conceptsClose: '關閉',
  conceptsCloseAria: '關閉設計視窗',
  conceptsIteration: (iteration) => `第 ${iteration} 次迭代`,
  conceptsPromptLabel: '想設計什麼？',
  conceptsPromptPlaceholder:
    '描述你想要的畫面、版面、氛圍或元件，我們會請 AI 生成 3 張前端設計截圖…',
  conceptsGenerate: '生成 3 個設計',
  conceptsDesigning: 'AI 正在設計 3 張前端截圖…',
  conceptsDesigningWithAgent: (agent) => `AI（${agent}）正在設計 3 張前端截圖…`,
  conceptsRegenerating: '正在依你的意見重新設計 3 張前端截圖…',
  conceptsRegeneratingWithAgent: (agent) => `AI（${agent}）正在依你的意見重新設計 3 張前端截圖…`,
  conceptsAgentConnected: (agent) => `已連線至 AI（${agent}）`,
  conceptsAiHint: '尚未連線 AI — 請先執行 pnpm review wait，AI 就能接收你的設計需求。',
  conceptsYourPrompt: '你的需求',
  conceptsYourFeedback: '你的意見',
  conceptsPreviousDesigns: '上一輪的 3 個設計',
  conceptsOptionLabel: (index) => `方案 ${index}`,
  conceptsSlotGenerating: (index) => `正在設計方案 ${index}…`,
  conceptsOptionImageAlt: (index, title) => `方案 ${index} 截圖：${title}`,
  conceptsZoom: '放大',
  conceptsZoomAria: (index) => `放大方案 ${index}`,
  conceptsPickedAria: (index) => `方案 ${index} 已選取為出發點`,
  conceptsPickAria: (index) => `選取方案 ${index}`,
  conceptsFeedbackLabel: '意見與重新生成',
  conceptsFeedbackPlaceholder: '告訴 AI 如何調整，例如：結合方案 1 的頁首與方案 2 的配色…',
  conceptsPreferredNote: (index) => `已選取方案 ${index} 作為出發點，一併送給 AI。`,
  conceptsNoneOption: '以上皆不選',
  conceptsNoneSelectedNote:
    '目前未選取任何方案——可輸入意見重新產生 3 個全新方向，或直接選「都不選」結束。',
  conceptsChooseNone: '都不選',
  conceptsRegenerate: '重新生成 3 個設計',
  conceptsSelectOption: (index) => `選取方案 ${index}`,
  conceptsSelectPrompt: '請先點選一個方案',
  conceptsSelectedSent: (index) => `方案 ${index} 已選取並送至你的 AI！`,
  conceptsStartNew: '開始新設計',
  conceptsCancelledHint: '上一輪設計已取消。描述新的畫面即可重新開始。',
  conceptsRequestFailed: '送出設計需求失敗。',
  conceptsFeedbackFailed: '送出意見失敗。',
  conceptsSelectFailed: '送出選取失敗。',
  conceptsCancelFailed: '取消失敗。',
  conceptsResetFailed: '重設失敗。',
  conceptsTimeout: '要求逾時 — 請再試一次。',
  conceptsBubbleGenerate: '生成 3 款設計',
  conceptsBubbleDesigning: '正在設計 3 款...',
  conceptsBubbleReady: '3 款設計已完成',
  conceptsBubbleTitle: '請 AI 生成 3 款設計概念',
  conceptsTargetQuestion: '想設計什麼？',
  conceptsTargetRedesign: '重新設計目前頁面',
  conceptsTargetNewPage: '設計全新頁面',
  conceptsTargetNewPageSubtitle: '從零開始設計新頁面',
  conceptsTargetBadgeNewPage: '新頁面',
  conceptsTargetBadgeRedesign: (route) => `重新設計 ${route}`,
};

const JA_STRINGS: ReviewStrings = {
  live: 'ライブ',
  reconnecting: '再接続中…',
  agentWorking: 'AI 作業中…',
  unlock: 'ロック解除',
  readyRound: (round) => `準備完了 · ラウンド ${round}`,
  changesRequestedRound: (round) => `変更依頼 · ラウンド ${round}`,
  approvedRound: (round) => `承認済み · ラウンド ${round}`,
  idle: '待機中',
  aiConnected: 'AI 接続中',
  aiConnectedTitle: (agent) => `AI セッション接続中（${agent}）`,
  updating: '更新中…',
  buildingVersion: (round) => `v${round} をビルド中…`,
  snapshottingRoute: (route) => `${route} を撮影中…`,
  light: 'ライト',
  dark: 'ダーク',
  fit: 'フィット',
  reload: '再読み込み',
  compare: '比較',
  single: '単独表示',
  devSignIn: '開発者サインイン',
  signingIn: 'サインイン中…',
  signInFailed: (code) =>
    `サインインに失敗しました（${code}）— OTP_FIXED_CODE=123456 は設定されていますか？`,
  reviewEdit: 'レビューと編集',
  reviewEditTitle: 'UI をレビューして編集',
  reviewEditLockedTitle: 'AI が UI を編集中のためロックされています',
  history: '履歴',
  toolbarAria: '開発用スマホレビューの操作',
  reviewToolsAria: 'レビューツール',
  compareTitle: '前のバージョン → 最新（ライブ）',
  modeUse: '使用',
  modeEdit: '編集',
  modeAdd: '追加',
  modePin: 'ピン',
  shapeBox: 'ボックス',
  shapePill: 'ピル',
  shapeCircle: '円',
  shapeText: 'テキスト',
  shapePickerAria: '追加する基本図形',
  undo: '元に戻す',
  redo: 'やり直す',
  resetAll: 'すべてリセット',
  reviewPanel: 'レビューパネル',
  versions: 'バージョン',
  versionsAria: 'セッションのバージョン',
  expandVersions: 'バージョンを展開',
  collapseVersions: 'バージョンを折りたたむ',
  thisPage: 'このページ',
  allScope: 'すべて',
  versionScopeAria: 'バージョンの範囲',
  baselineVersion: 'v0 · ベースライン',
  versionLive: 'ライブ',
  versionBuilding: 'ビルド中…',
  versionCapturing: '撮影中…',
  noShotForPage: 'このページのショットなし',
  noVersionsForRoute: (route) => `${route} のバージョンはまだありません`,
  autoCapturingRoute: (route) => `${route} を自動撮影中…`,
  statusBaseline: 'ベースライン',
  statusReady: '準備完了',
  statusChangesRequested: '変更依頼',
  statusApproved: '承認済み',
  statusReverted: '復元済み',
  latestLive: '最新（ライブ）',
  noPreviousVersion: '前のバージョンはありません',
  interactiveBadge: 'インタラクティブ',
  buildingInteractivePreview: 'インタラクティブプレビューをビルド中…',
  buildingInteractivePreviewFor: (round) => `v${round} のインタラクティブプレビューをビルド中…`,
  autoCapturingSnapshot: (route) => `${route} のスナップショットを自動撮影中…`,
  noSnapshotForRoute: (route) => `このバージョンには ${route} のスナップショットがまだありません`,
  synced: '同期中',
  unlinked: '未連携',
  syncRouteTitle: '前のバージョンと最新のスマホ間でルートを同期',
  drawerAria: 'ビジュアルレビュー',
  drawerTabsAria: 'レビュードロワー',
  closeDrawer: 'ドロワーを閉じる',
  tabReview: 'レビュー',
  tabHistory: '履歴',
  tabMockups: 'モックアップ',
  mockupsNewRequest: '新しいモックアップ依頼',
  mockupsEngineLabel: '生成エンジン',
  mockupsEngineBoth: '両方（Neon High + Nano Banana）',
  mockupsEngineNeonHigh: 'Gemini 4 Neon（高思考）',
  mockupsEngineNanoBanana: 'Nano Banana',
  mockupsTargetLabel: '対象',
  mockupsPromptLabel: '何をモックアップしますか？',
  mockupsPromptPlaceholder:
    '変更したい UI や再デザインする画面を説明してください（実装前にまずモックアップ）…',
  mockupsGenerate: 'モックアップを生成',
  mockupsGenerating: 'モックアップを生成中…',
  mockupsProgress: (ready, total) => `${ready}/${total} 枚のモックアップが届きました…`,
  mockupsCancel: 'キャンセル',
  mockupsGalleryTitle: '生成されたモックアップ',
  mockupsIteration: (iteration) => `イテレーション ${iteration}`,
  mockupsApprove: '承認して実装',
  mockupsPrefer: 'これを優先',
  mockupsPreferred: '優先に設定済み',
  mockupsReject: '却下',
  mockupsRegenerate: '再生成',
  mockupsRegenerating: '再生成中…',
  mockupsFeedbackLabel: '意見と再生成',
  mockupsFeedbackPlaceholder: '例：案 2 のヘッダーを残し、案 3 の配色に変更してください…',
  mockupsViewFull: '拡大表示',
  mockupsImageAlt: (index, title) => `モックアップ案 ${index}：${title}`,
  mockupsEmpty: 'モックアップはまだありません — 上のフォームから最初の案を生成してください。',
  mockupsLightboxLabel: (index) => `モックアップ案 ${index} の拡大表示`,
  movesCount: (count) => `移動/リサイズ ${count} 件`,
  removalsCount: (count) => `削除 ${count} 件`,
  addedShapesCount: (count) => `追加図形 ${count} 件`,
  pinsCount: (count) => `ピン ${count} 件`,
  emptyReview:
    '移動/リサイズ、削除、追加図形、ピンはまだありません。E で要素の移動・リサイズ・削除、A で基本図形の追加、P でピンの配置ができます。',
  sectionLayoutMoves: 'レイアウトの移動とリサイズ',
  sectionMarkedRemoval: '削除としてマーク',
  sectionAddedShapes: '追加図形',
  sectionCommentPins: 'コメントピン',
  removeTag: '削除',
  undoRemoval: '元に戻す',
  addedBadge: (shapeLabel) => `追加 ${shapeLabel}`,
  addedFallback: (shapeLabel) => `追加した${shapeLabel}`,
  shapePurposePlaceholder: 'ここでは AI に何を設計させますか？',
  pinCommentPlaceholder: 'コメント…',
  generalNoteLabel: '全体メモ',
  generalNotePlaceholder: 'AI へのメモ（ラウンド全体に適用）…',
  pinFallback: 'ピン',
  pinCategoryChange: '変更',
  pinCategoryRemove: '削除',
  pinCategoryKeep: '維持',
  pinCategoryNote: 'メモ',
  removeEditAria: (name) => `${name} の編集を削除`,
  undoRemovalAria: (name) => `${name} の削除を取り消す`,
  deleteAddedAria: (shapeLabel) => `追加した${shapeLabel}を削除`,
  purposeForAddedAria: (shapeLabel) => `追加した${shapeLabel}の目的`,
  categoryForPinAria: (number) => `ピン ${number} のカテゴリ`,
  commentForPinAria: (number) => `ピン ${number} のコメント`,
  deletePinAria: (number) => `ピン ${number} を削除`,
  listenerConnected: (agent) =>
    `AI セッション（${agent}）に接続中 — フィードバックは直接送信されます`,
  feedbackSentDirect: 'AI セッションに直接送信しました！',
  feedbackSentRound: (round) => `フィードバックを送信しました（ラウンド ${round}）。`,
  approvedBanner: (round) => `ラウンド ${round} を承認しました。`,
  copied: 'コピーしました ✓',
  copyPrSummary: 'PR サマリーをコピー',
  approveUi: 'UI を承認',
  approving: '承認中…',
  sendFeedback: 'フィードバックを送信',
  sending: '送信中…',
  approveDialogTitle: 'UI 変更の承認を確認',
  approveDialogBody:
    '承認するとこの UI レビューのラウンドが確定し、承認されたデザインのバックエンドと API 実装が可能になります。',
  roundLabel: 'ラウンド',
  branchLabel: 'ブランチ',
  commitLabel: 'コミット',
  cancel: 'キャンセル',
  confirmApprove: '承認を確定',
  sendingFeedbackFailed: 'フィードバックの送信に失敗しました。',
  approvingFailed: 'ラウンドの承認に失敗しました。',
  loadingDiffFailed: '差分の読み込みに失敗しました。',
  revertingFailed: '復元に失敗しました。',
  clipboardUnavailable: 'このブラウザーではクリップボードを利用できません。',
  copyFailed: 'コピーに失敗しました — ブラウザーがクリップボードアクセスを拒否しました。',
  noRoundsYet: 'ラウンドはまだありません。フィードバックを送信してラウンド 1 を始めましょう。',
  roundTitle: (round) => `ラウンド ${round}`,
  noSummaryYet: 'サマリーはまだありません',
  loadingDiff: '差分を読み込み中…',
  noFileChanges: 'ファイル変更の記録はありません。',
  fullDiff: '差分全文',
  diffUnavailable: '差分を利用できません。',
  beforeShot: '変更前',
  annotatedShot: '注釈付き',
  noBeforeShot: '変更前のショットがありません',
  noAnnotatedShot: '注釈付きショットがありません',
  noScreenshotsForRound: 'このラウンドのスクリーンショットはありません。',
  revertToRound: (round) => `ラウンド ${round} に戻す`,
  revertConfirmPrompt: (round) => `ブランチをラウンド ${round} に復元しますか？`,
  confirmRevert: '復元を確定',
  reverting: '復元中…',
  revertBlockedDirty: '未コミットの変更があります。',
  revertBlockedMain: 'main ブランチでは復元できません。',
  parent: '↑ 親',
  child: '↓ 子',
  removeElement: '削除',
  restoreElement: '復元',
  resetElement: 'リセット',
  deleteElement: '削除',
  done: '完了',
  save: '保存',
  pinCategoryAria: 'ピンのカテゴリ',
  pinAria: (number, categoryLabel) => `ピン ${number}：${categoryLabel}`,
  pinChangePlaceholder: 'ここでは何を変更しますか？',
  addedShapePurposeAria: '追加図形の目的',
  designConcepts: '3案デザイン',
  conceptsTitle: '3案デザイン',
  conceptsClose: '閉じる',
  conceptsCloseAria: 'デザインモーダルを閉じる',
  conceptsIteration: (iteration) => `イテレーション ${iteration}`,
  conceptsPromptLabel: '何をデザインしますか？',
  conceptsPromptPlaceholder:
    '3つのフロントエンドスクリーンショットにしてほしい画面、レイアウト、雰囲気、コンポーネントを説明してください…',
  conceptsGenerate: '3案を生成',
  conceptsDesigning: 'AI がフロントエンド専用のスクリーンショット 3 案をデザイン中…',
  conceptsDesigningWithAgent: (agent) =>
    `AI（${agent}）がフロントエンド専用のスクリーンショット 3 案をデザイン中…`,
  conceptsRegenerating: 'あなたの意見をもとに 3 案を再生成中…',
  conceptsRegeneratingWithAgent: (agent) => `AI（${agent}）があなたの意見をもとに 3 案を再生成中…`,
  conceptsAgentConnected: (agent) => `AI（${agent}）に接続中`,
  conceptsAiHint:
    'AI が未接続です — pnpm review wait を実行すると、AI がデザイン依頼を受け取れます。',
  conceptsYourPrompt: 'あなたの依頼',
  conceptsYourFeedback: 'あなたの意見',
  conceptsPreviousDesigns: '前の 3 案',
  conceptsOptionLabel: (index) => `案 ${index}`,
  conceptsSlotGenerating: (index) => `案 ${index} をデザイン中…`,
  conceptsOptionImageAlt: (index, title) => `案 ${index} のスクリーンショット：${title}`,
  conceptsZoom: '拡大',
  conceptsZoomAria: (index) => `案 ${index} を拡大`,
  conceptsPickedAria: (index) => `案 ${index} を出発点として選択中`,
  conceptsPickAria: (index) => `案 ${index} を選択`,
  conceptsFeedbackLabel: '意見と再生成',
  conceptsFeedbackPlaceholder:
    'AI への意見を書いてください（例：案 1 のヘッダーと案 2 の配色を組み合わせる）…',
  conceptsPreferredNote: (index) => `案 ${index} を出発点として AI に送ります。`,
  conceptsNoneOption: 'どれも選ばない',
  conceptsNoneSelectedNote:
    '未選択 — 意見を入力して新しい3案を再生成するか、「選択しない」で終了できます。',
  conceptsChooseNone: '選択しない',
  conceptsRegenerate: '3 案を再生成',
  conceptsSelectOption: (index) => `案 ${index} を選択`,
  conceptsSelectPrompt: 'まず案をクリックしてください',
  conceptsSelectedSent: (index) => `案 ${index} を選択し、AI に送信しました！`,
  conceptsStartNew: '新しいデザインを開始',
  conceptsCancelledHint:
    '前のデザインはキャンセルされました。新しい画面を説明して再開してください。',
  conceptsRequestFailed: 'デザイン依頼の送信に失敗しました。',
  conceptsFeedbackFailed: '意見の送信に失敗しました。',
  conceptsSelectFailed: '選択の送信に失敗しました。',
  conceptsCancelFailed: 'キャンセルに失敗しました。',
  conceptsResetFailed: 'リセットに失敗しました。',
  conceptsTimeout: 'リクエストがタイムアウトしました — もう一度お試しください。',
  conceptsBubbleGenerate: '3案デザイン生成',
  conceptsBubbleDesigning: '3案デザイン中...',
  conceptsBubbleReady: '3案デザイン完了',
  conceptsBubbleTitle: 'AI に 3 案のデザインを生成させる',
  conceptsTargetQuestion: '何をデザインしますか？',
  conceptsTargetRedesign: '現在のページを再デザイン',
  conceptsTargetNewPage: '新しいページをデザイン',
  conceptsTargetNewPageSubtitle: 'ゼロから新しいページを作成',
  conceptsTargetBadgeNewPage: '新しいページ',
  conceptsTargetBadgeRedesign: (route) => `再デザイン ${route}`,
};

/** All reviewer strings by language. */
export const REVIEW_STRINGS: Record<ReviewLang, ReviewStrings> = {
  en: EN_STRINGS,
  'zh-TW': ZH_TW_STRINGS,
  ja: JA_STRINGS,
};

/** Strings for one reviewer language (defaults to English). */
export function getReviewStrings(lang: ReviewLang): ReviewStrings {
  return REVIEW_STRINGS[lang] ?? EN_STRINGS;
}
