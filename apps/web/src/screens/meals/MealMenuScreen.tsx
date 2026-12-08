/**
 * 飯局選單 (app-only, `screens.md` §7): a `modal bot` over the meal page with
 * leave, cancel (host) and report.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { Button, Icon, Modal } from '../../ui';
import { useMeal, useMealIdParam } from './useMeal';

export function MealMenuScreen(): ReactNode {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const id = useMealIdParam();
  const mealQuery = useMeal(id);
  const meal = mealQuery.data;
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2_600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const close = () => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else if (id !== null) {
      void navigate(`/meal?id=${encodeURIComponent(id)}`);
    } else {
      void navigate('/meals-home');
    }
  };

  const leave = useMutation(
    trpc.meals.leave.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.meals.listMine.queryKey() });
        void navigate('/meals-home', { replace: true });
      },
      onError: (error) => setToast(error.message || '離開失敗，請再試一次'),
    }),
  );
  const cancel = useMutation(
    trpc.meals.cancel.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.meals.listMine.queryKey() });
        void navigate('/meals-home', { replace: true });
      },
      onError: (error) => setToast(error.message || '取消失敗，請再試一次'),
    }),
  );

  const isHost = meal?.me.role === 'host';

  return (
    <Modal bot animUp>
      <div className="m-hd">
        <button className="rb" aria-label="關閉" onClick={close}>
          <Icon name="x" />
        </button>
        <div className="hd-t">飯局選單</div>
        <span />
      </div>
      {confirmingCancel ? (
        <div className="card">
          <p>取消飯局？所有人都會收到取消通知。</p>
          <div className="b2">
            <Button
              variant="coral"
              disabled={cancel.isPending || id === null}
              onClick={() => {
                if (id !== null) cancel.mutate({ id });
              }}
            >
              取消飯局
            </Button>
            <Button variant="line" onClick={() => setConfirmingCancel(false)}>
              再想想
            </Button>
          </div>
        </div>
      ) : (
        <div className="rows">
          <button
            type="button"
            className="row"
            disabled={id === null || leave.isPending}
            onClick={() => {
              if (id !== null) leave.mutate({ id });
            }}
          >
            <span className="tx">
              <b>離開飯局</b>
              <small>你之後不會再收到這個飯局的通知</small>
            </span>
            <Icon name="chev" className="faint" />
          </button>
          {isHost ? (
            <button type="button" className="row" onClick={() => setConfirmingCancel(true)}>
              <span className="tx">
                <b>取消飯局</b>
                <small>主揪才能取消，所有人都會收到通知</small>
              </span>
              <Icon name="chev" className="faint" />
            </button>
          ) : null}
          <button
            type="button"
            className="row"
            disabled={meal === undefined}
            onClick={() => {
              if (meal === undefined) return;
              void navigate(
                `/report-block?conversation=${encodeURIComponent(meal.conversationId)}&name=${encodeURIComponent(meal.title)}`,
              );
            }}
          >
            <span className="tx">
              <b>檢舉</b>
              <small>告訴我們這個飯局怎麼了</small>
            </span>
            <Icon name="chev" className="faint" />
          </button>
        </div>
      )}
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Modal>
  );
}
