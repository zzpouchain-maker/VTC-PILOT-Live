self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const file = formData.get('image');
          if (file && typeof file !== 'string') {
            const cache = await caches.open('vtc-shared-image-v1');
            const headers = new Headers({
              'Content-Type': file.type || 'image/jpeg',
              'X-Shared-Filename': encodeURIComponent(file.name || 'shared_offer.jpg'),
            });
            await cache.put('/_shared_offer_image', new Response(file, { headers }));
          }
        } catch {
          // Ignore malformed share payloads
        }
        return Response.redirect('/?shared=1', 303);
      })()
    );
  }
});
