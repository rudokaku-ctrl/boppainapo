import { connectLan, localServerOrigin } from './lan-client.js';
import { createReplica, decodeReplay, decodeReport, findCharacter, LAN_HOST, LAN_PORT, validRoomCode } from './lan-state.js';
import { createSpecialIntro } from './special-intro.js';
import { INPUT_INTERVAL } from './lan-prediction.js';
import { onlineOrigin, onlineRequest, queueTicket } from './online-client.js';

export function createLanSession({ onLobby, onStart, onCombat, onIntro, onKo, onScore, onVictory, onPause, onRoster,
  onDisconnect, onInterrupted, onWaiting }) {
  let debug, connection, replica, seat = 0, nextInput = 0;
  let sentInput, sentAt = 0;
  let startAt = 0, waiting = false;
  let phase = 'waiting', appliedInput, displayedInput;
  let endpoint, reconnectTimer, reconnectUntil = 0;
  let online = false, search = null, pending, poll;
  const byId = id => document.getElementById(id);
  const menu = byId('lan-menu');
  const status = byId('lan-status');
  const actions = byId('lan-actions');
  const invite = byId('lan-invite');
  const host = byId('lan-host');
  const address = byId('lan-address');
  const roomField = byId('lan-room');
  const onlineActions = byId('online-actions');
  const onlineInvite = byId('online-invite');
  const onlineForm = byId('online-form');
  const onlineField = byId('online-room');
  const cancel = byId('online-cancel');
  const show = message => {
    menu.hidden = false;
    status.textContent = message;
    byId('lan-heading').textContent = online ? 'オンライン対戦' : 'ローカル対戦';
    actions.hidden = online || waiting;
    onlineActions.hidden = !online || waiting;
    cancel.hidden = !online || !waiting;
  };
  const stop = () => {
    connection?.close();
    connection = replica = null;
    clearTimeout(reconnectTimer);
    endpoint = null;
    pending?.abort();
    pending = null;
    clearTimeout(poll);
    if (search) void onlineRequest(search.origin, 'match/cancel', { ticket: search.ticket }).catch(() => {});
    search = null;
    waiting = false;
    phase = 'waiting';
    invite.hidden = true;
    onlineInvite.hidden = true;
  };
  const fail = (message, title = false) => {
    stop();
    if (title) menu.hidden = true;
    else show(message);
    onDisconnect(title ? message : '');
  };

  function waitingForGuest(message) {
    phase = 'waiting';
    waiting = true;
    if (online) {
      onlineInvite.hidden = endpoint.kind !== 'room';
      byId('online-code').textContent = endpoint.id;
    }
    show(message);
  }

  function receive(message) {
    switch (message.type) {
      case 'error': fail(message.message); break;
      case 'disconnected': {
        const ended = { expired: '部屋の有効期限が切れました。', server: 'サーバーとの通信が切れました。',
          timeout: '再接続を待ちましたが、通信が戻りませんでした。' }[message.reason];
        fail(ended ?? (message.seat === 0 ? 'ホストが退出しました。' : 'ゲストが退出しました。'),
          online && seat === 1 && message.seat === 0 && !ended);
        break;
      }
      case 'guest-left':
        onWaiting();
        waitingForGuest('ゲストが退出しました。新しい参加を待っています。');
        break;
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
        sentInput = undefined;
        break;
      case 'connected': {
        endpoint.token = message.token;
        seat = message.seat;
        debug = message.debug === true;
        endpoint.kind = message.kind;
        if (online) {
          if (search) {
            void onlineRequest(search.origin, 'match/cancel', { ticket: search.ticket }).catch(() => {});
            search = null;
          }
          connection.clock(false);
          waitingForGuest(seat ? 'ホストに接続しました。' : '相手の接続を待っています。');
          if (seat) onlineInvite.hidden = true;
          break;
        }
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
        if (message.seats.every(peer => peer && peer.connected !== false)) {
          if (['waiting', 'selection', 'ready'].includes(phase)) phase = message.seats[seat].ready ? 'ready' : 'selection';
          menu.hidden = true;
          onLobby(message, seat, online, endpoint.kind);
        } else if (online && endpoint.kind === 'random') {
          waitingForGuest('マッチしました。相手の接続を待っています。');
        }
        break;
      case 'start': {
        if (online) connection.clock(true);
        const ids = message.characters.map(findCharacter);
        replica = createReplica(ids);
        replica.push(message.state, performance.now(), true);
        startAt = message.startAt;
        nextInput = 0;
        sentInput = undefined;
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
      case 'idle': if (online) connection.clock(false); break;
      case 'pause': phase = 'paused'; replica.render(performance.now()); onPause(message.seat === seat ? 'own' : 'peer'); break;
      case 'resume': phase = 'battle'; sentInput = undefined; onPause(null); break;
      case 'roster': phase = 'selection'; if (online) connection.clock(false); onRoster(); break;
    }
  }

  function open(origin, type, id, ticket) {
    if (connection) return;
    waiting = true;
    endpoint = { origin, id };
    show(online ? 'オンライン対戦に接続しています。'
      : '接続しています。ブラウザに表示されたら、ローカルネットワークへのアクセスを許可してください。');
    try {
      connection = connectLan(origin, type, id, receive, connected => {
        if (connected && recover()) return;
        fail(connected ? '通信が切れました。もう一度接続してください。'
        : online ? '部屋に接続できません。接続の期限切れや通信状態を確認してください。'
        : type === 'create' ? 'ホストPCでLANサーバーを起動し、Chromeでローカルネットワークへのアクセスを許可してください。'
          : '接続できません。同じWi-Fiに接続し、Chromeでローカルネットワークへのアクセスを許可してください。自動検出ができない場合は「接続先を指定」を使えます。');
      }, ticket, 0, online);
    } catch { fail('このブラウザで対戦に接続できませんでした。'); }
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
        }, connected => { if (!connected || !recover()) retry(); }, token, offset, online);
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

  const onlinePrompt = '部屋対戦かランダムマッチを選んでください。';
  function startOnline(path, random = false) {
    if (!online || waiting || connection) return;
    const origin = onlineOrigin();
    if (!origin) { show('オンライン対戦の接続先はまだ設定されていません。'); return; }
    const request = new AbortController();
    pending = request;
    waiting = true;
    show(random ? '相手を探しています…' : '部屋に接続しています…');
    if (random) search = { origin, ticket: queueTicket(), since: performance.now() };
    async function ask(action) {
      try {
        const room = await onlineRequest(origin, action, { ticket: search?.ticket, signal: request.signal });
        if (pending !== request) return;
        if (random && room.status === 'waiting') {
          if (performance.now() - search.since >= 25_000) show('相手を探しています。待機を続けるかキャンセルできます。');
          poll = setTimeout(() => ask('match/check'), 2200);
          return;
        }
        if (random && room.status === 'expired') { stop(); show('相手が見つかりませんでした。もう一度検索できます。'); return; }
        pending = null;
        open(origin, 'join', room.room?.id ?? room.id, room.room?.ticket ?? room.ticket);
      } catch (error) {
        if (pending !== request) return;
        stop();
        show(error.name === 'TimeoutError' || error instanceof TypeError
          ? 'オンラインサーバーに接続できませんでした。時間をおいてお試しください。' : error.message);
      }
    }
    void ask(path);
  }

  byId('online-room-mode').addEventListener('click', () => { onlineForm.hidden = false; onlineField.focus(); });
  byId('online-create').addEventListener('click', () => startOnline('rooms'));
  byId('online-random').addEventListener('click', () => startOnline('match/join', true));
  onlineForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!/^[1-9][0-9]{3}$/.test(onlineField.value.trim())) {
      show('部屋番号は1000〜9999の4桁で入力してください。');
      onlineField.focus();
      return;
    }
    startOnline(`rooms/${onlineField.value.trim()}/join`);
  });
  cancel.addEventListener('click', () => { stop(); show(onlinePrompt); });
  byId('online-copy').addEventListener('click', async () => {
    const code = byId('online-code').textContent;
    try { await navigator.clipboard.writeText(code); show('部屋番号をコピーしました。相手の接続を待っています。'); }
    catch { show(`部屋番号 ${code} を相手へ伝えてください。`); }
  });

  function started() {
    if (!connection) return false;
    if (phase === 'countdown' && connection.now() >= startAt) phase = 'battle';
    return phase === 'battle';
  }

  return {
    show(mode = 'lan') {
      online = mode === 'online';
      onlineForm.hidden = true;
      show(online ? onlinePrompt : '同じWi-Fiで対戦します。ホストが決めた4桁の部屋番号を入力してください。');
      (online ? byId('online-room-mode') : roomField).focus();
    },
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
      if (online && !immediate && !input.cancelDash && !input.special && sentInput && now - sentAt < 220
        && input.held.every((held, i) => held === sentInput.held[i])
        && Math.abs(input.yaw - sentInput.yaw) < 0.004 && Math.abs(input.pitch - sentInput.pitch) < 0.004) return;
      connection.input(input);
      sentInput = input;
      sentAt = now;
      nextInput = now + (online ? 34 : INPUT_INTERVAL);
      return true;
    },
  };
}
