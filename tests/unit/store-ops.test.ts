import { describe, expect, it } from 'vitest';
import { createDefaultStore, resolveEffectiveProfile } from '../../src/shared/schema';
import {
  addBlockedUser,
  addKeyword,
  addProfile,
  addWhitelistUser,
  deleteProfile,
  detectPreset,
  removeBlockedUser,
  removeKeyword,
  renameProfile,
  setFollowingOnly,
  setHideFlag,
  setProfileInheritance,
  setProfilePreset,
  setWhitelistEnabled,
} from '../../src/shared/store-ops';

describe('store operations', () => {
  it('adds, deduplicates, and removes keyword rules', () => {
    const store = createDefaultStore();
    const withRule = addKeyword(store, 'default', {
      text: '  crypto  ',
      mode: 'word',
      scope: ['hashtag', 'caption'],
    });
    expect(withRule.profiles[0]!.keywords).toEqual([
      { text: 'crypto', mode: 'word', scope: ['hashtag', 'caption'] },
    ]);

    const duplicate = addKeyword(withRule, 'default', {
      text: 'CRYPTO',
      mode: 'word',
      scope: ['caption', 'hashtag'],
    });
    expect(duplicate.profiles[0]!.keywords).toHaveLength(1);

    const removed = removeKeyword(duplicate, 'default', 0);
    expect(removed.profiles[0]!.keywords).toEqual([]);
    expect(removeKeyword(removed, 'default', 5).profiles[0]!.keywords).toEqual([]);
  });

  it('requires keyword text and falls back to default scopes', () => {
    const store = createDefaultStore();
    expect(() => addKeyword(store, 'default', { text: '   ', mode: 'contains', scope: [] })).toThrow(
      'Keyword text is required',
    );
    const added = addKeyword(store, 'default', { text: 'spoiler', mode: 'contains', scope: [] });
    expect(added.profiles[0]!.keywords[0]!.scope).toEqual(['caption', 'hashtag', 'alt']);
  });

  it('normalizes blocked and whitelisted usernames', () => {
    const store = createDefaultStore();
    const blocked = addBlockedUser(store, 'default', '  @Spam.Deals ');
    expect(blocked.profiles[0]!.blockedUsers).toEqual([{ username: 'spam.deals' }]);
    const duplicate = addBlockedUser(blocked, 'default', '@spam.deals');
    expect(duplicate.profiles[0]!.blockedUsers).toHaveLength(1);
    expect(removeBlockedUser(duplicate, 'default', 0).profiles[0]!.blockedUsers).toEqual([]);

    const whitelisted = addWhitelistUser(store, 'default', '@Friend');
    expect(whitelisted.profiles[0]!.whitelist.users).toEqual([{ username: 'friend' }]);
    const enabled = setWhitelistEnabled(whitelisted, 'default', true);
    expect(enabled.profiles[0]!.whitelist.enabled).toBe(true);
  });

  it('creates profiles, validates inheritance cycles, and cleans references on delete', () => {
    let store = createDefaultStore();
    store = addProfile(store, { name: 'Kids', preset: 'following_stories', extendsProfileId: 'study' });
    const kids = store.profiles.find((p) => p.name === 'Kids')!;
    expect(kids.modePreset).toBe('following_stories');
    expect(kids.extendsProfileId).toBe('study');

    expect(() => setProfileInheritance(store, 'default', kids.id)).toThrow('Inheritance cycle detected');
    expect(() => setProfileInheritance(store, 'default', 'default')).toThrow(
      'A profile cannot inherit from itself',
    );
    // study already inherits from default, and Kids inherits from study.
    expect(() => setProfileInheritance(store, 'study', kids.id)).toThrow('Inheritance cycle detected');

    const weekend = addProfile(store, { name: 'Weekend', preset: 'smart_filter' });
    const weekendProfile = weekend.profiles.find((p) => p.name === 'Weekend')!;
    const chained = setProfileInheritance(weekend, weekendProfile.id, kids.id);
    expect(chained.profiles.find((p) => p.id === weekendProfile.id)!.extendsProfileId).toBe(kids.id);

    // Delete the parent: child reference is cleared and active profile moves to a valid one.
    const withoutKids = deleteProfile(
      { ...store, activeProfileId: kids.id },
      kids.id,
    );
    expect(withoutKids.profiles.some((p) => p.id === kids.id)).toBe(false);
    expect(withoutKids.activeProfileId).not.toBe(kids.id);
    expect(withoutKids.profiles.some((p) => p.extendsProfileId === kids.id)).toBe(false);

    let single = createDefaultStore();
    single = deleteProfile(single, 'study');
    expect(() => deleteProfile(single, 'default')).toThrow('At least one profile is required');
  });

  it('renames profiles and rejects blank names', () => {
    const store = createDefaultStore();
    expect(renameProfile(store, 'default', ' Deep Work ').profiles[0]!.name).toBe('Deep Work');
    expect(() => renameProfile(store, 'default', '   ')).toThrow('Profile name is required');
  });

  it('keeps presets and flags in sync', () => {
    const store = createDefaultStore();
    expect(detectPreset(store.profiles[0]!.hide, false)).toBe('focus_feed');

    const toggled = setHideFlag(store, 'default', 'stories', true);
    expect(toggled.profiles[0]!.modePreset).toBe('smart_filter');

    const preset = setProfilePreset(store, 'default', 'messages_only');
    expect(preset.profiles[0]!.hide.reels).toBe(true);
    expect(preset.profiles[0]!.followingOnly).toBe(true);

    const followingOff = setFollowingOnly(preset, 'default', false);
    expect(followingOff.profiles[0]!.followingOnly).toBe(false);
    expect(followingOff.profiles[0]!.modePreset).toBe('smart_filter');
  });

  it('resolves inherited rules across parent and child profiles', () => {
    let store = createDefaultStore();
    store = addKeyword(store, 'default', { text: 'crypto', mode: 'contains', scope: ['caption'] });
    store = addBlockedUser(store, 'study', '@spam');
    const effective = resolveEffectiveProfile(store, 'study');
    expect(effective.keywords.map((k) => k.text)).toEqual(['crypto']);
    expect(effective.blockedUsers.map((u) => u.username)).toEqual(['spam']);
  });
});
