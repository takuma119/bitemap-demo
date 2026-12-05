import { Icon } from '../../ui';

export interface OnboardingHeaderProps {
  n: 1 | 2 | 3 | 4 | 5;
  onBack?: () => void;
}

/** `obHead(n)` from the v5 prototype: back, five progress bars, `n/5`. */
export function OnboardingHeader({ n, onBack }: OnboardingHeaderProps) {
  return (
    <header className="hd">
      <button className="rb" data-back aria-label="返回" onClick={onBack}>
        <Icon name="back" />
      </button>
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
