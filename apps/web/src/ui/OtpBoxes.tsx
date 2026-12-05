import { useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, CSSProperties, KeyboardEvent } from 'react';

const OTP_LENGTH = 6;
const COMPLETE_DELAY_MS = 450;

export interface OtpBoxesProps {
  length?: number;
  onComplete: (code: string) => void;
  onChange?: (code: string) => void;
  ariaLabel?: string;
  inputId?: string;
  className?: string;
  /** Controlled digits; omit to keep the internal value. */
  value?: string;
  /** Native autofill hint, e.g. `one-time-code`. */
  autoComplete?: string;
  /** Play the shake animation; set it again (false → true) to replay. */
  shake?: boolean;
}

/** Six numeric boxes from onboard-code; completion fires 450 ms after the 6th digit. */
export function OtpBoxes({
  length = OTP_LENGTH,
  onComplete,
  onChange,
  ariaLabel = '驗證碼',
  inputId,
  className,
  value,
  autoComplete,
  shake = false,
}: OtpBoxesProps) {
  const [internal, setInternal] = useState('');
  const digits = (value ?? internal).replace(/\D/g, '').slice(0, length);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    if (digits.length !== length) return;
    const timer = window.setTimeout(() => onCompleteRef.current(digits), COMPLETE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [digits, length]);

  const update = (raw: string) => {
    const next = raw.replace(/\D/g, '').slice(0, length);
    if (value === undefined) setInternal(next);
    onChange?.(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && digits.length > 0) {
      event.preventDefault();
      update(digits.slice(0, -1));
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData?.getData('text') ?? '';
    if (text) {
      event.preventDefault();
      update(text);
    }
  };

  const activeIndex = Math.min(digits.length, length - 1);

  return (
    <label
      className={[className, shake ? 'bm-shake' : ''].filter(Boolean).join(' ')}
      style={{
        position: 'relative',
        display: 'grid',
        gridTemplateColumns: `repeat(${length}, 1fr)`,
        gap: 8,
      }}
    >
      {Array.from({ length }, (_, index) => {
        const borderColor =
          index === activeIndex
            ? 'var(--c-coral-hi)'
            : digits[index]
              ? 'var(--c-leaf-line)'
              : 'var(--c-line)';
        const style: CSSProperties = {
          height: 62,
          borderRadius: 14,
          border: `2px solid ${borderColor}`,
          background: 'var(--c-card)',
          display: 'grid',
          placeItems: 'center',
          font: '400 28px/1 var(--f-disp)',
        };
        return (
          <span key={index} className="otp" style={style}>
            {digits[index] ?? ''}
          </span>
        );
      })}
      <input
        id={inputId}
        inputMode="numeric"
        maxLength={length}
        aria-label={ariaLabel}
        autoComplete={autoComplete}
        value={digits}
        onChange={(event) => update(event.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        style={{ position: 'absolute', inset: 0, opacity: 0 }}
      />
    </label>
  );
}
