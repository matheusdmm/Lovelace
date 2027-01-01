self.addEventListener("install", (event) =>
  event.waitUntil(caches.open(version).then((cache) => cache.addAll(files))),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("lovelace-") && k !== version)
            .map((k) => caches.delete(k)),
        ),
      ),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (!url.href.startsWith(self.registration.scope)) return;
  const file =
    url.pathname.slice(new URL(self.registration.scope).pathname.length) ||
    "index.html";
  if (files.includes(file))
    event.respondWith(
      caches
        .open(version)
        .then(
          async (cache) => (await cache.match(file)) ?? fetch(event.request),
        ),
    );
});
