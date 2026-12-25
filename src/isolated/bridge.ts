/**
 * ISOLATED-world bridge (Phase 2).
 *
 * - Listens at document_start for MAIN-world CustomEvent reports (registered
 *   before the MAIN script is injected via manifest ordering/ready handshake).
 * - Logs parsed item summaries locally (console.debug only; zero network,
 *   zero storage).
 * - Pushes the active rules snapshot to MAIN on load, on background state
 *   updates, and after bfcache restore.
 */
import {
  channelEvents,
  dispatchBridgeEvent,
  getSafeSessionStorage,
  parseBridgeMessage,
  resolveChannelName,
  type IsolatedToMainMessage,
  type MainRulesSnapshot,
  type MainToIsolatedMessage,
} from '../shared/channel';
import type { StateSnapshot } from '../shared/messages';

export function createRulesSnapshot(state: StateSnapshot): MainRulesSnapshot {
  const profile = state.effectiveProfile;
  return {
    killSwitch: state.store.killSwitch,
    modePreset: profile.modePreset,
    hide: { ...profile.hide },
    followingOnly: profile.followingOnly,
    blockedUsers: profile.blockedUsers.map((user) => ({ ...user })),
    whitelist: {
      enabled: profile.whitelist.enabled,
      users: profile.whitelist.users.map((user) => ({ ...user })),
    },
    keywords: (Array.isArray(profile.keywords) ? profile.keywords : []).map((rule) => ({
      ...rule,
      scope: [...rule.scope],
    })),
    idMap: { ...state.store.idMap },
    updatedAt: Date.now(),
  };
}

function logReport(message: Extract<MainToIsolatedMessage, { kind: 'ff:response' }>): void {
  const unknownNote = message.stats.unknownShapes > 0 ? ' (unknown shape)' : '';
  const hiddenNote = message.rewritten ? ` · hid ${message.stats.itemsHidden}` : '';
  console.debug(
    `[FocusFeed] ${message.source} ${message.endpoint} → ${message.items.length} item(s)${hiddenNote}${unknownNote} in ${message.latencyMs.toFixed(1)} ms`,
    {
      items: message.items,
      idPairs: message.idPairs,
      stats: message.stats,
    },
  );
}

function isStateUpdatedMessage(
  raw: unknown,
): raw is { type: 'FF_STATE_UPDATED'; state: StateSnapshot } {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    'type' in raw &&
    (raw as { type: unknown }).type === 'FF_STATE_UPDATED' &&
    'state' in raw
  );
}

async function syncStateFromBackground(
  push: (state: StateSnapshot) => void,
): Promise<void> {
  try {
    const response = (await browser.runtime.sendMessage({
      type: 'FF_GET_STATE',
    })) as { ok: true; state: StateSnapshot } | { ok: false; error: string } | undefined;
    if (response && response.ok) push(response.state);
  } catch {
    // Fail open: background SW may be restarting.
  }
}

export function initBridge(): void {
  const channel = resolveChannelName(getSafeSessionStorage(window));
  const events = channelEvents(channel);

  const pushState = (state: StateSnapshot): void => {
    const message: IsolatedToMainMessage = {
      kind: 'ff:state',
      snapshot: createRulesSnapshot(state),
    };
    dispatchBridgeEvent(window, events.toMain, message);
  };

  window.addEventListener(events.toIsolated, (event: Event) => {
    const message = parseBridgeMessage<MainToIsolatedMessage>(
      (event as CustomEvent<unknown>).detail,
    );
    if (!message || typeof message !== 'object') return;

    if (message.kind === 'ff:main-ready') {
      // MAIN announced itself: reply with the current rules snapshot.
      void syncStateFromBackground(pushState);
      return;
    }
    if (message.kind === 'ff:response') {
      logReport(message);
    }
  });

  browser.runtime.onMessage.addListener((raw: unknown) => {
    if (isStateUpdatedMessage(raw)) {
      pushState(raw.state);
    }
  });

  // Re-sync rules after Back/Forward cache (bfcache) restoration.
  window.addEventListener('pageshow', (event: Event) => {
    if ((event as PageTransitionEvent).persisted) {
      void syncStateFromBackground(pushState);
    }
  });

  void syncStateFromBackground(pushState);
}
