import type { NotificationItem } from '@bitemap/shared';

function hrefQueryId(href: string): string | null {
  const qIndex = href.indexOf('?');
  if (qIndex === -1) return null;
  return new URLSearchParams(href.slice(qIndex)).get('id');
}

export function shouldToastNotification(
  item: Pick<NotificationItem, 'refType' | 'refId' | 'href'>,
  location: { pathname: string; search: string },
): boolean {
  if (location.pathname === '/notifications') return false;
  if (`${location.pathname}${location.search}` === item.href) return false;
  if (item.refId) {
    const currentId = new URLSearchParams(location.search).get('id');
    if (
      currentId === item.refId &&
      (item.refType === 'meal' || hrefQueryId(item.href) === item.refId)
    ) {
      return false;
    }
  }
  return true;
}
