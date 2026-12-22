import '../isolated/hide.css';
import { initDomFallback } from '../isolated/dom-fallback';

export default defineContentScript({
  matches: ['https://www.instagram.com/*'],
  runAt: 'document_start',
  main() {
    initDomFallback();
  },
});
