import type { HideFlags, ModePreset, Profile, StoreV1 } from './schema';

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
  | { type: 'FF_SET_KILL_SWITCH'; value: boolean }
  | { type: 'FF_INCREMENT_HIDDEN'; count: number }
  | { type: 'FF_RESET_DEFAULTS' };

export interface StateSnapshot {
  store: StoreV1;
  effectiveProfile: Profile;
}

export type BackgroundResponse =
  | { ok: true; state: StateSnapshot }
  | { ok: false; error: string };
