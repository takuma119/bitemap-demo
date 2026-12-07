import type { ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router';

import { SCREEN_BY_ID } from '../app/screens';
import { useTheme } from '../app/theme';
import {
  Button,
  Chip,
  Card,
  Icon,
  InputBar,
  OtpBoxes,
  RoundButton,
  Seg,
  TabBar,
  Tile,
  Toggle,
  Wheel,
} from '../ui';
import ColoursPage from './ColoursPage';
import { SPECIMEN_BY_KEY } from './specimens';
import './gallery.css';

const HOURS = Array.from({ length: 15 }, (_, i) => String(i + 9));
const MINS = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

interface PlaceRow {
  key: string;
  cuisine: string;
  cuisineZh: string;
  name: string;
  until: string;
  walk: number;
  price: string;
  re: number;
  n: number;
  social?: string;
}

const PLACE_ROWS: PlaceRow[] = [
  {
    key: 'ramen',
    cuisine: 'ramen',
    cuisineZh: '拉麵',
    name: '拉麵職人',
    until: '21:00',
    walk: 4,
    price: '$150–250',
    re: 86,
    n: 52,
    social: '阿哲 上週來過 · 3 人想約飯 12:30',
  },
  {
    key: 'bento',
    cuisine: 'bento',
    cuisineZh: '便當',
    name: '阿嬤便當',
    until: '19:30',
    walk: 6,
    price: '$90–140',
    re: 91,
    n: 38,
    social: '附近 2 人想約飯',
  },
  {
    key: 'beef',
    cuisine: 'noodles',
    cuisineZh: '麵食',
    name: '實踐路牛肉麵',
    until: '20:30',
    walk: 8,
    price: '$120–200',
    re: 78,
    n: 64,
  },
  {
    key: 'egg',
    cuisine: 'breakfast',
    cuisineZh: '早餐',
    name: '早安蛋餅屋',
    until: '13:30',
    walk: 3,
    price: '$40–90',
    re: 84,
    n: 96,
  },
  {
    key: 'curry',
    cuisine: 'curry',
    cuisineZh: '咖哩',
    name: '巷口咖哩',
    until: '20:00',
    walk: 5,
    price: '$130–180',
    re: 73,
    n: 29,
  },
  {
    key: 'douhua',
    cuisine: 'dessert',
    cuisineZh: '甜點',
    name: '夜市豆花',
    until: '24:00',
    walk: 7,
    price: '$50–80',
    re: 88,
    n: 41,
  },
];

function PlaceRowItem({ row }: { row: PlaceRow }) {
  return (
    <button type="button" className="row">
      <Tile cuisine={row.cuisine} size="l" iconSize={40} />
      <span className="tx">
        <b>{row.name}</b>
        <small>
          <i className="dot" /> <span className="open-t">營業中</span> · 至 {row.until} · 步行{' '}
          {row.walk} 分
        </small>
        <small>
          {row.cuisineZh} · {row.price} · 再訪 <b className="re">{row.re}%</b>（{row.n} 人）
        </small>
        {row.social ? (
          <small className="social">
            <Icon name="users" className="ic-s" /> {row.social}
          </small>
        ) : null}
      </span>
      <Icon name="chev" className="faint" />
    </button>
  );
}

function DemoCardToggles() {
  return (
    <Card>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <b>示範模式</b>
          <small className="muted">店家是真的；人和飯局是示範用的</small>
        </span>
        <Toggle checked label="示範模式" />
      </div>
      <div className="hr" />
      {[
        ['示範位置', '校門口'],
        ['搖桿移動', '開啟'],
        ['計時加快', '×16'],
      ].map(([label, value]) => (
        <div key={label} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15 }}>
          <span>{label}</span>
          <span className="muted">{value}</span>
        </div>
      ))}
    </Card>
  );
}

function renderSpecimen(key: string, resolved: 'light' | 'dark'): ReactNode {
  switch (key) {
    case 'tabbar':
      return (
        <div className="bm-specimen-tabbar">
          <TabBar current="meals" badge={2} />
        </div>
      );
    case 'page-head':
      return (
        <header className="hd">
          <RoundButton icon="back" label="返回" />
          <div className="hd-t">設定</div>
          <span />
        </header>
      );
    case 'buttons':
      return (
        <div className="pg-foot" style={{ paddingBottom: 40 }}>
          <Button variant="coral" full>
            去換裝
          </Button>
          <Button variant="line" full>
            太好了
          </Button>
        </div>
      );
    case 'chips':
      return (
        <div className="chips" data-one="">
          <Chip sm>$100 內</Chip>
          <Chip sm>$200 內</Chip>
          <Chip sm selected>
            都可以
          </Chip>
        </div>
      );
    case 'seg':
      return (
        <Seg
          options={[
            { value: 'system', label: '系統' },
            { value: 'light', label: '淺色' },
            { value: 'dark', label: '深色' },
          ]}
          value={resolved}
          onChange={() => undefined}
        />
      );
    case 'toggles':
      return <DemoCardToggles />;
    case 'otp':
      return <OtpBoxes onComplete={() => undefined} />;
    case 'wheel':
      return (
        <Wheel
          id="wh-t"
          columns={[
            { items: ['今天', '明天'], width: 90 },
            { items: HOURS, width: 64 },
            { items: MINS, width: 64 },
          ]}
          separators={['', ':']}
          value={[0, 3, 6]}
          onChange={() => undefined}
        />
      );
    case 'place-rows':
      return (
        <div className="rows flat">
          {PLACE_ROWS.map((row) => (
            <PlaceRowItem key={row.key} row={row} />
          ))}
        </div>
      );
    case 'tags':
      return (
        <div className="chips">
          <span className="tag">早餐</span>
          <span className="tag">甜點</span>
        </div>
      );
    case 'inputbar':
      return <InputBar placeholder="說點什麼…" />;
    case 'colours':
      return <ColoursPage />;
    default:
      return null;
  }
}

function numberParam(value: string | null, fallback: number): number {
  if (value === null) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export default function SpecimenPage() {
  const { key = '' } = useParams();
  const [params] = useSearchParams();
  const { resolved } = useTheme();
  const specimen = SPECIMEN_BY_KEY.get(key);

  const x = numberParam(params.get('x'), 0);
  const y = numberParam(params.get('y'), 0);
  const width = numberParam(params.get('w'), 394);
  const bg = params.get('bg') ?? specimen?.bg ?? 'bg';
  const fullPage = key === 'colours';
  // The prototype's reference crop carries the screen's tab bar underneath the
  // sheet (map-half's rows scroll behind it). Draw the same chrome above the
  // specimen, except for the tab bar specimen itself.
  const chromeTab = specimen ? SCREEN_BY_ID.get(specimen.screen)?.tab : null;

  return (
    <div className="bm-specimen-page" style={{ background: `var(--c-${bg})` }}>
      <div
        className="bm-specimen"
        data-specimen={key}
        style={{
          left: x,
          top: y,
          width,
          ...(fullPage ? { height: '100dvh' } : {}),
        }}
      >
        {renderSpecimen(key, resolved)}
      </div>
      {key !== 'tabbar' && chromeTab ? (
        <div className="bm-specimen-chrome">
          <TabBar current={chromeTab} />
        </div>
      ) : null}
    </div>
  );
}
