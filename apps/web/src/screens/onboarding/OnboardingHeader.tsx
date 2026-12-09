import { Icon } from '../../ui';

export interface OnboardingHeaderProps {
  n: 1 | 2 | 3 | 4 | 5;
  onBack?: () => void;
  /**
   * False on the first step outside `?parity=1`: an unsigned visitor has
   * nowhere to go back to (`/` sends them straight back here), so the button
   * is an invisible placeholder that keeps the progress bars centred.
   */
  showBack?: boolean;
}

/** `obHead(n)` from the v5 prototype: back, five progress bars, `n/5`. */
export function OnboardingHeader({ n, onBack, showBack = true }: OnboardingHeaderProps) {
  return (
    <header className="hd">
      {showBack ? (
        <button className="rb" data-back aria-label="返回" onClick={onBack}>
          <Icon name="back" />
        </button>
      ) : (
        <span className="rb" aria-hidden="true" />
      )}
      <div className="steps">
        {[1, 2, 3, 4, 5].map((step) => (
          <i key={step} className={step <= n ? 'on' : ''} />
        ))}
      </div>
      <span className="muted" style={{ fontSize: 14, textAlign: 'right' }}>
        {n}/5
      </span>
    </header>
  );
}
