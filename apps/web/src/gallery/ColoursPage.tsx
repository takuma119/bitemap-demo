import type { CSSProperties, ReactNode } from 'react';

import { Badge, Button, Card, Chip, Coin, Icon, Page, Tag, Tile, Toggle } from '../ui';

interface ColourRow {
  k: string;
  zh: string;
  m: string;
  use: string;
  demo: ReactNode;
}

const COLOURS: ColourRow[] = [
  {
    k: 'coral',
    zh: '番茄紅',
    m: '現在一起吃',
    use: '每頁唯一的主要按鈕、想約飯的人、滑選中的飯局、印章墨水、未讀',
    demo: (
      <>
        <Button variant="coral" sm>
          揪起來
        </Button>
        <Tag variant="coral">3 人想約飯</Tag>
        <Tag variant="coral">滑選中</Tag>
        <Badge flat>2</Badge>
      </>
    ),
  },
  {
    k: 'leaf',
    zh: '葉綠',
    m: '可以了',
    use: '營業中、已決定、到了 ✓、開關、你在地圖上的位置、現在的分頁',
    demo: (
      <>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13.5 }}>
          <i className="dot" />
          <span className="open-t">營業中</span>
        </span>
        <Tag variant="leaf">
          <Icon name="check" className="ic-s" />
          已決定
        </Tag>
        <Tag variant="leaf">阿哲 已到</Tag>
        <Toggle label="已決定" defaultChecked />
      </>
    ),
  },
  {
    k: 'butter',
    zh: '奶油黃',
    m: '獎勵',
    use: 'Bites、等級、解鎖、成局',
    demo: (
      <>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            font: '400 20px/1 var(--f-disp)',
          }}
        >
          <Coin large />
          1,250
        </span>
        <Tag variant="butter">+30 Bites</Tag>
        <Tag variant="butter">Lv.12</Tag>
        <Tag variant="butter">解鎖 拉麵帽</Tag>
      </>
    ),
  },
  {
    k: 'sky',
    zh: '天空藍',
    m: '隱私和提示',
    use: '誰看得到我、分享位置、小提示',
    demo: (
      <>
        <span className="pill sky" style={{ boxShadow: 'none', border: '1px solid var(--c-line)' }}>
          <Icon name="eye" className="ic-s" />
          大概位置
        </span>
        <div className="tip" style={{ padding: '7px 10px' }}>
          <Icon name="search" className="ic-s" />
          注音也找得到
        </div>
      </>
    ),
  },
  {
    k: 'ink',
    zh: '墨色',
    m: '你選的、正在走的',
    use: '選中的選項、出發、導航卡、次要按鈕',
    demo: (
      <>
        <Chip sm selected>
          都可以
        </Chip>
        <Chip sm>$100 內</Chip>
        <Button variant="ink" sm>
          出發
        </Button>
      </>
    ),
  },
];

const FOODS: Array<[string, string]> = [
  ['ramen', '拉麵'],
  ['noodles', '麵食'],
  ['bento', '便當'],
  ['curry', '咖哩'],
  ['breakfast', '早餐'],
  ['dessert', '甜點'],
  ['drink', '飲料'],
  ['coffee', '咖啡'],
  ['snack', '小吃'],
];

function colourValue(name: string, suffix = ''): string {
  return `var(--c-${name}${suffix})`;
}

export default function ColoursPage() {
  return (
    <Page title="色彩系統" back={false}>
      <p className="cs-lead">
        每個顏色只做一件事。
        <br />
        看到顏色，就知道發生什麼事。
      </p>
      {COLOURS.map((colour) => (
        <Card key={colour.k} className="cs-c">
          <div className="cs-h">
            <span
              className="cs-sw"
              style={
                {
                  '--m': colourValue(colour.k),
                  '--s': colourValue(colour.k, '-soft'),
                } as CSSProperties
              }
            />
            <span className="cs-t">
              <b>{colour.zh}</b>
              <span
                style={{
                  color: colourValue(
                    colour.k === 'ink' ? 'ink' : colour.k,
                    colour.k === 'ink' ? '' : '-text',
                  ),
                }}
              >
                {colour.m}
              </span>
            </span>
          </div>
          <small className="muted cs-use">{colour.use}</small>
          <div className="cs-demo">{colour.demo}</div>
        </Card>
      ))}
      <Card className="cs-c">
        <div className="cs-h">
          <span className="cs-sw cs-sw-food" />
          <span className="cs-t">
            <b>料理色</b>
            <span className="muted">一眼看出是什麼店</span>
          </span>
        </div>
        <div className="cs-foods">
          {FOODS.map(([key, zh]) => (
            <span key={key} className="cs-food">
              <Tile cuisine={key} size="m" iconSize={30} />
              <small>{zh}</small>
            </span>
          ))}
        </div>
      </Card>
      <Card className="cs-c">
        <div className="cs-h">
          <span className="cs-t" style={{ marginLeft: 2 }}>
            <b>飯局狀態</b>
            <span className="muted">看卡片左邊的顏色</span>
          </span>
        </div>
        <div className="cs-states">
          {(
            [
              ['st-choose', 'coral', '滑選中', '大家在滑'],
              ['st-decided', 'leaf', '已決定', '拉麵職人 12:30'],
              ['st-done', 'butter', '成局', '5 人都到了'],
            ] as const
          ).map(([state, tag, label, caption], index) => (
            <FragmentWithArrow key={state} last={index === 2}>
              <Card flat className={`st ${state} cs-st`}>
                <Tag variant={tag}>{label}</Tag>
                <small className="muted">{caption}</small>
              </Card>
            </FragmentWithArrow>
          ))}
        </div>
      </Card>
      <Card className="cs-c">
        <div className="cs-h">
          <span className="cs-t" style={{ marginLeft: 2 }}>
            <b>版面</b>
            <span className="muted">米色頁面、白卡片、細邊線</span>
          </span>
        </div>
        <div className="cs-page">
          <div className="cs-mini">
            <Tile cuisine="ramen" size="m" iconSize={24} />
            <span>
              <b>拉麵職人</b>
              <small className="muted">步行 4 分</small>
            </span>
          </div>
          <div className="cs-mini">
            <Tile cuisine="curry" size="m" iconSize={24} />
            <span>
              <b>巷口咖哩</b>
              <small className="muted">步行 5 分</small>
            </span>
          </div>
        </div>
        <small className="muted cs-use">卡片靠一條細邊線分開，不靠陰影。卡片裡最多再放一層。</small>
      </Card>
    </Page>
  );
}

function FragmentWithArrow({ last, children }: { last: boolean; children: ReactNode }) {
  return (
    <>
      {children}
      {last ? null : (
        <span className="faint cs-arrow">
          <Icon name="chev" className="ic-s" />
        </span>
      )}
    </>
  );
}
