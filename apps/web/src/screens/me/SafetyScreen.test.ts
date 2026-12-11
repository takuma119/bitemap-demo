import { describe, expect, it } from 'vitest';

import { buildSosMessage, buildSosSmsHref, normalizeSmsPhone } from './SafetyScreen';

const SOS_BASE = '【BiteMap 緊急求助】我目前在見面時遇到狀況，請儘快聯絡我！';

describe('normalizeSmsPhone', () => {
  it('strips spaces, hyphens and parentheses from a national number', () => {
    expect(normalizeSmsPhone(' 0912-345 678 ')).toBe('0912345678');
    expect(normalizeSmsPhone('(02) 1234-5678')).toBe('0212345678');
  });

  it('keeps a leading + while stripping the rest', () => {
    expect(normalizeSmsPhone('+886 912-345-678')).toBe('+886912345678');
    expect(normalizeSmsPhone(' +1 (555) 010-2030 ')).toBe('+15550102030');
  });

  it('keeps plain international digits without adding a +', () => {
    expect(normalizeSmsPhone('886912345678')).toBe('886912345678');
  });

  it('ignores a + that is not the first character', () => {
    expect(normalizeSmsPhone('09+12')).toBe('0912');
  });

  it('returns an empty string for empty or digit-less input', () => {
    expect(normalizeSmsPhone('')).toBe('');
    expect(normalizeSmsPhone('   ')).toBe('');
    expect(normalizeSmsPhone(' - () ')).toBe('');
    expect(normalizeSmsPhone('abc')).toBe('');
    expect(normalizeSmsPhone('+')).toBe('');
  });
});

describe('buildSosMessage', () => {
  it('returns only the base text without a fix', () => {
    expect(buildSosMessage()).toBe(SOS_BASE);
    expect(buildSosMessage(undefined)).toBe(SOS_BASE);
    expect(buildSosMessage(null)).toBe(SOS_BASE);
  });

  it('appends a Google Maps link rounded to six decimals with a fix', () => {
    expect(buildSosMessage({ lat: 25.033, lng: 121.5654 })).toBe(
      `${SOS_BASE}\n我的目前位置：https://maps.google.com/?q=25.033000,121.565400`,
    );
  });

  it('keeps signs on negative coordinates', () => {
    expect(buildSosMessage({ lat: -33.8688, lng: 151.2093 })).toBe(
      `${SOS_BASE}\n我的目前位置：https://maps.google.com/?q=-33.868800,151.209300`,
    );
  });
});

describe('buildSosSmsHref', () => {
  it('builds an sms link for a single contact with an encoded body', () => {
    expect(buildSosSmsHref(['0912-345-678'], 'SOS help me!')).toBe(
      'sms:0912345678?body=SOS%20help%20me!',
    );
  });

  it('comma-joins multiple normalized recipients', () => {
    expect(buildSosSmsHref(['0912 345 678', '+886923456789'], 'hi')).toBe(
      'sms:0912345678,+886923456789?body=hi',
    );
  });

  it('URL-encodes special characters and newlines in the body', () => {
    expect(buildSosSmsHref(['0912345678'], 'a&b=c\nd')).toBe(
      'sms:0912345678?body=a%26b%3Dc%0Ad',
    );
  });

  it('encodes a full SOS message body', () => {
    const body = buildSosMessage({ lat: 25.033, lng: 121.5654 });
    const href = buildSosSmsHref(['+886912345678'], body);
    expect(href.startsWith('sms:+886912345678?body=%E3%80%90BiteMap%20')).toBe(true);
    expect(href).toContain('%0A');
    expect(href).toContain('25.033000%2C121.565400');
  });

  it('drops empty recipients but keeps the valid ones', () => {
    expect(buildSosSmsHref(['', ' - ', '0912 345 678'], 'hi')).toBe(
      'sms:0912345678?body=hi',
    );
  });

  it('returns an empty string when no usable recipient remains', () => {
    expect(buildSosSmsHref([], 'hi')).toBe('');
    expect(buildSosSmsHref(['', ' - '], 'hi')).toBe('');
  });

  it('keeps an empty body as an empty query value', () => {
    expect(buildSosSmsHref(['0912345678'], '')).toBe('sms:0912345678?body=');
  });
});
