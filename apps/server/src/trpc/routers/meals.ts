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

import { guestOrUserProcedure, router, userProcedure } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'WP4.2' });
}

export const mealsRouter = router({
  create: userProcedure
    .input(mealCreateInputSchema)
    .output(mealCreateOutputSchema)
    .mutation(() => notImplemented()),

  get: guestOrUserProcedure
    .input(mealGetInputSchema)
    .output(mealViewSchema)
    .query(() => notImplemented()),

  listMine: userProcedure
    .input(mealListMineInputSchema)
    .output(mealListMineOutputSchema)
    .query(() => notImplemented()),

  invitesForMe: userProcedure
    .input(mealInvitesForMeInputSchema)
    .output(mealInvitesForMeOutputSchema)
    .query(() => notImplemented()),

  joinable: userProcedure
    .input(mealJoinableInputSchema)
    .output(mealJoinableOutputSchema)
    .query(() => notImplemented()),

  table: userProcedure
    .input(mealTableInputSchema)
    .output(mealTableOutputSchema)
    .query(() => notImplemented()),

  update: userProcedure
    .input(mealUpdateInputSchema)
    .output(mealUpdateOutputSchema)
    .mutation(() => notImplemented()),

  invite: userProcedure
    .input(mealInviteInputSchema)
    .output(mealInviteOutputSchema)
    .mutation(() => notImplemented()),

  createInviteLink: userProcedure
    .input(mealCreateInviteLinkInputSchema)
    .output(mealCreateInviteLinkOutputSchema)
    .mutation(() => notImplemented()),

  respondInvite: userProcedure
    .input(mealRespondInviteInputSchema)
    .output(mealRespondInviteOutputSchema)
    .mutation(() => notImplemented()),

  requestJoin: userProcedure
    .input(mealRequestJoinInputSchema)
    .output(mealRequestJoinOutputSchema)
    .mutation(() => notImplemented()),

  approveJoin: userProcedure
    .input(mealApproveJoinInputSchema)
    .output(mealApproveJoinOutputSchema)
    .mutation(() => notImplemented()),

  ackTableRules: userProcedure
    .input(mealAckTableRulesInputSchema)
    .output(mealAckTableRulesOutputSchema)
    .mutation(() => notImplemented()),

  leave: guestOrUserProcedure
    .input(mealLeaveInputSchema)
    .output(mealLeaveOutputSchema)
    .mutation(() => notImplemented()),

  cancel: userProcedure
    .input(mealCancelInputSchema)
    .output(mealCancelOutputSchema)
    .mutation(() => notImplemented()),

  deck: guestOrUserProcedure
    .input(mealDeckInputSchema)
    .output(mealDeckOutputSchema)
    .query(() => notImplemented()),

  swipe: guestOrUserProcedure
    .input(mealSwipeInputSchema)
    .output(mealSwipeOutputSchema)
    .mutation(() => notImplemented()),

  decideNow: userProcedure
    .input(mealDecideNowInputSchema)
    .output(mealDecideNowOutputSchema)
    .mutation(() => notImplemented()),

  redeal: userProcedure
    .input(mealRedealInputSchema)
    .output(mealRedealOutputSchema)
    .mutation(() => notImplemented()),

  setEta: guestOrUserProcedure
    .input(mealSetEtaInputSchema)
    .output(mealSetEtaOutputSchema)
    .mutation(() => notImplemented()),

  claimArrival: guestOrUserProcedure
    .input(mealClaimArrivalInputSchema)
    .output(mealClaimArrivalOutputSchema)
    .mutation(() => notImplemented()),
});
