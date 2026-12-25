import type { HideFlags } from '../shared/schema';
import type { IconName } from './icons';

export const HIDE_FLAG_META: {
  key: keyof HideFlags;
  title: string;
  desc: string;
  icon: IconName;
}[] = [
  {
    key: 'reels',
    title: 'Reels',
    desc: 'Nav link, profile tab & inline Reels',
    icon: 'reels',
  },
  {
    key: 'dmReels',
    title: 'DM Reel previews',
    desc: 'Blur shared Reels in chats (hover to reveal)',
    icon: 'message',
  },
  {
    key: 'explore',
    title: 'Explore',
    desc: 'Hide nav link & redirect /explore/',
    icon: 'explore',
  },
  {
    key: 'suggested',
    title: 'Suggested posts',
    desc: 'Filter suggested items from JSON feeds',
    icon: 'sparkles',
  },
  {
    key: 'sponsored',
    title: 'Sponsored / ads',
    desc: 'Remove ads & sponsored posts before render',
    icon: 'megaphone',
  },
  {
    key: 'stories',
    title: 'Stories tray',
    desc: 'Hide top Stories bar on home feed',
    icon: 'stories',
  },
];

export const PRESET_ORDER = [
  'messages_only',
  'following_stories',
  'focus_feed',
  'smart_filter',
] as const;
