import { MODE_PRESET_FLAGS, type ModePreset } from '../../shared/schema';
import type { BackgroundMessage, BackgroundResponse, StateSnapshot } from '../../shared/messages';
import { iconSvg } from '../../ui/icons';
import { HIDE_FLAG_META as TOGGLE_META } from '../../ui/hide-meta';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing popup element #${id}`);
  return el as T;
};

const popupEl = $('popup');
const statusDot = $('status-dot');
const statusText = $('status-text');
const killSwitchBtn = $<HTMLButtonElement>('kill-switch');
const killIcon = $('kill-icon');
const killLabel = $('kill-label');
const profileList = $('profile-list');
const inheritsBadge = $('inherits-badge');
const followingBadge = $('following-badge');
const presetSelect = $<HTMLSelectElement>('preset-select');
const presetDesc = $('preset-desc');
const togglesList = $('toggles-list');
const toggleCount = $('toggle-count');
const hiddenCounter = $('hidden-counter');
const openOptionsBtn = $<HTMLButtonElement>('open-options');
const resetBtn = $<HTMLButtonElement>('reset-btn');
const toast = $('toast');

let currentState: StateSnapshot | null = null;
let resetArmed = false;
let resetTimer: ReturnType<typeof setTimeout> | undefined;

function showToast(message: string): void {
  toast.textContent = message;
  toast.hidden = false;
}

function hideToast(): void {
  toast.hidden = true;
  toast.textContent = '';
}

async function send(msg: BackgroundMessage): Promise<StateSnapshot | null> {
  try {
    const res = (await browser.runtime.sendMessage(msg)) as BackgroundResponse | undefined;
    if (res && res.ok) {
      hideToast();
      render(res.state);
      return res.state;
    }
    showToast(res && !res.ok ? res.error : 'FocusFeed could not complete that action.');
    return null;
  } catch {
    showToast('FocusFeed background worker is unavailable. Try reopening the popup.');
    return null;
  }
}

function render(state: StateSnapshot): void {
  currentState = state;
  const { store, effectiveProfile } = state;
  const paused = store.killSwitch;

  popupEl.classList.toggle('is-paused', paused);
  statusDot.classList.toggle('paused', paused);
  statusText.textContent = paused ? 'Paused · filtering off' : '100% local · Active';
  killLabel.textContent = paused ? 'Resume' : 'Pause';
  killIcon.innerHTML = iconSvg(paused ? 'play' : 'pause');
  killSwitchBtn.setAttribute('aria-pressed', String(paused));

  // Profiles segmented control (sliding thumb driven by CSS custom properties)
  const hadProfileFocus = profileList.contains(document.activeElement);
  profileList.replaceChildren();
  profileList.style.setProperty('--seg-count', String(Math.max(store.profiles.length, 1)));
  let selectedIndex = 0;
  store.profiles.forEach((profile, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seg-btn';
    btn.setAttribute('role', 'radio');
    const selected = profile.id === store.activeProfileId;
    btn.setAttribute('aria-checked', String(selected));
    btn.tabIndex = selected ? 0 : -1;
    btn.textContent = profile.name;
    btn.title = profile.name;
    if (selected) {
      selectedIndex = index;
    }
    btn.addEventListener('click', () => {
      void send({ type: 'FF_SET_ACTIVE_PROFILE', profileId: profile.id });
    });
    btn.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const buttons = Array.from(profileList.querySelectorAll<HTMLButtonElement>('.seg-btn'));
      const index = buttons.indexOf(btn);
      const next = buttons[(index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
      next?.click();
    });
    profileList.appendChild(btn);
  });
  profileList.style.setProperty('--seg-index', String(selectedIndex));
  if (hadProfileFocus) {
    profileList.querySelector<HTMLButtonElement>('.seg-btn[aria-checked="true"]')?.focus();
  }

  // Inheritance indicator
  if (effectiveProfile.extendsProfileId) {
    const parent = store.profiles.find((p) => p.id === effectiveProfile.extendsProfileId);
    inheritsBadge.textContent = parent ? `Inherits ${parent.name}` : '';
    inheritsBadge.hidden = !parent;
  } else {
    inheritsBadge.hidden = true;
  }

  followingBadge.hidden = !effectiveProfile.followingOnly;

  // Mode preset
  presetSelect.value = effectiveProfile.modePreset;
  presetDesc.textContent = MODE_PRESET_FLAGS[effectiveProfile.modePreset].description;

  // Toggles
  togglesList.replaceChildren();
  let enabledCount = 0;
  for (const item of TOGGLE_META) {
    const enabled = effectiveProfile.hide[item.key];
    if (enabled) enabledCount += 1;
    const label = document.createElement('label');
    label.className = `toggle-row${enabled ? ' on' : ''}${paused ? ' disabled' : ''}`;
    label.dataset.flag = item.key;

    const main = document.createElement('span');
    main.className = 'toggle-main';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'toggle-icon';
    iconWrap.innerHTML = iconSvg(item.icon);

    const textWrap = document.createElement('span');
    textWrap.className = 'toggle-label';

    const title = document.createElement('span');
    title.className = 'toggle-title';
    title.textContent = item.title;

    const desc = document.createElement('span');
    desc.className = 'toggle-desc';
    desc.textContent = item.desc;
    desc.title = item.desc;

    textWrap.append(title, desc);
    main.append(iconWrap, textWrap);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'switch';
    checkbox.checked = effectiveProfile.hide[item.key];
    checkbox.disabled = paused;
    checkbox.setAttribute('aria-label', item.title);
    checkbox.addEventListener('change', () => {
      void send({
        type: 'FF_TOGGLE_FLAG',
        flag: item.key,
        value: checkbox.checked,
      });
    });

    label.append(main, checkbox);
    togglesList.appendChild(label);
  }
  toggleCount.textContent = `${enabledCount} of ${TOGGLE_META.length} on`;
  popupEl.style.setProperty('--ff-progress', String((enabledCount / TOGGLE_META.length) * 100));

  const count = store.stats.hiddenToday;
  hiddenCounter.textContent = `${count} hidden today`;
}

function disarmReset(): void {
  resetArmed = false;
  resetBtn.classList.remove('armed');
  resetBtn.textContent = 'Reset';
  if (resetTimer) clearTimeout(resetTimer);
  resetTimer = undefined;
}

killSwitchBtn.addEventListener('click', () => {
  if (!currentState) return;
  void send({
    type: 'FF_SET_KILL_SWITCH',
    value: !currentState.store.killSwitch,
  });
});

presetSelect.addEventListener('change', () => {
  void send({
    type: 'FF_SET_MODE_PRESET',
    preset: presetSelect.value as ModePreset,
  });
});

openOptionsBtn.addEventListener('click', () => {
  void browser.runtime.openOptionsPage();
});

resetBtn.addEventListener('click', () => {
  if (!resetArmed) {
    resetArmed = true;
    resetBtn.classList.add('armed');
    resetBtn.textContent = 'Confirm reset';
    resetTimer = setTimeout(disarmReset, 3500);
    return;
  }
  disarmReset();
  void send({ type: 'FF_RESET_DEFAULTS' });
});

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && 'focusfeedStore' in changes) {
    void send({ type: 'FF_GET_STATE' });
  }
});

// Insert static decorative icons once.
$('footer-icon').innerHTML = iconSvg('eyeOff');
$('settings-icon').innerHTML = iconSvg('settings');

void send({ type: 'FF_GET_STATE' });
