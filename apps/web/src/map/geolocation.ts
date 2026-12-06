/**
 * Browser geolocation for the map (`architecture.md` §2): watches only while
 * the tab is visible, reports permission state, and exposes the presence
 * cadence (10 s moving, 15 s dwelling/nav, 30 s still).
 */
import {
  PRESENCE_MOVE_THRESHOLD_M,
  PRESENCE_SEND_DWELL_MS,
  PRESENCE_SEND_MOVING_MS,
  PRESENCE_SEND_STILL_MS,
  haversineM,
} from '@bitemap/shared';

export type GeoPermission = 'prompt' | 'granted' | 'denied' | 'unavailable';

export interface GeoFix {
  lat: number;
  lng: number;
  accuracy: number;
  heading: number | null;
  speed: number | null;
  /** Client fix time (ms epoch). */
  at: number;
  /** True for a synthetic 示範位置 fix (`rules.md` §18). */
  spoofed?: boolean;
}

export interface PresenceCadenceOptions {
  /** A visit dwell timer or navigation is running. */
  dwellingOrNav?: boolean;
}

/** How long to wait between `presence.update` calls for a new fix. */
export function presenceCadenceMs(
  previous: GeoFix | null,
  next: GeoFix,
  opts: PresenceCadenceOptions = {},
): number {
  if (
    previous !== null &&
    haversineM({ lat: previous.lat, lng: previous.lng }, { lat: next.lat, lng: next.lng }) >
      PRESENCE_MOVE_THRESHOLD_M
  ) {
    return PRESENCE_SEND_MOVING_MS;
  }
  if (opts.dwellingOrNav === true) return PRESENCE_SEND_DWELL_MS;
  return PRESENCE_SEND_STILL_MS;
}

/** Whether the throttle allows sending this fix now. */
export function shouldSendPresence(
  lastSentAt: number | null,
  previous: GeoFix | null,
  next: GeoFix,
  now: number,
  opts: PresenceCadenceOptions = {},
): boolean {
  if (lastSentAt === null) return true;
  return now - lastSentAt >= presenceCadenceMs(previous, next, opts);
}

export interface GeolocationServiceOptions {
  onFix: (fix: GeoFix) => void;
  onPermission: (permission: GeoPermission) => void;
}

function positionFix(position: GeolocationPosition): GeoFix {
  const heading = position.coords.heading;
  const speed = position.coords.speed;
  return {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: position.coords.accuracy,
    heading: heading === null || Number.isNaN(heading) ? null : heading,
    speed: speed === null || Number.isNaN(speed) ? null : speed,
    at: position.timestamp,
  };
}

/** `watchPosition` wrapper; start once and stop on unmount. */
export class GeolocationService {
  private readonly onFix: (fix: GeoFix) => void;
  private readonly onPermission: (permission: GeoPermission) => void;
  private watchId: number | null = null;
  private started = false;
  private visible = true;
  /** 示範位置 pauses the real watch without forgetting the permission state. */
  private paused = false;
  private readonly visibilityHandler = (): void => {
    this.setVisible(document.visibilityState !== 'hidden');
  };

  constructor(opts: GeolocationServiceOptions) {
    this.onFix = opts.onFix;
    this.onPermission = opts.onPermission;
  }

  start(): void {
    if (this.started) return;
    this.started = true;

    if (typeof navigator === 'undefined' || navigator.geolocation === undefined) {
      this.onPermission('unavailable');
      return;
    }

    this.queryPermission();
    if (typeof document !== 'undefined') {
      this.visible = document.visibilityState !== 'hidden';
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
    this.beginWatch();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.endWatch();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
    }
  }

  /** Stops the real watch while a synthetic demo position supplies fixes. */
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.endWatch();
  }

  /** Restores the real watch after 示範位置 turns off. */
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.beginWatch();
  }

  /** Requests a one-off fix; used by the locate button. */
  locate(): void {
    if (this.paused) return;
    if (typeof navigator === 'undefined' || navigator.geolocation === undefined) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        this.onPermission('granted');
        this.onFix(positionFix(position));
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) this.onPermission('denied');
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 10_000 },
    );
  }

  private queryPermission(): void {
    if (typeof navigator === 'undefined' || navigator.permissions === undefined) {
      this.onPermission('prompt');
      return;
    }
    try {
      void navigator.permissions
        .query({ name: 'geolocation' })
        .then((status) => {
          if (!this.started) return;
          this.onPermission(status.state);
          status.onchange = () => {
            if (this.started) this.onPermission(status.state);
          };
        })
        .catch(() => {
          if (this.started) this.onPermission('prompt');
        });
    } catch {
      this.onPermission('prompt');
    }
  }

  private setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    if (visible) this.beginWatch();
    else this.endWatch();
  }

  private beginWatch(): void {
    if (!this.started || this.paused || !this.visible || this.watchId !== null) return;
    if (navigator.geolocation === undefined) return;
    this.watchId = navigator.geolocation.watchPosition(
      (position) => {
        this.onPermission('granted');
        this.onFix(positionFix(position));
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) this.onPermission('denied');
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
  }

  private endWatch(): void {
    if (this.watchId === null) return;
    navigator.geolocation?.clearWatch(this.watchId);
    this.watchId = null;
  }
}
