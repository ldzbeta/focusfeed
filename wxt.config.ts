import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  manifest: {
    name: 'FocusFeed',
    description:
      'Local-first focus controls for Instagram Web: hide Reels, Explore, Suggested posts, and distractions with zero tracking.',
    version: '0.1.0',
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
