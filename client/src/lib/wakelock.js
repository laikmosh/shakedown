/**
 * Keep the screen awake.
 *
 * Safari suspends audio when the page backgrounds or the phone locks, so the page
 * must stay foregrounded and lit for the whole session.
 *
 * The Screen Wake Lock API needs a secure context. Served over plain http:// on
 * the LAN there isn't one, so we fall back to looping a muted inline video, which
 * has kept iOS awake since long before the real API existed. Both paths must be
 * triggered inside the user's Start gesture.
 */

let sentinel = null;
let video = null;

export function supported() {
  return 'wakeLock' in navigator;
}

async function requestApi() {
  try {
    sentinel = await navigator.wakeLock.request('screen');
    sentinel.addEventListener('release', () => {
      sentinel = null;
    });
    return true;
  } catch {
    return false;
  }
}

function startVideoFallback() {
  if (!video) {
    video = document.createElement('video');
    video.src = 'silent.mp4';
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('aria-hidden', 'true');
    // Must remain in the layout to keep playing; 1px in a corner is enough.
    video.style.cssText =
      'position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none;bottom:0;left:0';
    document.body.appendChild(video);
  }
  return video.play().then(
    () => true,
    () => false
  );
}

/** Call from inside the Start tap. Returns which mechanism took hold. */
export async function acquire() {
  if (supported() && (await requestApi())) return 'api';
  return (await startVideoFallback()) ? 'video' : 'none';
}

/** iOS drops the lock whenever the page is hidden; take it back on return. */
export function watch() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (supported() && !sentinel) requestApi();
    if (video?.paused) video.play().catch(() => {});
  });
}
