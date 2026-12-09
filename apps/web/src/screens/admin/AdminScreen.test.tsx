import { ADMIN_ERRORS } from '@bitemap/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';

import { TRPCProvider } from '../../lib/trpc';
import { AdminScreen, MergeConfirmModal } from './AdminScreen';
import { ADMIN_ERROR_ZH, adminErrorMessage } from './admin-utils';

function makeStubClient(
  handler: (path: string, input: unknown) => unknown,
): ReturnType<typeof createTRPCClient<AppRouter>> {
  const link: TRPCLink<AppRouter> = () => {
    return ({ op }) =>
      observable((observer) => {
        try {
          const data = handler(op.path, op.input);
          observer.next({ result: { type: 'data', data } });
          observer.complete();
        } catch (err) {
          observer.error(err as never);
        }
      });
  };
  return createTRPCClient<AppRouter>({ links: [link] });
}

describe('AdminScreen', () => {
  it('renders 沒有權限 and fires no admin.* queries for a non-admin user', async () => {
    const calledPaths: string[] = [];
    const client = makeStubClient((path) => {
      calledPaths.push(path);
      if (path === 'auth.session') {
        return { userId: 'u1', role: 'user', onboardingDone: true };
      }
      throw new Error(`Unexpected procedure: ${path}`);
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <TRPCProvider trpcClient={client} queryClient={queryClient}>
          <MemoryRouter initialEntries={['/admin']}>
            <AdminScreen />
          </MemoryRouter>
        </TRPCProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('沒有權限')).toBeTruthy();
    });
    expect(calledPaths).toEqual(['auth.session']);
    expect(calledPaths.some((p) => p.startsWith('admin.'))).toBe(false);
  });

  it('MergeConfirmModal sends { keepId, dropId } for both choices', () => {
    const onMerge = vi.fn();
    const onClose = vi.fn();
    const pair = {
      a: { id: 'place-a', name: '阿明牛肉麵' },
      b: { id: 'place-b', name: '阿明牛肉麵分店' },
    };

    render(<MergeConfirmModal pair={pair} busy={false} onMerge={onMerge} onClose={onClose} />);

    fireEvent.click(screen.getByText('保留「阿明牛肉麵」'));
    expect(onMerge).toHaveBeenNthCalledWith(1, { keepId: 'place-a', dropId: 'place-b' });

    fireEvent.click(screen.getByText('保留「阿明牛肉麵分店」'));
    expect(onMerge).toHaveBeenNthCalledWith(2, { keepId: 'place-b', dropId: 'place-a' });
  });

  it('maps every ADMIN_ERRORS key to a zh toast message', () => {
    for (const key of Object.values(ADMIN_ERRORS)) {
      const msg = adminErrorMessage(new Error(key));
      expect(msg).toBe(ADMIN_ERROR_ZH[key]);
      expect(msg).not.toBe(key);
    }
    expect(adminErrorMessage(new Error('cannot-ban-admin'))).toBe('不能停權管理員');
    expect(adminErrorMessage(new Error('cannot-ban-self'))).toBe('不能停權自己');
    expect(adminErrorMessage(new Error('unknown-err'))).toBe('操作失敗，請再試一次');
  });
});
