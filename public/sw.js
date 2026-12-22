// Eutaktos is installable, and some browsers only offer "Install" when a service worker
// is present. This one keeps nothing: every request goes to the network as usual, so
// the app is never out of date and nothing is stored on the device.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
