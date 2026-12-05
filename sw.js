// Minimal : permet d'installer la page comme une appli. Aucune mise en cache (l'etat doit etre frais).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
