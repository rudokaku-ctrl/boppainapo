const roles = new Set(['look', 'left', 'right', 'jump']);

export function createTouchInput() {
  const contacts = new Map();
  const pendingLook = new Map();
  const pendingJump = new Set();
  let locked = false;

  function begin(id, role, x, y) {
    if (locked || contacts.has(id) || !roles.has(role)) return false;
    contacts.set(id, { role, x, y });
    if (role === 'jump') pendingJump.add(id);
    return true;
  }

  function move(id, x, y) {
    const contact = contacts.get(id);
    if (!contact) return;
    if (!locked && contact.role !== 'jump') {
      const dx = x - contact.x;
      const dy = y - contact.y;
      if (dx || dy) {
        const delta = pendingLook.get(id) ?? { x: 0, y: 0 };
        delta.x += dx;
        delta.y += dy;
        pendingLook.set(id, delta);
      }
    }
    contact.x = x;
    contact.y = y;
  }

  function end(id, cancelled = false) {
    contacts.delete(id);
    if (cancelled) {
      pendingLook.delete(id);
      pendingJump.delete(id);
    }
  }

  function consumeLook() {
    let result = { x: 0, y: 0 };
    let mostTravel = 0;
    // One finger drives each frame. A second thumb can hold a glove without doubling the turn.
    for (const delta of pendingLook.values()) {
      const travel = delta.x * delta.x + delta.y * delta.y;
      if (travel > mostTravel) {
        result = delta;
        mostTravel = travel;
      }
    }
    pendingLook.clear();
    return result;
  }

  function held() {
    if (locked) return [false, false];
    let left = false;
    let right = false;
    for (const { role } of contacts.values()) {
      left ||= role === 'left';
      right ||= role === 'right';
    }
    return [left, right];
  }

  return {
    begin, move, end, consumeLook, held,
    consumeJump() {
      const requested = !locked && pendingJump.size > 0;
      pendingJump.clear();
      return requested;
    },
    setLocked(value) {
      if (locked === value) return;
      locked = value;
      pendingLook.clear();
      pendingJump.clear();
    },
    clear() {
      contacts.clear();
      pendingLook.clear();
      pendingJump.clear();
    },
  };
}

export const isTouchPointer = event => event.pointerType === 'touch' || event.pointerType === 'pen';

export function bindTouchPad(surface, input, isPlaying) {
  const captured = new Set();
  const armButtons = ['left', 'right']
    .map(role => surface.querySelector('button[data-touch-role="' + role + '"]'));

  surface.addEventListener('pointerdown', event => {
    if (!isTouchPointer(event) || !isPlaying()) return;
    const role = event.target.closest('button[data-touch-role]')?.dataset.touchRole ?? 'look';
    if (!input.begin(event.pointerId, role, event.clientX, event.clientY)) return;
    event.preventDefault();
    captured.add(event.pointerId);
    surface.setPointerCapture?.(event.pointerId);
  }, { passive: false });

  window.addEventListener('pointermove', event => {
    if (captured.has(event.pointerId)) input.move(event.pointerId, event.clientX, event.clientY);
  });
  window.addEventListener('pointerup', event => {
    if (!captured.delete(event.pointerId)) return;
    input.move(event.pointerId, event.clientX, event.clientY);
    input.end(event.pointerId);
  });
  function cancel(event) {
    if (captured.delete(event.pointerId)) input.end(event.pointerId, true);
  }
  window.addEventListener('pointercancel', cancel);
  surface.addEventListener('lostpointercapture', event => {
    if (event.target === surface) cancel(event);
  });
  surface.addEventListener('contextmenu', event => event.preventDefault());

  let lastState = '';
  return {
    clear() {
      input.clear();
      for (const pointerId of captured) {
        if (surface.hasPointerCapture?.(pointerId)) surface.releasePointerCapture(pointerId);
      }
      captured.clear();
    },
    render(locked, grounded) {
      const held = input.held();
      const state = [locked, ...held, ...grounded].join(',');
      if (lastState === state) return;
      lastState = state;

      surface.toggleAttribute('data-locked', locked);
      surface.setAttribute('aria-disabled', String(locked));
      armButtons.forEach((button, index) => {
        button.toggleAttribute('data-active', held[index]);
        button.toggleAttribute('data-planted', !locked && grounded[index]);
        button.setAttribute('aria-pressed', String(held[index]));
      });
    },
  };
}
