// Adds the Cortex feedback tab (feedback.js, copied next to index.html) once an endpoint is set.
// With an empty endpoint it does nothing: no tab, no network, nothing queued.
import { FEEDBACK } from './feedback-config.js?v=202612241839';

export function loadFeedback(config = FEEDBACK, doc = globalThis.document) {
  if (!doc || !config.endpoint) return null;
  const s = doc.createElement('script');
  s.src = 'feedback.js?v=202612241839';
  s.defer = true;
  s.setAttribute('data-app', config.app);
  s.setAttribute('data-version', config.version);
  s.setAttribute('data-endpoint', config.endpoint);
  doc.body.appendChild(s);
  return s;
}

loadFeedback();
