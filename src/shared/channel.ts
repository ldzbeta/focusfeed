/**
 * Wire protocol + per-page channel name for the MAIN <-> ISOLATED bridge.
 *
 * Hard rules (docs/PLAN.md, docs/PITFALLS_AND_GAPS.md):
 * - Never use broadcast `window.postMessage('*')`; use CustomEvent on a
 *   randomized per-page event name.
 * - Always pass JSON strings as `detail` so Firefox ISOLATED -> MAIN never
 *   hits `cloneInto` security violations.
 * - This module must not reference `chrome.*` / `browser.*` (it is imported
 *   by the MAIN-world script).
 */
import type { HideFlags, KeywordRule, ModePreset, Profile } from './schema';
import type { EngineStats } from '../engine/engine';
import type { IdPair, ProbeItem } from '../engine/probe';

export const CHANNEL_STORAGE_KEY = '__focusfeed_bridge_channel_v1';
const CHANNEL_PREFIX = 'ff:bridge:';
const FALLBACK_CHANNEL = 'ff:bridge:fallback';
const TO_ISOLATED_SUFFIX = ':to-isolated';
const TO_MAIN_SUFFIX = ':to-main';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Generates a random event-name channel (128 bits of hex from 4 floats). */
export function makeChannelName(random: () => number = Math.random): string {
  let token = '';
  for (let i = 0; i < 4; i += 1) {
    const chunk = Math.floor(random() * 0x100000000)
      .toString(16)
      .padStart(8, '0');
    token += chunk;
  }
  return `${CHANNEL_PREFIX}${token}`;
}

/**
 * Both worlds call this at startup. Whichever loads first creates the random
 * channel in the page's sessionStorage; the other reads the same value, so
 * MAIN/ISOLATED load order does not matter.
 */
export function resolveChannelName(
  storage: StorageLike | null | undefined,
  random: () => number = Math.random,
): string {
  if (!storage) return FALLBACK_CHANNEL;
  try {
    const existing = storage.getItem(CHANNEL_STORAGE_KEY);
    if (existing !== null && existing.startsWith(CHANNEL_PREFIX)) return existing;
    const created = makeChannelName(random);
    storage.setItem(CHANNEL_STORAGE_KEY, created);
    return created;
  } catch {
    // Storage can throw (privacy modes, sandboxed frames) — stay fail-open.
    return FALLBACK_CHANNEL;
  }
}

export function getSafeSessionStorage(win: { sessionStorage?: StorageLike }): StorageLike | null {
  try {
    return win.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export interface ChannelEvents {
  /** MAIN -> ISOLATED (reports, stats, discovered ids, ready signal). */
  toIsolated: string;
  /** ISOLATED -> MAIN (compiled rules snapshot). */
  toMain: string;
}

export function channelEvents(channel: string): ChannelEvents {
  return {
    toIsolated: `${channel}${TO_ISOLATED_SUFFIX}`,
    toMain: `${channel}${TO_MAIN_SUFFIX}`,
  };
}

export type ProbeSource = 'fetch' | 'xhr' | 'bootstrap';

/** One probe or engine decision item sent back to the ISOLATED world for logging. */
export interface ReportItem {
  itemId?: string;
  pk?: string;
  code?: string;
  kind: ProbeItem['kind'];
  author?: string;
  authorId?: string;
  hasCaption?: boolean;
  action?: 'hide' | 'keep';
  reason?: string;
  keyword?: string;
}

export type MainToIsolatedMessage =
  | { kind: 'ff:main-ready'; href: string }
  | {
      kind: 'ff:response';
      source: ProbeSource;
      endpoint: string;
      status: number | null;
      items: ReportItem[];
      idPairs: IdPair[];
      stats: EngineStats;
      latencyMs: number;
      rewritten: boolean;
    };

/** Read-only rules snapshot pushed from ISOLATED to MAIN. */
export interface MainRulesSnapshot {
  killSwitch: boolean;
  modePreset: ModePreset;
  hide: HideFlags;
  followingOnly: boolean;
  blockedUsers: Profile['blockedUsers'];
  whitelist: Profile['whitelist'];
  keywords: KeywordRule[];
  /** Passively learned lowercased username -> numeric pk map. */
  idMap: Record<string, string>;
  updatedAt: number;
}

export type IsolatedToMainMessage = { kind: 'ff:state'; snapshot: MainRulesSnapshot };

export type BridgeMessage = MainToIsolatedMessage | IsolatedToMainMessage;

export function serializeBridgeMessage(message: BridgeMessage): string {
  return JSON.stringify(message);
}

export function parseBridgeMessage<T>(detail: unknown): T | null {
  if (typeof detail !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(detail);
    if (typeof parsed !== 'object' || parsed === null) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

/** Dispatches a DOM CustomEvent carrying the JSON string payload. Fail-open. */
export function dispatchBridgeEvent(
  target: EventTarget,
  eventName: string,
  message: BridgeMessage,
): void {
  try {
    target.dispatchEvent(new CustomEvent(eventName, { detail: serializeBridgeMessage(message) }));
  } catch {
    // Never break the host page because of bridge traffic.
  }
}
