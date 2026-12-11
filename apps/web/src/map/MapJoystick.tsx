/**
 * 示範位置's on-map joystick (`screens.md` §7, `rules.md` §18). While held it
 * advances the spoofed position at walking speed and keeps the map centred.
 */
import type { JoystickKnob } from '@bitemap/shared';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import { useMapEngine } from './MapContext';
import { knobFromPointer } from './joystick-vector';

const STORAGE_KEY = 'bm.joystick';

/** Local 搖桿移動 preference; off by default unless the user turned it on. */
export function readJoystickPreference(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

const ZERO: JoystickKnob = { x: 0, y: 0 };
/** Knob travel from the base centre, in pixels. */
const KNOB_TRAVEL_PX = 28;

export function Joystick() {
  const engine = useMapEngine();
  const [knob, setKnob] = useState<JoystickKnob>(ZERO);
  const [dragging, setDragging] = useState(false);
  const engineRef = useRef(engine);
  const baseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<JoystickKnob>(ZERO);
  const frameRef = useRef<number | null>(null);
  const lastRef = useRef(0);
  const activeRef = useRef(false);
  const preference = readJoystickPreference();

  const stopLoop = (): void => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
  };

  useEffect(() => {
    engineRef.current = engine;
  });

  useEffect(() => stopLoop, []);

  const frame = (time: number): void => {
    const last = lastRef.current;
    lastRef.current = time;
    const dt = last === 0 ? 0 : time - last;
    const pos = engineRef.current?.moveDemo?.(knobRef.current, dt) ?? null;
    if (pos !== null) {
      engineRef.current?.map?.jumpTo({ center: [pos.lng, pos.lat] });
    }
    frameRef.current = requestAnimationFrame(frame);
  };

  const updateFromEvent = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const base = baseRef.current;
    if (base === null) return;
    const rect = base.getBoundingClientRect();
    if (rect.width <= 0) return;
    const radius = rect.width / 2;
    const offsetX = event.clientX - (rect.left + radius);
    const offsetY = event.clientY - (rect.top + radius);
    const next = knobFromPointer(offsetX, offsetY, radius);
    knobRef.current = next;
    setKnob(next);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    activeRef.current = true;
    setDragging(true);
    updateFromEvent(event);
    lastRef.current = performance.now();
    stopLoop();
    frameRef.current = requestAnimationFrame(frame);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!activeRef.current) return;
    updateFromEvent(event);
  };

  const release = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!activeRef.current) return;
    activeRef.current = false;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already be gone (cancel); nothing to release.
    }
    stopLoop();
    knobRef.current = ZERO;
    setKnob(ZERO);
  };

  const demoOn = engine?.demo?.on === true && engine.demo.available;
  const onWalkableMap = engine?.mode === 'home' || engine?.mode === 'night';
  if (!demoOn || !onWalkableMap || !preference) return null;

  return (
    <div
      ref={baseRef}
      className="rb bm-joystick"
      role="application"
      aria-label="搖桿移動"
      data-joystick="1"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
    >
      <span
        className={dragging ? 'bm-joystick-knob dragging' : 'bm-joystick-knob'}
        style={{
          transform: `translate(${knob.x * KNOB_TRAVEL_PX}px, ${-knob.y * KNOB_TRAVEL_PX}px)`,
        }}
      />
    </div>
  );
}
