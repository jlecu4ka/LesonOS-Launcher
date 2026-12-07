const $ = id => document.getElementById(id)

let appState = {
  version: '1.0.5',
  totalRamMb: 8192,
  settings: {},
  selectedServer: 'LesonOS-Main-RU',
  selectedAccount: null,
  accounts: {},
  servers: [],
  news: [],
  running: false
}

function showToast(msg, duration = 3400) {
  const t = $('toast')
  t.textContent = msg
  t.classList.add('show')
  clearTimeout(t._tm)
  t._tm = setTimeout(() => t.classList.remove('show'), duration)
}

function appendLog(line) {
  const box = $('consoleBox')
  if (!box) return
  box.textContent += '\n' + line.trimEnd()
  if (box.textContent.length > 60000) {
    box.textContent = box.textContent.slice(-40000)
  }
  box.scrollTop = box.scrollHeight
}

function switchTab(tab) {
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tab))
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`))
}

function renderAccount() {
  const acc = appState.selectedAccount
  if (!acc) {
    $('userName').textContent = 'Не авторизован'
    $('userRank').textContent = 'ГОСТЬ'
    $('userCoins').style.display = 'none'
    $('userAvatar').src = 'https://leson-os.online/get_avatar.php?username=Steve'
  } else {
    $('userName').textContent = acc.displayName || acc.username
    $('userRank').textContent = (acc.rank || 'default').toUpperCase()
    if (acc.type === 'lesonos') {
      $('userCoins').textContent = `${acc.coins || 0} LC`
      $('userCoins').style.display = 'inline'
    } else {
      $('userCoins').style.display = 'none'
    }
    $('userAvatar').src = acc.avatar || `https://leson-os.online/get_avatar.php?username=${encodeURIComponent(acc.username)}`
  }
  renderSavedAccounts()
}

function renderSavedAccounts() {
  const list = Object.values(appState.accounts || {})
  const wrap = $('savedAccsWrap')
  const el = $('savedAccsList')
  if (!list.length) {
    wrap.style.display = 'none'
    return
  }
  wrap.style.display = 'block'
  el.innerHTML = ''
  list.forEach(a => {
    const row = document.createElement('div')
    row.className = 'saved-row'
    const active = appState.selectedAccount && appState.selectedAccount.uuid === a.uuid
    row.innerHTML = `
      <span><b>${a.displayName}</b> <small style="color:#a1a1aa">(${a.type === 'microsoft' ? 'MS' : 'LesonOS'})</small></span>
      <span style="display:flex;gap:6px;">
        ${active ? '<small style="color:#00E676;font-weight:700;">Активен</small>' : '<button class="btn secondary sm act-sel">Выбрать</button>'}
        <button class="btn danger sm act-del">✕</button>
      </span>
    `
    const sel = row.querySelector('.act-sel')
    if (sel) sel.onclick = async () => {
      const r = await window.lesonAPI.selectAccount(a.uuid)
      appState.selectedAccount = r.account
      appState.accounts = r.accounts
      renderAccount()
      closeAuthModal()
    }
    row.querySelector('.act-del').onclick = async () => {
      const r = await window.lesonAPI.logoutAccount(a.uuid)
      appState.selectedAccount = r.account
      appState.accounts = r.accounts
      renderAccount()
    }
    el.appendChild(row)
  })
}

function getActiveServerObj() {
  return appState.servers.find(s => s.id === appState.selectedServer)
    || appState.servers.find(s => s.mainServer)
    || appState.servers[0]
    || {
      id: 'LesonOS-Main-RU',
      name: 'LesonOS-MC • Основной (RU)',
      description: 'Прямое подключение для РФ и СНГ. Vanilla+, Анархия, Хаб, GunGame и Мини-игры.',
      version: '26.3',
      address: 'leson-os.online',
      javaMajor: 25
    }
}

