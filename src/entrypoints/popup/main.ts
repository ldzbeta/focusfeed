import { MODE_PRESET_FLAGS, type HideFlags, type ModePreset } from '../../shared/schema';
import type { BackgroundMessage, BackgroundResponse, StateSnapshot } from '../../shared/messages';

const TOGGLE_META: { key: keyof HideFlags; title: string; desc: string }[] = [
  { key: 'reels', title: 'Reels', desc: 'Nav link, profile tab & inline cards' },
  { key: 'dmReels', title: 'DM Reel previews', desc: 'Blur shared Reels in chats (hover to reveal)' },
  { key: 'explore', title: 'Explore', desc: 'Hide nav link & redirect /explore/' },
  { key: 'suggested', title: 'Suggested posts', desc: 'Full filtering arrives in Phase 3' },
  { key: 'sponsored', title: 'Sponsored / ads', desc: 'Full filtering arrives in Phase 3' },
  { key: 'stories', title: 'Stories tray', desc: 'Hide top Stories bar on home feed' },
];

const statusDot = document.getElementById('status-dot')!;
const statusText = document.getElementById('status-text')!;
const killSwitchBtn = document.getElementById('kill-switch') as HTMLButtonElement;
const profileList = document.getElementById('profile-list')!;
const inheritsBadge = document.getElementById('inherits-badge')!;
const presetSelect = document.getElementById('preset-select') as HTMLSelectElement;
const presetDesc = document.getElementById('preset-desc')!;
const togglesList = document.getElementById('toggles-list')!;
const hiddenCounter = document.getElementById('hidden-counter')!;
const resetBtn = document.getElementById('reset-btn') as HTMLButtonElement;

let currentState: StateSnapshot | null = null;

async function send(msg: BackgroundMessage): Promise<StateSnapshot | null> {
  const res = (await browser.runtime.sendMessage(msg)) as BackgroundResponse | undefined;
  if (res && res.ok) {
    render(res.state);
    return res.state;
  }
  return null;
}

function render(state: StateSnapshot): void {
  currentState = state;
  const { store, effectiveProfile } = state;
  const paused = store.killSwitch;

  statusDot.classList.toggle('paused', paused);
  statusText.textContent = paused ? 'Paused · All filtering off' : '100% local · Active';
  killSwitchBtn.textContent = paused ? 'Resume' : 'Pause';
  killSwitchBtn.setAttribute('aria-pressed', String(paused));

  // Profiles segmented control
  profileList.replaceChildren();
  for (const profile of store.profiles) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seg-btn';
    btn.setAttribute('role', 'radio');
    const selected = profile.id === store.activeProfileId;
    btn.setAttribute('aria-checked', String(selected));
    btn.textContent = profile.name;
    btn.addEventListener('click', () => {
      void send({ type: 'FF_SET_ACTIVE_PROFILE', profileId: profile.id });
    });
    profileList.appendChild(btn);
  }

  // Inheritance indicator
  if (effectiveProfile.extendsProfileId) {
    const parent = store.profiles.find((p) => p.id === effectiveProfile.extendsProfileId);
    inheritsBadge.textContent = parent ? `Inherits ${parent.name}` : '';
    inheritsBadge.hidden = !parent;
  } else {
    inheritsBadge.hidden = true;
  }

  // Mode preset
  presetSelect.value = effectiveProfile.modePreset;
  presetDesc.textContent = MODE_PRESET_FLAGS[effectiveProfile.modePreset].description;

  // Toggles
  togglesList.replaceChildren();
  for (const item of TOGGLE_META) {
    const label = document.createElement('label');
    label.className = paused ? 'toggle-row disabled' : 'toggle-row';

    const textWrap = document.createElement('div');
    textWrap.className = 'toggle-label';

    const title = document.createElement('span');
    title.className = 'toggle-title';
    title.textContent = item.title;

    const desc = document.createElement('span');
    desc.className = 'toggle-desc';
    desc.textContent = item.desc;

    textWrap.append(title, desc);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'switch';
    checkbox.checked = effectiveProfile.hide[item.key];
    checkbox.disabled = paused;
    checkbox.addEventListener('change', () => {
      void send({
        type: 'FF_TOGGLE_FLAG',
        flag: item.key,
        value: checkbox.checked,
      });
    });

    label.append(textWrap, checkbox);
    togglesList.appendChild(label);
  }

  const count = store.stats.hiddenToday;
  hiddenCounter.textContent = `${count} hidden today`;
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

resetBtn.addEventListener('click', () => {
  void send({ type: 'FF_RESET_DEFAULTS' });
});

void send({ type: 'FF_GET_STATE' });
