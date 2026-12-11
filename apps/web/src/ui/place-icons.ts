import coldBrewTeaUrl from '../assets/food/places/cold-brew-tea.svg?url';
import coldDripCoffeeUrl from '../assets/food/places/cold-drip-coffee.svg?url';
import curryChickenUrl from '../assets/food/places/curry-chicken.svg?url';
import douhuaBowlUrl from '../assets/food/places/douhua-bowl.svg?url';
import ebiRamenUrl from '../assets/food/places/ebi-ramen.svg?url';
import friedChickenUrl from '../assets/food/places/fried-chicken.svg?url';
import luroufanUrl from '../assets/food/places/luroufan.svg?url';
import matchaLatteUrl from '../assets/food/places/matcha-latte.svg?url';
import misoRamenUrl from '../assets/food/places/miso-ramen.svg?url';
import pepperBunUrl from '../assets/food/places/pepper-bun.svg?url';
import pourOverCoffeeUrl from '../assets/food/places/pour-over-coffee.svg?url';
import shakenTeaUrl from '../assets/food/places/shaken-tea.svg?url';
import soyMilkUrl from '../assets/food/places/soy-milk.svg?url';
import starfruitJuiceUrl from '../assets/food/places/starfruit-juice.svg?url';
import takoyakiUrl from '../assets/food/places/takoyaki.svg?url';
import traditionalBreakfastUrl from '../assets/food/places/traditional-breakfast.svg?url';
import { catVar, foodIconUrl } from './food';

export interface PlaceVisual {
  readonly iconUrl: string;
  readonly tintColor: string;
}

const PLACE_RULES: readonly { pattern: RegExp; visual: PlaceVisual }[] = [
  { pattern: /肉燥|滷肉|魯肉/, visual: { iconUrl: luroufanUrl, tintColor: '#cfe6c8' } },
  { pattern: /咖哩/, visual: { iconUrl: curryChickenUrl, tintColor: '#f6dc9e' } },
  { pattern: /海老|鮮蝦|蝦拉麵/, visual: { iconUrl: ebiRamenUrl, tintColor: '#f9cdbe' } },
  { pattern: /味噌/, visual: { iconUrl: misoRamenUrl, tintColor: '#f5d3b6' } },
  { pattern: /抹茶/, visual: { iconUrl: matchaLatteUrl, tintColor: '#d6e7cd' } },
  { pattern: /冷泡/, visual: { iconUrl: coldBrewTeaUrl, tintColor: '#d8ead9' } },
  { pattern: /手搖/, visual: { iconUrl: shakenTeaUrl, tintColor: '#eed9bd' } },
  { pattern: /楊桃/, visual: { iconUrl: starfruitJuiceUrl, tintColor: '#f8e4a8' } },
  { pattern: /單品|手沖/, visual: { iconUrl: pourOverCoffeeUrl, tintColor: '#e0cfc0' } },
  { pattern: /冰滴|冰美式|冷萃/, visual: { iconUrl: coldDripCoffeeUrl, tintColor: '#d5c8bc' } },
  { pattern: /章魚/, visual: { iconUrl: takoyakiUrl, tintColor: '#e4d5f2' } },
  { pattern: /胡椒餅/, visual: { iconUrl: pepperBunUrl, tintColor: '#ead5c5' } },
  { pattern: /雞排|鹹酥雞/, visual: { iconUrl: friedChickenUrl, tintColor: '#f4d5c6' } },
  { pattern: /豆漿|油條/, visual: { iconUrl: soyMilkUrl, tintColor: '#f7e8be' } },
  { pattern: /古早味|蛋餅/, visual: { iconUrl: traditionalBreakfastUrl, tintColor: '#fbe8a6' } },
  { pattern: /豆花小舖/, visual: { iconUrl: douhuaBowlUrl, tintColor: '#f6d4de' } },
];

export function resolvePlaceVisual(cuisine: string, placeName?: string): PlaceVisual {
  if (placeName) {
    for (const rule of PLACE_RULES) {
      if (rule.pattern.test(placeName)) return rule.visual;
    }
  }
  return { iconUrl: foodIconUrl(cuisine), tintColor: catVar(cuisine) };
}
