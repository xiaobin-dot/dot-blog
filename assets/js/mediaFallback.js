// mediaFallback.js
// Replaces inline onerror handlers for images/videos that declare
// data-fallback-1 / data-fallback-2 (and data-poster-fallback-1 / -2 for
// video posters). Each fallback is tried at most once, in order, so a
// broken fallback cannot loop. Only https URLs or same-origin relative
// paths are accepted.
(function () {
  'use strict';

  function isSafeUrl(value) {
    if (!value || typeof value !== 'string') return false;
    if (value.startsWith('//')) return false;
    if (value.startsWith('/')) return true;
    try {
      var url = new URL(value, window.location.href);
      return url.protocol === 'https:' || url.origin === window.location.origin;
    } catch (e) {
      return false;
    }
  }

  function nextFallback(el, prefix) {
    var step = Number(el.dataset[prefix + 'Step'] || '0');
    while (step < 2) {
      step += 1;
      el.dataset[prefix + 'Step'] = String(step);
      var candidate = el.getAttribute('data-' + prefix + '-fallback-' + step) ||
        el.getAttribute('data-fallback-' + step);
      if (candidate && isSafeUrl(candidate)) return candidate;
    }
    return null;
  }

  function bindImage(img) {
    img.addEventListener('error', function () {
      var next = nextFallback(img, 'media');
      if (next && img.src !== new URL(next, window.location.href).href) {
        img.src = next;
      }
    });
  }

  function bindVideo(video) {
    video.addEventListener('error', function () {
      var next = nextFallback(video, 'media');
      if (next) {
        video.src = next;
        video.load();
      }
    }, true);
    // Poster failures do not reliably fire an error event on <video>;
    // preload the poster through an Image to detect failure.
    if (video.poster && video.hasAttribute('data-poster-fallback-1')) {
      var probe = new Image();
      probe.addEventListener('error', function () {
        var next = nextFallback(video, 'poster');
        if (next) video.poster = next;
      });
      probe.src = video.poster;
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('img[data-fallback-1]').forEach(bindImage);
    document.querySelectorAll('video[data-fallback-1]').forEach(bindVideo);
  });
})();