function renderHeroAndServers() {
  const srv = getActiveServerObj()
  $('heroServerName').textContent = srv.name
  $('heroServerDesc').textContent = srv.description || ''
  $('heroAddr').textContent = srv.address || 'leson-os.online'
  $('heroVer').textContent = `MC ${srv.version || '26.3'}`
  $('heroJava').textContent = `Java ${srv.javaMajor || 25}+`
  $('heroRam').textContent = `${appState.settings.ramMax || 4096} МБ`

  const grid = $('serversGrid')
  grid.innerHTML = ''
  appState.servers.forEach(s => {
    const card = document.createElement('div')
    card.className = 'srv-card' + (s.id === srv.id ? ' selected' : '')
    card.innerHTML = `
      <div class="srv-top">
        <div class="srv-name">${s.name}</div>
        <span class="srv-ver">MC ${s.version}</span>
      </div>
      <div class="srv-desc">${s.description || ''}</div>
      <div class="srv-addr">🌐 ${s.address} · Java ${s.javaMajor}+</div>
    `
    card.onclick = async () => {
      appState.selectedServer = s.id
      await window.lesonAPI.selectServer(s.id)
      renderHeroAndServers()
      showToast(`Выбран профиль: ${s.name}`)
      switchTab('play')
    }
    grid.appendChild(card)
  })
}

function renderNews() {
  const items = appState.news || []
  const home = $('homeNewsGrid')
  const full = $('fullNewsList')
  if (!items.length) {
    home.innerHTML = '<div class="glass-card dim">Новости пока не загружены</div>'
    full.innerHTML = '<div class="glass-card dim">Новости пока не загружены</div>'
    return
  }
  const makeCard = n => {
    const c = document.createElement('div')
    c.className = 'news-card'
    c.innerHTML = `
      <span class="news-tag">${n.tag || 'Обновление'}</span>
      <div class="news-title">${n.title}</div>
      <div class="news-body">${n.body}</div>
    `
    c.onclick = () => window.lesonAPI.openExternal(n.link || 'https://leson-os.online')
    return c
  }
  home.innerHTML = ''
  items.slice(0, 3).forEach(n => home.appendChild(makeCard(n)))
  full.innerHTML = ''
  items.forEach(n => full.appendChild(makeCard(n)))
}

function renderSettings() {
  const s = appState.settings
  const maxAllowed = Math.min(24576, Math.max(4096, Math.floor(appState.totalRamMb / 512) * 512 - 1024))
  $('ramTotalHint').textContent = `Всего на ПК: ${(appState.totalRamMb / 1024).toFixed(1)} ГБ`
  $('rngRamMax').max = maxAllowed
  $('rngRamMax').value = Math.min(maxAllowed, s.ramMax || 4096)
  $('rngRamMin').value = Math.min(s.ramMin || 2048, Number($('rngRamMax').value))
  $('lblRamMax').textContent = `${$('rngRamMax').value} МБ`
  $('lblRamMin').textContent = `${$('rngRamMin').value} МБ`
  $('inpWidth').value = s.resWidth || 1280
  $('inpHeight').value = s.resHeight || 720
  $('chkFullscreen').checked = !!s.fullscreen
  $('chkAutoConnect').checked = s.autoConnect !== false
  $('chkHideLaunch').checked = s.hideOnLaunch !== false
  $('inpJava').value = s.javaPath || ''
  $('inpJvmOpts').value = s.jvmOpts || ''
}

function openAuthModal() {
  $('authModal').style.display = 'flex'
  $('authError').textContent = ''
  $('msError').textContent = ''
  $('twofaBlock').style.display = 'none'
  $('loginCode').value = ''
}

function closeAuthModal() {
  $('authModal').style.display = 'none'
}

async function refreshStatus() {
  const st = await window.lesonAPI.getServerStatus()
  const dot = $('statusDot')
  const txt = $('statusText')
  const on = !!(st && (st.online === true || st.status === 'online' || Number(st.players) >= 0 && st.online !== false))
  if (on) {
    dot.classList.add('on')
    const cur = st.players ?? st.online_players ?? 0
    const mx = st.max ?? st.max_players ?? 500
    txt.textContent = `leson-os.online · Онлайн: ${cur}/${mx}`
  } else {
    dot.classList.remove('on')
    txt.textContent = 'leson-os.online · Оффлайн'
  }
}

async function refreshNews() {
  appState.news = await window.lesonAPI.getNews()
  renderNews()
}

