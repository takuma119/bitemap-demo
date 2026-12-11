import type { MouseEventHandler, ReactNode } from 'react';

import { useOptionalBack } from '../app/useBack';
import { playSfx } from '../lib/audio';
import { Badge } from './Content';
import { Icon } from './Icon';
import type { IconName } from './icons';

/* V5.page: a header with back / title / right slot, a scroll body and an optional sticky foot. */
export interface PageProps {
  title?: ReactNode;
  children?: ReactNode;
  header?: boolean;
  back?: boolean;
  onBack?: () => void;
  center?: ReactNode;
  right?: ReactNode;
  scId?: string;
  foot?: ReactNode;
  hasTab?: boolean;
  tab?: boolean;
  className?: string;
}

export function Page({
  title,
  children,
  header = true,
  back = true,
  onBack,
  center,
  right,
  scId,
  foot,
  hasTab = false,
  tab = false,
  className,
}: PageProps) {
  const fallbackBack = useOptionalBack('/');
  const clickBack = onBack ?? fallbackBack;
  return (
    <div className={['pg', hasTab || tab ? 'has-tab' : '', className].filter(Boolean).join(' ')}>
      {header ? (
        <header className="hd">
          {back ? (
            <button
              type="button"
              className="rb"
              data-back
              aria-label="返回"
              onClick={() => {
                playSfx('back');
                clickBack?.();
              }}
            >
              <Icon name="back" />
            </button>
          ) : (
            <span />
          )}
          {center ?? <div className="hd-t">{title}</div>}
          {right ?? <span />}
        </header>
      ) : null}
      <div className="pg-sc" id={scId}>
        {children}
      </div>
      {foot ? <div className="pg-foot">{foot}</div> : null}
    </div>
  );
}

export type TabKey = 'map' | 'meals' | 'chat' | 'rank' | 'me';

const TABS: { key: TabKey; label: string; icon: IconName }[] = [
  { key: 'map', label: '地圖', icon: 'map' },
  { key: 'meals', label: '約飯', icon: 'users' },
  { key: 'chat', label: '聊天', icon: 'msg' },
  { key: 'rank', label: '排行榜', icon: 'trophy' },
  { key: 'me', label: '個人', icon: 'user' },
];

export interface TabBarProps {
  current?: TabKey;
  onSelect?: (tab: TabKey) => void;
  badge?: number;
  className?: string;
}

export function TabBar({ current, onSelect, badge = 0, className }: TabBarProps) {
  return (
    <nav className={['ph-tabs', className].filter(Boolean).join(' ')}>
      {TABS.map((tab) => (
        <button
          key={tab.key}
          type="button"
          className={tab.key === current ? 'on' : undefined}
          data-tab
          onClick={
            onSelect
              ? () => {
                  if (tab.key !== current) playSfx('pop');
                  onSelect(tab.key);
                }
              : undefined
          }
        >
          <Icon name={tab.icon} />
          {tab.label}
          {tab.key === 'chat' && badge > 0 ? <Badge>{badge}</Badge> : null}
        </button>
      ))}
    </nav>
  );
}

export type SheetVariant = 'half' | 'place' | 'srch';

export interface SheetProps {
  variant?: SheetVariant;
  half?: boolean;
  place?: boolean;
  srch?: boolean;
  notab?: boolean;
  handle?: boolean;
  className?: string;
  children?: ReactNode;
}

export function Sheet({
  variant,
  half = false,
  place = false,
  srch = false,
  notab = false,
  handle = true,
  className,
  children,
}: SheetProps) {
  const resolved = variant ?? (half ? 'half' : place ? 'place' : srch ? 'srch' : undefined);
  return (
    <div className={['sheet', resolved, notab ? 'notab' : '', className].filter(Boolean).join(' ')}>
      {handle ? <span className="handle" /> : null}
      {children}
    </div>
  );
}

export interface ModalProps {
  bot?: boolean;
  tall?: boolean;
  fit?: boolean;
  mid?: boolean;
  notab?: boolean;
  animUp?: boolean;
  className?: string;
  children?: ReactNode;
}

export function Modal({
  bot = false,
  tall = false,
  fit = false,
  mid = false,
  notab = false,
  animUp = false,
  className,
  children,
}: ModalProps) {
  return (
    <div
      className={[
        'modal',
        bot ? 'bot' : '',
        tall ? 'tall' : '',
        fit ? 'fit' : '',
        mid ? 'mid' : '',
        notab ? 'notab' : '',
        animUp ? 'anim-up' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  );
}

export interface ScrimProps {
  onClick?: MouseEventHandler<HTMLDivElement>;
  className?: string;
}

/** Click-to-close only when the caller passes onClick (v5 only allows it on some screens). */
export function Scrim({ onClick, className }: ScrimProps) {
  return <div className={['scrim', className].filter(Boolean).join(' ')} onClick={onClick} />;
}
