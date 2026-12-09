import { createElement, Fragment, useEffect, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

import {
  getAudioSettings,
  playSfx,
  setAudioDarkTheme,
  setAudioVolume,
  setBgmEnabled,
  setSfxEnabled,
  subscribeAudioSettings,
  unlockAudio,
} from './engine';
import type { SfxName } from './engine';

export interface AudioController {
  sfxEnabled: boolean;
  bgmEnabled: boolean;
  volume: number;
  setSfxEnabled: (enabled: boolean) => void;
  setBgmEnabled: (enabled: boolean) => void;
  setVolume: (volume: number) => void;
  playSfx: (name: SfxName) => void;
}

/** Reactive view of the singleton audio settings. */
export function useAudioSettings(): AudioController {
  const current = useSyncExternalStore(
    subscribeAudioSettings,
    getAudioSettings,
    getAudioSettings,
  );
  return {
    sfxEnabled: current.sfxEnabled,
    bgmEnabled: current.bgmEnabled,
    volume: current.volume,
    setSfxEnabled,
    setBgmEnabled,
    setVolume: setAudioVolume,
    playSfx,
  };
}

export interface AudioProviderProps {
  children?: ReactNode;
}

/**
 * Unlocks audio on the first gesture, follows the app's dark class, and
 * leaves the engine's own visibility handling registered for its lifetime.
 */
export function AudioProvider({ children }: AudioProviderProps) {
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true });

    const syncDark = () =>
      setAudioDarkTheme(document.documentElement.classList.contains('dark'));
    syncDark();
    const observer = new MutationObserver(syncDark);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      observer.disconnect();
    };
  }, []);

  return createElement(Fragment, null, children);
}
