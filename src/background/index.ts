import {
  createDefaultStore,
  resolveEffectiveProfile,
  todayKey,
  type StoreV1,
} from '../shared/schema';
import { migrateStore } from '../shared/migrations';
import {
  addBlockedUser,
  addKeyword,
  addProfile,
  addWhitelistUser,
  deleteProfile,
  removeBlockedUser,
  removeKeyword,
  removeWhitelistUser,
  renameProfile,
  setFollowingOnly,
  setHideFlag,
  setProfileInheritance,
  setProfilePreset,
  setWhitelistEnabled,
} from '../shared/store-ops';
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
      const state = await mutateStore((store) =>
        setProfilePreset(store, msg.profileId, msg.preset),
      );
      return { ok: true, state };
    }
    case 'FF_TOGGLE_FLAG': {
      const state = await mutateStore((store) =>
        setHideFlag(store, msg.profileId, msg.flag, msg.value),
      );
      return { ok: true, state };
    }
    case 'FF_SET_FOLLOWING_ONLY': {
      const state = await mutateStore((store) =>
        setFollowingOnly(store, msg.profileId, msg.value),
      );
      return { ok: true, state };
    }
    case 'FF_ADD_PROFILE': {
      const state = await mutateStore((store) => {
        const before = new Set(store.profiles.map((p) => p.id));
        const next = addProfile(store, {
          name: msg.name,
          ...(msg.extendsProfileId ? { extendsProfileId: msg.extendsProfileId } : {}),
          ...(msg.preset ? { preset: msg.preset } : {}),
        });
        const created = next.profiles.find((p) => !before.has(p.id));
        return created ? { ...next, activeProfileId: created.id } : next;
      });
      return { ok: true, state };
    }
    case 'FF_DELETE_PROFILE': {
      const state = await mutateStore((store) => deleteProfile(store, msg.profileId));
      return { ok: true, state };
    }
    case 'FF_RENAME_PROFILE': {
      const state = await mutateStore((store) =>
        renameProfile(store, msg.profileId, msg.name),
      );
      return { ok: true, state };
    }
    case 'FF_SET_PROFILE_INHERITANCE': {
      const state = await mutateStore((store) =>
        setProfileInheritance(store, msg.profileId, msg.extendsProfileId),
      );
      return { ok: true, state };
    }
    case 'FF_ADD_KEYWORD': {
      const state = await mutateStore((store) =>
        addKeyword(store, msg.profileId, msg.rule),
      );
      return { ok: true, state };
    }
    case 'FF_REMOVE_KEYWORD': {
      const state = await mutateStore((store) =>
        removeKeyword(store, msg.profileId, msg.index),
      );
      return { ok: true, state };
    }
    case 'FF_ADD_BLOCKED_USER': {
      const state = await mutateStore((store) =>
        addBlockedUser(store, msg.profileId, msg.username, msg.id),
      );
      return { ok: true, state };
    }
    case 'FF_REMOVE_BLOCKED_USER': {
      const state = await mutateStore((store) =>
        removeBlockedUser(store, msg.profileId, msg.index),
      );
      return { ok: true, state };
    }
    case 'FF_SET_WHITELIST_ENABLED': {
      const state = await mutateStore((store) =>
        setWhitelistEnabled(store, msg.profileId, msg.value),
      );
      return { ok: true, state };
    }
    case 'FF_ADD_WHITELIST_USER': {
      const state = await mutateStore((store) =>
        addWhitelistUser(store, msg.profileId, msg.username, msg.id),
      );
      return { ok: true, state };
    }
    case 'FF_REMOVE_WHITELIST_USER': {
      const state = await mutateStore((store) =>
        removeWhitelistUser(store, msg.profileId, msg.index),
      );
      return { ok: true, state };
    }
    case 'FF_IMPORT_STATE': {
      const state = await mutateStore(() => migrateStore(msg.store));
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
