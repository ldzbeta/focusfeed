import { describe, expect, it } from 'vitest';
import {
  collapseRepeatedLetters,
  extractHashtags,
  extractMentions,
  normalizeText,
  splitHashtag,
  stripEmoji,
} from '../../src/engine/normalize';

describe('normalizeText', () => {
  it('lowercases, folds NFKC, and collapses whitespace', () => {
    expect(normalizeText('  Hello   WORLD  ')).toBe('hello world');
    expect(normalizeText('ＳＡＬＥ　５０％')).toBe('sale 50%');
  });

  it('splits camelCase and snake_case hashtags', () => {
    expect(normalizeText('#GymMotivation')).toBe('gym motivation');
    expect(normalizeText('Great lift #GymMotivation today')).toBe('great lift gym motivation today');
    expect(normalizeText('#cricket_bat #WebDev')).toBe('cricket bat web dev');
    expect(splitHashtag('#WordPressPlugin')).toBe('Word Press Plugin');
  });

  it('strips emoji and collapses repeated letters', () => {
    expect(normalizeText('🔥 SALE 🔥 today')).toBe('sale today');
    expect(normalizeText('soooo gooood')).toBe('soo good');
    expect(collapseRepeatedLetters('freee')).toBe('free');
    expect(stripEmoji('a👍b')).toBe('a b');
  });

  it('keeps Hinglish and other scripts intact', () => {
    expect(normalizeText('Kya baat hai yaar! #MumbaiLocal')).toBe('kya baat hai yaar! mumbai local');
    expect(normalizeText('Привет мир')).toBe('привет мир');
  });

  it('returns an empty string for empty or non-string input', () => {
    expect(normalizeText('')).toBe('');
    expect(normalizeText(undefined as unknown as string)).toBe('');
  });
});

describe('extractHashtags / extractMentions', () => {
  it('extracts normalized unique hashtags in order', () => {
    expect(
      extractHashtags('Tips #WebDev and #GymMotivation, again #GymMotivation #TypeScript #webdev'),
    ).toEqual(['web dev', 'gym motivation', 'type script', 'webdev']);
  });

  it('extracts lowercased mentions without @ and strips trailing dots', () => {
    expect(extractMentions('Thanks @Dev_Notes and @friend. Done')).toEqual([
      'dev_notes',
      'friend',
    ]);
    expect(extractMentions('no mentions here')).toEqual([]);
  });
});
