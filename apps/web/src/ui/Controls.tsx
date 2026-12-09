import { useState } from 'react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

import { playSfx } from '../lib/audio';
import { Icon } from './Icon';
import type { IconName } from './icons';

export type ButtonVariant = 'coral' | 'ink' | 'leaf' | 'line' | 'soft' | 'dash';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  sm?: boolean;
  full?: boolean;
  /** Suppresses the tactile tap sound (the caller plays its own instead). */
  silent?: boolean;
}

export function Button({
  variant,
  sm = false,
  full = false,
  silent = false,
  className,
  type = 'button',
  onClick,
  disabled,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={['b', variant, sm ? 'sm' : '', full ? 'full' : '', className]
        .filter(Boolean)
        .join(' ')}
      disabled={disabled}
      onClick={(event) => {
        if (!disabled && !silent) playSfx('tap');
        onClick?.(event);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface RoundButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName;
  label?: string;
  /** Suppresses the tactile tap sound (the caller plays its own instead). */
  silent?: boolean;
}

/** V5.rb: the 44 px round icon button. */
export function RoundButton({
  icon,
  label,
  silent = false,
  className,
  type = 'button',
  onClick,
  disabled,
  children,
  ...rest
}: RoundButtonProps) {
  return (
    <button
      type={type}
      className={['rb', className].filter(Boolean).join(' ')}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        if (!disabled && !silent) playSfx('tap');
        onClick?.(event);
      }}
      {...rest}
    >
      {children ?? (icon ? <Icon name={icon} /> : null)}
    </button>
  );
}

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
  open?: boolean;
  sm?: boolean;
}

export function Chip({
  selected = false,
  open = false,
  sm = false,
  className,
  type = 'button',
  onClick,
  disabled,
  children,
  ...rest
}: ChipProps) {
  return (
    <button
      type={type}
      className={['chip', open ? 'open' : '', selected ? 'on' : '', sm ? 'sm' : '', className]
        .filter(Boolean)
        .join(' ')}
      aria-pressed={selected}
      disabled={disabled}
      onClick={(event) => {
        if (!disabled) playSfx('pop');
        onClick?.(event);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface ChipOption<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  open?: boolean;
}

export interface ChipGroupProps<T extends string = string> {
  options: ChipOption<T>[];
  value: T | T[];
  onChange: (next: T | T[]) => void;
  multiple?: boolean;
  scroll?: boolean;
  className?: string;
}

/** Chips: single-select (v5's data-one) by default, or multi. Controlled value / onChange. */
export function ChipGroup<T extends string = string>({
  options,
  value,
  onChange,
  multiple = false,
  scroll = false,
  className,
}: ChipGroupProps<T>) {
  return (
    <div className={['chips', scroll ? 'scroll' : '', className].filter(Boolean).join(' ')}>
      {options.map((option) => {
        const selected = multiple
          ? Array.isArray(value) && value.includes(option.value)
          : value === option.value;
        const select = () => {
          if (!multiple) {
            onChange(option.value);
            return;
          }
          const current = Array.isArray(value) ? value : [];
          onChange(
            current.includes(option.value)
              ? current.filter((v) => v !== option.value)
              : [...current, option.value],
          );
        };
        return (
          <Chip key={option.value} selected={selected} open={option.open} onClick={select}>
            {option.icon}
            {option.label}
          </Chip>
        );
      })}
    </div>
  );
}

export interface SegOption<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
}

export interface SegProps<T extends string = string> {
  options: SegOption<T>[];
  value: T;
  onChange: (next: T) => void;
  className?: string;
}

export function Seg<T extends string = string>({
  options,
  value,
  onChange,
  className,
}: SegProps<T>) {
  return (
    <div className={['seg', className].filter(Boolean).join(' ')}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'on' : undefined}
          onClick={() => {
            if (option.value === value) return;
            onChange(option.value);
            playSfx('pop');
          }}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export interface ToggleProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}

export function Toggle({
  checked,
  defaultChecked = false,
  onChange,
  label,
  disabled,
  className,
}: ToggleProps) {
  const [internal, setInternal] = useState(defaultChecked);
  const isOn = checked ?? internal;
  const toggle = () => {
    if (disabled) return;
    const next = !isOn;
    if (checked === undefined) setInternal(next);
    // onChange first: toggling `sfxEnabled` on must already be audible, and
    // toggling it off must stay silent.
    onChange?.(next);
    playSfx(next ? 'toggleOn' : 'toggleOff');
  };
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      aria-label={label}
      disabled={disabled}
      className={['tog', isOn ? 'on' : '', className].filter(Boolean).join(' ')}
      onClick={toggle}
    />
  );
}

export interface RadioProps {
  title: ReactNode;
  description?: ReactNode;
  selected?: boolean;
  onSelect?: () => void;
  className?: string;
}

export function Radio({ title, description, selected = false, onSelect, className }: RadioProps) {
  return (
    <button
      type="button"
      className={['radio', selected ? 'on' : '', className].filter(Boolean).join(' ')}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="rd" />
      <span className="tx">
        <b>{title}</b>
        {description ? <small>{description}</small> : null}
      </span>
    </button>
  );
}

export interface CheckboxProps {
  checked: boolean;
  onChange?: (next: boolean) => void;
  className?: string;
  children?: ReactNode;
}

export function Checkbox({ checked, onChange, className, children }: CheckboxProps) {
  return (
    <button
      type="button"
      className={['chk', checked ? 'on' : '', className].filter(Boolean).join(' ')}
      aria-pressed={checked}
      onClick={() => onChange?.(!checked)}
    >
      <span className="bx">
        <Icon name="check" className="ic-s" />
      </span>
      {children}
    </button>
  );
}

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
  prefix?: ReactNode;
}

export function Field({ prefix, className, ...input }: FieldProps) {
  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      {prefix ? <span className="pre">{prefix}</span> : null}
      <input {...input} />
    </div>
  );
}

export interface InputBarProps {
  placeholder?: string;
  value?: string;
  onChange?: (value: string) => void;
  onSend?: () => void;
  onLocation?: () => void;
  inputId?: string;
  className?: string;
}

export function InputBar({
  placeholder = '說點什麼…',
  value,
  onChange,
  onSend,
  onLocation,
  inputId,
  className,
}: InputBarProps) {
  return (
    <div className={['inputbar', className].filter(Boolean).join(' ')}>
      <button className="ib loc" type="button" aria-label="分享位置" onClick={onLocation}>
        <Icon name="pin" />
      </button>
      <label className="fld">
        <input
          id={inputId}
          value={value}
          placeholder={placeholder}
          onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        />
      </label>
      <button className="ib coral" type="button" aria-label="送出" onClick={onSend}>
        <Icon name="send" />
      </button>
    </div>
  );
}

export interface SuggItem {
  label: ReactNode;
  icon?: ReactNode;
  onSelect?: () => void;
}

export interface SuggProps {
  items: SuggItem[];
  className?: string;
}

/** Quick replies: chips in a horizontal strip above the input bar. */
export function Sugg({ items, className }: SuggProps) {
  return (
    <div className={['sugg', className].filter(Boolean).join(' ')}>
      {items.map((item, index) => (
        <button key={index} type="button" className="chip sm" onClick={item.onSelect}>
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  );
}
