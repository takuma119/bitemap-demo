/**
 * Meal procedures (`rules.md` §8, `data-and-api.md` §2 `meals`). WP4.2 fixes
 * the wire contract; the business logic lands in the implementation pass.
 */
import {
  DECK_SIZE,
  mealAddCandidateInputSchema,
  mealAddCandidateOutputSchema,
  mealAddOptionInputSchema,
  mealAddOptionOutputSchema,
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
  mealVoteInputSchema,
  mealVoteOutputSchema,
  mealViewSchema,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import {
  bumpVersion,
  joinedHubKeys,
  mealCaller,
  loadJoinedMeal,
  requireHost,
  runtimeOf,
} from '../../meals/access';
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
import { MealFanout } from '../../meals/fanout';
import { addMealOption, voteMealOption } from '../../meals/options';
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

  addCandidate: userProcedure
    .input(mealAddCandidateInputSchema)
    .output(mealAddCandidateOutputSchema)
    .mutation(({ ctx, input }) => {
      const { meal } = loadJoinedMeal(ctx, input.id);
      if (meal.state !== 'choosing' || meal.mode !== 'swipe') {
        throw new TRPCError({ code: 'CONFLICT', message: '飯局目前不能新增餐廳' });
      }
      const now = Math.trunc(ctx.clock.now());
      const changed = ctx.h.sqlite.transaction(() => {
        const exists = ctx.h.sqlite
          .prepare(
            'SELECT 1 FROM meal_candidates WHERE meal_id = ? AND deck_round = ? AND place_id = ?',
          )
          .get(meal.id, meal.deckRound, input.placeId);
        if (exists !== undefined) return false;
        const count = (
          ctx.h.sqlite
            .prepare(
              'SELECT COUNT(*) AS n FROM meal_candidates WHERE meal_id = ? AND deck_round = ?',
            )
            .get(meal.id, meal.deckRound) as { n: number }
        ).n;
        if (count >= DECK_SIZE) throw new TRPCError({ code: 'CONFLICT', message: '候選餐廳已滿' });
        const place = ctx.h.sqlite
          .prepare("SELECT 1 FROM places WHERE id = ? AND status = 'active'")
          .get(input.placeId);
        if (place === undefined)
          throw new TRPCError({ code: 'BAD_REQUEST', message: '找不到這家餐廳' });
        ctx.h.sqlite
          .prepare(
            'INSERT INTO meal_candidates (meal_id, deck_round, position, place_id, why, score, created_at) VALUES (?, ?, ?, ?, NULL, 0, ?)',
          )
          .run(meal.id, meal.deckRound, count, input.placeId, now);
        ctx.h.sqlite
          .prepare(
            "UPDATE meal_members SET swipe_done_at = NULL WHERE meal_id = ? AND status = 'joined'",
          )
          .run(meal.id);
        return true;
      })();
      if (changed) {
        const version = bumpVersion(ctx.h, meal.id, now);
        const fanout = new MealFanout(meal.id);
        fanout.addRecipients(joinedHubKeys(ctx.h, meal.id));
        fanout.publish(ctx.hub, version);
      }
      return { ok: true };
    }),

  addOption: guestOrUserProcedure
    .input(mealAddOptionInputSchema)
    .output(mealAddOptionOutputSchema)
    .mutation(({ ctx, input }) => {
      const { meal } = loadJoinedMeal(ctx, input.id);
      return addMealOption(ctx, meal, mealCaller(ctx), input.placeId);
    }),

  vote: guestOrUserProcedure
    .input(mealVoteInputSchema)
    .output(mealVoteOutputSchema)
    .mutation(({ ctx, input }) => {
      const { meal } = loadJoinedMeal(ctx, input.id);
      return voteMealOption(ctx, meal, mealCaller(ctx), input.placeId, input.liked);
    }),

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
