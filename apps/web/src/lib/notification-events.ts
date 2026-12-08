import type { NotificationItem } from '@bitemap/shared';

type Listener = (item: NotificationItem) => void;

const listeners = new Set<Listener>();

export function onNotificationArrived(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitNotificationArrived(item: NotificationItem): void {
  for (const listener of [...listeners]) listener(item);
}
