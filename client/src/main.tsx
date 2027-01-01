import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { Safe } from './components/Safe';
import { installKeepWriting } from './lib/keepWriting';
import './styles.css';
import { syncThemeColor } from './theme';
import { applyChatTextSize, readChatTextSize } from './chatText';

// index.html set the theme before paint; now that the tokens are loaded, match the browser chrome.
syncThemeColor();
applyChatTextSize(readChatTextSize());
installKeepWriting();

// A remembered device skips the sign-in page when scanning the host QR again.
// Remove the short-lived pairing code from its address/history in that case too.
if (new URLSearchParams(location.hash.slice(1)).has('pair')) {
  history.replaceState(null, '', location.pathname + location.search);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Safe page>
        <App />
      </Safe>
    </BrowserRouter>
  </StrictMode>,
);
