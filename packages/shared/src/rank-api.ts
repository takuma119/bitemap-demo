import { z } from 'zod';

import { colour, cuisineKey, hat, id, species } from './schemas';

export const rankPlaceFilterSchema = z.enum(['all', 'hot', 'solo', 'under150', 'late']);
export type RankPlaceFilter = z.infer<typeof rankPlaceFilterSchema>;

export const rankPlacesInputSchema = z.object({
  townId: id,
  filter: rankPlaceFilterSchema.default('hot'),
});
export type RankPlacesInput = z.infer<typeof rankPlacesInputSchema>;

export const rankPlaceItemSchema = z.object({
  placeId: id,
  rank: z.number().int().min(1),
  name: z.string(),
  category: cuisineKey,
  revisitRate: z.number().min(0).max(1).nullable(),
  visitors: z.number().int().min(0),
  returners: z.number().int().min(0),
  stamps7d: z.number().int().min(0),
  rating: z.number().nullable(),
  ratingCount: z.number().int().nullable(),
});
export type RankPlaceItem = z.infer<typeof rankPlaceItemSchema>;

export const rankPlacesOutputSchema = z.object({
  mode: z.enum(['revisit', 'cold']),
  items: z.array(rankPlaceItemSchema),
});
export type RankPlacesOutput = z.infer<typeof rankPlacesOutputSchema>;

export const rankFriendItemSchema = z.object({
  userId: id,
  rank: z.number().int().min(1),
  isMe: z.boolean(),
  displayName: z.string(),
  species,
  colour,
  hat: hat.nullable(),
  titleKey: z.string(),
  places: z.number().int().min(0),
  lastStampAt: z.number().int().nullable(),
});
export type RankFriendItem = z.infer<typeof rankFriendItemSchema>;

export const rankFriendsOutputSchema = z.object({
  items: z.array(rankFriendItemSchema),
});
export type RankFriendsOutput = z.infer<typeof rankFriendsOutputSchema>;
