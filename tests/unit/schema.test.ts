import { describe, expect, it } from 'vitest';
import {
  createDefaultStore,
  MODE_PRESET_FLAGS,
  resolveEffectiveProfile,
  SCHEMA_VERSION,
} from '../../src/shared/schema';
import { migrateStore } from '../../src/shared/migrations';

describe('schema & profile inheritance', () => {
  it('creates a valid default store with Focus and Study profiles', () => {
    const store = createDefaultStore(new Date('2026-12-22T10:00:00Z'));
    expect(store.schemaVersion).toBe(SCHEMA_VERSION);
    expect(store.activeProfileId).toBe('default');
    expect(store.killSwitch).toBe(false);
    expect(store.stats).toEqual({ date: '2026-12-22', hiddenToday: 0 });
    expect(store.profiles.map((p) => p.id)).toEqual(['default', 'study']);
  });

  it('inherits blockedUsers and overrides hide flags via extendsProfileId', () => {
    const store = createDefaultStore();
    store.profiles[0]!.blockedUsers = [{ username: 'spam_acc', id: '123' }];
    store.profiles[1]!.blockedUsers = [{ username: 'gaming_acc', id: '456' }];
    store.profiles[1]!.hide.stories = true;

    const effective = resolveEffectiveProfile(store, 'study');
    expect(effective.hide.stories).toBe(true);
    expect(effective.hide.reels).toBe(true);
    expect(effective.blockedUsers.map((u) => u.username)).toEqual([
      'spam_acc',
      'gaming_acc',
    ]);
  });

  it('handles cyclic extendsProfileId safely without infinite recursion', () => {
    const store = createDefaultStore();
    store.profiles[0]!.extendsProfileId = 'study';
    store.profiles[1]!.extendsProfileId = 'default';

    const effective = resolveEffectiveProfile(store, 'study');
    expect(effective.id).toBe('study');
  });

  it('defines distinct presets including messages_only', () => {
    expect(MODE_PRESET_FLAGS.messages_only.hide.stories).toBe(true);
    expect(MODE_PRESET_FLAGS.following_stories.hide.stories).toBe(false);
    expect(MODE_PRESET_FLAGS.following_stories.followingOnly).toBe(true);
  });
});

describe('migrateStore', () => {
  it('falls back cleanly on null, primitive, or corrupted input', () => {
    expect(migrateStore(null).schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrateStore('bad').profiles.length).toBeGreaterThanOrEqual(1);
    expect(migrateStore(42).killSwitch).toBe(false);
  });

  it('sanitizes fields, lowercases idMap keys, and resets stale daily stats', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    const migrated = migrateStore(
      {
        schemaVersion: 0,
        activeProfileId: 'missing_profile',
        profiles: [
          {
            id: 'custom',
            name: 'Custom',
            modePreset: 'invalid_preset',
            hide: { reels: false, dmReels: 'yes' },
            blockedUsers: [{ username: 'bad_user', id: '9' }, { username: '' }],
          },
        ],
        idMap: { FooBar: '777', invalid: 123 },
        killSwitch: true,
        stats: { date: '2026-01-01', hiddenToday: 500 },
      },
      now,
    );

    expect(migrated.activeProfileId).toBe('custom');
    expect(migrated.profiles[0]!.hide.reels).toBe(false);
    expect(migrated.profiles[0]!.hide.dmReels).toBe(true); // fell back to default
    expect(migrated.profiles[0]!.blockedUsers).toEqual([{ username: 'bad_user', id: '9' }]);
    expect(migrated.idMap).toEqual({ foobar: '777' });
    expect(migrated.killSwitch).toBe(true);
    expect(migrated.stats).toEqual({ date: '2026-12-22', hiddenToday: 0 });
  });
});
