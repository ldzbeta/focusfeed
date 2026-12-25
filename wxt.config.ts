import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  manifest: {
    name: 'FocusFeed',
    description:
      'Local-first focus controls for Instagram Web: hide Reels, Explore, Suggested posts, and distractions with zero tracking.',
    version: '0.1.0',
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    action: {
      default_title: 'FocusFeed',
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
    },
    permissions: ['storage'],
    host_permissions: ['https://www.instagram.com/*'],
    browser_specific_settings: {
      gecko: {
        id: 'focusfeed@ldzbeta.github.io',
        // MAIN-world content scripts need Firefox 128+ (Chrome/Firefox MV3).
        strict_min_version: '128.0',
      },
    },
  },
});
