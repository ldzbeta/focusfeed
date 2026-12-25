import {
  MODE_PRESET_FLAGS,
  type KeywordMode,
  type KeywordScope,
  type ModePreset,
  type Profile,
  type StoreV1,
} from '../../shared/schema';
import type {
  BackgroundMessage,
  BackgroundResponse,
  StateSnapshot,
} from '../../shared/messages';
import { ICON_PATHS, iconSvg, type IconName } from '../../ui/icons';
import { HIDE_FLAG_META, PRESET_ORDER } from '../../ui/hide-meta';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing options element #${id}`);
  return el as T;
};

const statusDot = $('status-dot');
const statusText = $('status-text');
const pauseBtn = $<HTMLButtonElement>('pause-btn');
const pauseLabel = $('pause-label');
const toast = $('toast');

const statProfile = $('stat-profile');
const statProfileSub = $('stat-profile-sub');
const statHidden = $('stat-hidden');
const statRules = $('stat-rules');
const statRulesSub = $('stat-rules-sub');
const statIdMap = $('stat-idmap');
const overviewProfileName = $('overview-profile-name');
const overviewInherits = $('overview-inherits');
const overviewPresetDesc = $('overview-preset-desc');
const overviewFlags = $('overview-flags');

const profileCount = $('profile-count');
const profileCards = $('profile-cards');
const editorProfileName = $('editor-profile-name');
const renameForm = $<HTMLFormElement>('rename-form');
const editProfileName = $<HTMLInputElement>('edit-profile-name');
const editProfileParent = $<HTMLSelectElement>('edit-profile-parent');
const editPreset = $<HTMLSelectElement>('edit-preset');
const editFollowing = $<HTMLInputElement>('edit-following');
const editHideFlags = $('edit-hide-flags');
const addProfileForm = $<HTMLFormElement>('add-profile-form');
const newProfileName = $<HTMLInputElement>('new-profile-name');
const newProfilePreset = $<HTMLSelectElement>('new-profile-preset');
const newProfileParent = $<HTMLSelectElement>('new-profile-parent');

const activeProfileLabel = $('active-profile-label');
const keywordForm = $<HTMLFormElement>('keyword-form');
const keywordText = $<HTMLInputElement>('keyword-text');
const keywordMode = $<HTMLSelectElement>('keyword-mode');
const keywordScopes = $('keyword-scopes');
const keywordCount = $('keyword-count');
const keywordList = $('keyword-list');
const inheritedKeywords = $('inherited-keywords');

const blockedForm = $<HTMLFormElement>('blocked-form');
const blockedUsername = $<HTMLInputElement>('blocked-username');
const blockedCount = $('blocked-count');
const blockedList = $('blocked-list');
const inheritedBlocked = $('inherited-blocked');

const whitelistEnabled = $<HTMLInputElement>('whitelist-enabled');
const whitelistNote = $('whitelist-note');
const whitelistForm = $<HTMLFormElement>('whitelist-form');
const whitelistUsername = $<HTMLInputElement>('whitelist-username');
const whitelistList = $('whitelist-list');
const inheritedWhitelist = $('inherited-whitelist');

const exportBtn = $<HTMLButtonElement>('export-btn');
const importBtn = $<HTMLButtonElement>('import-btn');
const importFile = $<HTMLInputElement>('import-file');
const resetDataBtn = $<HTMLButtonElement>('reset-data-btn');
const debugSummary = $('debug-summary');
const debugPre = $('debug-pre');

let state: StateSnapshot | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let deleteArmedId: string | null = null;
let deleteTimer: ReturnType<typeof setTimeout> | undefined;
let resetArmed = false;
let resetTimer: ReturnType<typeof setTimeout> | undefined;

function showToast(message: string, kind: 'success' | 'error' = 'success'): void {
  toast.textContent = message;
  toast.className = `toast ${kind}`;
  toast.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 3600);
}

function hideToast(): void {
  toast.hidden = true;
}

