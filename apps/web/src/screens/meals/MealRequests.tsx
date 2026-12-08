/**
 * Host-side join-request approvals (WP4.6): one row per pending request with
 * 同意 / 婉拒. The row leaves immediately and comes back if the server refuses
 * (a full table, say), with the server's own message in a toast.
 */
import type { MealRequestView, MealView } from '@bitemap/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { useTRPC } from '../../lib/trpc';
import { Button, Creature } from '../../ui';
import { relativeTime, titleZh } from '../people/labels';
import { useToast } from './meal-shared';

function errorText(error: unknown): string {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.length > 0 ? message : '發生錯誤，請再試一次';
}

type Decision = 'approve' | 'decline';

export function MealRequests({ meal }: { meal: MealView }): ReactNode {
  const trpc = useTRPC();
  const { toast, showToast } = useToast();
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const decide = useMutation(trpc.meals.approveJoin.mutationOptions());

  if (meal.me.role !== 'host' || meal.requests.length === 0) return null;

  const rows = meal.requests.filter((request) => !removed.has(request.ref));
  if (rows.length === 0) return null;

  const setGone = (ref: string, gone: boolean): void => {
    setRemoved((current) => {
      const next = new Set(current);
      if (gone) next.add(ref);
      else next.delete(ref);
      return next;
    });
  };

  const decideOn = async (request: MealRequestView, decision: Decision): Promise<void> => {
    setGone(request.ref, true);
    try {
      await decide.mutateAsync({
        id: meal.id,
        ref: request.ref,
        approve: decision === 'approve',
      });
    } catch (error) {
      setGone(request.ref, false);
      showToast(errorText(error));
    }
  };

  return (
    <div className="card bm-meal-requests">
      <b>想加入的人</b>
      <div className="rows flat">
        {rows.map((request) => (
          <div className="row" key={request.ref}>
            <span className="tile">
              <Creature
                species={request.species}
                colour={request.colour}
                hat={request.hat}
                acc={request.acc}
                size={44}
              />
            </span>
            <span className="tx">
              <b>{request.alias}</b>
              <small>
                {titleZh(request.titleKey)} · {relativeTime(request.requestedAt)}
              </small>
            </span>
            <span className="bm-meal-request-actions">
              <Button sm variant="coral" onClick={() => void decideOn(request, 'approve')}>
                同意
              </Button>
              <Button sm variant="line" onClick={() => void decideOn(request, 'decline')}>
                婉拒
              </Button>
            </span>
          </div>
        ))}
      </div>
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
