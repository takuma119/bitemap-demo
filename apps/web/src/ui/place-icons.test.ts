import { describe, expect, it } from 'vitest';

import { catVar, foodIconUrl } from './food';
import { resolvePlaceVisual } from './place-icons';

const RANKING_STORES: readonly { name: string; cuisine: string }[] = [
  { name: '肉燥飯之家', cuisine: 'noodles' },
  { name: '拉麵職人', cuisine: 'ramen' },
  { name: '炸雞咖哩飯', cuisine: 'curry' },
  { name: '珍奶研究所', cuisine: 'drink' },
  { name: '校園咖啡', cuisine: 'coffee' },
  { name: '章魚小丸子', cuisine: 'snack' },
  { name: '古早味早點', cuisine: 'breakfast' },
  { name: '單品咖啡室', cuisine: 'coffee' },
  { name: '抹茶拿鐵舖', cuisine: 'drink' },
  { name: '冷泡茶小站', cuisine: 'drink' },
  { name: '胡椒餅小攤', cuisine: 'snack' },
  { name: '豆漿阿伯', cuisine: 'breakfast' },
  { name: '手搖茶飲', cuisine: 'drink' },
  { name: '香雞排大王', cuisine: 'snack' },
  { name: '楊桃汁攤', cuisine: 'drink' },
  { name: '夜市豆花', cuisine: 'dessert' },
  { name: '海老拉麵屋', cuisine: 'ramen' },
  { name: '冰滴咖啡舖', cuisine: 'coffee' },
  { name: '豆花小舖', cuisine: 'dessert' },
  { name: '味噌拉麵所', cuisine: 'ramen' },
];

describe('resolvePlaceVisual', () => {
  it('resolves every ranking store to a valid icon and tint', () => {
    for (const store of RANKING_STORES) {
      const visual = resolvePlaceVisual(store.cuisine, store.name);
      expect(visual.iconUrl, store.name).toBeTruthy();
      expect(visual.tintColor, store.name).toBeTruthy();
    }
  });

  it('gives all 20 ranking stores distinct icons', () => {
    const urls = RANKING_STORES.map(
      (store) => resolvePlaceVisual(store.cuisine, store.name).iconUrl,
    );
    expect(new Set(urls).size).toBe(20);
  });

  it('maps bespoke place names to their tint', () => {
    expect(resolvePlaceVisual('noodles', '肉燥飯之家').tintColor).toBe('#cfe6c8');
    expect(resolvePlaceVisual('curry', '炸雞咖哩飯').tintColor).toBe('#f6dc9e');
    expect(resolvePlaceVisual('ramen', '海老拉麵屋').tintColor).toBe('#f9cdbe');
    expect(resolvePlaceVisual('ramen', '味噌拉麵所').tintColor).toBe('#f5d3b6');
    expect(resolvePlaceVisual('drink', '抹茶拿鐵舖').tintColor).toBe('#d6e7cd');
    expect(resolvePlaceVisual('drink', '冷泡茶小站').tintColor).toBe('#d8ead9');
    expect(resolvePlaceVisual('drink', '手搖茶飲').tintColor).toBe('#eed9bd');
    expect(resolvePlaceVisual('drink', '楊桃汁攤').tintColor).toBe('#f8e4a8');
    expect(resolvePlaceVisual('coffee', '單品咖啡室').tintColor).toBe('#e0cfc0');
    expect(resolvePlaceVisual('coffee', '冰滴咖啡舖').tintColor).toBe('#d5c8bc');
    expect(resolvePlaceVisual('snack', '章魚小丸子').tintColor).toBe('#e4d5f2');
    expect(resolvePlaceVisual('snack', '胡椒餅小攤').tintColor).toBe('#ead5c5');
    expect(resolvePlaceVisual('snack', '香雞排大王').tintColor).toBe('#f4d5c6');
    expect(resolvePlaceVisual('breakfast', '豆漿阿伯').tintColor).toBe('#f7e8be');
    expect(resolvePlaceVisual('breakfast', '古早味早點').tintColor).toBe('#fbe8a6');
    expect(resolvePlaceVisual('dessert', '豆花小舖').tintColor).toBe('#f6d4de');
  });

  it('matches keyword variants', () => {
    const pourOver = resolvePlaceVisual('coffee', '手沖咖啡');
    const coldDrip = resolvePlaceVisual('coffee', '冷萃咖啡');
    expect(pourOver.tintColor).toBe('#e0cfc0');
    expect(coldDrip.tintColor).toBe('#d5c8bc');
    expect(pourOver.iconUrl).not.toBe(coldDrip.iconUrl);
    expect(resolvePlaceVisual('breakfast', '油條早餐').tintColor).toBe('#f7e8be');
    expect(resolvePlaceVisual('snack', '鹹酥雞攤').tintColor).toBe('#f4d5c6');
  });

  it('falls back to the cuisine icon and tint for unknown names', () => {
    expect(resolvePlaceVisual('ramen', '不存在的店')).toEqual({
      iconUrl: foodIconUrl('ramen'),
      tintColor: catVar('ramen'),
    });
    expect(resolvePlaceVisual('drink', '神秘小店')).toEqual({
      iconUrl: foodIconUrl('drink'),
      tintColor: catVar('drink'),
    });
  });

  it('falls back when placeName is omitted', () => {
    expect(resolvePlaceVisual('coffee')).toEqual({
      iconUrl: foodIconUrl('coffee'),
      tintColor: catVar('coffee'),
    });
  });
});
