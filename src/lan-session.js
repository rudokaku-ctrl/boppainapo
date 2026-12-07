import { connectLan, localServerOrigin } from './lan-client.js';
import { createReplica, decodeReplay, decodeReport, findCharacter, LAN_HOST, LAN_PORT, validRoomCode } from './lan-state.js';
import { createSpecialIntro } from './special-intro.js';
import { INPUT_INTERVAL } from './lan-prediction.js';

export function createLanSession({ onLobby, onStart, onCombat, onIntro, onKo, onScore, onVictory, onPause, onRoster, onDisconnect, onInterrupted }) {
  let debug, connection, replica, seat = 0, nextInput = 0;
  let startAt = 0, waiting = false;
  let phase = 'waiting', appliedInput, displayedInput;
  let endpoint, reconnectTimer, reconnectUntil = 0;
  const byId = id => document.getElementById(id);
  const menu = byId('lan-menu');
  const status = byId('lan-status');
  const actions = byId('lan-actions');
  const invite = byId('lan-invite');
  const host = byId('lan-host');
  const address = byId('lan-address');
  const roomField = byId('lan-room');
  const show = message => { menu.hidden = false; status.textContent = message; actions.hidden = waiting; };
  const stop = () => {
    connection?.close();
    connection = replica = null;
    clearTimeout(reconnectTimer);
    endpoint = null;
    waiting = false;
    phase = 'waiting';
    invite.hidden = true;
  };
  const fail = message => { stop(); show(message); onDisconnect(); };

  function receive(message) {
    switch (message.type) {
      case 'error': fail(message.message); break;
      case 'disconnected': fail(message.reason === 'timeout' ? '再接続を待ちましたが、通信が戻りませんでした。'
        : message.seat === 0 ? 'ホストとの接続が切れました。' : 'ゲストが退出しました。'); break;
      case 'interrupted':
        phase = 'interrupted';
        replica.render(performance.now());
        onInterrupted('相手の通信が途切れました。再接続を待っています。');
        break;
      case 'reconnected': clearTimeout(reconnectTimer); break;
      case 'restored':
        replica.push(message.state, performance.now(), true);
        replica.render(performance.now());
        phase = message.pausedBy === null ? 'battle' : 'paused';
        onPause(message.pausedBy === null ? null : message.pausedBy === seat ? 'own' : 'peer');
        nextInput = 0;
        break;
      case 'connected': {
        endpoint.token = message.token;
        seat = message.seat;
        debug = message.debug === true;
        waiting = false;
        show(seat ? 'ホストに接続しました。' : 'ゲストの接続を待っています。');
        actions.hidden = true;
        invite.hidden = Boolean(seat);
        byId('lan-id').textContent = message.id;
        const hostAddress = byId('lan-host-address');
        hostAddress.hidden = !message.ips?.length;
        hostAddress.textContent = message.ips?.length
          ? `接続先を指定する場合 ${message.ips.map(ip => `${ip}:${message.port}`).join(' / ')}` : '';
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
        replica.push(message.state, performance.now(), false, message.controls);
        for (const effect of message.effects) onCombat(decodeReport(effect));
        break;
      case 'combat':
        if (message.state) {
          replica.push(message.state, performance.now(), true);
          replica.render(performance.now());
        }
        onCombat(decodeReport(message.report));
        break;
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
      case 'pause': phase = 'paused'; replica.render(performance.now()); onPause(message.seat === seat ? 'own' : 'peer'); break;
      case 'resume': phase = 'battle'; onPause(null); break;
      case 'roster': phase = 'selection'; onRoster(); break;
    }
  }

  function open(origin, type, id) {
    if (connection) return;
    waiting = true;
    endpoint = { origin, id };
    show('接続しています。ブラウザに表示されたら、ローカルネットワークへのアクセスを許可してください。');
    try {
      connection = connectLan(origin, type, id, receive, connected => {
        if (connected && recover()) return;
        fail(connected ? '通信が切れました。もう一度接続してください。'
        : type === 'create' ? 'ホストPCでLANサーバーを起動し、Chromeでローカルネットワークへのアクセスを許可してください。'
          : '接続できません。同じWi-Fiに接続し、Chromeでローカルネットワークへのアクセスを許可してください。自動検出ができない場合は「接続先を指定」を使えます。');
      });
    } catch { fail('このブラウザでローカル対戦に接続できませんでした。最新版のChromeでお試しください。'); }
  }

  function recover() {
    if (!endpoint?.token || !['battle', 'countdown', 'paused', 'interrupted'].includes(phase)) return false;
    const offset = connection.now() - Date.now();
    clearTimeout(reconnectTimer);
    reconnectUntil = performance.now() + 14_000;
    phase = 'interrupted';
    onInterrupted('通信が途切れました。試合へ再接続しています。');
    reconnect(offset);
    return true;
  }

  function reconnect(offset) {
    if (!endpoint) return;
    if (performance.now() >= reconnectUntil) { fail('試合へ再接続できませんでした。'); return; }
    reconnectTimer = setTimeout(() => {
      const { origin, id, token } = endpoint;
      const retry = () => { clearTimeout(reconnectTimer); connection?.close(false); reconnect(offset); };
      try {
        connection = connectLan(origin, 'reconnect', id, message => {
          if (message.type === 'error') retry();
          else receive(message);
        }, connected => { if (!connected || !recover()) retry(); }, token, offset);
        reconnectTimer = setTimeout(retry, 2600);
      } catch { reconnect(offset); }
    }, 500);
  }

  byId('lan-form').addEventListener('submit', event => {
    event.preventDefault();
    const id = roomField.value.trim();
    if (!validRoomCode(id)) {
      show('部屋番号は4桁の数字で入力してください。');
      roomField.focus();
      return;
    }
    const hosting = event.submitter === host;
    try {
      const entered = address.value.trim();
      const origin = entered ? localServerOrigin(entered)
        : `http://${hosting ? '127.0.0.1' : LAN_HOST}:${LAN_PORT}`;
      open(origin, hosting ? 'create' : 'join', id);
    } catch (error) { show(error.message); }
  });

  function started() {
    if (!connection) return false;
    if (phase === 'countdown' && connection.now() >= startAt) phase = 'battle';
    return phase === 'battle';
  }

  return {
    show() { show('同じWi-Fiで対戦します。ホストが決めた4桁の部屋番号を入力してください。'); roomField.focus(); },
    stop() { stop(); menu.hidden = true; },
    send(type, data) { connection?.send(type, data); },
    now: () => connection?.now() ?? Date.now(),
    sync(now, input) {
      const match = replica?.render(now, seat, input);
      if (debug && match && Number.isInteger(appliedInput) && appliedInput !== displayedInput) {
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
      nextInput = now + INPUT_INTERVAL;
      return true;
    },
  };
}
