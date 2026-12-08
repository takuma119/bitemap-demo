import { Icon } from '../ui';
import { useInstallPrompt, type UseInstallPromptOptions } from './install';

export interface InstallCardProps {
  /** Force showing the iOS instructions even if dismissed (e.g. from push settings). */
  forceIosHint?: boolean;
  options?: UseInstallPromptOptions;
}

export function InstallCard({ forceIosHint = false, options }: InstallCardProps) {
  const { canShow, mode, install, dismiss } = useInstallPrompt(options);
  const effectiveMode = canShow ? mode : forceIosHint ? 'ios' : null;
  if (effectiveMode === null) return null;

  return (
    <div className="card bm-install" role="region" aria-label="把 BiteMap 加到主畫面">
      <div className="bm-install-body">
        <div className="bm-install-title">把 BiteMap 加到主畫面</div>
        {effectiveMode === 'ios' ? (
          <div className="bm-install-sub">點分享 → 加入主畫面</div>
        ) : (
          <div className="bm-install-sub">更快開啟地圖與即時通知</div>
        )}
      </div>
      <div className="bm-install-actions">
        {effectiveMode === 'prompt' ? (
          <button
            type="button"
            className="b coral sm bm-install-btn"
            onClick={() => void install()}
          >
            安裝
          </button>
        ) : null}
        {canShow ? (
          <button type="button" className="bm-install-close" aria-label="關閉" onClick={dismiss}>
            <Icon name="x" className="ic-s" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
