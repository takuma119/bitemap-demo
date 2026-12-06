/**
 * Map-screen chrome. The map itself lives in the single app-shell `MapHost`;
 * these views only draw the pills, the locate button and the bottom sheet.
 */
import { formatHHMM, taipeiMinute } from '@bitemap/shared';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import type { ScreenMeta } from '../../app/screens';
import { Icon } from '../../ui';
import { useMapEngine } from '../../map/MapContext';
import { MapHalfSheet } from './MapHalfSheet';
import { MapPlaceSheet } from './MapPlaceSheet';
import { MapSearchSheet } from '../search/MapSearchSheet';

function LocateButton() {
  const engine = useMapEngine();
  return (
    <button
      type="button"
      className="rb bm-locate"
      aria-label="回到我的位置"
      onClick={() => engine?.locate()}
    >
      <Icon name="locate" />
    </button>
  );
}

function HomeSheet() {
  const engine = useMapEngine();
  const navigate = useNavigate();
  const count = engine?.places.length ?? 0;
  return (
    <>
      <div className="fl bm-map-pill" style={{ top: 58, left: 16 }}>
        <span className="pill">
          <Icon name="locate" className="ic-s" />
          附近 {count} 家
        </span>
      </div>
      <LocateButton />
      <div className="sheet">
        <span className="handle" />
        <button
          type="button"
          className="search"
          aria-label="附近店家"
          onClick={() => {
            void navigate('/map-half');
          }}
        >
          <Icon name="search" />
          <span className="q">想吃什麼？</span>
        </button>
        <div className="chips">
          <button type="button" className="chip on open">
            營業中
          </button>
        </div>
      </div>
    </>
  );
}

function NightSheet() {
  const engine = useMapEngine();
  const openCount = engine?.openCount ?? 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const minute = taipeiMinute(now);
  const openPlaces = (engine?.places ?? []).filter((place) => place.open).slice(0, 3);
  return (
    <div className="sheet">
      <span className="handle" />
      <div className="ng-head">
        <span className="ng-pill">
          <Icon name="moon" className="ic-s" />
          {formatHHMM(minute)} · 宵夜
        </span>
        <span className="ng-count">
          附近 <b>{openCount}</b> 家營業中
        </span>
      </div>
      <div className="ng-note">
        <Icon name="moon" className="ic-s" />
        <span>23:00–07:00 大家的食靈都回家睡覺 · 明天 07:00 再出來</span>
      </div>
      {openPlaces.map((place) => (
        <div className="row" key={place.id} style={{ padding: '4px 0' }}>
          <span className="tx">
            <b>{place.name}</b>
            <small>
              <span className="open-t">營業中</span> · 步行 {place.walkMin} 分
            </small>
          </span>
        </div>
      ))}
    </div>
  );
}

function AwaySheet() {
  const engine = useMapEngine();
  const navigate = useNavigate();
  const short = engine?.town?.short ?? '中原';
  return (
    <>
      <div className="fl" style={{ top: 54, left: 13 }}>
        <span className="pill aw-pill">你不在附近・先逛逛{short}</span>
      </div>
      <LocateButton />
      <div className="sheet">
        <span className="handle" />
        <button
          type="button"
          className="search"
          aria-label="附近店家"
          onClick={() => {
            void navigate('/map-half');
          }}
        >
          <Icon name="search" />
          <span className="q">搜尋{short}店家</span>
        </button>
        <span className="aw-count">
          附近 <b>{engine?.openCount ?? 0}</b> 家營業中
        </span>
      </div>
    </>
  );
}

function MapSheet({ screen }: { screen: ScreenMeta }) {
  switch (screen.id) {
    case 'map-half':
      return <MapHalfSheet />;
    case 'map-place':
      return <MapPlaceSheet />;
    case 'map-search':
      return <MapSearchSheet />;
    default:
      return <GenericMapSheet screen={screen} />;
  }
}

function GenericMapSheet({ screen }: { screen: ScreenMeta }) {
  const engine = useMapEngine();
  const navigate = useNavigate();
  return (
    <>
      <div className="fl" style={{ top: 58, left: 16 }}>
        <span className="pill">{screen.zh}</span>
      </div>
      <LocateButton />
      <div className={screen.id === 'map-half' ? 'sheet half' : 'sheet'}>
        <button
          type="button"
          className="handle"
          aria-label="收合"
          onClick={() => {
            void navigate('/');
          }}
        />
        <p className="muted">
          附近 {engine?.places.length ?? 0} 家 · 營業中 {engine?.openCount ?? 0} 家
        </p>
      </div>
    </>
  );
}

export function MapScreen({ screen }: { screen: ScreenMeta }) {
  const engine = useMapEngine();
  const mode = engine?.mode ?? (screen.id === 'map-night' ? 'night' : 'home');
  const isMain = screen.id === 'map-home' || screen.id === 'map-night' || screen.id === 'map-away';

  return (
    <div className="bm-map-ui" data-map-view={mode}>
      {screen.id === 'map-away' || (isMain && mode === 'away') ? (
        <AwaySheet />
      ) : isMain && mode === 'night' ? (
        <NightSheet />
      ) : isMain ? (
        <HomeSheet />
      ) : (
        <MapSheet screen={screen} />
      )}
    </div>
  );
}
