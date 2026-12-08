/** 換裝 (WP5.6): preview my creature, buy and equip wardrobe items. */
import {
  ACC_SLOT_UNLOCK_LEVEL,
  CUISINES,
  ITEM_CATALOG,
  type AccKey,
  type ColourKey,
  type CuisineKey,
  type HatKey,
  type SpeciesKey,
  type WardrobeCatalogItem,
  type WardrobeEquipInput,
  type WardrobeEquipped,
  type WardrobeItem,
} from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { Coin, Creature, Page, Seg } from '../../ui';

export type WardrobeTab = 'species' | 'colour' | 'hat' | 'acc';

/** v5's tab order, with 帽子 first because it is the common edit. */
export const WARDROBE_TABS: readonly { value: WardrobeTab; label: string }[] = [
  { value: 'species', label: '種類' },
  { value: 'colour', label: '顏色' },
  { value: 'hat', label: '帽子' },
  { value: 'acc', label: '配件' },
];

/** The zh copy for each `wardrobe` error key (`WARDROBE_ERRORS`). */
export const WARDROBE_ERROR_ZH: Readonly<Record<string, string>> = {
  'not-found': '找不到這件',
  owned: '已經有這件了',
  'unlock-only': '這件要用玩法解鎖',
  insufficient: 'Bites 不夠',
  'not-owned': '還沒有這件',
  'acc-slot-locked': `Lv.${ACC_SLOT_UNLOCK_LEVEL} 才解鎖配件欄`,
};

const ITEM_BY_ID = new Map(ITEM_CATALOG.map((item) => [item.id, item]));

/** The selected key for one tab, from a full equipment set. */
export function selectedKey(selection: WardrobeEquipped, kind: WardrobeTab): string | null {
  switch (kind) {
    case 'species':
      return selection.species;
    case 'colour':
      return selection.colour;
    case 'hat':
      return selection.hat;
    case 'acc':
      return selection.acc;
  }
}

/** `selection` with `item` worn in its own slot. */
export function selectionWithItem(
  selection: WardrobeEquipped,
  item: WardrobeCatalogItem,
): WardrobeEquipped {
  switch (item.kind) {
    case 'species':
      return { ...selection, species: item.key as SpeciesKey };
    case 'colour':
      return { ...selection, colour: item.key as ColourKey };
    case 'hat':
      return { ...selection, hat: item.key as HatKey };
    case 'acc':
      return { ...selection, acc: item.key as AccKey };
  }
}

/** 「拉麵 2/3」 for a hat, 「甜點 2/5 家」 for 豆花色, 「成局 3/5」, 「Lv.13」. */
export function unlockProgressText(
  item: WardrobeCatalogItem,
  definition: WardrobeItem | undefined,
): string {
  const unlock = item.unlock;
  if (unlock === null) return '';
  switch (unlock.kind) {
    case 'cuisine_stamps': {
      const rule = definition?.unlock;
      const cuisine: CuisineKey | null = rule?.kind === 'cuisine_stamps' ? rule.cuisine : null;
      const zh = cuisine === null ? '' : (CUISINES.find((c) => c.key === cuisine)?.zh ?? '');
      const prefix = zh === '' ? '' : `${zh} `;
      const suffix = item.kind === 'colour' ? ' 家' : '';
      return `${prefix}${unlock.have}/${unlock.need}${suffix}`;
    }
    case 'meals_done':
      return `成局 ${unlock.have}/${unlock.need}`;
    case 'level':
      return `Lv.${unlock.need}`;
  }
}

export type WardrobeCellTone = 'equipped' | 'owned' | 'price' | 'progress';

export interface WardrobeCellLabel {
  readonly text: string;
  readonly tone: WardrobeCellTone;
  /** Unlock progress reads at opacity .6 in v5. */
  readonly dim: boolean;
}

