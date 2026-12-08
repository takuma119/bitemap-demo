/**
 * Meal procedures (`rules.md` §8, `data-and-api.md` §2 `meals`). WP4.2 fixes
 * the wire contract; the business logic lands in the implementation pass.
 */
import {
  mealAckTableRulesInputSchema,
  mealAckTableRulesOutputSchema,
  mealApproveJoinInputSchema,
  mealApproveJoinOutputSchema,
  mealCancelInputSchema,
  mealCancelOutputSchema,
  mealClaimArrivalInputSchema,
  mealClaimArrivalOutputSchema,
  mealCreateInputSchema,
  mealCreateInviteLinkInputSchema,
  mealCreateInviteLinkOutputSchema,
  mealCreateOutputSchema,
  mealDecideNowInputSchema,
  mealDecideNowOutputSchema,
  mealDeckInputSchema,
  mealDeckOutputSchema,
  mealGetInputSchema,
  mealInviteInputSchema,
  mealInviteOutputSchema,
  mealInvitesForMeInputSchema,
  mealInvitesForMeOutputSchema,
  mealJoinableInputSchema,
  mealJoinableOutputSchema,
  mealLeaveInputSchema,
  mealLeaveOutputSchema,
  mealListMineInputSchema,
  mealListMineOutputSchema,
  mealMarkTaughtInputSchema,
  mealMarkTaughtOutputSchema,
  mealRedealInputSchema,
  mealRedealOutputSchema,
  mealRequestJoinInputSchema,
  mealRequestJoinOutputSchema,
  mealRespondInviteInputSchema,
  mealRespondInviteOutputSchema,
  mealSetEtaInputSchema,
  mealSetEtaOutputSchema,
  mealSwipeInputSchema,
  mealSwipeOutputSchema,
  mealTableInputSchema,
  mealTableOutputSchema,
  mealUpdateInputSchema,
  mealUpdateOutputSchema,
  mealViewSchema,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { mealCaller, loadJoinedMeal, requireHost, runtimeOf } from '../../meals/access';
import { claimArrival, setEta } from '../../meals/arrival';
import { createMealAction, updateMealAction } from '../../meals/create';
import {
  decideNow,
  decisionView,
  maybeAutoDecide,
  redealMeal,
  swipeMeal,
} from '../../meals/decisions';
import { deckView, markDeckTaught } from '../../meals/deck-service';
import { createInviteLink } from '../../meals/guests';
import { inviteAction, invitesForMe, respondInvite } from '../../meals/invites';
import { cancelMeal, leaveMeal } from '../../meals/membership';
import {
  ackTableRules,
  approveJoin,
  joinableView,
  requestJoin,
  tableView,
} from '../../meals/tables';
import { listMineView, mealView } from '../../meals/view';
import { guestOrUserProcedure, router, userProcedure } from '../init';

export const mealsRouter = router({
  create: userProcedure
    .input(mealCreateInputSchema)
    .output(mealCreateOutputSchema)
    .mutation(({ ctx, input }) => createMealAction(ctx, input)),

  get: guestOrUserProcedure
    .input(mealGetInputSchema)
    .output(mealViewSchema)
    .query(({ ctx, input }) => mealView(ctx, loadJoinedMeal(ctx, input.id))),

  listMine: userProcedure
    .input(mealListMineInputSchema)
    .output(mealListMineOutputSchema)
    .query(({ ctx, input }) => listMineView(ctx, input)),

  invitesForMe: userProcedure
    .input(mealInvitesForMeInputSchema)
    .output(mealInvitesForMeOutputSchema)
    .query(({ ctx, input }) => invitesForMe(ctx, input)),

  joinable: userProcedure
    .input(mealJoinableInputSchema)
    .output(mealJoinableOutputSchema)
    .query(({ ctx, input }) => joinableView(ctx, input)),

  table: userProcedure
    .input(mealTableInputSchema)
    .output(mealTableOutputSchema)
    .query(({ ctx, input }) => tableView(ctx, input.id)),

  update: userProcedure
    .input(mealUpdateInputSchema)
    .output(mealUpdateOutputSchema)
    .mutation(({ ctx, input }) => {
      const loaded = loadJoinedMeal(ctx, input.id);
      requireHost(loaded.membership);
      return updateMealAction(ctx, loaded, input);
    }),

  invite: userProcedure
    .input(mealInviteInputSchema)
    .output(mealInviteOutputSchema)
    .mutation(({ ctx, input }) => inviteAction(ctx, loadJoinedMeal(ctx, input.id), input.userIds)),

  createInviteLink: userProcedure
    .input(mealCreateInviteLinkInputSchema)
    .output(mealCreateInviteLinkOutputSchema)
    .mutation(({ ctx, input }) => createInviteLink(ctx, loadJoinedMeal(ctx, input.id))),

  respondInvite: userProcedure
    .input(mealRespondInviteInputSchema)
    .output(mealRespondInviteOutputSchema)
    .mutation(({ ctx, input }) => respondInvite(ctx, input.inviteId, input.action)),

  requestJoin: userProcedure
    .input(mealRequestJoinInputSchema)
    .output(mealRequestJoinOutputSchema)
    .mutation(({ ctx, input }) => requestJoin(ctx, input.id)),

  approveJoin: userProcedure
    .input(mealApproveJoinInputSchema)
    .output(mealApproveJoinOutputSchema)
    .mutation(({ ctx, input }) => {
      const loaded = loadJoinedMeal(ctx, input.id);
      requireHost(loaded.membership);
      return approveJoin(ctx, loaded, input.ref, input.approve);
    }),

  ackTableRules: userProcedure
    .input(mealAckTableRulesInputSchema)
    .output(mealAckTableRulesOutputSchema)
    .mutation(({ ctx }) => ackTableRules(ctx)),

  leave: guestOrUserProcedure
    .input(mealLeaveInputSchema)
    .output(mealLeaveOutputSchema)
    .mutation(({ ctx, input }) => {
      const loaded = loadJoinedMeal(ctx, input.id);
      const runtime = runtimeOf(ctx);
      const result = leaveMeal(ctx, loaded, (meal) => {
        const outcome = maybeAutoDecide(runtime, meal.id);
        return outcome === null ? null : { version: outcome.version, fanout: outcome.fanout };
      });
      result.fanout.publish(ctx.hub, result.version);
      return { ok: true as const };
    }),

  cancel: userProcedure
    .input(mealCancelInputSchema)
    .output(mealCancelOutputSchema)
    .mutation(({ ctx, input }) => {
      const loaded = loadJoinedMeal(ctx, input.id);
      requireHost(loaded.membership);
      const result = cancelMeal(ctx, loaded);
      result.fanout.publish(ctx.hub, result.version);
      return { ok: true as const };
    }),

  deck: guestOrUserProcedure
    .input(mealDeckInputSchema)
    .output(mealDeckOutputSchema)
    .query(({ ctx, input }) => deckView(ctx, loadJoinedMeal(ctx, input.id).meal)),

  swipe: guestOrUserProcedure
    .input(mealSwipeInputSchema)
    .output(mealSwipeOutputSchema)
    .mutation(({ ctx, input }) => {
      const loaded = loadJoinedMeal(ctx, input.id);
      return swipeMeal(runtimeOf(ctx), mealCaller(ctx), loaded.meal, input.placeId, input.liked);
    }),

  markTaught: guestOrUserProcedure
    .input(mealMarkTaughtInputSchema)
    .output(mealMarkTaughtOutputSchema)
    .mutation(({ ctx }) => markDeckTaught(ctx)),

  decideNow: userProcedure
    .input(mealDecideNowInputSchema)
    .output(mealDecideNowOutputSchema)
    .mutation(({ ctx, input }) => {
      const loaded = loadJoinedMeal(ctx, input.id);
      requireHost(loaded.membership);
      const result = decideNow(runtimeOf(ctx), loaded.meal);
      if (result.cancelled || result.stored === null) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: '附近找不到符合的店，飯局取消了',
        });
      }
      return { decision: decisionView(result.stored) };
    }),

  redeal: userProcedure
    .input(mealRedealInputSchema)
    .output(mealRedealOutputSchema)
    .mutation(({ ctx, input }) => {
      const loaded = loadJoinedMeal(ctx, input.id);
      requireHost(loaded.membership);
      return { round: redealMeal(runtimeOf(ctx), loaded.meal) };
    }),

  setEta: guestOrUserProcedure
    .input(mealSetEtaInputSchema)
    .output(mealSetEtaOutputSchema)
    .mutation(({ ctx, input }) => setEta(ctx, loadJoinedMeal(ctx, input.id), input.minutes)),

  claimArrival: guestOrUserProcedure
    .input(mealClaimArrivalInputSchema)
    .output(mealClaimArrivalOutputSchema)
    .mutation(({ ctx, input }) => claimArrival(ctx, loadJoinedMeal(ctx, input.id))),
});
