/** 我的 QR (`screens.md` §7, WP3.5): my friend QR, the scanner and `?add=` landing. */
import { FRIEND_ERRORS } from '@bitemap/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { renderSVG } from 'uqr';

import { useBack } from '../../app/useBack';
import { useSession } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { Button, Icon, Page, Tip } from '../../ui';
import { clearPendingQrAdd, qrErrorMessage, rememberPendingQrAdd } from './pendingQrAdd';

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}

interface BarcodeDetectorCtor {
  new (options: { formats: string[] }): BarcodeDetectorLike;
}

/** The Barcode Detection API, when this browser ships it. */
function barcodeDetectorCtor(): BarcodeDetectorCtor | null {
  const ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return typeof ctor === 'function' ? ctor : null;
}

/** The `add` token of a scanned link, or null for anything we did not make. */
function tokenFromScan(value: string): string | null {
  try {
    const url = new URL(value, window.location.origin);
    const token = url.searchParams.get('add');
    return token === null || token === '' ? null : token;
  } catch {
    return null;
  }
}

export function MyQrScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const back = useBack('/me');
  const location = useLocation();
  const { ready, session } = useSession();
  const addParam = new URLSearchParams(location.search).get('add');

  const enabled = session !== null && session.onboardingDone;
  const myQr = useQuery({ ...trpc.friends.myQr.queryOptions(), enabled, retry: false });
  const me = useQuery({ ...trpc.me.get.queryOptions(), enabled, retry: false });

  const [toast, setToast] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const attempted = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const add = useMutation(trpc.friends.addByQr.mutationOptions());

  const finishAdd = (token: string) => {
    clearPendingQrAdd();
    add.mutate(
      { token },
      {
        onSuccess: (data) => {
          void navigate('/friends', {
            replace: true,
            state: { toast: `已和 ${data.user.displayName} 成為好友` },
          });
        },
        onError: (error) => {
          setScanning(false);
          setToast(qrErrorMessage(error));
        },
      },
    );
  };
  // Effects below must not restart when the mutation object changes identity.
  const finishRef = useRef(finishAdd);
  useEffect(() => {
    finishRef.current = finishAdd;
  });

  // `?add=` landing: signed-in and onboarded users add once; everyone else
  // keeps the token for after sign-in / onboarding (the shell finishes it).
  useEffect(() => {
    if (addParam === null || !ready) return;
    if (session === null) {
      rememberPendingQrAdd(addParam);
      void navigate('/onboard-phone', { replace: true });
      return;
    }
    if (!session.onboardingDone) {
      rememberPendingQrAdd(addParam);
      return;
    }
    if (attempted.current) return;
    attempted.current = true;
    finishRef.current(addParam);
  }, [addParam, navigate, ready, session]);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Camera scanner. The effect owns the stream and the polling timer, so an
  // unmount, a cancel or a successful read stops both.
  useEffect(() => {
    if (!scanning) return undefined;
    const ctor = barcodeDetectorCtor();
    // The button only appears when the API exists; without it there is no scan.
    if (ctor === null) return undefined;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    const detector = new ctor({ formats: ['qr_code'] });
    const canvas = document.createElement('canvas');

    const stop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    const detectFrame = async () => {
      const video = videoRef.current;
      if (cancelled || video === null || video.readyState < 2) return;
      const size = Math.min(video.videoWidth, video.videoHeight);
      if (size === 0) return;
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      if (context === null) return;
      context.drawImage(video, 0, 0, size, size);
      const codes = await detector.detect(canvas);
      if (cancelled) return;
      const value = codes[0]?.rawValue;
      if (value === undefined) return;
      stop();
      setScanning(false);
      const token = tokenFromScan(value);
      if (token === null) {
        setToast(FRIEND_ERRORS.QR_INVALID);
        return;
      }
      finishRef.current(token);
    };

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' } })
      .then((next) => {
        if (cancelled) {
          next.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = next;
        const video = videoRef.current;
        if (video !== null) {
          video.srcObject = next;
          void video.play().catch(() => undefined);
        }
        timer = window.setInterval(() => {
          void detectFrame();
        }, 300);
      })
      .catch(() => {
        if (!cancelled) {
          setScanning(false);
          setScanError('無法開啟相機，請用手機相機掃描好友的 QR');
        }
      });

    return () => {
      cancelled = true;
      stop();
    };
  }, [scanning]);

  const qrUrl = myQr.data === undefined ? null : `${window.location.origin}${myQr.data.url}`;
  const qrSvg = useMemo(
    () =>
      qrUrl === null
        ? null
        : renderSVG(qrUrl, {
            ecc: 'M',
            border: 2,
            // CSS variables resolve inside the inline SVG, so dark mode swaps.
            whiteColor: 'var(--c-card)',
            blackColor: 'var(--c-ink)',
          }),
    [qrUrl],
  );

  const canScan = typeof window !== 'undefined' && barcodeDetectorCtor() !== null;

  return (
    <Page title="我的 QR" onBack={back}>
      {!enabled ? (
        <span className="muted">請先登入</span>
      ) : (
        <>
          <div className="card bm-qr">
            {qrUrl === null || qrSvg === null ? (
              <span className="bm-skel bm-qr-code" aria-hidden="true" />
            ) : (
              <div
                className="bm-qr-code"
                data-qr-url={qrUrl}
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
            )}
            <b className="bm-qr-name">{me.data?.displayName ?? ''}</b>
            <div className="bm-qr-handle">
              <small className="muted">{me.data === undefined ? '' : `@${me.data.handle}`}</small>
              <Button
                variant="line"
                sm
                disabled={me.data === undefined}
                onClick={() => {
                  const handle = me.data?.handle;
                  if (handle === undefined) return;
                  void navigator.clipboard
                    .writeText(`@${handle}`)
                    .then(() => setToast('已複製 ID'))
                    .catch(() => setToast('複製失敗，請手動複製 ID'));
                }}
              >
                複製
              </Button>
            </div>
            <small className="muted">24 小時內有效</small>
            <Button
              variant="line"
              sm
              disabled={myQr.isFetching}
              onClick={() => void myQr.refetch()}
            >
              重新產生
            </Button>
          </div>

          {canScan ? (
            scanning ? (
              <div className="card bm-qr-scan">
                <video ref={videoRef} className="bm-qr-camera" playsInline muted />
                <Button variant="line" sm onClick={() => setScanning(false)}>
                  取消
                </Button>
              </div>
            ) : (
              <Button variant="coral" full onClick={() => setScanning(true)}>
                <Icon name="camera" className="ic-s" />
                掃描好友的 QR
              </Button>
            )
          ) : (
            <Tip>
              <Icon name="camera" className="ic-s" />
              <span>用手機相機掃描好友的 QR，就會打開 BiteMap 加好友</span>
            </Tip>
          )}
          {scanError === null ? null : (
            <p className="cap" role="status">
              {scanError}
            </p>
          )}
        </>
      )}

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
