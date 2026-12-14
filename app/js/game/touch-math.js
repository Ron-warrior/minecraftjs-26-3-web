// Pure mapping helpers shared by the touch overlay and the gamepad, plus the
// one rule both obey: neither ever asks for a pointer lock. No DOM, no device,
// so tests/test-touch.mjs can check the mapping in Node.

// Direction: a stick component past this fraction of its travel presses a key
export const DIR = 0.35;

// Clamp a drag to the stick radius and apply the dead zone.
// dx,dy are GUI pixels from the stick centre; radius is the travel radius.
// Returns the clamped offset (x,y), the normalized direction (nx,ny) and
// whether the stick is out of its dead zone.
export function stickVector(dx, dy, radius, dead = 0) {
  const r = Math.max(1, radius || 1);
  let nx = (dx || 0) / r, ny = (dy || 0) / r;
  const len = Math.hypot(nx, ny);
  if (len > 1) { nx /= len; ny /= len; }
  const deadN = Math.max(0, Math.min(0.95, (dead || 0) / r));
  if (Math.hypot(nx, ny) <= deadN) return { x: 0, y: 0, nx: 0, ny: 0, active: false };
  return { x: nx * r, y: ny * r, nx, ny, active: true };
}

// Which key codes a stick direction holds (forward/back/left/right).
// The sprint code is separate: holding the stick forward alone must not sprint.
export function stickCodes(nx, ny, keys, dir = DIR) {
  const out = [];
  if (!keys) return out;
  if (ny < -dir && keys.forward) out.push(keys.forward);
  if (ny > dir && keys.back) out.push(keys.back);
  if (nx < -dir && keys.left) out.push(keys.left);
  if (nx > dir && keys.right) out.push(keys.right);
  return out;
}

// Rising edge of a button (a press, not a hold)
export function buttonEdge(prev, now) { return !!now && !prev; }

// The engine gate for pointer lock: a world with no screen open, driven by a
// mouse. Touch and controller play never locks the pointer (there is no mouse
// to catch), so onMouse/onKey and the screen manager all ask this.
export function needsPointerLock({ inWorld = false, screenOpen = false, touch = false, pad = false } = {}) {
  return !!inWorld && !screenOpen && !touch && !pad;
}

// Two forward flicks within this window start a sprint (Bedrock)
export const FLICK_MS = 320;

// Bedrock sprint rule: two quick forward pushes, or the sprint button/left
// stick click. Holding the stick forward never sprints on its own.
export function sprintFromFlick(state, forward, now, flickMs = FLICK_MS) {
  if (forward && !state.forwardHeld) {
    if (now - state.forwardTap < flickMs) state.sprinting = true;
    state.forwardTap = now;
  }
  state.forwardHeld = forward;
  if (!forward) state.sprinting = false;
  return state.sprinting;
}
