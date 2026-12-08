/** WP5.8: the photo viewer's uploader info, report flow and owner delete. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import type { PlacePhoto } from '@bitemap/shared';

import { TRPCProvider } from '../../lib/trpc';
import { PhotoViewerModal } from './PhotoViewerModal';

interface Call {
  path: string;
  input: unknown;
}

const OTHER: PlacePhoto = {
  id: '01900000-0000-7000-8000-000000000001',
  placeId: '01900000-0000-7000-8000-000000000009',
  url: '/media/01900000-0000-7000-8000-000000000001.webp',
  width: 800,
  height: 600,
  // 2026-12-07 12:00 Taipei
  createdAt: Date.UTC(2026, 11, 7, 4, 0),
  uploader: { label: '小美', species: null, colour: null },
  mine: false,
  canDelete: false,
};

const MINE: PlacePhoto = {
  ...OTHER,
  id: '01900000-0000-7000-8000-000000000002',
  url: '/media/01900000-0000-7000-8000-000000000002.webp',
  uploader: { label: '阿明', species: null, colour: null },
  mine: true,
  canDelete: true,
};

function renderViewer(options: {
  photos: PlacePhoto[];
  initialPhotoId: string;
  onToast?: (message: string) => void;
}): { calls: Call[]; onClose: ReturnType<typeof vi.fn> } {
  const calls: Call[] = [];
  let photos = options.photos;
  const onClose = vi.fn();
  const link: TRPCLink<AppRouter> = () => (opts) =>
    observable<{ result: { data: unknown } }>((observer) => {
      try {
        const path = opts.op.path;
        let data: unknown = null;
        if (path === 'places.photos') {
          data = photos;
        } else if (path === 'safety.reports.create') {
          calls.push({ path, input: opts.op.input });
          data = { ok: true };
        } else if (path === 'places.removePhoto') {
          calls.push({ path, input: opts.op.input });
          const { photoId } = opts.op.input as { photoId: string };
          photos = photos.filter((photo) => photo.id !== photoId);
          data = { ok: true };
        }
        observer.next({ result: { data } });
        observer.complete();
      } catch (error) {
        observer.error(error);
      }
    });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [link] });
  render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <PhotoViewerModal
          placeId={OTHER.placeId}
          initialPhotoId={options.initialPhotoId}
          onClose={onClose}
          onToast={options.onToast}
        />
      </TRPCProvider>
    </QueryClientProvider>,
  );
  return { calls, onClose };
}

beforeEach(() => {
  // `useSession` reads the plain auth endpoint; keep the viewer signed in.
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            result: { data: { userId: 'u1', role: 'user', onboardingDone: true } },
          }),
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('<PhotoViewerModal />', () => {
  it('shows the uploader, the Taipei date and the counter', async () => {
    renderViewer({ photos: [OTHER, MINE], initialPhotoId: OTHER.id });
    expect(await screen.findByText('小美')).toBeVisible();
    expect(screen.getByText('12/7')).toBeVisible();
    expect(screen.getByText('1 / 2')).toBeVisible();
  });

  it('offers 檢舉 for someone else’s photo but never 刪除', async () => {
    renderViewer({ photos: [OTHER], initialPhotoId: OTHER.id });
    expect(await screen.findByTestId('photo-report-btn')).toBeVisible();
    expect(screen.queryByTestId('photo-delete-btn')).toBeNull();
  });

  it('reports the photo with safety.reports.create and toasts', async () => {
    const onToast = vi.fn();
    const { calls } = renderViewer({
      photos: [OTHER],
      initialPhotoId: OTHER.id,
      onToast,
    });
    fireEvent.click(await screen.findByTestId('photo-report-btn'));
    fireEvent.click(screen.getByText('不當內容'));
    fireEvent.click(screen.getByTestId('photo-report-submit'));

    await waitFor(() =>
      expect(calls).toContainEqual({
        path: 'safety.reports.create',
        input: { targetKind: 'photo', targetId: OTHER.id, reason: 'inappropriate' },
      }),
    );
    expect(onToast).toHaveBeenCalledWith('已送出檢舉');
  });

  it('deletes a photo the viewer can delete and steps to the next one', async () => {
    const onToast = vi.fn();
    const { calls } = renderViewer({
      photos: [OTHER, MINE],
      initialPhotoId: MINE.id,
      onToast,
    });
    fireEvent.click(await screen.findByTestId('photo-delete-btn'));

    await waitFor(() =>
      expect(calls).toContainEqual({
        path: 'places.removePhoto',
        input: { photoId: MINE.id },
      }),
    );
    expect(onToast).toHaveBeenCalledWith('已刪除照片');
    // The deleted photo was last, so the viewer moves back to the first.
    await waitFor(() => expect(screen.getByText('小美')).toBeVisible());
    expect(screen.queryByTestId('photo-delete-btn')).toBeNull();
  });

  it('closes when the only photo is deleted', async () => {
    const onToast = vi.fn();
    const { onClose } = renderViewer({
      photos: [MINE],
      initialPhotoId: MINE.id,
      onToast,
    });
    fireEvent.click(await screen.findByTestId('photo-delete-btn'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
