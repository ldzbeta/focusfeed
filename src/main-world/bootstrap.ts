/**
 * Embedded initial-data scanner (Phase 2 skeleton).
 *
 * Instagram ships preloaded feed data inside `<script type="application/json">`
 * tags on full reload. We pre-filter by lightweight substring markers before
 * parsing, and watch for late streaming scripts with a MutationObserver.
 *
 * Fail open: any parse/scan error is ignored.
 */
import { probeJson } from '../engine/probe';
import type { ReportEmitter, ResponseObservation } from './interceptor';

export const BOOTSTRAP_MARKERS = [
  'image_versions2',
  'video_versions',
  'display_url',
  'carousel_media',
] as const;

export const BOOTSTRAP_SELECTOR = 'script[type="application/json"]';
const BOOTSTRAP_ENDPOINT = 'inline-bootstrap-json';
const MAX_SCRIPT_CHARS = 5_000_000;

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function hasBootstrapMarkers(text: string): boolean {
  return BOOTSTRAP_MARKERS.some((marker) => text.includes(marker));
}

/** Pure helper: text of a bootstrap script -> observation, or null when skipped. */
export function inspectBootstrapText(text: string): ResponseObservation | null {
  if (text.length === 0 || text.length > MAX_SCRIPT_CHARS) return null;
  if (!hasBootstrapMarkers(text)) return null;

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }

  const started = nowMs();
  const result = probeJson(json);
  const latencyMs = nowMs() - started;
  return {
    source: 'bootstrap',
    endpoint: BOOTSTRAP_ENDPOINT,
    status: null,
    items: result.items,
    idPairs: result.idPairs,
    stats: {
      itemsSeen: result.stats.itemsSeen,
      itemsHidden: 0,
      itemsKept: result.stats.itemsSeen,
      unknownShapes: result.stats.unknownShapes,
      nodesVisited: result.stats.nodesVisited,
      pagesEmptied: 0,
    },
    latencyMs,
    rewritten: false,
  };
}

/**
 * Scans existing and late-added bootstrap JSON scripts. Returns a cleanup fn.
 */
export function installBootstrapScanner(doc: Document, emit: ReportEmitter): () => void {
  const scanned = new WeakSet<Node>();

  const scanOne = (script: Node): void => {
    if (scanned.has(script)) return;
    scanned.add(script);
    try {
      const observation = inspectBootstrapText(script.textContent ?? '');
      if (observation) emit(observation);
    } catch {
      // Fail open.
    }
  };

  const scanFrom = (root: ParentNode | Node): void => {
    try {
      if (root.nodeType === 1) {
        const element = root as Element;
        if (typeof element.matches === 'function' && element.matches(BOOTSTRAP_SELECTOR)) {
          scanOne(element);
        }
      }
      const queryRoot = root as ParentNode;
      if (typeof queryRoot.querySelectorAll === 'function') {
        queryRoot.querySelectorAll(BOOTSTRAP_SELECTOR).forEach((node) => scanOne(node));
      }
    } catch {
      // Fail open.
    }
  };

  scanFrom(doc);

  const target = doc.documentElement;
  if (!target || typeof MutationObserver === 'undefined') return () => undefined;

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === 1) scanFrom(node);
      });
    }
  });
  observer.observe(target, { childList: true, subtree: true });

  return () => observer.disconnect();
}
