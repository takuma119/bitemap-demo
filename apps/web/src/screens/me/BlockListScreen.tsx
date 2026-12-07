/** 封鎖名單 (WP3.8): the people I blocked, with an inline unblock confirmation. */
import type { BlockListOutput } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { Button, Creature, Modal, Page } from '../../ui';

type BlockedRow = BlockListOutput['items'][number];

export function BlockListScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [confirming, setConfirming] = useState<BlockedRow | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const blocks = useQuery({
    ...trpc.safety.blocks.list.queryOptions(),
    retry: false,
    enabled: session.data != null,
  });

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2_600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const unblock = useMutation(
    trpc.safety.blocks.remove.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.safety.blocks.list.queryKey() });
        setConfirming(null);
      },
      onError: () => {
        setConfirming(null);
        setToast('解除失敗，請再試一次');
      },
    }),
  );

  const items = blocks.data?.items ?? [];

  return (
    <Page title="封鎖名單" hasTab onBack={() => void navigate('/safety')}>
      {blocks.isPending ? (
        <span className="muted">載入中…</span>
      ) : blocks.isError ? (
        <span className="muted">載入失敗，請再試一次</span>
      ) : items.length === 0 ? (
        <span className="muted">沒有封鎖任何人</span>
      ) : (
        <div className="rows">
          {items.map((item) => (
            <div className="row" key={item.userId}>
              <span className="tile">
                <Creature species={item.species} colour={item.colour} size={44} />
              </span>
              <span className="tx">
                <b>{item.displayName}</b>
                <small>對方不會知道你封鎖了他</small>
              </span>
              <button className="link" type="button" onClick={() => setConfirming(item)}>
                解除封鎖
              </button>
            </div>
          ))}
        </div>
      )}

      {confirming === null ? null : (
        <Modal bot animUp className="bm-block-confirm">
          <b>解除封鎖 {confirming.displayName}？</b>
          <p>你們之後可以再看到彼此。</p>
          <div className="b2">
            <Button
              variant="coral"
              disabled={unblock.isPending}
              onClick={() => unblock.mutate({ userId: confirming.userId })}
            >
              解除封鎖
            </Button>
            <Button variant="line" onClick={() => setConfirming(null)}>
              取消
            </Button>
          </div>
        </Modal>
      )}

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