/** The tag line under one grid cell. */
export function wardrobeCellLabel(
  item: WardrobeCatalogItem,
  selection: WardrobeEquipped,
  accSlotUnlocked: boolean,
): WardrobeCellLabel {
  if (item.kind === 'acc' && !accSlotUnlocked) {
    return { text: `Lv.${ACC_SLOT_UNLOCK_LEVEL} 解鎖配件欄`, tone: 'progress', dim: true };
  }
  if (item.owned) {
    const on = selectedKey(selection, item.kind) === item.key;
    return { text: on ? '穿著中' : '已擁有', tone: on ? 'equipped' : 'owned', dim: false };
  }
  // A priced item can still be locked behind progress (hats, 豆花色): show the
  // progress until the rule is satisfied, the price only once it is.
  if (item.unlock !== null && (item.price === null || item.unlock.have < item.unlock.need)) {
    return {
      text: unlockProgressText(item, ITEM_BY_ID.get(item.id)),
      tone: 'progress',
      dim: true,
    };
  }
  if (item.price !== null) {
    return { text: String(item.price), tone: 'price', dim: false };
  }
  return {
    text: unlockProgressText(item, ITEM_BY_ID.get(item.id)),
    tone: 'progress',
    dim: true,
  };
}

/** Only the fields that differ from what is already equipped. */
export function pendingEquipInput(
  pending: WardrobeEquipped,
  equipped: WardrobeEquipped,
): WardrobeEquipInput {
  const changes: WardrobeEquipInput = {};
  if (pending.species !== equipped.species) changes.species = pending.species;
  if (pending.colour !== equipped.colour) changes.colour = pending.colour;
  if (pending.hat !== equipped.hat) changes.hat = pending.hat;
  if (pending.acc !== equipped.acc) changes.acc = pending.acc;
  return changes;
}

/** The zh toast copy for a failed `wardrobe` mutation. */
export function wardrobeErrorToast(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  return WARDROBE_ERROR_ZH[message] ?? '設定失敗，請再試一次';
}

