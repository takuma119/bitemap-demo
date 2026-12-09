/** 大家說 (WP2.7): every visible comment on a place, newest first. */
import { taipeiDay } from '@bitemap/shared';
import type { PlaceComment } from '@bitemap/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { Creature, Page } from '../../ui';

/** `M/D` in Taipei, as the comment rows print it. */
function commentDay(at: number): string {
  const [, month, day] = taipeiDay(at).split('-');
  return `${Number(month)}/${Number(day)}`;
}

function CommentRow({ comment }: { comment: PlaceComment }) {
  return (
    <div className="bm-comment-row">
      <Creature
        species={comment.species}
        colour={comment.colour}
        hat={comment.hat}
        acc={comment.acc}
        frame="visual"
        size={36}
      />
      <div className="bm-comment-tx">
        <span className="bm-comment-by">
          {comment.name}
          <span className="muted">{commentDay(comment.at)}</span>
        </span>
        <p>{comment.text}</p>
      </div>
    </div>
  );
}

export function CommentsListScreen() {
  const trpc = useTRPC();
  const location = useLocation();
  const back = useBack('/');
  const id = new URLSearchParams(location.search).get('id');
  const hasId = id !== null && id.length > 0;

  const detail = useQuery({
    ...trpc.places.get.queryOptions({ id: id ?? '' }),
    enabled: hasId,
    retry: false,
  });

  const comments = useInfiniteQuery(
    trpc.places.comments.infiniteQueryOptions(
      { id: id ?? '' },
      { getNextPageParam: (last) => last.nextCursor ?? undefined, enabled: hasId },
    ),
  );

  const rows = comments.data?.pages.flatMap((page) => page.items) ?? [];

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const hasNextPage = comments.hasNextPage;
  const isFetchingNextPage = comments.isFetchingNextPage;
  const fetchNextPage = comments.fetchNextPage;
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (sentinel === null || !hasNextPage) return undefined;
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { root: sentinel.closest('.pg-sc'), rootMargin: '200px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <Page title="大家說" onBack={back}>
      <h1 className="big-t" style={{ fontSize: 24, marginTop: 4 }}>
        {detail.data?.name ?? ''}
      </h1>
      {!hasId ? (
        <span className="muted">找不到這家店</span>
      ) : comments.isPending ? (
        <span className="muted">載入中…</span>
      ) : comments.isError ? (
        <span className="muted">載入失敗</span>
      ) : rows.length === 0 ? (
        <span className="muted">還沒有人留言 · 蓋章後可以寫一句</span>
      ) : (
        <>
          {rows.map((comment) => (
            <CommentRow key={comment.id} comment={comment} />
          ))}
          <div ref={sentinelRef} aria-hidden="true" />
        </>
      )}
    </Page>
  );
}
