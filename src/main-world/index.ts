/**
 * MAIN-world entry: wires the fetch/XHR interceptor and bootstrap scanner to
 * the isolated-world CustomEvent bridge.
 *
 * This directory must NEVER import `chrome.*` / `browser.*`.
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
import { installBootstrapScanner } from './bootstrap';
import {
  installInterceptor,
  type ReportEmitter,
  type ResponseObservation,
} from './interceptor';

export interface MainWorldHandle {
  /** Latest rules snapshot received from the isolated world (null until synced). */
  getRules(): MainRulesSnapshot | null;
  stop(): void;
}

function toBridgeReport(observation: ResponseObservation): MainToIsolatedMessage {
  return {
    kind: 'ff:response',
    source: observation.source,
    endpoint: observation.endpoint,
    status: observation.status,
    items: observation.items,
    idPairs: observation.idPairs,
    stats: observation.stats,
    latencyMs: observation.latencyMs,
    rewritten: observation.rewritten,
  };
}

export function initMainWorld(win: Window = window): MainWorldHandle {
  const channel = resolveChannelName(getSafeSessionStorage(win));
  const events = channelEvents(channel);
  let rules: MainRulesSnapshot | null = null;

  win.addEventListener(events.toMain, (event: Event) => {
    const message = parseBridgeMessage<IsolatedToMainMessage>(
      (event as CustomEvent<unknown>).detail,
    );
    if (message && message.kind === 'ff:state' && message.snapshot) {
      rules = message.snapshot;
    }
  });

  const emit: ReportEmitter = (observation) => {
    dispatchBridgeEvent(win, events.toIsolated, toBridgeReport(observation));
  };

  const announceReady = (): void => {
    dispatchBridgeEvent(win, events.toIsolated, {
      kind: 'ff:main-ready',
      href: win.location.href,
    });
  };

  // ISOLATED may load after MAIN (document_start order is not guaranteed),
  // so announce readiness once and again after bfcache restore.
  announceReady();
  win.addEventListener('pageshow', (event: Event) => {
    if ((event as PageTransitionEvent).persisted) announceReady();
  });

  const stopInterceptor = installInterceptor(win, emit, { getRules: () => rules });
  const stopBootstrap = installBootstrapScanner(win.document, emit);

  return {
    getRules: () => rules,
    stop: () => {
      stopInterceptor();
      stopBootstrap();
    },
  };
}
