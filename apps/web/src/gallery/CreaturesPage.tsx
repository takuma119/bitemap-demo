import { useSearchParams } from 'react-router';

import {
  ACC_KEYS,
  COLOUR_KEYS,
  HAT_KEYS,
  SPECIES_KEYS,
  type AccKey,
  type ColourKey,
  type CreatureFrame,
  type CreatureState,
  type HatKey,
  type SpeciesKey,
} from '@bitemap/shared';

import { Creature } from '../ui';
import './gallery.css';

interface Cell {
  key: string;
  species: SpeciesKey;
  colour: ColourKey;
  state: CreatureState;
  hat: HatKey | null;
  acc: AccKey | null;
}

/**
 * The 167 `set=parity` cells, in the same order as the parity spec:
 * 60 originals (36 colour-idle + 4 states x 6 species incl. anon),
 * 17 pig hat/accessory files, then 90 palette-swapped states.
 */
function parityCells(): Cell[] {
  const cells: Cell[] = [];
  for (const species of SPECIES_KEYS) {
    for (const colour of COLOUR_KEYS) {
      cells.push({
        key: `${species}-${colour}-idle`,
        species,
        colour,
        state: 'idle',
        hat: null,
        acc: null,
      });
    }
  }
  for (const species of SPECIES_KEYS) {
    for (const state of ['walk', 'eat', 'sleep', 'anon'] as const) {
      cells.push({
        key: `${species}-orig-${state}`,
        species,
        colour: 'orig',
        state: state === 'anon' ? 'idle' : state,
        hat: null,
        acc: null,
      });
    }
  }
  for (const hat of HAT_KEYS) {
    cells.push({
      key: `pig-hat-${hat}`,
      species: 'pig',
      colour: 'orig',
      state: 'idle',
      hat,
      acc: null,
    });
  }
  for (const acc of ACC_KEYS) {
    cells.push({
      key: `pig-acc-${acc}`,
      species: 'pig',
      colour: 'orig',
      state: 'idle',
      hat: null,
      acc,
    });
  }
  for (const species of SPECIES_KEYS) {
    for (const colour of COLOUR_KEYS) {
      if (colour === 'orig') continue;
      for (const state of ['walk', 'eat', 'sleep'] as const) {
        cells.push({
          key: `${species}-${colour}-${state}`,
          species,
          colour,
          state,
          hat: null,
          acc: null,
        });
      }
    }
  }
  return cells;
}

/** 6 species x (no hat + 6 hats), idle, centred visual frame. */
function visualCells(): Cell[] {
  const cells: Cell[] = [];
  for (const species of SPECIES_KEYS) {
    for (const hat of [null, ...HAT_KEYS] as const) {
      cells.push({
        key: `${species}-${hat ?? 'none'}`,
        species,
        colour: 'orig',
        state: 'idle',
        hat,
        acc: null,
      });
    }
  }
  return cells;
}

export default function CreaturesPage() {
  const [params] = useSearchParams();
  const set = params.get('set') === 'visual' ? 'visual' : 'parity';
  const cells = set === 'visual' ? visualCells() : parityCells();
  const frame: CreatureFrame = set === 'visual' ? 'visual' : 'source';

  return (
    <div className="bm-creatures">
      <div className="bm-creatures-grid">
        {cells.map((cell) => (
          <div key={cell.key} className="bm-creatures-cell" data-cell={cell.key}>
            <Creature
              species={cell.species}
              colour={cell.colour}
              state={cell.state}
              hat={cell.hat}
              acc={cell.acc}
              frame={frame}
              size={128}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
