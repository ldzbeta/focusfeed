import type { StateSnapshot } from '../shared/messages';
import {
  ATTR,
  isDirectMessagesPath,
  isExplorePath,
  isReelsPath,
  SELECTORS,
} from './selectors';

let currentState: StateSnapshot | null = null;
let observer: MutationObserver | null = null;
let scheduled = false;
let lastReportedHidden = 0;

function setBoolAttr(el: HTMLElement, name: string, value: boolean): void {
  if (value) {
    el.setAttribute(name, 'true');
  } else {
    el.removeAttribute(name);
  }
}

export function applyRootAttributes(state: StateSnapshot): void {
  const root = document.documentElement;
  if (!root) return;

  const { store, effectiveProfile } = state;
  setBoolAttr(root, ATTR.disabled, store.killSwitch);
  root.setAttribute(ATTR.mode, effectiveProfile.modePreset);
  setBoolAttr(root, ATTR.hideReels, effectiveProfile.hide.reels);
  setBoolAttr(root, ATTR.hideDmReels, effectiveProfile.hide.dmReels);
  setBoolAttr(root, ATTR.hideExplore, effectiveProfile.hide.explore);
  setBoolAttr(root, ATTR.hideSuggested, effectiveProfile.hide.suggested);
  setBoolAttr(root, ATTR.hideSponsored, effectiveProfile.hide.sponsored);
  setBoolAttr(root, ATTR.hideStories, effectiveProfile.hide.stories);
}

function clearAppliedTags(): void {
  document.querySelectorAll(`[${ATTR.hidden}]`).forEach((el) => {
    el.removeAttribute(ATTR.hidden);
    el.removeAttribute(ATTR.reason);
  });
  document.querySelectorAll(`[${ATTR.dmReelMasked}]`).forEach((el) => {
    el.removeAttribute(ATTR.dmReelMasked);
  });
}

function hideElement(el: Element, reason: string): boolean {
  if (el.getAttribute(ATTR.hidden) === 'true') return false;
  el.setAttribute(ATTR.hidden, 'true');
  el.setAttribute(ATTR.reason, reason);
  return true;
}

function maybeRedirectBlockedRoute(state: StateSnapshot): void {
  if (state.store.killSwitch) return;
  const { hide, modePreset } = state.effectiveProfile;
  const path = window.location.pathname;

  if (modePreset === 'messages_only' && (path === '/' || isReelsPath(path) || isExplorePath(path))) {
    if (!isDirectMessagesPath(path)) {
      window.location.replace('/direct/inbox/');
    }
    return;
  }

  if (hide.reels && (path === '/reels' || path.startsWith('/reels/'))) {
    window.location.replace('/');
    return;
  }

  if (hide.explore && isExplorePath(path)) {
    window.location.replace('/');
  }
}

function scanDom(): void {
  scheduled = false;
  if (!currentState || currentState.store.killSwitch) return;

  const { hide, modePreset } = currentState.effectiveProfile;
  const path = window.location.pathname;
  let newlyHidden = 0;

  // Messages-only mode: hide feed articles if user lands on home momentarily.
  if (modePreset === 'messages_only' && !isDirectMessagesPath(path)) {
    document.querySelectorAll(SELECTORS.article).forEach((article) => {
      if (hideElement(article, 'messages_only')) newlyHidden += 1;
    });
  }

  // Mask shared Reel previews inside DMs without breaking message text or inputs.
  if (hide.dmReels && isDirectMessagesPath(path)) {
    document.querySelectorAll(SELECTORS.reelLink).forEach((link) => {
      if (link.getAttribute(ATTR.dmReelMasked) !== 'true') {
        link.setAttribute(ATTR.dmReelMasked, 'true');
        newlyHidden += 1;
      }
    });
  }

  // Hide inline Reel cards in feed while avoiding single-post /p/ or /direct/ views.
  if (hide.reels && !isDirectMessagesPath(path) && !path.startsWith('/p/')) {
    document.querySelectorAll(SELECTORS.article).forEach((article) => {
      const hasReelLink = article.querySelector('a[href^="/reel/"]');
      if (hasReelLink && hideElement(article, 'reel_in_feed')) {
        newlyHidden += 1;
      }
    });
  }

  // Hide stories tray when requested (structural only — avoids English label checks).
  if (hide.stories && path === '/') {
    document.querySelectorAll(SELECTORS.storiesTray).forEach((tray) => {
      if (tray.closest('article')) return;
      if (hideElement(tray, 'stories_tray')) newlyHidden += 1;
    });
  }

  // Throttle local hidden counter increments to avoid chatty runtime messages.
  lastReportedHidden += newlyHidden;
  if (lastReportedHidden > 0) {
    const batch = lastReportedHidden;
    lastReportedHidden = 0;
    void browser.runtime
      .sendMessage({ type: 'FF_INCREMENT_HIDDEN', count: batch })
      .catch(() => undefined);
  }
}

function scheduleScan(): void {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(scanDom);
}

function applyState(state: StateSnapshot): void {
  currentState = state;
  applyRootAttributes(state);

  if (state.store.killSwitch) {
    clearAppliedTags();
    return;
  }

  maybeRedirectBlockedRoute(state);
  scheduleScan();
}

async function fetchAndApplyState(): Promise<void> {
  try {
    const response = (await browser.runtime.sendMessage({
      type: 'FF_GET_STATE',
    })) as { ok: true; state: StateSnapshot } | { ok: false; error: string } | undefined;
    if (response && response.ok) {
      applyState(response.state);
    }
  } catch {
    // Fail open: never break Instagram if background SW is restarting.
  }
}

function startObserver(): void {
  if (observer || !document.documentElement) return;
  observer = new MutationObserver(() => {
    scheduleScan();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
}

export function initDomFallback(): void {
  // Listen for live rule updates pushed by the single-writer background SW.
  browser.runtime.onMessage.addListener((raw: unknown) => {
    if (
      typeof raw === 'object' &&
      raw !== null &&
      'type' in raw &&
      (raw as { type: unknown }).type === 'FF_STATE_UPDATED' &&
      'state' in raw
    ) {
      applyState((raw as { state: StateSnapshot }).state);
    }
  });

  // Re-sync rules after Back/Forward cache (bfcache) restoration.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      void fetchAndApplyState();
    }
  });

  void fetchAndApplyState();
  startObserver();
}
