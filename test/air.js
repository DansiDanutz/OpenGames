/* The Bluetooth of several phones, for the tests: it answers the commands of app/shell/nearby.js as
   android/src/live/opengames/app/Nearby.java does. */
export function air({ ms = 2 } = {}) {
  const all = new Map();
  const later = (fn) => setTimeout(fn, ms);
  const tell = () => { for (const p of all.values()) if (p.isLooking) p.say({ t: 'phones', phones: [...all.values()].filter((x) => x !== p && x.isLooking).map(({ id, name }) => ({ id, name })) }); };
  const cutOne = (p) => { const { peer } = p; if (!peer) return; p.peer = peer.peer = null; };
  function connect(a, b) {
    a.calls = null; b.calls = null;
    a.peer = b; b.peer = a;
    a.say({ t: 'open', id: b.id, isMine: true });
    b.say({ t: 'open', id: a.id, isMine: false });
  }
  function phone(id) {
    const p = { id, name: '', isLooking: false, peer: null, calls: null, isOff: false };
    const line = { onEvent: () => {}, send(command) {
      const msg = structuredClone(command);
      if (p.isOff) return;
      if (msg.t === 'look') { p.name = msg.name; p.isLooking = true; p.say({ t: 'state', isOn: true, needs: null }); later(tell); }
      else if (msg.t === 'rest') p.isLooking = false;
      else if (msg.t === 'call') {
        if (p.calls || p.peer) return;
        p.calls = msg.id;
        later(() => {
          if (p.calls !== msg.id) return;
          const to = all.get(msg.id);
          const isBoth = to?.calls === id && id < to.id;
          if (to && !to.isOff && to.isLooking && !to.peer && (!to.calls || isBoth)) { connect(p, to); return; }
          if (to?.calls === id) return;                  // the other call counts
          p.calls = null;
          p.say({ t: 'failed' });
        });
      } else if (msg.t === 'text') { const to = p.peer; if (to) later(() => { if (to.peer === p) to.say({ t: 'text', data: msg.data }); }); }
      else if (msg.t === 'hang') { p.calls = null; const to = p.peer; if (to) { later(() => { if (to.peer === p) { to.peer = null; to.say({ t: 'gone' }); } }); p.peer = null; } }
    } };
    p.say = (event) => later(() => { if (!p.isOff) line.onEvent(event); });
    all.set(id, p);
    return line;
  }
  return {
    phone, tell,
    isLinked: (id) => Boolean(all.get(id).peer),
    /* Every line breaks, as when the phones are too far from each other for a moment. */
    cut() { for (const p of all.values()) if (p.peer) { const { peer } = p; cutOne(p); p.say({ t: 'gone' }); peer.say({ t: 'gone' }); } },
    off(id) { const p = all.get(id), { peer } = p; p.isOff = true; p.isLooking = false; cutOne(p); peer?.say({ t: 'gone' }); },
  };
}
