'use strict';
(() => {
  const setting = 'forest-shared-journal';
  const dialog = $('#sync-dialog');
  const form = $('#sync-form');
  const serverInput = $('#sync-server');
  const keyInput = $('#sync-key');
  const status = $('#sync-status');
  const actions = $('#sync-connected');
  const conflictActions = $('#sync-conflict');
  const loopback = /^https?:$/.test(location.protocol) && ['localhost', '127.0.0.1'].includes(location.hostname);
  const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
  let connection = readConnection();
  let conflict = null, busy = false, timer, opener;

  function serverOrigin(value) {
    const url = new URL(value);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if ((!localHttp && url.protocol !== 'https:') || url.username || url.password ||
        url.search || url.hash || url.pathname !== '/') throw Error('Укажіть адресу сервера HTTPS без шляху.');
    return url.origin;
  }

  function readConnection() {
    try {
      const config = JSON.parse(readLocal(setting) || 'null');
      if (!config || !tokenPattern.test(config.key)) return null;
      return { ...config, server: serverOrigin(config.server) };
    } catch { return null; }
  }

  function saveConnection(next) {
    localStorage.setItem(setting, JSON.stringify(next));
    connection = next;
  }

  function say(message, kind = '') {
    if (status.textContent !== message) status.textContent = message;
    status.dataset.kind = kind;
  }

  function renderControls() {
    form.hidden = Boolean(connection);
    actions.hidden = !connection;
    conflictActions.hidden = conflict === null;
    dialog.setAttribute('aria-busy', String(busy));
    for (const control of dialog.querySelectorAll('form input, form button, .sync-actions button')) {
      control.disabled = busy;
    }
    const label = conflict !== null ? 'Конфлікт спільного журналу' : connection ? 'Спільний журнал підключено' : 'Журнал на пристрої';
    $('#sync-sidebar').textContent = label;
    $('#tools-sync small').textContent = connection ? label : 'Підключення й синхронізація';
  }

  async function fingerprint(value) {
    if (!crypto.subtle) throw Error('Відкрийте застосунок через HTTPS для синхронізації.');
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function request(config, method, data, knownRevision = null) {
    const url = new URL('/api/journal', config.server);
    if (Number.isSafeInteger(knownRevision)) url.searchParams.set('revision', knownRevision);
    const headers = { Authorization: 'Bearer ' + config.key };
    if (data) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method, headers, body: data ? JSON.stringify(data) : undefined,
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
    });
    if (response.status === 204 && method === 'GET') return null;
    const result = await response.json().catch(() => null);
    if (response.status === 409) return { race: true };
    if (!response.ok || !Number.isSafeInteger(result?.revision) || result.revision < 0) {
      throw Error(result?.error || 'Сервер журналу недоступний. Перевірте його адресу.');
    }
    if (method === 'GET') result.journal = C.validate(result.journal);
    return result;
  }

  const hasRecords = journal => journal.points.length > 0 || journal.log.length > 0 || journal.baseSet;

  async function synchronize({ candidate, choice, expected } = {}) {
    const config = candidate || connection;
    if (!config || busy) return;
    if (!navigator.onLine || fieldMode) {
      say('Синхронізація на паузі. Записи залишаються на пристрої.');
      return;
    }
    if (!storageOK || $('#editor').open) {
      say('Завершіть редагування або відновіть локальний журнал, щоб синхронізувати записи.');
      return;
    }

    busy = true;
    renderControls();
    say('Перевіряємо журнал…');
    const originalConnection = connection;
    const before = journalRevision;
    const local = C.validate(state);
    let retry = false;
    try {
      const localHash = await fingerprint(JSON.stringify(local));
      const remote = await request(config, 'GET', null, candidate || choice ? null : config.revision);
      if (connection !== originalConnection || readLocal(KEY) !== before || fieldMode || $('#editor').open) {
        retry = Boolean(connection);
        return;
      }
      if (candidate) {
        saveConnection(config);
        keyInput.value = '';
      }

      const freshRevision = remote?.revision ?? config.revision;
      const active = connection;
      const remoteHash = remote ? await fingerprint(JSON.stringify(remote.journal)) : config.hash;
      if (active !== connection || readLocal(KEY) !== before || !navigator.onLine || fieldMode || $('#editor').open) {
        retry = Boolean(connection);
        return;
      }
      const synchronized = () => {
        conflict = null;
        saveConnection({ ...config, revision: freshRevision, hash: remoteHash });
        say('Записи синхронізовано.');
      };
      const setConflict = () => {
        conflict = freshRevision;
        say('Локальна і серверна копії різняться. Виберіть, яку копію зберегти.', 'error');
      };
      if (choice && expected !== freshRevision) return setConflict();
      if (localHash === remoteHash) return synchronized();
      if (choice === 'pull' || (remote && (localHash === config.hash || (!config.hash && !hasRecords(local))))) {
        if (choice === 'pull' && !await downloadFile(JSON.stringify(local, null, 2), 'forest-before-sync.json', 'application/json')) return;
        if (active !== connection || readLocal(KEY) !== before || fieldMode || $('#editor').open) {
          retry = true;
          return;
        }
        if (!commit(remote.journal, '', before)) throw Error('Не вдалося зберегти серверну копію на пристрої.');
        return synchronized();
      }
      if (choice === 'push' || !remote || (!config.hash && !hasRecords(remote.journal))) {
        const result = await request(config, 'PUT', { revision: freshRevision, journal: local });
        if (result.race) {
          retry = true;
          return;
        }
        if (connection?.server !== config.server || connection?.key !== config.key) return;
        conflict = null;
        saveConnection({ ...config, revision: result.revision, hash: localHash });
        say('Записи синхронізовано.');
        return;
      }
      setConflict();
    } catch (error) {
      const message = error.name === 'TimeoutError' || error instanceof TypeError
        ? 'Сервер не відповідає. Перевірте підключення й адресу.' : error.message;
      say(message, 'error');
    } finally {
      busy = false;
      renderControls();
      if (retry || readLocal(KEY) !== before) schedule();
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (connection && !document.hidden) timer = setTimeout(() => { void synchronize(); }, 900);
  }

  const open = trigger => {
    opener = trigger;
    if (!connection) serverInput.value = loopback || (location.protocol === 'https:' && !window.ForestNative?.isNative)
      ? location.origin : '';
    renderControls();
    dialog.showModal();
  };
  $('#sync-open').onclick = event => open(event.currentTarget);
  $('#tools-sync').onclick = () => {
    $('#tools-dialog').close();
    open($('#mobile-menu'));
  };
  $('#sync-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => opener?.focus());
  form.onsubmit = event => {
    event.preventDefault();
    try {
      const server = serverOrigin(serverInput.value.trim()), key = keyInput.value.trim();
      if (!tokenPattern.test(key)) throw Error('Вставте повний ключ журналу, виданий адміністратором.');
      void synchronize({ candidate: { server, key, revision: null, hash: null } });
    } catch (error) { say(error.message, 'error'); }
  };
  $('#sync-now').onclick = () => { void synchronize(); };
  $('#sync-disconnect').onclick = () => {
    try {
      localStorage.removeItem(setting);
      connection = null;
      conflict = null;
      say('Пристрій від’єднано. Локальні записи доступні.');
    } catch { say('Не вдалося змінити налаштування пристрою.', 'error'); }
    renderControls();
    if (!connection) serverInput.focus();
  };
  for (const [choice, message] of [
    ['pull', 'Серверна копія замінить локальну. Перед заміною буде завантажено резервну копію.'],
    ['push', 'Локальна копія замінить спільний журнал для всіх під’єднаних пристроїв.'],
  ]) {
    $('#sync-' + choice).onclick = async () => {
      const expected = conflict;
      if (expected !== null && await askConfirm(message)) await synchronize({ choice, expected });
    };
  }
  for (const event of ['journal-changed', 'online', 'offline', 'field-mode-changed']) window.addEventListener(event, schedule);
  $('#editor').addEventListener('close', schedule);
  document.addEventListener('visibilitychange', schedule);
  window.addEventListener('storage', event => {
    if (event.key !== setting) return;
    connection = readConnection();
    conflict = null;
    if (!connection) say('Спільний журнал не підключено.');
    renderControls();
    schedule();
  });
  setInterval(() => { if (!document.hidden) schedule(); }, 30000);
  renderControls();
  schedule();
})();