async function send(msg: BackgroundMessage): Promise<StateSnapshot | null> {
  try {
    const res = (await browser.runtime.sendMessage(msg)) as BackgroundResponse | undefined;
    if (res && res.ok) {
      state = res.state;
      render();
      return res.state;
    }
    const error = res && !res.ok ? res.error : 'FocusFeed could not complete that action.';
    showToast(error, 'error');
    render();
    return null;
  } catch {
    showToast('FocusFeed background worker is unavailable. Try reloading this page.', 'error');
    return null;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconNode(name: IconName, className = 'icon'): HTMLSpanElement {
  const span = el('span', className);
  span.innerHTML = iconSvg(name);
  return span;
}

function activeProfileOf(store: StoreV1): Profile {
  return (
    store.profiles.find((p) => p.id === store.activeProfileId) ?? store.profiles[0]!
  );
}

/** Ancestor profiles from root down to the direct parent (cycle-safe). */
function ancestorsOf(store: StoreV1, profile: Profile): Profile[] {
  const byId = new Map(store.profiles.map((p) => [p.id, p]));
  const chain: Profile[] = [];
  const visited = new Set<string>([profile.id]);
  let cursor = profile.extendsProfileId ? byId.get(profile.extendsProfileId) : undefined;
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    chain.push(cursor);
    cursor = cursor.extendsProfileId ? byId.get(cursor.extendsProfileId) : undefined;
  }
  return chain.reverse();
}

function fillPresetSelect(select: HTMLSelectElement, selected?: ModePreset): void {
  if (select.options.length === 0) {
    for (const preset of PRESET_ORDER) {
      const option = el('option');
      option.value = preset;
      option.textContent = MODE_PRESET_FLAGS[preset].label;
      select.appendChild(option);
    }
  }
  if (selected) select.value = selected;
}

function fillParentSelect(
  select: HTMLSelectElement,
  store: StoreV1,
  excludeId: string | undefined,
  selected: string | undefined,
): void {
  select.replaceChildren();
  const none = el('option');
  none.value = '';
  none.textContent = 'No parent (independent)';
  select.appendChild(none);
  for (const profile of store.profiles) {
    if (profile.id === excludeId) continue;
    const option = el('option');
    option.value = profile.id;
    option.textContent = profile.name;
    select.appendChild(option);
  }
  select.value = selected ?? '';
}

function renderTopbar(store: StoreV1): void {
  const paused = store.killSwitch;
  statusDot.classList.toggle('paused', paused);
  statusText.textContent = paused ? 'Paused · all filtering off' : 'Active · 100% local';
  pauseLabel.textContent = paused ? 'Resume' : 'Pause';
  const icon = pauseBtn.querySelector<HTMLElement>('.btn-icon');
  if (icon) icon.innerHTML = iconSvg(paused ? 'play' : 'pause');
}

function renderOverview(store: StoreV1, effective: Profile, active: Profile): void {
  const preset = MODE_PRESET_FLAGS[active.modePreset];
  statProfile.textContent = active.name;
  statProfileSub.textContent = `Mode: ${preset.label}`;
  statHidden.textContent = String(store.stats.hiddenToday);

  const ruleCount =
    effective.keywords.length + effective.blockedUsers.length + effective.whitelist.users.length;
  statRules.textContent = String(ruleCount);
  statRulesSub.textContent = `${effective.keywords.length} keywords · ${effective.blockedUsers.length} blocked`;
  statIdMap.textContent = String(Object.keys(store.idMap).length);

  overviewProfileName.textContent = active.name;
  if (active.extendsProfileId) {
    const parent = store.profiles.find((p) => p.id === active.extendsProfileId);
    overviewInherits.textContent = parent ? `Inherits ${parent.name}` : '';
    overviewInherits.hidden = !parent;
  } else {
    overviewInherits.hidden = true;
  }
  overviewPresetDesc.textContent = `${preset.label} — ${preset.description}`;

  overviewFlags.replaceChildren();
  for (const meta of HIDE_FLAG_META) {
    const chip = el('span', `chip${effective.hide[meta.key] ? ' on' : ''}`);
    const icon = el('span');
    icon.innerHTML = iconSvg(meta.icon);
    chip.append(icon, document.createTextNode(meta.title));
    overviewFlags.appendChild(chip);
  }
  if (effective.followingOnly) {
    const chip = el('span', 'chip on');
    const icon = el('span');
    icon.innerHTML = iconSvg('filter');
    chip.append(icon, document.createTextNode('Following only'));
    overviewFlags.appendChild(chip);
  }
  if (effective.whitelist.enabled) {
    const chip = el('span', 'chip on');
    const icon = el('span');
    icon.innerHTML = iconSvg('shield');
    chip.append(icon, document.createTextNode(`Whitelist (${effective.whitelist.users.length})`));
    overviewFlags.appendChild(chip);
  }
}

function armDelete(profileId: string): void {
  deleteArmedId = profileId;
  if (deleteTimer) clearTimeout(deleteTimer);
  deleteTimer = setTimeout(() => {
    deleteArmedId = null;
    render();
  }, 3500);
}

function renderProfiles(store: StoreV1, active: Profile): void {
  profileCount.textContent = `${store.profiles.length} / 20`;
  profileCards.replaceChildren();
  for (const profile of store.profiles) {
    const isActive = profile.id === active.id;
    const card = el('div', `profile-card${isActive ? ' active' : ''}`);

    const head = el('div', 'profile-card-head');
    head.appendChild(el('strong', undefined, profile.name));
    if (isActive) {
      head.appendChild(el('span', 'badge', 'Active'));
    }
    card.appendChild(head);

    const meta = el('div', 'profile-meta');
    meta.appendChild(el('span', 'rule-tag', MODE_PRESET_FLAGS[profile.modePreset].label));
    if (profile.extendsProfileId) {
      const parent = store.profiles.find((p) => p.id === profile.extendsProfileId);
      if (parent) meta.appendChild(el('span', 'rule-tag inherited', `Inherits ${parent.name}`));
    }
    if (profile.followingOnly) meta.appendChild(el('span', 'rule-tag', 'Following only'));
    const ownRules =
      profile.keywords.length + profile.blockedUsers.length + profile.whitelist.users.length;
    meta.appendChild(el('span', 'rule-tag', `${ownRules} own rule${ownRules === 1 ? '' : 's'}`));
    card.appendChild(meta);

    const actions = el('div', 'profile-actions');
    if (!isActive) {
      const activate = el('button', 'btn secondary small', 'Activate');
      activate.type = 'button';
      activate.addEventListener('click', () => {
        void send({ type: 'FF_SET_ACTIVE_PROFILE', profileId: profile.id });
      });
      actions.appendChild(activate);
    }
    if (store.profiles.length > 1) {
      const del = el('button', 'btn danger small');
      del.type = 'button';
      if (deleteArmedId === profile.id) {
        del.classList.add('armed');
        del.textContent = 'Confirm delete';
      } else {
        del.appendChild(iconNode('trash'));
        del.appendChild(document.createTextNode('Delete'));
      }
      del.title = `Delete ${profile.name}`;
      del.addEventListener('click', () => {
        if (deleteArmedId !== profile.id) {
          armDelete(profile.id);
          render();
          return;
        }
        deleteArmedId = null;
        if (deleteTimer) clearTimeout(deleteTimer);
        void send({ type: 'FF_DELETE_PROFILE', profileId: profile.id }).then((next) => {
          if (next) showToast(`Deleted profile “${profile.name}”`);
        });
      });
      actions.appendChild(del);
    }
    card.appendChild(actions);
    profileCards.appendChild(card);
  }
}

function renderEditor(store: StoreV1, active: Profile): void {
  editorProfileName.textContent = `Editing “${active.name}”`;
  if (document.activeElement !== editProfileName) {
    editProfileName.value = active.name;
  }
  fillParentSelect(editProfileParent, store, active.id, active.extendsProfileId);
  fillPresetSelect(editPreset, active.modePreset);
  editFollowing.checked = active.followingOnly;

  editHideFlags.replaceChildren();
  for (const meta of HIDE_FLAG_META) {
    const label = el('label', 'flag-row');
    const main = el('span', 'flag-main');
    const icon = el('span', 'flag-icon');
    icon.innerHTML = iconSvg(meta.icon);
    const text = el('span', 'flag-text');
    text.append(el('strong', undefined, meta.title), el('small', undefined, meta.desc));
    main.append(icon, text);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'switch';
    checkbox.checked = active.hide[meta.key];
    checkbox.setAttribute('aria-label', meta.title);
    checkbox.addEventListener('change', () => {
      void send({
        type: 'FF_TOGGLE_FLAG',
        profileId: active.id,
        flag: meta.key,
        value: checkbox.checked,
      });
    });
    label.append(main, checkbox);
    editHideFlags.appendChild(label);
  }

  fillParentSelect(newProfileParent, store, undefined, newProfileParent.value || undefined);
  fillPresetSelect(
    newProfilePreset,
    (newProfilePreset.value as ModePreset) || 'focus_feed',
  );
}

function inheritedList(
  container: HTMLElement,
  title: string,
  items: { source: string; text: string }[],
): void {
  if (items.length === 0) {
    container.hidden = true;
    container.replaceChildren();
    return;
  }
  container.hidden = false;
  container.replaceChildren();
  container.appendChild(el('h4', undefined, title));
  const list = el('ul', 'rule-list');
  for (const item of items) {
    const li = el('li', 'rule-item');
    const main = el('span', 'rule-main');
    main.append(
      el('span', 'rule-text', item.text),
      el('span', 'rule-tag inherited', item.source),
    );
    li.appendChild(main);
    list.appendChild(li);
  }
  container.appendChild(list);
}

function renderFilters(store: StoreV1, active: Profile, effective: Profile): void {
  activeProfileLabel.textContent = `Editing ${active.name}`;
  const ancestors = ancestorsOf(store, active);

  // Keywords
  keywordCount.textContent = `${active.keywords.length} rule${active.keywords.length === 1 ? '' : 's'}`;
  keywordList.replaceChildren();
  if (active.keywords.length === 0) {
    keywordList.appendChild(el('li', 'rule-empty', 'No keyword rules yet. Add one above.'));
  }
  active.keywords.forEach((rule, index) => {
    const li = el('li', 'rule-item');
    const main = el('span', 'rule-main');
    main.appendChild(el('span', 'rule-text', rule.text));
    main.appendChild(el('span', 'rule-tag', rule.mode));
    main.appendChild(el('span', 'rule-tag', rule.scope.join(', ')));
    const remove = el('button', 'icon-btn');
    remove.type = 'button';
    remove.title = `Remove keyword “${rule.text}”`;
    remove.setAttribute('aria-label', remove.title);
    remove.innerHTML = iconSvg('x');
    remove.addEventListener('click', () => {
      void send({ type: 'FF_REMOVE_KEYWORD', profileId: active.id, index });
    });
    li.append(main, remove);
    keywordList.appendChild(li);
  });
  const inheritedKeywordItems = ancestors.flatMap((p) =>
    p.keywords.map((rule) => ({
      source: p.name,
      text: `${rule.text} · ${rule.mode} · ${rule.scope.join(', ')}`,
    })),
  );
  inheritedList(inheritedKeywords, 'Inherited keyword rules', inheritedKeywordItems);

  // Blocked accounts
  blockedCount.textContent = `${active.blockedUsers.length} account${active.blockedUsers.length === 1 ? '' : 's'}`;
  blockedList.replaceChildren();
  if (active.blockedUsers.length === 0) {
    blockedList.appendChild(el('li', 'rule-empty', 'No blocked accounts yet.'));
  }
  active.blockedUsers.forEach((user, index) => {
    const li = el('li', 'rule-item');
    const main = el('span', 'rule-main');
    main.appendChild(el('span', 'rule-text', `@${user.username}`));
    const knownId = user.id ?? store.idMap[user.username];
    if (knownId) main.appendChild(el('span', 'rule-tag', `ID ${knownId}`));
    const remove = el('button', 'icon-btn');
    remove.type = 'button';
    remove.title = `Unblock @${user.username}`;
    remove.setAttribute('aria-label', remove.title);
    remove.innerHTML = iconSvg('x');
    remove.addEventListener('click', () => {
      void send({ type: 'FF_REMOVE_BLOCKED_USER', profileId: active.id, index });
    });
    li.append(main, remove);
    blockedList.appendChild(li);
  });
  inheritedList(
    inheritedBlocked,
    'Inherited blocked accounts',
    ancestors.flatMap((p) => p.blockedUsers.map((u) => ({ source: p.name, text: `@${u.username}` }))),
  );

  // Whitelist
  const whitelistAncestors = ancestors.filter((p) => p.whitelist.enabled);
  const effectiveEnabled = effective.whitelist.enabled;
  whitelistEnabled.checked = effectiveEnabled;
  whitelistEnabled.disabled = !active.whitelist.enabled && effectiveEnabled;
  if (effectiveEnabled && !active.whitelist.enabled && whitelistAncestors.length > 0) {
    whitelistNote.textContent = `Enabled via ${whitelistAncestors[whitelistAncestors.length - 1]!.name}`;
  } else {
    whitelistNote.textContent = effectiveEnabled
      ? `Only ${effective.whitelist.users.length} approved account${effective.whitelist.users.length === 1 ? '' : 's'} will be shown`
      : 'Currently off — all non-blocked content can appear';
  }
  whitelistList.replaceChildren();
  if (active.whitelist.users.length === 0) {
    whitelistList.appendChild(el('li', 'rule-empty', 'No approved accounts yet.'));
  }
  active.whitelist.users.forEach((user, index) => {
    const li = el('li', 'rule-item');
    const main = el('span', 'rule-main');
    main.appendChild(el('span', 'rule-text', `@${user.username}`));
    const knownId = user.id ?? store.idMap[user.username];
    if (knownId) main.appendChild(el('span', 'rule-tag', `ID ${knownId}`));
    const remove = el('button', 'icon-btn');
    remove.type = 'button';
    remove.title = `Remove @${user.username} from whitelist`;
    remove.setAttribute('aria-label', remove.title);
    remove.innerHTML = iconSvg('x');
    remove.addEventListener('click', () => {
      void send({ type: 'FF_REMOVE_WHITELIST_USER', profileId: active.id, index });
    });
    li.append(main, remove);
    whitelistList.appendChild(li);
  });
  inheritedList(
    inheritedWhitelist,
    'Inherited whitelist accounts',
    ancestors.flatMap((p) =>
      p.whitelist.users.map((u) => ({ source: p.name, text: `@${u.username}` })),
    ),
  );
}

function renderData(store: StoreV1, effective: Profile): void {
  const items: [string, string][] = [
    ['Schema version', `v${store.schemaVersion}`],
    ['Active profile', activeProfileOf(store).name],
    ['Kill switch', store.killSwitch ? 'Paused' : 'Off (filtering active)'],
    ['Profiles', String(store.profiles.length)],
    ['Effective keywords', String(effective.keywords.length)],
    ['Effective blocked', String(effective.blockedUsers.length)],
    ['Effective whitelist', String(effective.whitelist.users.length)],
    ['Learned IDs', String(Object.keys(store.idMap).length)],
    ['Hidden today', String(store.stats.hiddenToday)],
    ['Storage', 'chrome.storage.local'],
  ];
  debugSummary.replaceChildren();
  for (const [label, value] of items) {
    const item = el('div', 'debug-item');
    item.append(el('span', undefined, label), el('strong', undefined, value));
    debugSummary.appendChild(item);
  }

  const active = activeProfileOf(store);
  debugPre.textContent = JSON.stringify(
    {
      schemaVersion: store.schemaVersion,
      activeProfileId: store.activeProfileId,
      killSwitch: store.killSwitch,
      stats: store.stats,
      profileCount: store.profiles.length,
      idMapEntries: Object.keys(store.idMap).length,
      activeProfile: active,
      effectiveProfile: effective,
    },
    null,
    2,
  );
}

function render(): void {
  if (!state) return;
  const { store, effectiveProfile } = state;
  const active = activeProfileOf(store);
  $('schema-version').textContent = String(store.schemaVersion);
  renderTopbar(store);
  renderOverview(store, effectiveProfile, active);
  renderProfiles(store, active);
  renderEditor(store, active);
  renderFilters(store, active, effectiveProfile);
  renderData(store, effectiveProfile);
}

// ---------------------------------------------------------------------------
// Static icon injection
// ---------------------------------------------------------------------------
document.querySelectorAll<HTMLElement>('[data-icon]').forEach((node) => {
  const name = node.dataset.icon as IconName | undefined;
  if (name && name in ICON_PATHS) {
    node.innerHTML = iconSvg(name);
  }
});

// ---------------------------------------------------------------------------
// Event wiring
// ---------------------------------------------------------------------------
pauseBtn.addEventListener('click', () => {
  if (!state) return;
  void send({ type: 'FF_SET_KILL_SWITCH', value: !state.store.killSwitch });
});

renameForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!state) return;
  const name = editProfileName.value.trim();
  if (!name) {
    showToast('Profile name is required.', 'error');
    return;
  }
  const active = activeProfileOf(state.store);
  void send({ type: 'FF_RENAME_PROFILE', profileId: active.id, name }).then((next) => {
    if (next) showToast('Profile renamed.');
  });
});

