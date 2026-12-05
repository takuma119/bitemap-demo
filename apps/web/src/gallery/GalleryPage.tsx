import { useState } from 'react';
import type { ReactNode } from 'react';

import { useTheme } from '../app/theme';
import type { IconName, TagVariant } from '../ui';
import {
  Badge,
  Bang,
  Button,
  Card,
  Checkbox,
  Chip,
  ChipGroup,
  Coin,
  Faces,
  Field,
  FOOD_ICON_URLS,
  foodIconUrl,
  Hand,
  Icon,
  ICON_PATHS,
  InputBar,
  Inset,
  Medal,
  MePill,
  Modal,
  OtpBoxes,
  Page,
  Pill,
  Progress,
  Radio,
  Ring,
  RoundButton,
  Scrim,
  Seg,
  Sheet,
  Sugg,
  TabBar,
  Tag,
  Tile,
  Tip,
  Toggle,
  WaitDots,
  Wheel,
} from '../ui';
import './gallery.css';

const CUISINES = [
  'ramen',
  'noodles',
  'bento',
  'curry',
  'breakfast',
  'dessert',
  'drink',
  'coffee',
  'snack',
];

const TAG_VARIANTS: TagVariant[] = [
  'coral',
  'leaf',
  'solid-leaf',
  'solid-coral',
  'butter',
  'sky',
  'ink',
  'line',
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bm-gallery-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Demo({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="bm-gallery-card">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function Frame({
  children,
  tall = false,
  sheet = false,
}: {
  children: ReactNode;
  tall?: boolean;
  sheet?: boolean;
}) {
  const classes = [
    'bm-gallery-frame',
    tall ? 'bm-gallery-frame-tall' : '',
    sheet ? 'bm-gallery-sheet' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return <div className={classes}>{children}</div>;
}

function ChipDemo() {
  const [one, setOne] = useState('bento');
  const [many, setMany] = useState<string[]>(['ramen', 'dessert']);
  return (
    <>
      <Demo title="單選（data-one）">
        <ChipGroup
          options={[
            { value: 'ramen', label: '拉麵' },
            { value: 'bento', label: '便當' },
            { value: 'curry', label: '咖哩' },
          ]}
          value={one}
          onChange={(next) => setOne(String(next))}
        />
      </Demo>
      <Demo title="多選">
        <ChipGroup
          options={[
            { value: 'ramen', label: '拉麵' },
            { value: 'dessert', label: '甜點' },
            { value: 'drink', label: '飲料' },
          ]}
          value={many}
          multiple
          onChange={(next) => setMany(Array.isArray(next) ? next : [next])}
        />
      </Demo>
      <Demo title="小型與營業中">
        <div className="bm-gallery-inline">
          <Chip sm>小吃</Chip>
          <Chip sm selected>
            都可以
          </Chip>
          <Chip open selected>
            營業中
          </Chip>
          <Chip>
            <Icon name="bowl" className="ic-s" />
            選一家店
          </Chip>
        </div>
      </Demo>
    </>
  );
}

function SegDemo() {
  const [value, setValue] = useState('one');
  return (
    <Demo title="分段控制">
      <Seg
        options={[
          { value: 'one', label: '一起滑' },
          { value: 'two', label: '已經選好店' },
        ]}
        value={value}
        onChange={setValue}
      />
    </Demo>
  );
}

function ToggleDemo() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  return (
    <Demo title="開關">
      <div className="bm-gallery-inline">
        <Toggle checked={on} onChange={setOn} label="示範模式" />
        <Toggle checked={off} onChange={setOff} label="搖桿移動" />
      </div>
    </Demo>
  );
}

function CheckDemo() {
  const [radio, setRadio] = useState(true);
  const [checked, setChecked] = useState(true);
  return (
    <>
      <Demo title="無線電選項">
        <Radio
          title="匿名食靈"
          description="附近的人看得到你，但不知道你是誰"
          selected={radio}
          onSelect={() => setRadio(!radio)}
        />
        <Radio title="只算人數" description="地圖上看不到你" />
      </Demo>
      <Demo title="勾選">
        <Checkbox checked={checked} onChange={setChecked}>
          我同意
        </Checkbox>
      </Demo>
    </>
  );
}

function OtpDemo() {
  return (
    <Demo title="驗證碼">
      <OtpBoxes onComplete={() => undefined} />
    </Demo>
  );
}

function WheelDemo() {
  const [five, setFive] = useState([3]);
  const [three, setThree] = useState([1]);
  const [two, setTwo] = useState([2, 4]);
  return (
    <div className="bm-gallery-grid">
      <Demo title="5 行">
        <Wheel
          id="g-five"
          columns={[{ items: ['今天', '明天', '後天', '週五', '週六', '週日', '下週', '下下週'] }]}
          value={five}
          onChange={setFive}
        />
        <span className="muted" data-wheel-value="five">
          目前：{five[0]}
        </span>
      </Demo>
      <Demo title="3 行（.c3）">
        <Wheel
          id="g-three"
          columns={[{ items: ['12', '13', '14', '15', '16', '17', '18'] }]}
          rows={3}
          value={three}
          onChange={setThree}
        />
        <span className="muted" data-wheel-value="three">
          目前：{three[0]}
        </span>
      </Demo>
      <Demo title="兩欄">
        <Wheel
          id="g-two"
          columns={[
            { items: ['12', '13', '14', '15', '16', '17'], width: 70 },
            { items: ['00', '15', '30', '45'], width: 70 },
          ]}
          separators={[':']}
          value={two}
          onChange={setTwo}
        />
        <span className="muted" data-wheel-value="two">
          目前：{two.join(' / ')}
        </span>
      </Demo>
    </div>
  );
}

function ShellDemo() {
  return (
    <div className="bm-gallery-grid">
      <Demo title="頁面：header、捲動區、foot">
        <Frame>
          <Page
            title="設定"
            right={<RoundButton icon="gear" label="設定" />}
            foot={
              <Button variant="coral" full>
                儲存
              </Button>
            }
          >
            <Card>
              <b>外觀</b>
              <span className="muted">系統 / 淺色 / 深色</span>
            </Card>
            <Card tight>
              <span>示範位置</span>
              <span className="muted">校門口</span>
            </Card>
          </Page>
        </Frame>
      </Demo>
      <Demo title="分頁列">
        <div className="bm-gallery-phone">
          <TabBar current="map" />
        </div>
      </Demo>
      <Demo title="底部面板：half">
        <Frame sheet>
          <Sheet half>
            <div className="sec-t" style={{ marginTop: 0 }}>
              今日精選
              <span>午餐 · 依再訪率</span>
            </div>
            <div className="rows flat">
              <div className="row">
                <Tile cuisine="ramen" size="l" iconSize={40} />
                <span className="tx">
                  <b>拉麵職人</b>
                  <small>營業中 · 至 21:00 · 步行 4 分</small>
                </span>
                <Icon name="chev" className="faint" />
              </div>
            </div>
          </Sheet>
        </Frame>
      </Demo>
      <Demo title="底部面板：place">
        <Frame sheet>
          <Sheet place notab>
            <div className="pl-hd">
              <span className="big-t">拉麵職人</span>
              <RoundButton icon="x" label="關閉" />
            </div>
            <div className="bm-gallery-inline">
              <Tag variant="leaf">營業中</Tag>
              <Tag>步行 4 分</Tag>
              <Tag variant="butter">Lv.12</Tag>
            </div>
            <Button variant="coral" full>
              出發
            </Button>
          </Sheet>
        </Frame>
      </Demo>
      <Demo title="搜尋面板與 notab">
        <Frame sheet>
          <Sheet srch notab={false}>
            <div className="search">
              <Icon name="search" />
              <span>想吃什麼？搜尋店名、料理、地點</span>
            </div>
            <div className="chips">
              <Chip sm>拉麵</Chip>
              <Chip sm>便當</Chip>
            </div>
          </Sheet>
        </Frame>
      </Demo>
      <Demo title="對話框">
        <Frame>
          <Modal bot animUp>
            <div className="m-hd">
              <RoundButton icon="x" label="關閉" />
              <div className="hd-t">想約飯？</div>
              <span />
            </div>
            <span className="lab">地圖上會這樣顯示</span>
            <Button variant="coral" full>
              開始想約飯
            </Button>
          </Modal>
        </Frame>
      </Demo>
      <Demo title="對話框：tall / fit">
        <Frame>
          <Modal tall>
            <b>分享多久</b>
            <span className="muted">15 分鐘 · 1 小時 · 到飯局結束</span>
          </Modal>
          <Modal fit>
            <b>刪除帳號</b>
            <span className="muted">請輸入「刪除」確認</span>
          </Modal>
        </Frame>
      </Demo>
      <Demo title="遮罩（scrim）">
        <Frame>
          <Scrim />
        </Frame>
      </Demo>
    </div>
  );
}

function ControlsDemo() {
  return (
    <div className="bm-gallery-grid">
      <Demo title="按鈕 b">
        <div className="bm-gallery-inline">
          <Button variant="coral">揪起來</Button>
          <Button variant="ink">出發</Button>
          <Button variant="leaf">已決定</Button>
          <Button variant="line">這次不了</Button>
          <Button variant="soft">柔和</Button>
          <Button variant="dash">虛線</Button>
          <Button variant="coral" sm>
            小按鈕
          </Button>
          <RoundButton icon="plus" label="新增" />
          <RoundButton icon="gear" label="設定" />
        </div>
        <Button variant="coral" full>
          全寬主要按鈕
        </Button>
      </Demo>
      <ChipDemo />
      <SegDemo />
      <ToggleDemo />
      <CheckDemo />
      <Demo title="欄位與前綴">
        <Field prefix="+886" placeholder="912 345 678" inputMode="tel" />
        <Field placeholder="想吃什麼？" />
      </Demo>
      <OtpDemo />
      <Demo title="輸入列與快速回覆">
        <Sugg
          items={[
            { label: '我到了', icon: <Icon name="check" className="ic-s" /> },
            { label: '等我 5 分' },
            { label: '幫我點' },
          ]}
        />
        <InputBar placeholder="說點什麼…" />
      </Demo>
    </div>
  );
}

function ContentDemo() {
  return (
    <div className="bm-gallery-grid">
      <Demo title="卡片">
        <Card>
          <b>午餐四人組</b>
          <small className="muted">12:30 · 校門口</small>
        </Card>
        <Card tight>
          <b>緊湊卡片</b>
          <small className="muted">gap 8、padding 14</small>
        </Card>
        <Card flat>
          <b>平面卡片</b>
        </Card>
        <Card state="choose">
          <Tag variant="coral">滑選中</Tag>
        </Card>
        <Card state="decided">
          <Tag variant="leaf">已決定</Tag>
        </Card>
        <Card state="done">
          <Tag variant="butter">成局</Tag>
        </Card>
        <Card state="invite">
          <Tag variant="coral">邀你</Tag>
        </Card>
      </Demo>
      <Demo title="列">
        <div className="rows">
          <div className="row">
            <Tile cuisine="curry" size="m" iconSize={28} />
            <span className="tx">
              <b>巷口咖哩</b>
              <small>步行 5 分 · 營業中</small>
            </span>
            <span className="end">12:05</span>
            <Icon name="chev" className="faint" />
          </div>
          <div className="row">
            <Tile cuisine="bento" size="m" iconSize={28} />
            <span className="tx">
              <b>阿嬤便當</b>
              <small>附近 2 人想約飯</small>
            </span>
            <Badge flat>2</Badge>
            <Icon name="chev" className="faint" />
          </div>
        </div>
      </Demo>
      <Demo title="料理磁磚 m / l">
        <div className="bm-gallery-inline">
          {CUISINES.map((cuisine) => (
            <Tile key={`m-${cuisine}`} cuisine={cuisine} size="m" iconSize={28} />
          ))}
        </div>
        <div className="bm-gallery-inline">
          {CUISINES.map((cuisine) => (
            <Tile key={`l-${cuisine}`} cuisine={cuisine} size="l" iconSize={40} />
          ))}
        </div>
      </Demo>
      <Demo title="標籤">
        <div className="bm-gallery-inline">
          {TAG_VARIANTS.map((variant) => (
            <Tag key={variant} variant={variant}>
              {variant}
            </Tag>
          ))}
          <Tag>
            <Icon name="cap" className="ic-s" />
            同校
          </Tag>
        </div>
      </Demo>
      <Demo title="徽章、膠囊、提示">
        <div className="bm-gallery-inline">
          <Badge>2</Badge>
          <Badge flat>3 人想約飯</Badge>
          <Pill variant="sky" icon={<Icon name="eye" className="ic-s" />}>
            大概位置
          </Pill>
          <Pill variant="coral" icon={<Icon name="msg" className="ic-s" />}>
            想約飯？
          </Pill>
        </div>
        <Tip icon={<Icon name="search" className="ic-s" />}>注音也找得到</Tip>
        <Tip top icon={<Icon name="shield" className="ic-s" />}>
          見面約在店裡
        </Tip>
        <Inset>內凹區塊：一層為限</Inset>
      </Demo>
      <Demo title="進度">
        <Progress value={0.64} variant="butter" />
        <Progress value={0.42} variant="coral" />
        <div style={{ position: 'relative', width: 120, height: 120 }}>
          <Ring value={0.68} size={120} />
        </div>
      </Demo>
      <Demo title="獎牌、硬幣、臉、等待點">
        <div className="bm-gallery-inline">
          <Medal variant="gold" />
          <Medal variant="silver" />
          <Medal variant="bronze" />
          <Coin />
          <Coin large />
          <WaitDots />
        </div>
        <Faces people={[{ species: 'pig' }, { species: 'taro' }, { species: 'pudding' }]} />
        <MePill name="小晴" level={12} bites={1250} />
      </Demo>
      <Demo title="Bang（！／？）">
        <div className="bm-gallery-inline">
          <span className="big-t">
            <Bang>升級！</Bang>
          </span>
          <span className="big-t">
            <Bang>成局！</Bang>
          </span>
        </div>
      </Demo>
    </div>
  );
}

function IconsDemo() {
  const names = Object.keys(ICON_PATHS) as IconName[];
  return (
    <>
      <Demo title={`${names.length} 個線性圖示`}>
        <div className="bm-gallery-icons">
          {names.map((name) => (
            <div key={name} className="bm-gallery-icon">
              <Icon name={name} />
              <span>{name}</span>
            </div>
          ))}
          <div className="bm-gallery-icon">
            <Hand />
            <span>Hand</span>
          </div>
        </div>
      </Demo>
    </>
  );
}

function FoodDemo() {
  return (
    <div className="bm-gallery-grid">
      <Demo title={`${Object.keys(FOOD_ICON_URLS).length} 個料理圖示`}>
        <div className="bm-gallery-foods">
          {Object.keys(FOOD_ICON_URLS).map((id) => (
            <div key={id} className="bm-gallery-food">
              <img src={foodIconUrl(id)} alt="" />
              <span>{id}</span>
            </div>
          ))}
        </div>
      </Demo>
      <Demo title="9 種料理磁磚（m / l）">
        <div className="bm-gallery-foods">
          {CUISINES.map((cuisine) => (
            <div key={cuisine} className="bm-gallery-food">
              <Tile cuisine={cuisine} size="m" iconSize={28} />
              <span>{cuisine}</span>
            </div>
          ))}
        </div>
        <div className="bm-gallery-foods">
          {CUISINES.map((cuisine) => (
            <div key={cuisine} className="bm-gallery-food">
              <Tile cuisine={cuisine} size="l" iconSize={40} />
              <span>{cuisine}</span>
            </div>
          ))}
        </div>
      </Demo>
    </div>
  );
}

export default function GalleryPage() {
  const { mode, setMode, resolved } = useTheme();

  return (
    <main className="bm-gallery">
      <div className="bm-gallery-head">
        <h1>BiteMap 元件館</h1>
        <Seg
          options={[
            { value: 'system', label: '系統' },
            { value: 'light', label: '淺色' },
            { value: 'dark', label: '深色' },
          ]}
          value={mode}
          onChange={setMode}
        />
        <span className="muted">目前：{resolved === 'dark' ? '深色' : '淺色'}</span>
        <nav className="bm-gallery-nav">
          <a href="/__gallery/colours">色彩系統</a>
          <a href="/">回到 App</a>
        </nav>
      </div>

      <Section title="Shell">
        <ShellDemo />
      </Section>
      <Section title="Controls">
        <ControlsDemo />
      </Section>
      <Section title="Content">
        <ContentDemo />
      </Section>
      <Section title="Wheel">
        <WheelDemo />
      </Section>
      <Section title="Icons">
        <IconsDemo />
      </Section>
      <Section title="Food">
        <FoodDemo />
      </Section>
    </main>
  );
}
