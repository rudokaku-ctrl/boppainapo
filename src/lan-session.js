import { connectLan, joinAddress } from './lan-client.js';
import { createReplica, decodeReplay, decodeReport, findCharacter, LAN_VERSION } from './lan-state.js';
import { createSpecialIntro } from './special-intro.js';

export function createLanSession({ onLobby, onStart, onCombat, onIntro, onKo, onScore, onVictory, onPause, onRoster, onDisconnect }) {
  let info, connection, replica, seat = 0, nextInput = 0;
  let startAt = 0, waiting = false;
  let phase = 'waiting', appliedInput, displayedInput;
  const byId = id => document.getElementById(id);
  const menu = byId('lan-menu');
  const status = byId('lan-status');
  const actions = byId('lan-actions');
  const invite = byId('lan-invite');
  const host = byId('lan-host');
  const address = byId('lan-address');
  const roomField = byId('lan-room');
  const fromLink = new URL(location.href).searchParams.get('room');
  const show = message => { menu.hidden = false; status.textContent = message; actions.hidden = !info || waiting; };
  const stop = () => {
    connection?.close();
    connection = replica = null;
    waiting = false;
    phase = 'waiting';
    invite.hidden = true;
  };
  const fail = message => { stop(); show(message); onDisconnect(); };

  function receive(message) {
    switch (message.type) {
      case 'error': fail(message.message); break;
      case 'disconnected': fail(message.seat === 0 ? 'ホストとの接続が切れました。' : 'ゲストが退出したか、接続が切れました。'); break;
      case 'connected': {
        seat = message.seat;
        waiting = false;
        show(seat ? 'ホストに接続しました。' : 'ゲストの接続を待っています。');
        actions.hidden = true;
        invite.hidden = Boolean(seat);
        byId('lan-id').textContent = message.id;
        byId('lan-port').textContent = info.port;
        const urls = info.ips.length ? info.ips : [location.hostname];
        byId('lan-urls').replaceChildren(...urls.map(ip => {
          const label = document.createElement('label');
          label.textContent = `LAN IP ${ip}　ゲスト用接続URL`;
          const field = document.createElement('input');
          field.readOnly = true;
          field.value = `http://${ip}:${info.port}/?room=${message.id}`;
          field.addEventListener('focus', () => field.select());
          label.append(field);
          return label;
        }));
        break;
      }
      case 'lobby':
        if (message.seats[1]) {
          if (['waiting', 'selection', 'ready'].includes(phase)) phase = message.seats[seat].ready ? 'ready' : 'selection';
          menu.hidden = true;
          onLobby(message, seat);
        }
        break;
      case 'start': {
        const ids = message.characters.map(findCharacter);
        replica = createReplica(ids);
        replica.push(message.state, performance.now(), true);
        startAt = message.startAt;
        nextInput = 0;
        appliedInput = displayedInput = undefined;
        phase = 'countdown';
        menu.hidden = true;
        onStart(replica.render(performance.now()), message, seat);
        break;
      }
      case 'state':
        if (!replica) break;
        if (phase === 'special') phase = 'battle';
        appliedInput = message.appliedInputs?.[seat];
        replica.push(message.state, performance.now());
        for (const effect of message.effects) onCombat(decodeReport(effect));
        break;
      case 'combat': onCombat(decodeReport(message.report)); break;
      case 'intro': {
        phase = 'special';
        replica.push(message.state, performance.now(), true);
        replica.render(performance.now());
        const intro = createSpecialIntro(replica.match.fighters[message.seat].character.special, message.yaw);
        intro.fighterId = message.seat;
        intro.startAt = message.startAt;
        replica.match.specialIntro = intro;
        onIntro();
        break;
      }
      case 'ko':
        phase = 'ko';
        replica.push(message.state, performance.now(), true);
        replica.render(performance.now());
        onKo(decodeReplay(message.replay), message.startAt);
        break;
      case 'score': phase = 'set-result'; onScore(message); break;
      case 'victory': phase = 'match-end'; onVictory(message); break;
      case 'pause': phase = 'paused'; onPause(message.seat === seat ? 'own' : 'peer'); break;
      case 'resume': phase = 'battle'; onPause(null); break;
      case 'roster': phase = 'selection'; onRoster(); break;
    }
  }

  function open(origin, id) {
    if (connection) return;
    waiting = true;
    show('LANサーバーに接続しています…');
    try {
      connection = connectLan(origin, id, receive, connected => fail(connected ? '通信が切れました。部屋を作り直してください。'
        : 'LANサーバーに接続できません。ホストPCで npm run lan-server が実行中か、同じWi-Fiとポートを確認してください。'), info.debug === true);
    } catch { fail('IPアドレスまたはポート番号が正しくありません。'); }
  }

  host.addEventListener('click', () => open(location.origin));
  byId('lan-form').addEventListener('submit', event => {
    event.preventDefault();
    try {
      const { origin, id } = joinAddress(address.value, roomField.value);
      if (origin !== location.origin) {
        const url = `${origin}/?room=${id}`;
        show('別のLANサーバーです。下のリンクからホストのゲームを開いてください。');
        const link = document.createElement('a');
        link.href = url;
        link.textContent = 'ホストのゲームを開く';
        status.append(' ', link);
        return;
      }
      open(origin, id);
    } catch (error) { show(error.message); }
  });

  function started() {
    if (!connection) return false;
    if (phase === 'countdown' && connection.now() >= startAt) phase = 'battle';
    return phase === 'battle';
  }

  return {
    async detect() {
      if (location.protocol !== 'http:') return;
      try {
        const response = await fetch('/lan-info', { cache: 'no-store' });
        const data = await response.json();
        if (data.version !== LAN_VERSION) return;
        info = data;
        byId('lan-open').hidden = false;
        address.value = location.origin;
        if (fromLink && /^\d{6}$/.test(fromLink)) { roomField.value = fromLink; open(location.origin, fromLink); }
        else if (fromLink) show('招待URLの部屋IDが正しくありません。6桁の部屋IDを入力してください。');
      } catch { /* The ordinary game can be served without the LAN server. */ }
    },
    show() { show('同じWi-Fiに接続した端末と対戦できます。'); },
    stop() { stop(); menu.hidden = true; },
    send(type, data) { connection?.send(type, data); },
    now: () => connection?.now() ?? Date.now(),
    sync(now) {
      const match = replica?.render(now);
      if (info?.debug && match && Number.isInteger(appliedInput) && appliedInput !== displayedInput) {
        displayedInput = appliedInput;
        const { arms, body, yaw, pitch } = match.fighters[seat];
        console.debug('[LAN] input state rendered', { seat, sequence: displayedInput, yaw, pitch,
          position: body.translation().toArray(), extension: arms.map(arm => arm.extension) });
      }
    },
    started,
    input(input, immediate = false) {
      const now = performance.now();
      if (!started() || (!immediate && now < nextInput)) return;
      connection.input(input);
      nextInput = now + 28;
    },
  };
}
