import type { HideFlags, KeywordRule, ModePreset, Profile, StoreV1 } from './schema';

export type BackgroundMessage =
  | { type: 'FF_GET_STATE' }
  | { type: 'FF_SET_ACTIVE_PROFILE'; profileId: string }
  | { type: 'FF_SET_MODE_PRESET'; profileId?: string; preset: ModePreset }
  | {
      type: 'FF_TOGGLE_FLAG';
      profileId?: string;
      flag: keyof HideFlags;
      value: boolean;
    }
  | { type: 'FF_SET_FOLLOWING_ONLY'; profileId?: string; value: boolean }
  | { type: 'FF_SET_KILL_SWITCH'; value: boolean }
  | { type: 'FF_INCREMENT_HIDDEN'; count: number }
  | { type: 'FF_RESET_DEFAULTS' }
  | { type: 'FF_ADD_PROFILE'; name: string; extendsProfileId?: string; preset?: ModePreset }
  | { type: 'FF_DELETE_PROFILE'; profileId: string }
  | { type: 'FF_RENAME_PROFILE'; profileId: string; name: string }
  | { type: 'FF_SET_PROFILE_INHERITANCE'; profileId: string; extendsProfileId?: string }
  | { type: 'FF_ADD_KEYWORD'; profileId?: string; rule: KeywordRule }
  | { type: 'FF_REMOVE_KEYWORD'; profileId?: string; index: number }
  | { type: 'FF_ADD_BLOCKED_USER'; profileId?: string; username: string; id?: string }
  | { type: 'FF_REMOVE_BLOCKED_USER'; profileId?: string; index: number }
  | { type: 'FF_SET_WHITELIST_ENABLED'; profileId?: string; value: boolean }
  | { type: 'FF_ADD_WHITELIST_USER'; profileId?: string; username: string; id?: string }
  | { type: 'FF_REMOVE_WHITELIST_USER'; profileId?: string; index: number }
  | { type: 'FF_IMPORT_STATE'; store: unknown };

export interface StateSnapshot {
  store: StoreV1;
  effectiveProfile: Profile;
}

export type BackgroundResponse =
  | { ok: true; state: StateSnapshot }
  | { ok: false; error: string };
