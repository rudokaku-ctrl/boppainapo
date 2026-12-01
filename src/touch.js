const lookRoles = new Set(['look', 'left', 'right']);
const roles = new Set([...lookRoles, 'move', 'jump']);
const deadZone = 0.12;

export function createTouchInput() {
  const contacts = new Map();
  const pendingLook = new Map();
  const pendingJumps = new Set();
  let movementId = null;
  let locked = false;

  function begin(id, role, x, y, stick = null) {
    if (locked || contacts.has(id) || !roles.has(role)) return false;
    if (role === 'move') {
      if (movementId !== null || !stick || stick.radius <= 0) return false;
      movementId = id;
    }
    contacts.set(id, { role, x, y, stick });
    if (role === 'jump') pendingJumps.add(id);
    return true;
  }

  function move(id, x, y) {
    const contact = contacts.get(id);
    if (!contact) return;
    if (!locked && lookRoles.has(contact.role)) {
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
    if (movementId === id) movementId = null;
    if (cancelled) {
      pendingLook.delete(id);
      pendingJumps.delete(id);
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

  function state() {
    let left = false;
    let right = false;
    let jumping = false;
    let z = 0;
    if (!locked) {
      for (const { role } of contacts.values()) {
        left ||= role === 'left';
        right ||= role === 'right';
        jumping ||= role === 'jump';
      }
      const stickContact = contacts.get(movementId);
      if (stickContact) {
        const { y, stick: { center, radius } } = stickContact;
        const raw = Math.max(-1, Math.min(1, (center - y) / radius));
        if (Math.abs(raw) > deadZone) z = Math.sign(raw) * (Math.abs(raw) - deadZone) / (1 - deadZone);
      }
    }
    return { held: [left, right], z, jumping, usingStick: !locked && movementId !== null };
  }

  function discardTransientInput() {
    pendingLook.clear();
    pendingJumps.clear();
  }

  return {
    begin, move, end, consumeLook, state,
    consumeJump() {
      const pending = !locked && pendingJumps.size > 0;
      pendingJumps.clear();
      return pending;
    },
    setLocked(value) {
      if (locked === value) return;
      locked = value;
      discardTransientInput();
    },
    clear() {
      contacts.clear();
      movementId = null;
      discardTransientInput();
    },
  };
}

export const isTouchPointer = event => event.pointerType === 'touch' || event.pointerType === 'pen';

export function bindTouchPad(game, surface, input, isPlaying) {
  const captured = new Set();
  const stick = surface.querySelector('[data-touch-role="move"]');
  const [left, right, jump] = ['left', 'right', 'jump']
    .map(role => surface.querySelector('button[data-touch-role="' + role + '"]'));

  game.addEventListener('pointerdown', event => {
    if (!isTouchPointer(event) || !isPlaying()) return;
    const role = event.target.closest('[data-touch-role]')?.dataset.touchRole ?? 'look';
    if (role === 'system') return;
    const rect = role === 'move' ? stick.getBoundingClientRect() : null;
    const geometry = rect && { center: rect.top + rect.height / 2, radius: rect.height * 0.38 };
    event.preventDefault();
    if (!input.begin(event.pointerId, role, event.clientX, event.clientY, geometry)) return;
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
    render(locked) {
      const { z, held, jumping, usingStick } = input.state();
      const position = Math.round(z * 100);
      const state = [locked, position, ...held, jumping, usingStick].join(',');
      if (lastState === state) return;
      lastState = state;

      surface.toggleAttribute('data-locked', locked);
      surface.setAttribute('aria-disabled', String(locked));
      [left, right].forEach((button, index) => {
        button.toggleAttribute('data-active', held[index]);
        button.setAttribute('aria-pressed', String(held[index]));
      });
      jump.toggleAttribute('data-active', jumping);
      stick.toggleAttribute('data-active', usingStick);
      stick.style.setProperty('--stick-offset', (-0.26 * position) + '%');
    },
  };
}
