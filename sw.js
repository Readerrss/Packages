const CACHE_NAME = 'roadsense-static-v12';
const APP_SHELL = [
    './',
    './index.html',
    './manifest.json?v=4',
    './style.css?v=21',
    './rs-core.js?v=21',
    './rs-audio.js?v=21',
    './rs-cloud.js?v=21',
    './rs-biomes.js?v=21',
    './rs-render.js?v=21',
    './script.js?v=21',
    './icon-192.png',
    './icon-192-maskable.png',
    './icon-512-maskable.png',
    './icon-512.png'
];

self.addEventListener('install', e => {
    if (typeof e.addRoutes === 'function' && typeof URLPattern === 'function') {
        try {
            e.addRoutes({ condition: { urlPattern: new URLPattern({}) }, source: 'fetch-event' });
        } catch (err) {}
    }
    e.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => Promise.allSettled(APP_SHELL.map(u => cache.add(u))))
            .catch(() => {})
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', e => {
    e.waitUntil(
        Promise.all([
            caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))),
            (self.registration && self.registration.navigationPreload && self.registration.navigationPreload.disable)
                ? self.registration.navigationPreload.disable().catch(() => {})
                : Promise.resolve()
        ]).then(() => self.clients.claim())
    );
});

function cleanRedirectResponse(res) {
    if (!res || !res.redirected) return Promise.resolve(res);
    return res.blob().then(body => new Response(body, {
        status: res.status || 200,
        statusText: res.statusText || 'OK',
        headers: res.headers
    }));
}

self.addEventListener('fetch', e => {
    const req = e.request;
    if (req.method !== 'GET' || req.headers.has('range')) return;

    const url = new URL(req.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    if (url.pathname.endsWith('/sw.js')) return;

    if (
        url.hostname.includes('firebasedatabase.app') ||
        url.hostname.includes('firebaseio.com') ||
        (req.headers.get('accept') || '').includes('text/event-stream')
    ) return;

    const isSameOrigin = url.origin === self.location.origin;
    const isGoogleFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
    if (!isSameOrigin && !isGoogleFont) return;

    if (url.hostname === 'fonts.gstatic.com' || url.pathname.endsWith('.png')) {
        e.respondWith(
            caches.match(req).then(hit => hit || fetch(req).then(res => {
                if (res && res.status === 200) {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
                }
                return res;
            }).catch(() => hit || new Response('', { status: 504 })))
        );
        return;
    }

    if (req.mode === 'navigate') {
        e.respondWith(
            fetch(req.url, { credentials: 'same-origin', cache: 'no-cache' })
                .then(cleanRedirectResponse)
                .then(res => {
                    if (res && res.status === 200) {
                        const c1 = res.clone(), c2 = res.clone();
                        caches.open(CACHE_NAME).then(c => {
                            c.put(req, c1).catch(() => {});
                            c.put('./index.html', c2).catch(() => {});
                        }).catch(() => {});
                    }
                    return res;
                })
                .catch(() =>
                    caches.match(req)
                        .then(hit => hit || caches.match('./index.html') || caches.match('./'))
                        .then(hit => hit ? cleanRedirectResponse(hit) : new Response('Offline — please reconnect and reopen RoadSense.', {
                            status: 503,
                            headers: { 'Content-Type': 'text/plain;charset=UTF-8' }
                        }))
                )
        );
        return;
    }

    e.respondWith(
        caches.open(CACHE_NAME).then(cache =>
            fetch(req).then(res => {
                if (res && res.status === 200) cache.put(req, res.clone()).catch(() => {});
                return res;
            }).catch(() =>
                cache.match(req)
                    .then(cached => cached || cache.match(req, { ignoreSearch: true }))
                    .then(cached => cached || new Response('', { status: 503 }))
            )
        )
    );
});