export function WardrobeScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const catalog = useQuery({
    ...trpc.wardrobe.catalog.queryOptions(),
    retry: false,
    enabled: session.data?.onboardingDone === true,
  });

  const [tab, setTab] = useState<WardrobeTab>('hat');
  const [pendingOverride, setPendingOverride] = useState<WardrobeEquipped | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2_500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const goBack = (): void => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else {
      void navigate('/me');
    }
  };

  const buy = useMutation(
    trpc.wardrobe.buy.mutationOptions({
      onSuccess: async (_data, variables) => {
        const item = catalog.data?.items.find((candidate) => candidate.id === variables.itemId);
        setPendingOverride((current) => {
          const base = current ?? catalog.data?.equipped;
          if (item === undefined || base === undefined) return current;
          return selectionWithItem(base, item);
        });
        setPreviewId(null);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: trpc.wardrobe.catalog.queryKey() }),
          queryClient.invalidateQueries({ queryKey: trpc.bites.summary.queryKey() }),
          queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() }),
        ]);
      },
      onError: (error) => setToast(wardrobeErrorToast(error)),
    }),
  );

  const equip = useMutation(
    trpc.wardrobe.equip.mutationOptions({
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() }),
          queryClient.invalidateQueries({ queryKey: trpc.wardrobe.catalog.queryKey() }),
        ]);
        goBack();
      },
      onError: (error) => setToast(wardrobeErrorToast(error)),
    }),
  );

  if (session.data === null) {
    return (
      <Page title="換裝" hasTab onBack={goBack}>
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  if (catalog.isPending) {
    return (
      <Page title="換裝" hasTab onBack={goBack}>
        <span className="muted">載入中…</span>
      </Page>
    );
  }

  if (catalog.isError || catalog.data === undefined) {
    return (
      <Page title="換裝" hasTab onBack={goBack}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  const data = catalog.data;
  const pending = pendingOverride ?? data.equipped;
  const previewItem =
    previewId === null ? undefined : data.items.find((item) => item.id === previewId);
  const shown = previewItem === undefined ? pending : selectionWithItem(pending, previewItem);

  const nameOf = (kind: WardrobeTab, key: string | null): string => {
    if (key === null) return '';
    return data.items.find((item) => item.kind === kind && item.key === key)?.zh ?? '';
  };
  const nameLine = [
    nameOf('species', shown.species),
    nameOf('colour', shown.colour),
    nameOf('hat', shown.hat),
  ]
    .filter(Boolean)
    .join(' · ');

  const selectItem = (item: WardrobeCatalogItem): void => {
    if (item.kind === 'acc' && !data.accSlotUnlocked) return;
    if (!item.owned) {
      setPreviewId(item.id);
      return;
    }
    setPreviewId(null);
    setPendingOverride((current) => {
      const base = current ?? data.equipped;
      if (
        (item.kind === 'hat' || item.kind === 'acc') &&
        selectedKey(base, item.kind) === item.key
      ) {
        return item.kind === 'hat' ? { ...base, hat: null } : { ...base, acc: null };
      }
      return selectionWithItem(base, item);
    });
  };

  const complete = (): void => {
    const changes = pendingEquipInput(pending, data.equipped);
    if (Object.keys(changes).length === 0) {
      goBack();
      return;
    }
    equip.mutate(changes);
  };

  const buyablePreview =
    previewItem !== undefined &&
    !previewItem.owned &&
    previewItem.price !== null &&
    (previewItem.kind !== 'acc' || data.accSlotUnlocked);

  const gridItems = data.items.filter((item) => item.kind === tab);

  const foot =
    buyablePreview && previewItem !== undefined && previewItem.price !== null ? (
      <button
        type="button"
        className="b coral full"
        disabled={!previewItem.affordable || buy.isPending}
        onClick={() => buy.mutate({ itemId: previewItem.id })}
      >
        <Coin /> 用 {previewItem.price} Bites 解鎖
      </button>
    ) : (
      <button type="button" className="b coral full" disabled={equip.isPending} onClick={complete}>
        完成
      </button>
    );

  return (
    <>
      <Page title="換裝" hasTab onBack={goBack} foot={foot}>
        <div className="card" style={{ alignItems: 'center', gap: 6, padding: '18px 16px 14px' }}>
          <span className="tag butter" style={{ position: 'absolute', top: 14, right: 14 }}>
            <Coin /> {data.balance.toLocaleString()}
          </span>
          <div
            className="popin"
            style={{
              width: 150,
              height: 150,
              borderRadius: '50%',
              background: 'radial-gradient(circle,var(--c-butter-soft),transparent 70%)',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <Creature
              species={shown.species}
              colour={shown.colour}
              hat={shown.hat}
              acc={shown.acc}
              size={140}
            />
          </div>
          <b style={{ fontSize: 15 }}>{nameLine}</b>
        </div>

        <Seg
          options={[...WARDROBE_TABS]}
          value={tab}
          onChange={(next) => {
            setTab(next);
            setPreviewId(null);
          }}
        />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10 }}>
          {gridItems.map((item) => {
            const label = wardrobeCellLabel(item, pending, data.accSlotUnlocked);
            const on = selectedKey(pending, item.kind) === item.key;
            const lockedAcc = item.kind === 'acc' && !data.accSlotUnlocked;
            return (
              <button
                key={item.id}
                type="button"
                data-item-id={item.id}
                disabled={lockedAcc}
                onClick={() => selectItem(item)}
                style={{
                  borderRadius: 18,
                  background: 'var(--c-card)',
                  padding: '10px 4px 8px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 2,
                  border: `2px solid ${on || previewId === item.id ? 'var(--c-ink)' : 'transparent'}`,
                  boxShadow: 'var(--c-shadow)',
                  opacity: label.dim ? 0.6 : 1,
                }}
              >
                {item.kind === 'species' ? (
                  <Creature species={item.key as SpeciesKey} size={54} />
                ) : item.kind === 'colour' ? (
                  <Creature species={pending.species} colour={item.key as ColourKey} size={54} />
                ) : item.kind === 'hat' ? (
                  <Creature species="pig" hat={item.key as HatKey} size={54} />
                ) : (
                  <Creature species="pig" acc={item.key as AccKey} size={54} />
                )}
                <b style={{ fontSize: 13 }}>{item.zh}</b>
                {label.tone === 'owned' || label.tone === 'equipped' ? (
                  <span style={{ color: 'var(--c-leaf)', fontSize: 11.5, fontWeight: 700 }}>
                    {label.text}
                  </span>
                ) : label.tone === 'price' ? (
                  <span
                    style={{
                      color: 'var(--c-butter-text)',
                      fontSize: 11.5,
                      fontWeight: 700,
                      display: 'inline-flex',
                      gap: 3,
                      alignItems: 'center',
                    }}
                  >
                    <Coin />
                    {label.text}
                  </span>
                ) : (
                  <span className="faint" style={{ fontSize: 11.5, fontWeight: 600 }}>
                    {label.text}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <p className="cap">陌生人只看得到種類、顏色和帽子</p>
      </Page>

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
