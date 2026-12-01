const preferenceKey = 'boppainapo-display';

export function createDisplay(element, doc = document, orientation = globalThis.screen?.orientation, storage) {
  let preferred = true;
  try {
    storage ??= globalThis.localStorage;
    preferred = storage?.getItem(preferenceKey) !== 'window';
  } catch {
    // A blocked storage area must not prevent a match.
  }
  const active = () => (doc.fullscreenElement ?? doc.webkitFullscreenElement) === element;

  async function lockLandscape() {
    try {
      await orientation?.lock?.('landscape');
    } catch {
      // The portrait gate remains available when the browser denies orientation locking.
    }
  }

  async function enter(landscape) {
    const request = element.requestFullscreen ?? element.webkitRequestFullscreen;
    if (!active() && request) {
      try {
        await request.call(element);
      } catch {
        // Permission, frame policies, or lack of platform support leave the game in its viewport.
      }
    }
    if (landscape) await lockLandscape();
    return active();
  }

  async function exit() {
    try {
      orientation?.unlock?.();
    } catch {
      // Orientation and fullscreen have independent permissions.
    }
    try {
      if (active()) await (doc.exitFullscreen ?? doc.webkitExitFullscreen)?.call(doc);
    } catch {
      // Browser-owned fullscreen can still be dismissed with its native controls.
    }
    return !active();
  }

  return {
    active, enter, exit, lockLandscape,
    get preferred() { return preferred; },
    prefer(fullscreen) {
      preferred = fullscreen;
      try {
        storage?.setItem(preferenceKey, fullscreen ? 'full' : 'window');
      } catch {
        // This session retains the selected setting.
      }
    },
  };
}
