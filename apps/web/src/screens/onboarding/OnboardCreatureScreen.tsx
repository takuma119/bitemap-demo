import { COLOURS, SPECIES } from '@bitemap/shared';
import type { ColourKey, SpeciesKey } from '@bitemap/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { Creature } from '../../ui';
import { useTRPC } from '../../lib/trpc';
import { OnboardingHeader } from './OnboardingHeader';
import { useOnboarding } from './OnboardingContext';
import { useOnboardingBack } from './useOnboardingBack';
import { isParity } from './parity';

export function OnboardCreatureScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const goBack = useOnboardingBack('/onboard-code');
  const { creature, setCreature } = useOnboarding();
  const parity = isParity();

  const session = useQuery(trpc.auth.session.queryOptions());
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    enabled: !parity && session.data != null,
    retry: false,
  });

  const [displayName, setDisplayName] = useState(parity ? '小晴' : creature.displayName);
  const [species, setSpecies] = useState<SpeciesKey>(parity ? 'pig' : creature.species);
  const [colour, setColour] = useState<ColourKey>(parity ? 'orig' : creature.colour);
  const [hop, setHop] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const touched = useRef(false);

  useEffect(() => {
    if (parity || touched.current || me.data === undefined) return;
    setDisplayName((current) => current || me.data.displayName);
    setSpecies(me.data.species);
    setColour(me.data.colour);
  }, [me.data, parity]);

  const save = useMutation(
    trpc.me.setCreature.mutationOptions({
      onSuccess: () => {
        setCreature({ displayName: displayName.trim(), species, colour });
        void navigate('/onboard-taste');
      },
      onError: () => setMessage('儲存失敗，請再試一次'),
    }),
  );

  const next = () => {
    const name = displayName.trim();
    if (name.length < 1 || name.length > 10) {
      setMessage('名字要 1 到 10 個字');
      return;
    }
    setMessage(null);
    if (parity) {
      void navigate('/onboard-taste');
      return;
    }
    save.mutate({ displayName: name, species, colour });
  };

  return (
    <div className="pg">
      <OnboardingHeader n={3} onBack={goBack} />
      <div className="pg-sc" style={{ gap: 12 }}>
        <label className="lab" htmlFor="ob-nm">
          大家要怎麼叫你？
        </label>
        <div className="field" style={{ marginTop: -6 }}>
          <input
            id="ob-nm"
            maxLength={10}
            value={displayName}
            onChange={(event) => {
              touched.current = true;
              setDisplayName(event.target.value);
            }}
          />
        </div>
        <div className="card" style={{ alignItems: 'center', gap: 4, padding: 14 }}>
          <div
            key={hop}
            className={hop > 0 ? 'popin' : ''}
            style={{ height: 130, display: 'grid', placeItems: 'end center' }}
          >
            <Creature species={species} colour={colour} size={130} />
          </div>
          <b>{SPECIES.find((entry) => entry.key === species)?.zh ?? species}</b>
          <small className="muted">這是你在地圖上的樣子</small>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          {SPECIES.map((entry) => {
            const selected = entry.key === species;
            return (
              <button
                key={entry.key}
                type="button"
                data-sp={entry.key}
                onClick={() => {
                  touched.current = true;
                  setSpecies(entry.key);
                  setHop((value) => value + 1);
                }}
                style={{
                  borderRadius: 16,
                  padding: '8px 0 6px',
                  background: 'var(--c-card)',
                  border: `2px solid ${selected ? 'var(--c-ink)' : 'var(--c-line)'}`,
                  boxShadow: selected ? '0 0 0 1px var(--c-ink)' : 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 0,
                  fontSize: 13,
                  fontWeight: 650,
                  color: 'var(--c-ink)',
                }}
              >
                <Creature species={entry.key} size={50} />
                {entry.zh}
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 12 }}>
          {COLOURS.map((entry) => {
            const selected = entry.key === colour;
            return (
              <button
                key={entry.key}
                type="button"
                data-col={entry.key}
                aria-label={entry.zh}
                onClick={() => {
                  touched.current = true;
                  setColour(entry.key);
                  setHop((value) => value + 1);
                }}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  background: entry.hex,
                  border: '3px solid var(--c-card)',
                  boxShadow: `0 0 0 2px ${selected ? 'var(--c-ink)' : 'var(--c-line)'}`,
                }}
              />
            );
          })}
        </div>
        {message ? (
          <span role="alert" style={{ color: 'var(--c-coral-text)', fontSize: 13 }}>
            {message}
          </span>
        ) : null}
      </div>
      <div className="pg-foot" style={{ paddingBottom: 36 }}>
        <button className="b coral full" type="button" onClick={next} disabled={save.isPending}>
          下一步
        </button>
      </div>
    </div>
  );
}
