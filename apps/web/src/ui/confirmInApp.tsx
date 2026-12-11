import { createRoot } from 'react-dom/client';

import { ConfirmModal } from './ConfirmModal';

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

/** App-styled asynchronous confirmation, shared by flows that need a decision. */
export function confirmInApp(options: ConfirmOptions): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false);
  const host = document.createElement('div');
  host.className = 'bm-confirm-host';
  document.body.append(host);
  const root = createRoot(host);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (accepted: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('keydown', onKeyDown);
      root.unmount();
      host.remove();
      resolve(accepted);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish(false);
    };
    window.addEventListener('keydown', onKeyDown);
    root.render(<ConfirmModal options={options} finish={finish} />);
    window.requestAnimationFrame(() =>
      host.querySelector<HTMLButtonElement>('.modal button')?.focus(),
    );
  });
}
