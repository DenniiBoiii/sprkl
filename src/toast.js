// Tiny app-wide toast bus — same singleton pattern as ./dm. Any component can
// call `toast("…")` without threading a prop through the tree; the <Toaster>
// in the shell subscribes and renders the queue.
//
// Used for action *feedback* that used to be console-only: a like/bookmark/
// follow that failed, a link copied, a report submitted. Keep messages short
// and human ("Couldn't save that — check your connection").

const listeners = new Set();
let seq = 0;

export function toast(message, { tone = "default", duration = 3200 } = {}) {
  if (!message) return;
  const item = { id: `t${++seq}`, message, tone, duration };
  for (const fn of listeners) fn(item);
  return item.id;
}

export function subscribeToasts(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
