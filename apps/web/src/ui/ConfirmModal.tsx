import { Button } from './Controls';
import type { ConfirmOptions } from './confirmInApp';

export function ConfirmModal({
  options,
  finish,
}: {
  options: ConfirmOptions;
  finish: (accepted: boolean) => void;
}) {
  return (
    <>
      <button
        type="button"
        className="scrim bm-confirm-scrim"
        aria-label="關閉確認視窗"
        onClick={() => finish(false)}
      />
      <div
        className="modal mid bm-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="bm-confirm-title"
      >
        <h2 id="bm-confirm-title" className="big-t" style={{ fontSize: 22 }}>
          {options.title}
        </h2>
        {options.description ? <span className="muted">{options.description}</span> : null}
        <div className="b2">
          <Button variant="line" onClick={() => finish(false)}>
            {options.cancelLabel ?? '取消'}
          </Button>
          <Button variant={options.destructive ? 'coral' : 'ink'} onClick={() => finish(true)}>
            {options.confirmLabel ?? '確定'}
          </Button>
        </div>
      </div>
    </>
  );
}
