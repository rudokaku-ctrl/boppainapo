import { newMatch, STEP } from '../src/physics.js';
import { createSeries } from '../src/series.js';
import { createKnockoutReplay } from '../src/knockout.js';
import { createVictory } from '../src/victory.js';
import { SET_CELEBRATION_DURATION } from '../src/set-celebration.js';
import { cleanInput, encodeReplay, findCharacter, idleInput, snapshot, traceLanInput } from '../src/lan-state.js';
import { SNAPSHOT_INTERVAL } from '../src/lan-prediction.js';

export function createDuel({ send, makeMatch = newMatch, debug = false, lead = 180 }) {
  const broadcast = (room, message) => room.peers.forEach(peer => send(peer?.socket, message));
  const event = (room, type, values = {}) => broadcast(room, { type, eventId: ++room.eventId, ...values });
  const announceLobby = room => broadcast(room, { type: 'lobby', id: room.id, seats: room.peers.map(peer => peer ? {
    character: peer.character?.id ?? null, ready: peer.ready, connected: Boolean(peer.socket),
  } : null), rematch: room.peers.map(peer => peer?.rematch ?? false) });
  const scores = room => [...room.series.scores];
  function startSet(room, startAt) {
    room.match?.free();
    const [host, guest] = room.peers;
    room.match = makeMatch(Math.random, { character: host.character, opponent: guest.character });
    room.phase = 'play';
    room.startAt = startAt;
    room.bank = 0;
    room.lastSnapshot = -Infinity;
    room.effects = [];
    room.pausedBy = null;
    room.peers.forEach((peer, i) => { peer.input = idleInput(i * Math.PI); peer.inputAt = 0; peer.appliedInput = null; });
    event(room, 'start', { startAt, characters: room.peers.map(peer => peer.character.id),
      scores: scores(room), set: room.series.setNumber, state: snapshot(room.match) });
  }
  function startSeries(room) {
    room.series = createSeries();
    room.peers.forEach(peer => { peer.rematch = false; });
    startSet(room, Date.now() + lead);
  }
  function resetControls(room) {
    room.bank = 0;
    room.match.cancelDashInputs();
    room.peers.forEach((peer, i) => {
      peer.input = idleInput(room.match.fighters[i].yaw);
      peer.inputAt = 0;
    });
  }

  function receive(room, peer, message, now, fail) {
    if (room.phase === 'lobby' && (message.type === 'select' || message.type === 'ready')) {
      const character = findCharacter(message.character);
      if (!character) { fail('選べるキャラクターを指定してください。'); return; }
      peer.character = character;
      peer.ready = message.type === 'ready';
      announceLobby(room);
      if (room.peers.every(other => other?.socket && other.ready)) startSeries(room);
      return;
    }
    if (room.phase === 'victory' && now >= room.until) room.phase = 'result';
    if (room.phase === 'result' && message.type === 'rematch') {
      peer.rematch = true;
      announceLobby(room);
      if (room.peers.every(other => other.rematch)) startSeries(room);
      return;
    }
    if (room.phase === 'result' && message.type === 'roster') {
      room.phase = 'lobby';
      room.peers.forEach(other => { other.ready = false; other.rematch = false; });
      event(room, 'roster');
      announceLobby(room);
      return;
    }
    if (room.phase !== 'play' || room.peers.some(other => !other.socket)) return;
    if (message.type === 'pause' && room.pausedBy === null && now >= room.startAt) {
      room.pausedBy = peer.seat;
      resetControls(room);
      event(room, 'pause', { seat: peer.seat });
    } else if (message.type === 'resume' && room.pausedBy === peer.seat) {
      room.pausedBy = null;
      room.bank = 0;
      event(room, 'resume');
    } else if (message.type === 'input' && room.pausedBy === null && now >= room.startAt
      && Number.isSafeInteger(message.sequence) && message.sequence > peer.sequence) {
      const input = cleanInput(message);
      if (!input) return;
      if (debug && traceLanInput(message.sequence, input)) console.debug('[LAN] input received', { seat: peer.seat, sequence: message.sequence, ...input });
      input.special ||= peer.input.special;
      input.cancelDash ||= peer.input.cancelDash;
      peer.sequence = message.sequence;
      peer.input = input;
      peer.inputAt = now;
    }
  }

  function tick(room, elapsed, now) {
    let match = room.match;
    if (room.phase === 'intro' && now >= room.until) {
      match.specialIntro.advance(5);
      match.finishSpecialIntro();
      room.phase = 'play';
      room.bank = 0;
      room.peers.forEach((peer, i) => { peer.input = idleInput(match.fighters[i].yaw); });
    }
    if (room.phase === 'ko' && now >= room.until && room.series.finishSet(match.winner)) {
      const startAt = room.until;
      room.phase = 'set-result';
      room.until = startAt + SET_CELEBRATION_DURATION * 1000;
      event(room, 'score', { startAt, scores: scores(room), winner: match.winner, final: room.series.winner !== null });
    }
    if (room.phase === 'set-result') {
      if (now >= room.until) {
        if (room.series.winner === null) {
          room.series.nextSet();
          startSet(room, now + lead);
          match = room.match;
        }
        else {
          const startAt = room.until;
          const { hit, poses, alternate } = room.replay.advance(room.replay.duration);
          const dance = createVictory({ winner: room.series.winner, scores: scores(room), fighters: match.fighters,
            hit, poses, facing: alternate });
          room.phase = 'victory';
          room.until = startAt + dance.duration * 1000 + 480;
          event(room, 'victory', { startAt, winner: room.series.winner, scores: scores(room), set: room.series.setNumber });
        }
      }
    }
    if (room.phase === 'victory' && now >= room.until) room.phase = 'result';
    if (room.phase !== 'play' || room.pausedBy !== null || now < room.startAt) return;
    room.bank += elapsed;
    while (room.bank >= STEP && room.phase === 'play') {
      room.bank -= STEP;
      const controls = room.peers.map((peer, i) => {
        if (now - peer.inputAt >= 450) {
          peer.appliedControls = { ...idleInput(match.fighters[i].yaw), pitch: match.fighters[i].pitch, cancelDash: true };
          return peer.appliedControls;
        }
        if (debug && peer.appliedInput !== peer.sequence && traceLanInput(peer.sequence, peer.input)) {
          console.debug('[LAN] input applied', { seat: i, sequence: peer.sequence, ...peer.input });
        }
        peer.appliedInput = peer.sequence;
        peer.appliedControls = peer.input;
        return { ...peer.input };
      });
      room.peers.forEach(peer => { peer.input.special = peer.input.cancelDash = false; });
      for (const report of match.step(controls[0], false, controls[1])) {
        if (report.type === 'reorient') {
          const peer = room.peers[report.fighterId];
          peer.input = idleInput(report.yaw);
          event(room, 'combat', { report, state: snapshot(match) });
        } else if (report.type === 'clash' || report.type === 'guard-break') {
          event(room, 'combat', { report, state: snapshot(match) });
        } else if (['hit', 'guard', 'special', 'wall', 'shadow-vanish', 'dash-start', 'dash-punch-start'].includes(report.type)) {
          event(room, 'combat', { report });
        }
        else room.effects.push(report);
      }
      if (match.specialIntro) {
        const intro = match.specialIntro;
        room.phase = 'intro';
        room.bank = 0;
        const startAt = now + lead;
        room.until = startAt + intro.duration * 1000;
        event(room, 'intro', { startAt, seat: intro.fighterId, yaw: intro.yaw, state: snapshot(match) });
      } else if (match.knockout) {
        room.phase = 'ko';
        const state = snapshot(match);
        room.replay = createKnockoutReplay(match);
        const startAt = now + lead;
        room.until = startAt + room.replay.duration * 1000;
        event(room, 'ko', { startAt, state, replay: encodeReplay(room.replay) });
      }
    }
    if (room.phase === 'play' && now - room.lastSnapshot >= SNAPSHOT_INTERVAL) {
      room.lastSnapshot = now;
      broadcast(room, { type: 'state', state: snapshot(match), effects: room.effects,
        appliedInputs: room.peers.map(peer => peer.appliedInput), controls: room.peers.map(peer => peer.appliedControls) });
      room.effects = [];
    }
  }

  return { event, announceLobby, resetControls, receive, tick };
}
