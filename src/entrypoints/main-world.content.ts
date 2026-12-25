import { initMainWorld } from '../main-world';

export default defineContentScript({
  matches: ['https://www.instagram.com/*'],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    initMainWorld();
  },
});
