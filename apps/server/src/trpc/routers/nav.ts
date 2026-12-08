import {
  fallbackRoute,
  MINUTE_MS,
  NAV_ROUTE_RATE_PER_MIN,
  navRouteInput,
  navRouteOutput,
  stepTextZh,
  type Clock,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { RouteCache } from '../../routing/cache';
import { FakeRoutingProvider } from '../../routing/fake';
import { router, userProcedure } from '../init';

/** Per-user sliding-window rate limiter for `nav.route` (`NAV_ROUTE_RATE_PER_MIN`). */
export class NavRateLimiter {
  private readonly windows = new Map<string, number[]>();

  constructor(
    private readonly clock: Clock,
    private readonly maxPerMin = NAV_ROUTE_RATE_PER_MIN,
  ) {}

  allow(userId: string): boolean {
    const now = this.clock.now();
    const cutoff = now - MINUTE_MS;
    const prev = this.windows.get(userId) ?? [];
    const recent = prev.filter((t) => t > cutoff);
    if (recent.length >= this.maxPerMin) {
      this.windows.set(userId, recent);
      return false;
    }
    recent.push(now);
    this.windows.set(userId, recent);
    return true;
  }
}

const fallbackProvider = new FakeRoutingProvider();

export const navRouter = router({
  route: userProcedure
    .input(navRouteInput)
    .output(navRouteOutput)
    .query(async ({ ctx, input }) => {
      if (ctx.navRateLimiter !== undefined && !ctx.navRateLimiter.allow(ctx.userId)) {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message: 'nav.route rate limit exceeded',
        });
      }

      const provider = ctx.routing ?? fallbackProvider;
      const cache = ctx.routeCache ?? new RouteCache({ clock: ctx.clock });
      const req = { from: input.from, to: input.to };
      const placeName = input.placeName ?? null;

      let providerRoute = cache.get(req);
      if (providerRoute === undefined) {
        try {
          providerRoute = await provider.route(req);
          cache.set(req, providerRoute);
        } catch {
          return fallbackRoute(input.from, input.to, placeName);
        }
      }

      return {
        coords: providerRoute.coords,
        distanceM: providerRoute.distanceM,
        durationS: providerRoute.durationS,
        steps: providerRoute.steps.map((step) => ({
          ...step,
          textZh: stepTextZh(step, placeName),
        })),
        fallback: false,
      };
    }),
});
