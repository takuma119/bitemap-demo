import { BUDGET_BANDS, TASTE_TAGS } from '@bitemap/shared';
import type { BudgetBand, TasteTag } from '@bitemap/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { Chip, Icon, foodIconUrl } from '../../ui';
import { useTRPC } from '../../lib/trpc';
import { OnboardingHeader } from './OnboardingHeader';
import { useOnboarding } from './OnboardingContext';
import { useOnboardingBack } from './useOnboardingBack';
import { isParity } from './parity';

const MAX_TAGS = 3;

export function OnboardTasteScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const goBack = useOnboardingBack('/onboard-creature');
  const { taste, setTaste } = useOnboarding();
  const parity = isParity();

  const [tags, setTags] = useState<TasteTag[]>(parity ? [] : taste.tags);
  const [budgetBand, setBudgetBand] = useState<BudgetBand>(parity ? '100_200' : taste.budgetBand);
  const [message, setMessage] = useState<string | null>(null);

  const save = useMutation(
    trpc.me.setTaste.mutationOptions({
      onSuccess: (_result, variables) => {
        setTaste({ tags: variables.tags, budgetBand: variables.budgetBand });
        void navigate('/onboard-visible');
      },
      onError: () => setMessage('儲存失敗，請再試一次'),
    }),
  );

  const continueWith = (nextTags: TasteTag[]) => {
    setMessage(null);
    if (parity) {
      void navigate('/onboard-visible');
      return;
    }
    save.mutate({ tags: nextTags, budgetBand });
  };

  const toggle = (tag: TasteTag) => {
    setTags((current) => {
      if (current.includes(tag)) return current.filter((entry) => entry !== tag);
      if (current.length >= MAX_TAGS) return current;
      return [...current, tag];
    });
  };

  return (
    <div className="pg">
      <OnboardingHeader n={4} onBack={goBack} />
      <div className="pg-sc" style={{ gap: 12 }}>
        <h1 className="big-t" style={{ fontSize: 28, marginTop: 6 }}>
          你是哪一派？
        </h1>
        <span className="muted" style={{ fontSize: 14.5, marginTop: -6 }}>
          選 3 個，會放上你的美食名片 · 已選{' '}
          <b id="t-n" style={{ color: 'var(--c-ink)' }}>
            {tags.length}
          </b>
          /3
        </span>
        <div className="chips" id="t-chips">
          {TASTE_TAGS.map((entry) => (
            <Chip
              key={entry.key}
              selected={tags.includes(entry.key)}
              onClick={() => toggle(entry.key)}
            >
              {entry.key === 'late_night' ? (
                <Icon name="moon" className="ic-s" />
              ) : (
                <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
              )}
              {entry.zh}
            </Chip>
          ))}
        </div>
        <b style={{ marginTop: 10 }}>一餐通常花多少？</b>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {BUDGET_BANDS.map((entry) => (
            <Chip
              key={entry.key}
              selected={budgetBand === entry.key}
              onClick={() => setBudgetBand(entry.key)}
              style={{ justifyContent: 'center', height: 46 }}
            >
              {entry.zh}
            </Chip>
          ))}
        </div>
        {message ? (
          <span role="alert" style={{ color: 'var(--c-coral-text)', fontSize: 13 }}>
            {message}
          </span>
        ) : null}
      </div>
      <div className="pg-foot" style={{ paddingBottom: 36 }}>
        <div className="b2">
          <button
            className="b line"
            type="button"
            onClick={() => continueWith([])}
            disabled={save.isPending}
          >
            略過
          </button>
          <button
            className="b coral"
            type="button"
            onClick={() => continueWith(tags)}
            disabled={save.isPending}
          >
            下一步
          </button>
        </div>
      </div>
    </div>
  );
}