function setPlayingUI(running) {
  appState.running = running
  $('btnPlay').disabled = running
  $('btnPlayText').textContent = running ? '● ИГРА ЗАПУЩЕНА' : '▶ ИГРАТЬ'
  if (!running) {
    setTimeout(() => { $('progressWrap').style.display = 'none' }, 1500)
  }
}

// Event wiring
$('btnMin').onclick = () => window.lesonAPI.minimize()
$('btnMax').onclick = () => window.lesonAPI.maximize()
$('btnClose').onclick = () => window.lesonAPI.close()

document.querySelectorAll('.nav-item').forEach(b => {
  b.onclick = () => switchTab(b.dataset.tab)
})
document.querySelectorAll('.ql-btn').forEach(b => {
  b.onclick = () => window.lesonAPI.openExternal(b.dataset.url)
})

$('btnPickProfile').onclick = () => switchTab('servers')
$('btnAllNews').onclick = () => switchTab('news')
$('btnOpenFolder').onclick = () => window.lesonAPI.openGameFolder(getActiveServerObj().id)
$('btnOpenDataDir').onclick = () => window.lesonAPI.openGameFolder('')
$('btnClearLogs').onclick = () => { $('consoleBox').textContent = '[LesonOS Launcher] Логи очищены.' }
$('btnSwitchAcc').onclick = openAuthModal
$('btnCloseAuth').onclick = closeAuthModal
$('lnkRegister').onclick = e => { e.preventDefault(); window.lesonAPI.openExternal('https://leson-os.online') }

$('tabAuthLeson').onclick = () => {
  $('tabAuthLeson').classList.add('active')
  $('tabAuthMs').classList.remove('active')
  $('formLesonLogin').style.display = 'block'
  $('formMsLogin').style.display = 'none'
}
$('tabAuthMs').onclick = () => {
  $('tabAuthMs').classList.add('active')
  $('tabAuthLeson').classList.remove('active')
  $('formMsLogin').style.display = 'block'
  $('formLesonLogin').style.display = 'none'
}

$('formLesonLogin').onsubmit = async e => {
  e.preventDefault()
  $('authError').textContent = ''
  $('btnSubmitLogin').disabled = true
  try {
    const res = await window.lesonAPI.loginLeson({
      username: $('loginUser').value.trim(),
      password: $('loginPass').value,
      code: $('loginCode').value.trim()
    })
    if (res.success) {
      appState.selectedAccount = res.account
      appState.accounts = res.accounts
      renderAccount()
      closeAuthModal()
      showToast(`Добро пожаловать, ${res.account.displayName}!`)
    } else if (res.require_2fa) {
      $('twofaBlock').style.display = 'block'
      $('twofaLabel').textContent = res.method === 'totp'
        ? 'Код из Google Authenticator / TOTP'
        : `Код из письма (${res.email_masked || 'Email'})`
      $('authError').textContent = res.message || 'Введите код 2FA'
      $('loginCode').focus()
    } else {
      $('authError').textContent = res.message || 'Ошибка входа'
    }
  } catch (err) {
    $('authError').textContent = err.message || 'Нет связи с leson-os.online'
  } finally {
    $('btnSubmitLogin').disabled = false
  }
}

$('btnMsAuth').onclick = async () => {
  $('msError').textContent = ''
  $('btnMsAuth').disabled = true
  try {
    const res = await window.lesonAPI.loginMicrosoft()
    if (res.success) {
      appState.selectedAccount = res.account
      appState.accounts = res.accounts
      renderAccount()
      closeAuthModal()
      showToast(`Microsoft вход выполнен: ${res.account.displayName}`)
    }
  } catch (err) {
    $('msError').textContent = err.message || 'Ошибка авторизации Microsoft'
  } finally {
    $('btnMsAuth').disabled = false
  }
}

$('btnPlay').onclick = async () => {
  if (!appState.selectedAccount) {
    openAuthModal()
    showToast('Сначала войдите в аккаунт LesonOS')
    return
  }
  const srv = getActiveServerObj()
  $('progressWrap').style.display = 'block'
  $('progressFill').style.width = '4%'
  $('progressMsg').textContent = 'Подготовка к запуску...'
  $('progressPct').textContent = '4%'
  $('btnPlay').disabled = true
  try {
    await window.lesonAPI.launch(srv.id)
  } catch (err) {
    showToast(`Ошибка запуска: ${err.message || err}`, 6000)
    appendLog(`[ERROR] ${err.message || err}`)
    setPlayingUI(false)
  }
}

