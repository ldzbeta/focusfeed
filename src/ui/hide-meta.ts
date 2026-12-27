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
    desc: 'Nav, tabs & feed Reels',
    icon: 'reels',
  },
  {
    key: 'dmReels',
    title: 'DM Reel previews',
    desc: 'Blur shared Reels in chats',
    icon: 'message',
  },
  {
    key: 'explore',
    title: 'Explore',
    desc: 'Nav entry & route redirect',
    icon: 'explore',
  },
  {
    key: 'suggested',
    title: 'Suggested posts',
    desc: 'Filter suggested feed items',
    icon: 'sparkles',
  },
  {
    key: 'sponsored',
    title: 'Sponsored / ads',
    desc: 'Remove ads before render',
    icon: 'megaphone',
  },
  {
    key: 'stories',
    title: 'Stories tray',
    desc: 'Hide home Stories bar',
    icon: 'stories',
  },
];

export const PRESET_ORDER = [
  'messages_only',
  'following_stories',
  'focus_feed',
  'smart_filter',
] as const;
