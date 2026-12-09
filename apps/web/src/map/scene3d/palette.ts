import type { MapStyleMode } from '../styles';

const accents = {
  coral: '#E5583B',
  teal: '#2D9A82',
  gold: '#E8A838',
  forest: '#3A8D5C',
} as const;

export function awningAccent(category: string): string {
  switch (category) {
    case 'noodles':
    case 'ramen':
    case 'hotpot':
    case 'snack':
      return accents.coral;
    case 'drink':
    case 'coffee':
    case 'dessert':
      return accents.teal;
    case 'bento':
    case 'breakfast':
    case 'latenight':
      return accents.gold;
    default: // curry, japanese, korean and future cuisines
      return accents.forest;
  }
}

const palettes = {
  light: {
    body: '#FDF6E7',
    trim: '#F8EEDF',
    stripe: '#FFFDF9',
    counter: '#CA9564',
    window: '#936D51',
    trunk: '#7B5335',
    leaves: ['#5B9A53', '#6BAE5E', '#4E8A4A'],
  },
  dark: {
    body: '#1E2B33',
    trim: '#25333C',
    stripe: '#2E3E47',
    counter: '#926A45',
    window: '#FFB95A',
    trunk: '#36332D',
    leaves: ['#224E47', '#285A52', '#1C423D'],
  },
} as const;

export function palette(mode: MapStyleMode) {
  return palettes[mode];
}