$('rngRamMax').oninput = () => {
  const mx = Number($('rngRamMax').value)
  $('lblRamMax').textContent = `${mx} МБ`
  if (Number($('rngRamMin').value) > mx) {
    $('rngRamMin').value = mx
    $('lblRamMin').textContent = `${mx} МБ`
  }
}
$('rngRamMin').oninput = () => {
  const mn = Math.min(Number($('rngRamMin').value), Number($('rngRamMax').value))
  $('rngRamMin').value = mn
  $('lblRamMin').textContent = `${mn} МБ`
}

$('btnPickJava').onclick = async () => {
  const p = await window.lesonAPI.pickJava()
  if (p) $('inpJava').value = p
}

$('btnSaveSettings').onclick = async () => {
  const patch = {
    ramMax: Number($('rngRamMax').value),
    ramMin: Number($('rngRamMin').value),
    resWidth: Number($('inpWidth').value) || 1280,
    resHeight: Number($('inpHeight').value) || 720,
    fullscreen: $('chkFullscreen').checked,
    autoConnect: $('chkAutoConnect').checked,
    hideOnLaunch: $('chkHideLaunch').checked,
    javaPath: $('inpJava').value.trim(),
    jvmOpts: $('inpJvmOpts').value.trim()
  }
  appState.settings = await window.lesonAPI.saveSettings(patch)
  renderHeroAndServers()
  showToast('Настройки сохранены!')
}

$('btnClearCache').onclick = async () => {
  await window.lesonAPI.clearCache()
  showToast('Кэш версий и библиотек очищен. Файлы загрузятся заново при старте.')
}

$('btnRefreshDistro').onclick = async () => {
  try {
    appState.servers = await window.lesonAPI.refreshDistro()
    renderHeroAndServers()
    showToast('Список профилей обновлён!')
  } catch {
    showToast('Не удалось обновить список профилей')
  }
}

$('btnReloadNews').onclick = () => refreshNews().then(() => showToast('Новости обновлены'))
$('btnCheckUpd').onclick = () => window.lesonAPI.checkUpdates().then(() => showToast('Проверка обновлений...'))

// Main process listeners
window.lesonAPI.onProgress(d => {
  $('progressWrap').style.display = 'block'
  $('progressMsg').textContent = d.message || ''
  $('progressPct').textContent = `${d.percent || 0}%`
  $('progressFill').style.width = `${d.percent || 0}%`
})
window.lesonAPI.onLog(d => appendLog(d.text || ''))
window.lesonAPI.onGameState(d => setPlayingUI(!!d.running))
window.lesonAPI.onUpdateEvent(ev => {
  if (ev.type === 'available') showToast(`Доступно обновление v${ev.version}, загружаем...`, 5000)
  else if (ev.type === 'downloaded') {
    showToast(`Обновление v${ev.version} готово! Перезапуск через 3 сек...`, 4000)
    setTimeout(() => window.lesonAPI.installUpdate(), 3000)
  } else if (ev.type === 'none') showToast('У вас установлена последняя версия лаунчера!')
})

// Bootstrap
;(async () => {
  const boot = await window.lesonAPI.getBootstrap()
  appState = { ...appState, ...boot }
  $('verPill').textContent = `v${boot.version}`
  renderAccount()
  renderHeroAndServers()
  renderSettings()
  setPlayingUI(boot.running)
  if (!boot.selectedAccount) openAuthModal()
  refreshStatus()
  refreshNews()
  setInterval(refreshStatus, 30000)
})()


