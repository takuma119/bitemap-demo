/** Copy helpers for the contribution screens (`rules.md` §21.2). */
import { PLACE_EDIT_FIELDS } from '@bitemap/shared';
import type { CuisineKey, PlaceEditField, PlaceEditValue } from '@bitemap/shared';

import { cuisineZh, priceLabel } from '../map/browse';
import { hoursSummary } from './hoursRows';

/** The zh label for one edit-history field. */
export function fieldZh(field: PlaceEditField): string {
  return PLACE_EDIT_FIELDS.find((entry) => entry.key === field)?.zh ?? field;
}

interface LatLngValue {
  lat: number;
  lng: number;
}

interface PriceValue {
  min: number | null;
  max: number | null;
}

function isLatLng(value: PlaceEditValue): value is LatLngValue {
  return value !== null && typeof value === 'object' && 'lat' in value && 'lng' in value;
}

function isPrice(value: PlaceEditValue): value is PriceValue {
  return value !== null && typeof value === 'object' && 'min' in value && 'max' in value;
}

/** Renders one logged edit value for the field it belongs to. */
export function formatEditValue(field: PlaceEditField, value: PlaceEditValue): string {
  switch (field) {
    case 'name':
      return typeof value === 'string' ? value : '';
    case 'category':
      return typeof value === 'string' ? cuisineZh(value as CuisineKey) : '';
    case 'position':
      return isLatLng(value) ? `${value.lat.toFixed(5)}, ${value.lng.toFixed(5)}` : '';
    case 'price':
      return isPrice(value) ? (priceLabel(value.min, value.max) ?? '不限') : '';
    case 'hours':
      if (value === null) return '不確定';
      return Array.isArray(value) ? hoursSummary(value) : '不確定';
    case 'status':
      return value === 'closed' ? '歇業' : '營業中';
    case 'confirm_hours':
      return '已確認';
    default:
      return typeof value === 'string' ? value : '';
  }
}
