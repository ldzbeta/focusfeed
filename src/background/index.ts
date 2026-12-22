import {
  createDefaultStore,
  MODE_PRESET_FLAGS,
  resolveEffectiveProfile,
  todayKey,
  type HideFlags,
  type ModePreset,
  type StoreV1,
} from '../shared/schema';
import { migrateStore } from '../shared/migrations';
import type {
  BackgroundMessage,
  BackgroundResponse,
  StateSnapshot,
} from '../shared/messages';

const STORAGE_KEY = 'focusfeedStore';
const INSTAGRAM_ORIGIN_PATTERN = 'https://www.instagram.com/*';

/**
 * Single-writer promise queue inside the MV3 background service worker.
 * Prevents concurrent read-modify-write races across multiple open tabs.
 * Note: SW memory is never authoritative — every operation reads/writes chrome.storage.local.
 */
let writeQueue: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task);
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function readStore(): Promise<StoreV1> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  return migrateStore(result[STORAGE_KEY]);
}

async function writeStore(store: StoreV1): Promise<StoreV1> {
  await browser.storage.local.set({ [STORAGE_KEY]: store });
  return store;
}

function buildSnapshot(store: StoreV1): StateSnapshot {
  return {
    store,
    effectiveProfile: resolveEffectiveProfile(store),
  };
}

async function broadcastToInstagramTabs(snapshot: StateSnapshot): Promise<void> {
  try {
    const tabs = await browser.tabs.query({ url: INSTAGRAM_ORIGIN_PATTERN });
    const tabIds = tabs
      .map((tab) => tab.id)
      .filter((id): id is number => typeof id === 'number');
    await Promise.allSettled(
      tabIds.map((tabId) =>
        browser.tabs.sendMessage(tabId, {
          type: 'FF_STATE_UPDATED',
          state: snapshot,
        }),
      ),
    );
  } catch {
    // Non-fatal: content scripts will re-sync on next navigation/pageshow.
  }
}

async function mutateStore(
  mutator: (draft: StoreV1) => StoreV1,
  broadcast = true,
): Promise<StateSnapshot> {
  return enqueue(async () => {
    const current = await readStore();
    const updated = mutator(current);
    const saved = await writeStore(updated);
    const snapshot = buildSnapshot(saved);
    if (broadcast) {
      await broadcastToInstagramTabs(snapshot);
    }
    return snapshot;
  });
}

function updateProfileById(
  store: StoreV1,
  profileId: string | undefined,
  updater: (profile: StoreV1['profiles'][number]) => StoreV1['profiles'][number],
): StoreV1 {
  const targetId = profileId ?? store.activeProfileId;
  return {
    ...store,
    profiles: store.profiles.map((p) => (p.id === targetId ? updater(p) : p)),
  };
}

async function handleMessage(msg: BackgroundMessage): Promise<BackgroundResponse> {
  switch (msg.type) {
    case 'FF_GET_STATE': {
      const store = await readStore();
      return { ok: true, state: buildSnapshot(store) };
    }
    case 'FF_SET_ACTIVE_PROFILE': {
      const state = await mutateStore((store) => {
        if (!store.profiles.some((p) => p.id === msg.profileId)) return store;
        return { ...store, activeProfileId: msg.profileId };
      });
      return { ok: true, state };
    }
    case 'FF_SET_MODE_PRESET': {
      const preset: ModePreset = msg.preset;
      const presetConfig = MODE_PRESET_FLAGS[preset];
      const state = await mutateStore((store) =>
        updateProfileById(store, msg.profileId, (p) => ({
          ...p,
          modePreset: preset,
          followingOnly: presetConfig.followingOnly,
          hide: { ...presetConfig.hide },
        })),
      );
      return { ok: true, state };
    }
    case 'FF_TOGGLE_FLAG': {
      const flag: keyof HideFlags = msg.flag;
      const state = await mutateStore((store) =>
        updateProfileById(store, msg.profileId, (p) => ({
          ...p,
          modePreset: 'smart_filter',
          hide: { ...p.hide, [flag]: msg.value },
        })),
      );
      return { ok: true, state };
    }
    case 'FF_SET_KILL_SWITCH': {
      const state = await mutateStore((store) => ({
        ...store,
        killSwitch: msg.value,
      }));
      return { ok: true, state };
    }
    case 'FF_INCREMENT_HIDDEN': {
      const delta = Number.isFinite(msg.count) && msg.count > 0 ? Math.floor(msg.count) : 0;
      if (delta === 0) {
        const store = await readStore();
        return { ok: true, state: buildSnapshot(store) };
      }
      const state = await mutateStore((store) => {
        const today = todayKey();
        const baseCount = store.stats.date === today ? store.stats.hiddenToday : 0;
        return {
          ...store,
          stats: {
            date: today,
            hiddenToday: baseCount + delta,
          },
        };
      }, false);
      return { ok: true, state };
    }
    case 'FF_RESET_DEFAULTS': {
      const state = await mutateStore(() => createDefaultStore());
      return { ok: true, state };
    }
    default:
      return { ok: false, error: 'Unknown message type' };
  }
}

export function initBackground(): void {
  browser.runtime.onInstalled.addListener(() => {
    void enqueue(async () => {
      const store = await readStore();
      await writeStore(store);
    });
  });

  browser.runtime.onMessage.addListener((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null || !('type' in raw)) {
      return undefined;
    }
    return handleMessage(raw as BackgroundMessage).catch((err: unknown) => ({
      ok: false as const,
      error: err instanceof Error ? err.message : 'Unexpected background error',
    }));
  });
}