// === v1.0.5: Website-Synced Seasonal Themes (Summer = stock orange!) + Profile Tab ===
(function initLauncherSeasonalTheme() {
  const now = new Date();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  let theme = 'default';
  if ((m === 12 && d >= 18) || (m === 1 && d <= 14)) theme = 'newyear';
  else if (m === 12 || m === 1 || m === 2) theme = 'winter';
  else if (m >= 3 && m <= 5) theme = 'spring';
  else if (m >= 6 && m <= 8) theme = 'default'; // Summer uses stock orange!
  else if (m === 10 && d >= 20) theme = 'halloween';
  else if (m >= 9 && m <= 11) theme = 'autumn';

  if (theme !== 'default') document.body.classList.add('season-' + theme);

  // Subtle GPU-light seasonal particle canvas (30 FPS)
  if (['winter', 'newyear', 'spring', 'autumn', 'halloween'].includes(theme)) {
    const cv = document.createElement('canvas');
    cv.id = 'launcherAmbientCanvas';
    document.body.prepend(cv);
    const ctx = cv.getContext('2d');
    const resize = () => { cv.width = window.innerWidth; cv.height = window.innerHeight; };
    resize();
    window.addEventListener('resize', resize);
    const palette = theme === 'spring' ? ['#f9a8d4', '#fbcfe8', '#6ee7b7']
      : (theme === 'autumn' || theme === 'halloween') ? ['#fb923c', '#f59e0b', '#a855f7']
      : ['#ffffff', '#e0f2fe', '#bae6fd'];
    const pts = Array.from({ length: 42 }, () => ({
      x: Math.random() * cv.width, y: Math.random() * cv.height,
      r: 1.5 + Math.random() * 2.6, vy: 0.45 + Math.random() * 0.9,
      vx: (Math.random() - 0.5) * 0.5, c: palette[Math.floor(Math.random() * palette.length)]
    }));
    let last = 0;
    const loop = (t) => {
      if (!document.hidden && t - last >= 33) {
        last = t;
        ctx.clearRect(0, 0, cv.width, cv.height);
        for (const p of pts) {
          p.y += p.vy; p.x += p.vx + Math.sin(p.y * 0.015) * 0.3;
          if (p.y > cv.height + 10) { p.y = -8; p.x = Math.random() * cv.width; }
          if (p.x > cv.width + 10) p.x = -8;
          if (p.x < -10) p.x = cv.width + 8;
          ctx.fillStyle = p.c;
          ctx.globalAlpha = 0.62;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
        }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // Sync dynamic version badge + Profile panel
  setTimeout(() => {
    const vp = document.getElementById('verPill');
    if (vp && appState.version) vp.textContent = 'v' + appState.version;
    const syncProf = async () => {
      const acc = appState.selectedAccount;
      if (!acc) return;
      const nick = acc.displayName || acc.username || 'Игрок';
      const elN = document.getElementById('profNick');
      const elR = document.getElementById('profRankBadge');
      const elC = document.getElementById('profCoins');
      const elA = document.getElementById('profBigAvatar');
      if (elN) elN.textContent = nick;
      if (elR) elR.textContent = (acc.rank || 'default').toUpperCase();
      if (elC) elC.textContent = (acc.coins || 0) + ' LC';
      if (elA) elA.src = `https://leson-os.online/get_avatar.php?u=${encodeURIComponent(nick)}`;
      try {
        const res = await fetch(`https://leson-os.online/activity_api.php?action=leaderboard&limit=50`).then(r => r.json());
        const me = (res.leaderboard || []).find(x => x.username.toLowerCase() === nick.toLowerCase());
        const elAct = document.getElementById('profActivity');
        if (elAct) elAct.textContent = me ? `${me.points} ⚡ (#${me.pos})` : '0 ⚡';
      } catch (_) {}
    };
    syncProf();
    document.querySelector('[data-tab="profile"]')?.addEventListener('click', syncProf);
    document.getElementById('btnOpenWebProfile')?.addEventListener('click', () => {
      const acc = appState.selectedAccount;
      const u = acc ? encodeURIComponent(acc.displayName || acc.username) : '';
      window.api?.openExternal?.(`https://leson-os.online/#profile${u ? '?u=' + u : ''}`);
    });
    document.getElementById('btnOpenShadersDir')?.addEventListener('click', () => {
      window.api?.openInstanceDir?.() || window.api?.openDataDir?.();
      showToast('Открой папку shaderpacks внутри клиента для шейдеров Iris!');
    });
  }, 600);
})();
