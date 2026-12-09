/**
 * WP5.3 成局 overlay (`screens.md` chengju, over `meal-chat`).
 *
 * Matches v5's `.modal.cj` layout: round table with five slowly turning plates,
 * arrived members' creatures hopping around it with ✓, 「成局！」 (Bang rule),
 * 「{n} 人都到了 · {place}」, 「每人 +40 Bites」, 存團照 / 分享, and the closing
 * caption. Marks `bm-chengju-seen:<mealId>` in localStorage when shown.
 */
import { CHENGJU_BITES } from '@bitemap/shared';
import type { CSSProperties } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { playSfx } from '../../lib/audio';
import { markChengjuSeen } from '../../lib/chengjuQueue';
import { Bang, Creature, Icon } from '../../ui';
import {
  CHENGJU_MAX_SEATS,
  CHENGJU_SEAT_RADIUS,
  formatChengjuDate,
  renderChengjuImage,
  saveChengjuImage,
  seatPositions,
  shareChengjuImage,
} from './chengjuImage';
import { useMeal, useMealIdParam } from './useMeal';

const PLATE_DOTS = [
  'var(--c-coral-hi)',
  'var(--c-butter)',
  'var(--c-leaf)',
  'var(--c-sky)',
  'var(--c-butter-deep)',
] as const;

export function ChengjuScreen() {
  const mealId = useMealIdParam();
  const mealQuery = useMeal(mealId);
  const navigate = useNavigate();
  const goBack = useBack('/meals-home');
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);

  const meal = mealQuery.data;

  // Mark this meal's 成局 sheet as seen once it is displayed.
  useEffect(() => {
    if (mealId !== null && meal !== undefined) {
      markChengjuSeen(mealId);
    }
  }, [mealId, meal]);

  const celebratedRef = useRef(false);
  useEffect(() => {
    if (meal !== undefined && !celebratedRef.current) {
      celebratedRef.current = true;
      playSfx('celebrate');
    }
  }, [meal]);

  const arrived = useMemo(() => {
    if (meal === undefined) return [];
    const list = meal.members.filter((m) => m.arrivedAt !== null);
    // Parity or edge case: if none are marked arrived yet, fall back to joined members.
    return list.length > 0 ? list : meal.members;
  }, [meal]);

  const visibleSeats = arrived.slice(0, CHENGJU_MAX_SEATS);
  const positions = useMemo(
    () => seatPositions(visibleSeats.length, CHENGJU_SEAT_RADIUS),
    [visibleSeats.length],
  );

  const placeName = meal?.place?.name ?? meal?.title ?? '聚餐';
  const arrivedCount = arrived.length;

  const close = () => {
    if (mealId !== null) {
      void navigate(`/meal-chat?id=${encodeURIComponent(mealId)}`, { replace: true });
    } else {
      goBack();
    }
  };

  const handleSave = async () => {
    if (busy !== null || meal === undefined) return;
    setBusy('save');
    try {
      const blob = await renderChengjuImage({
        placeName,
        meetAt: meal.meetAt,
        seats: visibleSeats,
      });
      const { fileStamp } = formatChengjuDate(meal.meetAt);
      await saveChengjuImage(blob, fileStamp);
    } catch {
      // User cancelled native share sheet or canvas failed; ignore gracefully.
    } finally {
      setBusy(null);
    }
  };

  const handleShare = async () => {
    if (busy !== null || meal === undefined) return;
    setBusy('share');
    try {
      const blob = await renderChengjuImage({
        placeName,
        meetAt: meal.meetAt,
        seats: visibleSeats,
      });
      const { fileStamp } = formatChengjuDate(meal.meetAt);
      await shareChengjuImage(blob, fileStamp, placeName);
    } catch {
      // User cancelled native share sheet; ignore gracefully.
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal cj anim-up" role="dialog" aria-label="成局">
      <div className="cj-top">
        <span className="tag butter">一起吃飯</span>
        <button type="button" className="cj-x" aria-label="關閉" onClick={close}>
          <Icon name="x" className="ic-s" />
        </button>
      </div>

      <div className="cj-stage">
        <div className="cj-table">
          <svg viewBox="0 0 200 200" aria-hidden="true">
            <circle cx="100" cy="100" r="92" fill="var(--c-inset)" />
            <circle cx="100" cy="100" r="92" fill="none" stroke="var(--c-line)" />
            <circle cx="100" cy="100" r="64" fill="var(--c-card)" opacity=".5" />
            <g className="cj-lazy">
              {PLATE_DOTS.map((fill, i) => (
                <g key={i} transform={`rotate(${i * 72} 100 100)`}>
                  <circle cx="100" cy="48" r="14" fill="var(--c-card)" stroke="var(--c-line)" />
                  <circle cx="100" cy="48" r="5.6" fill={fill} />
                </g>
              ))}
            </g>
            <circle cx="100" cy="100" r="15" fill="var(--c-card)" stroke="var(--c-line)" />
          </svg>
        </div>

        <ul className="cj-seats">
          {visibleSeats.map((member, i) => {
            const pos = positions[i];
            if (pos === undefined) return null;
            const style = {
              left: `calc(50% + ${pos.x.toFixed(1)}px)`,
              top: `calc(50% + ${pos.y.toFixed(1)}px)`,
              '--d': `${(i * 0.22).toFixed(2)}s`,
            } as CSSProperties;
            return (
              <li key={member.ref} className="cj-seat" style={style}>
                <span className="cj-hop">
                  <Creature
                    species={member.species}
                    colour={member.colour}
                    hat={member.hat}
                    acc={member.acc}
                    size={46}
                    alt={member.name}
                  />
                </span>
                <b>
                  {member.name}
                  <span className="cj-tick">✓</span>
                </b>
              </li>
            );
          })}
        </ul>
      </div>

      <h3 className="cj-t">
        <Bang>成局！</Bang>
      </h3>
      <p className="cj-sub">
        {arrivedCount} 人都到了 · {placeName}
      </p>
      <p style={{ margin: '2px 0' }}>
        <span className="tag butter">每人 +{CHENGJU_BITES} Bites</span>
      </p>

      <div className="cj-act">
        <button
          type="button"
          className="b coral"
          disabled={busy !== null || meal === undefined}
          onClick={() => void handleSave()}
        >
          存團照
        </button>
        <button
          type="button"
          className="b line"
          disabled={busy !== null || meal === undefined}
          onClick={() => void handleShare()}
        >
          分享
        </button>
      </div>
      <p className="cap">這次沒到也沒關係，下次一起！</p>
    </div>
  );
}