editProfileParent.addEventListener('change', () => {
  if (!state) return;
  const active = activeProfileOf(state.store);
  const parent = editProfileParent.value || undefined;
  void send({
    type: 'FF_SET_PROFILE_INHERITANCE',
    profileId: active.id,
    ...(parent ? { extendsProfileId: parent } : {}),
  }).then((next) => {
    if (next) showToast(parent ? 'Inheritance updated.' : 'Profile is now independent.');
  });
});

editPreset.addEventListener('change', () => {
  if (!state) return;
  const active = activeProfileOf(state.store);
  void send({
    type: 'FF_SET_MODE_PRESET',
    profileId: active.id,
    preset: editPreset.value as ModePreset,
  });
});

editFollowing.addEventListener('change', () => {
  if (!state) return;
  const active = activeProfileOf(state.store);
  void send({
    type: 'FF_SET_FOLLOWING_ONLY',
    profileId: active.id,
    value: editFollowing.checked,
  });
});

addProfileForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = newProfileName.value.trim();
  if (!name) {
    showToast('Profile name is required.', 'error');
    return;
  }
  const extendsProfileId = newProfileParent.value || undefined;
  const preset = newProfilePreset.value as ModePreset;
  void send({
    type: 'FF_ADD_PROFILE',
    name,
    preset,
    ...(extendsProfileId ? { extendsProfileId } : {}),
  }).then((next) => {
    if (next) {
      newProfileName.value = '';
      newProfileParent.value = '';
      showToast(`Created profile “${name}”.`);
    }
  });
});

keywordForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!state) return;
  const text = keywordText.value.trim();
  if (!text) {
    showToast('Keyword text is required.', 'error');
    return;
  }
  const scope = Array.from(
    keywordScopes.querySelectorAll<HTMLInputElement>('input[name="keyword-scope"]:checked'),
  ).map((input) => input.value as KeywordScope);
  if (scope.length === 0) {
    showToast('Choose at least one scope to match.', 'error');
    return;
  }
  const active = activeProfileOf(state.store);
  void send({
    type: 'FF_ADD_KEYWORD',
    profileId: active.id,
    rule: { text, mode: keywordMode.value as KeywordMode, scope },
  }).then((next) => {
    if (next) {
      keywordText.value = '';
      keywordText.focus();
      showToast('Keyword rule added.');
    }
  });
});

blockedForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!state) return;
  const username = blockedUsername.value.trim();
  if (!username) {
    showToast('Username is required.', 'error');
    return;
  }
  const active = activeProfileOf(state.store);
  void send({
    type: 'FF_ADD_BLOCKED_USER',
    profileId: active.id,
    username,
  }).then((next) => {
    if (next) {
      blockedUsername.value = '';
      blockedUsername.focus();
      showToast('Account blocked.');
    }
  });
});

whitelistEnabled.addEventListener('change', () => {
  if (!state) return;
  const active = activeProfileOf(state.store);
  void send({
    type: 'FF_SET_WHITELIST_ENABLED',
    profileId: active.id,
    value: whitelistEnabled.checked,
  });
});

whitelistForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!state) return;
  const username = whitelistUsername.value.trim();
  if (!username) {
    showToast('Username is required.', 'error');
    return;
  }
  const active = activeProfileOf(state.store);
  void send({
    type: 'FF_ADD_WHITELIST_USER',
    profileId: active.id,
    username,
  }).then((next) => {
    if (next) {
      whitelistUsername.value = '';
      whitelistUsername.focus();
      showToast('Account added to whitelist.');
    }
  });
});

exportBtn.addEventListener('click', () => {
  if (!state) return;
  const payload = JSON.stringify(state.store, null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `focusfeed-settings-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast('Settings exported as JSON.');
});

importBtn.addEventListener('click', () => {
  importFile.value = '';
  importFile.click();
});

importFile.addEventListener('change', () => {
  const file = importFile.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(reader.result));
    } catch {
      showToast('That file is not valid JSON.', 'error');
      return;
    }
    void send({ type: 'FF_IMPORT_STATE', store: parsed }).then((next) => {
      if (next) showToast('Settings imported and validated.');
    });
  };
  reader.onerror = () => showToast('Could not read that file.', 'error');
  reader.readAsText(file);
});

resetDataBtn.addEventListener('click', () => {
  if (!resetArmed) {
    resetArmed = true;
    resetDataBtn.classList.add('armed');
    resetDataBtn.textContent = 'Confirm reset';
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      resetArmed = false;
      resetDataBtn.classList.remove('armed');
      resetDataBtn.innerHTML = `${iconSvg('reset')}Reset to defaults`;
    }, 3500);
    return;
  }
  resetArmed = false;
  if (resetTimer) clearTimeout(resetTimer);
  resetDataBtn.classList.remove('armed');
  resetDataBtn.innerHTML = `${iconSvg('reset')}Reset to defaults`;
  void send({ type: 'FF_RESET_DEFAULTS' }).then((next) => {
    if (next) showToast('Settings reset to defaults.');
  });
});

// Keep the sidebar highlight in sync with the visible section.
const navLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>('.nav-link'));
const sections = Array.from(document.querySelectorAll<HTMLElement>('.page-section'));
function updateActiveNav(): void {
  const marker = window.scrollY + 150;
  let currentId = sections[0]?.id ?? 'overview';
  for (const section of sections) {
    if (section.offsetTop <= marker) currentId = section.id;
  }
  navLinks.forEach((link) => {
    link.classList.toggle('active', link.getAttribute('href') === `#${currentId}`);
  });
}
navLinks.forEach((link) => {
  link.addEventListener('click', () => {
    navLinks.forEach((l) => l.classList.toggle('active', l === link));
  });
});
window.addEventListener('scroll', updateActiveNav, { passive: true });
updateActiveNav();

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && 'focusfeedStore' in changes) {
    void send({ type: 'FF_GET_STATE' });
  }
});

void send({ type: 'FF_GET_STATE' });
