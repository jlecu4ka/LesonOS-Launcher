const $ = id => document.getElementById(id)

let appState = {
  version: '',
  totalRamMb: 8192,
  settings: {},
  selectedServer: 'LesonOS-Main-RU',
  selectedAccount: null,
  accounts: {},
  servers: [],
  news: [],
  running: false,
  siteTheme: 'default',
  shaders: { enabled: false, activePack: '', packs: [], dir: '' },
  shaderCatalog: []
}

let activeTab = 'play'
let tabSwitchTimer = null
let profileRefreshInFlight = false
let lastProfileRefreshTs = 0

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return 'Папка'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`
}

function showToast(msg, duration = 3400) {
  const t = $('toast')
  if (!t) return
  t.textContent = msg
  t.classList.add('show')
  clearTimeout(t._tm)
  t._tm = setTimeout(() => t.classList.remove('show'), duration)
}

function appendLog(line) {
  const box = $('consoleBox')
  if (!box) return
  box.textContent += '\n' + String(line).trimEnd()
  if (box.textContent.length > 60000) {
    box.textContent = box.textContent.slice(-40000)
  }
  box.scrollTop = box.scrollHeight
}

// === SMOOTH TAB TRANSITIONS ===
function switchTab(tab) {
  if (!tab) return
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tab))
  const nextPanel = $(`tab-${tab}`)
  if (!nextPanel) return

  const curPanel = document.querySelector('.tab-panel.active')
  if (curPanel && curPanel !== nextPanel) {
    clearTimeout(tabSwitchTimer)
    document.querySelectorAll('.tab-panel.leaving').forEach(p => p.classList.remove('leaving'))
    curPanel.classList.remove('active')
    curPanel.classList.add('leaving')
    tabSwitchTimer = setTimeout(() => {
      curPanel.classList.remove('leaving')
      nextPanel.classList.add('active')
      const mc = $('mainContent')
      if (mc) mc.scrollTop = 0
    }, 115)
  } else {
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active', 'leaving'))
    nextPanel.classList.add('active')
  }

  activeTab = tab
  if (tab === 'profile') {
    renderProfileTab()
    if (Date.now() - lastProfileRefreshTs > 15000) {
      refreshProfileFromSite(false)
    }
  } else if (tab === 'shaders') {
    loadShaders()
  }
}

// === RANK BADGE STYLING ===
function getRankBadgeClass(rankId, rankLabel) {
  const key = String(rankId || rankLabel || 'default').toLowerCase()
  if (key.includes('owner') || key.includes('владел')) return 'rank-owner'
  if (key.includes('admin') || key.includes('админ')) return 'rank-admin'
  if (key.includes('god') || key.includes('бог')) return 'rank-god'
  if (key.includes('mod') || key.includes('модер') || key.includes('helper')) return 'rank-mod'
  if (key.includes('vip') || key.includes('prem') || key.includes('legend')) return 'rank-vip'
  if (key === 'guest' || key === 'гость') return 'rank-guest'
  return ''
}

function getRankDisplayLabel(acc) {
  if (!acc) return 'ГОСТЬ'
  const raw = String(acc.rank || '').trim()
  if (!raw || raw.toLowerCase() === 'default') return 'ИГРОК'
  if (raw.toLowerCase() === 'microsoft') return 'MICROSOFT'
  return raw.toUpperCase()
}

// === CRISP 2D MINECRAFT SKIN RENDERER ===
function renderSkinCanvas(canvas, skinUrl) {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingEnabled = false

  const drawPlaceholder = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    ctx.fillRect(48, 22, 48, 48)
    ctx.fillRect(48, 74, 48, 72)
    ctx.fillRect(24, 74, 20, 72)
    ctx.fillRect(100, 74, 20, 72)
    ctx.fillRect(48, 150, 22, 72)
    ctx.fillRect(74, 150, 22, 72)
  }

  if (!skinUrl) {
    drawPlaceholder()
    return
  }

  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.onload = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingEnabled = false
    const s = 6 // 1 skin pixel = 6 canvas px (head 8x8 -> 48x48)
    const cx = Math.floor(canvas.width / 2)
    const topY = 18
    const is64 = img.height >= 64
    const headX = cx - 4 * s
    const bodyX = cx - 4 * s
    const bodyY = topY + 8 * s + 2
    const legY = bodyY + 12 * s + 2

    // Subtle ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)'
    ctx.beginPath()
    ctx.ellipse(cx, legY + 12 * s + 4, 34, 7, 0, 0, Math.PI * 2)
    ctx.fill()

    // Base layer: Head, Torso, Right Arm, Left Arm, Right Leg, Left Leg
    ctx.drawImage(img, 8, 8, 8, 8, headX, topY, 8 * s, 8 * s)
    ctx.drawImage(img, 20, 20, 8, 12, bodyX, bodyY, 8 * s, 12 * s)
    ctx.drawImage(img, 44, 20, 4, 12, bodyX - 4 * s - 2, bodyY, 4 * s, 12 * s)
    if (is64) {
      ctx.drawImage(img, 36, 52, 4, 12, bodyX + 8 * s + 2, bodyY, 4 * s, 12 * s)
    } else {
      ctx.drawImage(img, 44, 20, 4, 12, bodyX + 8 * s + 2, bodyY, 4 * s, 12 * s)
    }
    ctx.drawImage(img, 4, 20, 4, 12, bodyX, legY, 4 * s, 12 * s)
    if (is64) {
      ctx.drawImage(img, 20, 52, 4, 12, bodyX + 4 * s, legY, 4 * s, 12 * s)
    } else {
      ctx.drawImage(img, 4, 20, 4, 12, bodyX + 4 * s, legY, 4 * s, 12 * s)
    }

    // Second overlay layer (Hat, Jacket, Sleeves, Pants)
    ctx.drawImage(img, 40, 8, 8, 8, headX - 2, topY - 2, 8 * s + 4, 8 * s + 4)
    if (is64) {
      ctx.drawImage(img, 20, 36, 8, 12, bodyX - 1, bodyY - 1, 8 * s + 2, 12 * s + 2)
      ctx.drawImage(img, 44, 36, 4, 12, bodyX - 4 * s - 3, bodyY - 1, 4 * s + 2, 12 * s + 2)
      ctx.drawImage(img, 52, 52, 4, 12, bodyX + 8 * s + 1, bodyY - 1, 4 * s + 2, 12 * s + 2)
      ctx.drawImage(img, 4, 36, 4, 12, bodyX - 1, legY - 1, 4 * s + 2, 12 * s + 2)
      ctx.drawImage(img, 4, 52, 4, 12, bodyX + 4 * s - 1, legY - 1, 4 * s + 2, 12 * s + 2)
    }
  }
  img.onerror = drawPlaceholder
  img.src = skinUrl
}

// === ACCOUNT & PROFILE SYNCHRONIZATION ===
function renderProfileTab() {
  const acc = appState.selectedAccount
  const elNick = $('profNick')
  const elRank = $('profRankBadge')
  const elType = $('profAccType')
  const elBio = $('profBio')
  const elReg = $('profRegDate')
  const elUuid = $('profUuidShort')
  const elCoins = $('profCoins')
  const elAct = $('profActivity')
  const elActSub = $('profActivitySub')
  const elPlaytime = $('profPlaytime')
  const elStreak = $('profStreakSub')
  const elAv = $('profBigAvatar')
  const elAvSrc = $('profAvatarSource')
  const elSkinTag = $('profSkinTag')
  const elSkinHint = $('profSkinHint')
  const skinCanvas = $('profSkinCanvas')

  if (!elNick) return

  if (!acc) {
    elNick.textContent = 'Не авторизован'
    elRank.textContent = 'ГОСТЬ'
    elRank.className = 'rank-badge rank-lg rank-guest'
    elType.textContent = 'Гость'
    elBio.textContent = 'Войдите в аккаунт LesonOS, чтобы синхронизировать ранг, баланс LeCoin, очки активности ⚡ и скин.'
    elReg.style.display = 'none'
    elUuid.style.display = 'none'
    elCoins.textContent = '0 LC'
    elAct.textContent = '—'
    elActSub.textContent = ''
    elPlaytime.textContent = '—'
    elStreak.textContent = ''
    elAv.src = 'https://leson-os.online/get_avatar.php?username=Steve'
    elAvSrc.style.display = 'none'
    elSkinTag.textContent = 'Стив'
    elSkinHint.textContent = 'Войдите в аккаунт для загрузки скина'
    renderSkinCanvas(skinCanvas, null)
    return
  }

  const nick = acc.displayName || acc.username || 'Игрок'
  const rankLabel = getRankDisplayLabel(acc)
  const rankCls = getRankBadgeClass(acc.rankId, acc.rank)

  elNick.textContent = nick
  elRank.textContent = rankLabel
  elRank.className = `rank-badge rank-lg ${rankCls}`.trim()
  elType.textContent = acc.type === 'microsoft' ? 'Microsoft Лицензия' : 'Аккаунт LesonOS'
  elBio.textContent = acc.bio ? acc.bio : 'Игрок сети серверов LesonOS-MC (leson-os.online)'

  if (acc.regDate) {
    elReg.textContent = `📅 С нами с ${acc.regDate}`
    elReg.style.display = 'inline'
  } else {
    elReg.style.display = 'none'
  }

  if (acc.uuid) {
    elUuid.textContent = `UUID: ${String(acc.uuid).slice(0, 8)}…`
    elUuid.style.display = 'inline'
  } else {
    elUuid.style.display = 'none'
  }

  elCoins.textContent = `${Number(acc.coins || 0).toLocaleString('ru-RU')} LC`

  const pts = acc.activityPoints
  if (typeof pts === 'number') {
    elAct.textContent = `${pts.toLocaleString('ru-RU')} ⚡`
    const parts = []
    if (acc.activityRank && acc.activityRank.name) {
      parts.push(`${acc.activityRank.icon || ''} ${acc.activityRank.name}`.trim())
    }
    if (acc.activityPos) parts.push(`#${acc.activityPos} в топе`)
    elActSub.textContent = parts.join(' · ')
  } else {
    elAct.textContent = '0 ⚡'
    elActSub.textContent = ''
  }

  if (typeof acc.playtimeHours === 'number' && acc.playtimeHours > 0) {
    elPlaytime.textContent = `${acc.playtimeHours} ч`
  } else if (typeof acc.serverMinutes === 'number' && acc.serverMinutes > 0) {
    elPlaytime.textContent = `${acc.serverMinutes} мин`
  } else {
    elPlaytime.textContent = '0 ч'
  }
  elStreak.textContent = acc.streakDays > 0 ? `🔥 Серия: ${acc.streakDays} дн.` : ''

  const avUrl = acc.avatar || `https://leson-os.online/get_avatar.php?username=${encodeURIComponent(nick)}`
  elAv.src = avUrl
  if (acc.hasUploadedAvatar) {
    elAvSrc.textContent = 'Аватар с сайта'
    elAvSrc.style.display = 'inline-block'
  } else if (acc.hasCustomSkin) {
    elAvSrc.textContent = 'Скин с сайта'
    elAvSrc.style.display = 'inline-block'
  } else {
    elAvSrc.style.display = 'none'
  }

  elSkinTag.textContent = acc.hasCustomSkin ? 'Скин с сайта' : 'Авто-скин'
  elSkinHint.textContent = acc.hasCustomSkin
    ? 'Отображается загруженный скин с leson-os.online'
    : 'Синхронизирован с сервером скинов leson-os.online'

  const skinUrl = acc.skinUrl || `https://leson-os.online/skin_api.php?mode=proxy&username=${encodeURIComponent(nick)}`
  renderSkinCanvas(skinCanvas, skinUrl)
}

function renderAccount() {
  const acc = appState.selectedAccount
  const rankEl = $('userRank')
  if (!acc) {
    $('userName').textContent = 'Не авторизован'
    rankEl.textContent = 'ГОСТЬ'
    rankEl.className = 'rank-badge rank-guest'
    $('userCoins').style.display = 'none'
    $('userAvatar').src = 'https://leson-os.online/get_avatar.php?username=Steve'
  } else {
    const nick = acc.displayName || acc.username
    $('userName').textContent = nick
    rankEl.textContent = getRankDisplayLabel(acc)
    rankEl.className = `rank-badge ${getRankBadgeClass(acc.rankId, acc.rank)}`.trim()
    if (acc.type === 'lesonos' || Number(acc.coins) > 0) {
      $('userCoins').textContent = `${Number(acc.coins || 0).toLocaleString('ru-RU')} LC`
      $('userCoins').style.display = 'inline'
    } else {
      $('userCoins').style.display = 'none'
    }
    $('userAvatar').src = acc.avatar || `https://leson-os.online/get_avatar.php?username=${encodeURIComponent(nick)}`
  }
  renderSavedAccounts()
  // Always keep Profile tab strictly synchronized with bottom-left account card!
  renderProfileTab()
}

async function refreshProfileFromSite(notify = false) {
  if (profileRefreshInFlight || !appState.selectedAccount) return
  profileRefreshInFlight = true
  try {
    const res = await window.lesonAPI.refreshProfile()
    lastProfileRefreshTs = Date.now()
    if (res && res.success && res.account) {
      appState.selectedAccount = res.account
      if (res.accounts) appState.accounts = res.accounts
      renderAccount()
      if (notify) showToast('Профиль синхронизирован с leson-os.online!')
    } else if (notify) {
      showToast(res?.message || 'Не удалось обновить профиль с сайта')
    }
  } catch {
    if (notify) showToast('Нет связи с leson-os.online')
  } finally {
    profileRefreshInFlight = false
  }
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
      <span><b>${escapeHtml(a.displayName)}</b> <small style="color:#a1a1aa">(${a.type === 'microsoft' ? 'MS' : 'LesonOS'})</small></span>
      <span style="display:flex;gap:6px;align-items:center;">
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
      refreshProfileFromSite(false)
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

// === SERVERS & HERO ===
function getActiveServerObj() {
  return appState.servers.find(s => s.id === appState.selectedServer)
    || appState.servers.find(s => s.mainServer)
    || appState.servers[0]
    || {
      id: 'LesonOS-Main-RU',
      name: 'LesonOS-MC • Основной (RU)',
      description: 'Прямое подключение для РФ и СНГ. Vanilla+, Анархия, Хаб, GunGame и Мини-игры (MC 26.3 + Fabric).',
      version: '26.3',
      address: 'leson-os.online',
      javaMajor: 25
    }
}

function renderHeroShaderBadge() {
  const el = $('heroShaderState')
  if (!el) return
  const sh = appState.shaders || {}
  if (sh.enabled && sh.activePack) {
    el.textContent = sh.activePack.replace(/\.zip$/i, '').replace(/[_+]+/g, ' ')
    el.style.color = 'var(--success)'
  } else if (sh.packs && sh.packs.length) {
    el.textContent = `Выкл (${sh.packs.length} шт.)`
    el.style.color = 'var(--text-dim)'
  } else {
    el.textContent = 'Не установлены'
    el.style.color = 'var(--text-dim)'
  }
}

function renderHeroAndServers() {
  const srv = getActiveServerObj()
  $('heroServerName').textContent = srv.name
  $('heroServerDesc').textContent = srv.description || ''
  $('heroAddr').textContent = srv.address || 'leson-os.online'
  $('heroVer').textContent = `MC ${srv.version || '26.3'} · Java ${srv.javaMajor || 25}+`
  $('heroRam').textContent = `${appState.settings.ramMax || 4096} МБ`
  renderHeroShaderBadge()

  const grid = $('serversGrid')
  grid.innerHTML = ''
  appState.servers.forEach(s => {
    const card = document.createElement('div')
    card.className = 'srv-card' + (s.id === srv.id ? ' selected' : '')
    card.innerHTML = `
      <div class="srv-top">
        <div class="srv-name">${escapeHtml(s.name)}</div>
        <span class="srv-ver">MC ${escapeHtml(s.version)}</span>
      </div>
      <div class="srv-desc">${escapeHtml(s.description || '')}</div>
      <div class="srv-addr">🌐 ${escapeHtml(s.address)} · Java ${escapeHtml(s.javaMajor)}+ · Fabric + FO + VoiceChat</div>
    `
    card.onclick = async () => {
      appState.selectedServer = s.id
      await window.lesonAPI.selectServer(s.id)
      renderHeroAndServers()
      loadShaders()
      showToast(`Выбран сервер: ${s.name}`)
      switchTab('play')
    }
    grid.appendChild(card)
  })
}

// === IRIS SHADERS MANAGER ===
async function loadShaders() {
  const srv = getActiveServerObj()
  try {
    const data = await window.lesonAPI.listShaders(srv.id)
    appState.shaders = data
    if (!appState.shaderCatalog.length) {
      appState.shaderCatalog = await window.lesonAPI.getShaderCatalog()
    }
    renderShadersUI()
    renderHeroShaderBadge()
  } catch (e) {
    showToast(`Ошибка чтения shaderpacks: ${e.message || e}`)
  }
}

function renderShadersUI() {
  const sh = appState.shaders || { enabled: false, activePack: '', packs: [], serverId: getActiveServerObj().id }
  const srv = getActiveServerObj()
  $('shaderServerLabel').textContent = `${srv.name} (${sh.serverId || srv.id})`
  $('shaderCount').textContent = String((sh.packs || []).length)

  const chk = $('chkShadersEnabled')
  const dot = $('shaderStatusDot')
  const title = $('shaderActiveTitle')
  const sub = $('shaderActiveSub')
  const lbl = $('shaderToggleLabel')

  const isOn = !!(sh.enabled && sh.activePack)
  chk.checked = isOn
  dot.classList.toggle('on', isOn)
  lbl.textContent = isOn ? 'Вкл' : 'Выкл'

  if (isOn) {
    title.textContent = `Активен: ${sh.activePack.replace(/\.zip$/i, '').replace(/[_+]+/g, ' ')}`
    sub.textContent = `Файл: ${sh.activePack} · Iris автоматически применит его при запуске Minecraft.`
  } else if (sh.activePack) {
    title.textContent = 'Шейдеры временно выключены'
    sub.textContent = `Выбранный набор (${sh.activePack}) сохранён — переключите тумблер справа, чтобы включить.`
  } else {
    title.textContent = 'Шейдеры выключены'
    sub.textContent = 'Добавьте .zip файл шейдера или установите готовый набор из каталога Modrinth ниже.'
  }

  const listEl = $('installedShadersList')
  listEl.innerHTML = ''
  if (!sh.packs || !sh.packs.length) {
    listEl.innerHTML = `
      <div class="glass-card dim" style="text-align:center;padding:24px;">
        В папке <code>shaderpacks/</code> пока нет шейдеров.<br/>
        Нажмите <b>«+ Добавить .zip»</b> выше или скачайте любой популярный шейдер в 1 клик ниже!
      </div>
    `
  } else {
    sh.packs.forEach(p => {
      const isSelected = sh.activePack === p.fileName
      const isSelectedActive = isSelected && sh.enabled
      const row = document.createElement('div')
      row.className = 'shader-row' + (isSelectedActive ? ' active' : '')
      row.innerHTML = `
        <div class="shader-row-info">
          <div class="shader-row-name">
            <span>${escapeHtml(p.displayName)}</span>
            ${isSelectedActive ? '<span class="badge-active">Активен</span>' : (isSelected ? '<span class="ver-pill">Выбран (выкл)</span>' : '')}
          </div>
          <div class="shader-row-meta">${escapeHtml(p.fileName)} · ${formatBytes(p.sizeBytes)}</div>
        </div>
        <div class="shader-row-actions">
          <button class="btn ${isSelectedActive ? 'secondary' : ''} sm act-use">${isSelectedActive ? 'Выключить' : 'Включить'}</button>
          <button class="btn danger sm act-del" title="Удалить шейдер">🗑</button>
        </div>
      `
      row.querySelector('.act-use').onclick = async () => {
        const nextEnabled = !isSelectedActive
        appState.shaders = await window.lesonAPI.setShaderConfig({
          serverId: srv.id,
          enabled: nextEnabled,
          shaderPack: p.fileName
        })
        renderShadersUI()
        renderHeroShaderBadge()
        showToast(nextEnabled ? `Шейдер включён: ${p.displayName}` : 'Шейдеры выключены')
      }
      row.querySelector('.act-del').onclick = async () => {
        appState.shaders = await window.lesonAPI.deleteShader({ serverId: srv.id, fileName: p.fileName })
        renderShadersUI()
        renderHeroShaderBadge()
        showToast(`Удалён шейдер: ${p.fileName}`)
      }
      listEl.appendChild(row)
    })
  }

  // Render Modrinth catalog
  const catEl = $('shaderCatalogGrid')
  catEl.innerHTML = ''
  ;(appState.shaderCatalog || []).forEach(item => {
    const installed = (sh.packs || []).some(p =>
      p.fileName.toLowerCase().includes(item.slug.split('-')[0]) ||
      p.displayName.toLowerCase().includes(item.name.toLowerCase().split(' ')[0])
    )
    const card = document.createElement('div')
    card.className = 'catalog-card'
    card.innerHTML = `
      <div class="cat-top">
        <span class="cat-name">${escapeHtml(item.name)}</span>
        <span class="cat-tier">${escapeHtml(item.tier)}</span>
      </div>
      <p class="cat-desc">${escapeHtml(item.desc)}</p>
      <div class="btn-row">
        <button class="btn ${installed ? 'secondary' : ''} sm act-dl" style="width:100%;">
          ${installed ? '↻ Переустановить / Обновить' : '⬇ Скачать и включить'}
        </button>
      </div>
    `
    const btn = card.querySelector('.act-dl')
    btn.onclick = async () => {
      btn.disabled = true
      $('shaderProgressWrap').style.display = 'block'
      $('shaderProgressFill').style.width = '5%'
      $('shaderProgressMsg').textContent = `Подготовка загрузки ${item.name}...`
      $('shaderProgressPct').textContent = '5%'
      try {
        const res = await window.lesonAPI.downloadShader({ serverId: srv.id, slug: item.slug })
        if (res && res.state) {
          appState.shaders = res.state
          renderShadersUI()
          renderHeroShaderBadge()
        }
        showToast(`${item.name} установлен и включён в Iris!`)
      } catch (err) {
        showToast(`Ошибка загрузки шейдера: ${err.message || err}`, 5000)
      } finally {
        btn.disabled = false
        setTimeout(() => { $('shaderProgressWrap').style.display = 'none' }, 1800)
      }
    }
    catEl.appendChild(card)
  })
}

// === NEWS ===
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
      <span class="news-tag">${escapeHtml(n.tag || 'Обновление')}</span>
      <div class="news-title">${escapeHtml(n.title)}</div>
      <div class="news-body">${escapeHtml(n.body)}</div>
    `
    c.onclick = () => window.lesonAPI.openExternal(n.link || 'https://leson-os.online')
    return c
  }
  home.innerHTML = ''
  items.slice(0, 3).forEach(n => home.appendChild(makeCard(n)))
  full.innerHTML = ''
  items.forEach(n => full.appendChild(makeCard(n)))
}

// === SETTINGS ===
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
  if ($('selThemeOverride')) {
    $('selThemeOverride').value = s.themeOverride || 'auto'
  }
}

// === SEASONAL THEMES + GARLAND + SNOWFLAKES (1:1 WITH LESON-OS.ONLINE) ===
const SEASON_META = {
  default:   { label: '', particle: null },
  winter:    { label: '❄ Зима', particle: 'snow' },
  newyear:   { label: '🎄 Новый год', particle: 'newyear' },
  spring:    { label: '🌸 Весна', particle: 'petals' },
  autumn:    { label: '🍂 Осень', particle: 'leaves' },
  halloween: { label: '🎃 Хэллоуин', particle: 'spooky' },
  easter:    { label: '🥚 Пасха', particle: 'petals' },
  sale:      { label: '🔥 Скидки', particle: null }
}

let ambientRaf = null
let snowflakeSpritesCache = null

function getSnowflakeSprites() {
  if (snowflakeSpritesCache) return snowflakeSpritesCache
  const sizes = [18, 24, 30]
  snowflakeSpritesCache = sizes.map((sz, idx) => {
    const c = document.createElement('canvas')
    c.width = sz
    c.height = sz
    const g = c.getContext('2d')
    const cx = sz / 2
    const cy = sz / 2
    const R = sz * 0.42
    g.translate(cx, cy)
    g.strokeStyle = idx === 1 ? '#e0f2fe' : '#ffffff'
    g.lineWidth = idx === 0 ? 1.15 : 1.45
    g.lineCap = 'round'
    g.shadowColor = 'rgba(186,230,253,0.75)'
    g.shadowBlur = 3
    for (let k = 0; k < 6; k++) {
      g.save()
      g.rotate((Math.PI / 3) * k)
      g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -R); g.stroke()
      const b1 = R * 0.54
      const b2 = R * 0.78
      g.beginPath()
      g.moveTo(0, -b1); g.lineTo(-R * 0.22, -b1 - R * 0.16)
      g.moveTo(0, -b1); g.lineTo(R * 0.22, -b1 - R * 0.16)
      g.moveTo(0, -b2); g.lineTo(-R * 0.15, -b2 - R * 0.12)
      g.moveTo(0, -b2); g.lineTo(R * 0.15, -b2 - R * 0.12)
      g.stroke()
      g.restore()
    }
    return c
  })
  return snowflakeSpritesCache
}

function rebuildGarland() {
  const bar = $('siteGarlandBar')
  if (!bar) return
  const count = Math.max(18, Math.floor(window.innerWidth / 44))
  bar.innerHTML = ''
  for (let i = 0; i < count; i++) {
    const bulb = document.createElement('span')
    bulb.className = 'garland-bulb'
    bar.appendChild(bulb)
  }
}

function startAmbientParticles(kind) {
  if (ambientRaf) {
    cancelAnimationFrame(ambientRaf)
    ambientRaf = null
  }
  const cv = $('launcherAmbientCanvas')
  if (!cv) return
  const ctx = cv.getContext('2d')
  cv.width = window.innerWidth
  cv.height = window.innerHeight
  ctx.clearRect(0, 0, cv.width, cv.height)
  if (!kind) return

  const isSnow = kind === 'snow' || kind === 'newyear'
  const flakeSprites = isSnow ? getSnowflakeSprites() : null
  const palettes = {
    snow: ['#ffffff', '#e0f2fe', '#bae6fd'],
    newyear: ['#ffffff', '#e0f2fe', '#fef08a'],
    petals: ['#f9a8d4', '#fbcfe8', '#6ee7b7'],
    leaves: ['#f97316', '#ef4444', '#eab308', '#d97706'],
    spooky: ['#a855f7', '#ff6d00', '#c084fc']
  }
  const colors = palettes[kind] || palettes.snow
  const count = isSnow ? 52 : 34

  const pts = Array.from({ length: count }, () => ({
    x: Math.random() * cv.width,
    y: Math.random() * cv.height,
    sz: isSnow ? (7 + Math.random() * 10) : (2.6 + Math.random() * 3.2),
    spIdx: Math.floor(Math.random() * 3),
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.024,
    vx: (Math.random() - 0.5) * 0.45,
    vy: kind === 'spooky' ? -(0.35 + Math.random() * 0.65) : (isSnow ? (0.55 + Math.random() * 0.85) : (0.7 + Math.random() * 1.0)),
    a: Math.random() * Math.PI * 2,
    col: colors[Math.floor(Math.random() * colors.length)]
  }))

  let last = 0
  const draw = ts => {
    if (!document.hidden && ts - last >= 33) {
      last = ts
      const w = cv.width
      const h = cv.height
      ctx.clearRect(0, 0, w, h)

      // Subtle frosty snowdrift ridge along very bottom edge for Winter / New Year
      if (isSnow) {
        const grad = ctx.createLinearGradient(0, h - 22, 0, h)
        grad.addColorStop(0, 'rgba(224, 242, 254, 0)')
        grad.addColorStop(1, 'rgba(224, 242, 254, 0.14)')
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.moveTo(0, h)
        for (let x = 0; x <= w + 60; x += 60) {
          const wave = Math.sin(x * 0.009) * 5 + Math.cos(x * 0.02) * 3
          ctx.lineTo(x, h - 10 + wave)
        }
        ctx.lineTo(w, h)
        ctx.closePath()
        ctx.fill()
      }

      for (const p of pts) {
        p.a += 0.025
        p.x += p.vx + Math.sin(p.a) * 0.32
        p.y += p.vy
        p.rot += p.vrot
        if (p.x > w + 16) p.x = -14
        if (p.x < -16) p.x = w + 14
        if (kind === 'spooky') {
          if (p.y < -14) { p.y = h + 14; p.x = Math.random() * w }
        } else {
          if (p.y > h + 16) { p.y = -14; p.x = Math.random() * w }
        }

        ctx.save()
        ctx.translate(p.x, p.y)
        if (isSnow) {
          ctx.rotate(p.rot)
          ctx.globalAlpha = 0.72
          const spr = flakeSprites[p.spIdx] || flakeSprites[0]
          ctx.drawImage(spr, -p.sz / 2, -p.sz / 2, p.sz, p.sz)
        } else if (kind === 'petals' || kind === 'leaves') {
          ctx.rotate(p.rot)
          ctx.globalAlpha = 0.68
          ctx.fillStyle = p.col
          ctx.beginPath()
          ctx.ellipse(0, 0, p.sz * 1.6, p.sz * 0.72, 0, 0, Math.PI * 2)
          ctx.fill()
        } else {
          ctx.globalAlpha = 0.28 + 0.45 * Math.abs(Math.sin(p.a))
          ctx.fillStyle = p.col
          ctx.shadowColor = p.col
          ctx.shadowBlur = 8
          ctx.beginPath()
          ctx.arc(0, 0, p.sz, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }
    }
    ambientRaf = requestAnimationFrame(draw)
  }
  ambientRaf = requestAnimationFrame(draw)
}

function applySeasonalTheme(themeId) {
  // Summer always maps to stock orange ('default')!
  const cleanId = (!themeId || themeId === 'summer' || !SEASON_META[themeId]) ? 'default' : themeId
  document.body.className = document.body.className
    .split(/\s+/)
    .filter(c => c && !c.startsWith('season-'))
    .join(' ')
  if (cleanId !== 'default') {
    document.body.classList.add('season-' + cleanId)
  }
  const pill = $('seasonPill')
  const meta = SEASON_META[cleanId]
  if (pill) {
    if (meta.label) {
      pill.textContent = meta.label
      pill.style.display = 'inline-flex'
    } else {
      pill.style.display = 'none'
    }
  }
  rebuildGarland()
  startAmbientParticles(meta.particle)
}

async function initSeasonalTheme() {
  const override = appState.settings.themeOverride || 'auto'
  if (override && override !== 'auto') {
    applySeasonalTheme(override)
    return
  }
  try {
    const res = await window.lesonAPI.getSiteTheme()
    appState.siteTheme = (res && res.theme) ? res.theme : 'default'
  } catch {
    appState.siteTheme = 'default'
  }
  applySeasonalTheme(appState.siteTheme)
}

window.addEventListener('resize', () => {
  rebuildGarland()
  const cv = $('launcherAmbientCanvas')
  if (cv) {
    cv.width = window.innerWidth
    cv.height = window.innerHeight
  }
})

// === AUTH MODAL ===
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

// === LIVE STATUS & NEWS ===
async function refreshStatus() {
  const st = await window.lesonAPI.getServerStatus()
  const dot = $('statusDot')
  const txt = $('statusText')
  const on = !!(st && (st.online === true || st.status === 'online' || (Number(st.players) >= 0 && st.online !== false)))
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

// === EVENT WIRING ===
$('btnMin').onclick = () => window.lesonAPI.minimize()
$('btnMax').onclick = () => window.lesonAPI.maximize()
$('btnClose').onclick = () => window.lesonAPI.close()

document.querySelectorAll('.nav-item').forEach(b => {
  b.onclick = () => switchTab(b.dataset.tab)
})
document.querySelectorAll('.ql-btn').forEach(b => {
  b.onclick = () => window.lesonAPI.openExternal(b.dataset.url)
})

$('userMetaClick').onclick = () => switchTab('profile')
$('btnPickServer').onclick = () => switchTab('servers')
$('btnQuickShaders').onclick = () => switchTab('shaders')
$('heroShaderChip').onclick = () => switchTab('shaders')
$('btnProfileShaders').onclick = () => switchTab('shaders')
$('btnAllNews').onclick = () => switchTab('news')
$('btnOpenFolder').onclick = () => window.lesonAPI.openGameFolder(getActiveServerObj().id)
$('btnOpenDataDir').onclick = () => window.lesonAPI.openGameFolder('')
$('btnClearLogs').onclick = () => {
  $('consoleBox').textContent = `[LesonOS Launcher v${appState.version || '1.0.6'}] Логи очищены.`
}
$('btnSwitchAcc').onclick = openAuthModal
$('btnProfileSwitchAcc').onclick = openAuthModal
$('btnCloseAuth').onclick = closeAuthModal
$('authModal').onclick = e => { if (e.target === $('authModal')) closeAuthModal() }
$('lnkRegister').onclick = e => { e.preventDefault(); window.lesonAPI.openExternal('https://leson-os.online') }

// Profile buttons
$('btnRefreshProfile').onclick = () => refreshProfileFromSite(true)
$('btnOpenWebProfile').onclick = () => {
  const acc = appState.selectedAccount
  const nick = acc ? (acc.displayName || acc.username) : ''
  const url = (acc && acc.profileUrl) || (nick ? `https://leson-os.online/#profile/${encodeURIComponent(nick)}` : 'https://leson-os.online/#profile')
  window.lesonAPI.openExternal(url)
}
$('btnOpenWebSkins').onclick = () => {
  const acc = appState.selectedAccount
  const nick = acc ? (acc.displayName || acc.username) : ''
  window.lesonAPI.openExternal(nick ? `https://leson-os.online/#profile/${encodeURIComponent(nick)}` : 'https://leson-os.online/#profile')
}

// Shaders buttons
$('chkShadersEnabled').onchange = async () => {
  const srv = getActiveServerObj()
  const wantOn = $('chkShadersEnabled').checked
  const cur = appState.shaders || {}
  let targetPack = cur.activePack
  if (wantOn && !targetPack && cur.packs && cur.packs.length) {
    targetPack = cur.packs[0].fileName
  }
  if (wantOn && !targetPack) {
    $('chkShadersEnabled').checked = false
    showToast('Сначала добавьте .zip шейдер или скачайте его из каталога ниже')
    return
  }
  appState.shaders = await window.lesonAPI.setShaderConfig({
    serverId: srv.id,
    enabled: wantOn,
    shaderPack: targetPack
  })
  renderShadersUI()
  renderHeroShaderBadge()
  showToast(wantOn ? `Шейдеры Iris включены (${targetPack})` : 'Шейдеры Iris выключены')
}
$('btnImportShader').onclick = async () => {
  const srv = getActiveServerObj()
  const res = await window.lesonAPI.importShaders(srv.id)
  if (!res || res.canceled) return
  if (res.state) {
    appState.shaders = res.state
    renderShadersUI()
    renderHeroShaderBadge()
  }
  showToast(`Добавлено шейдеров: ${res.importedCount} (активирован ${res.firstImported})`)
}
$('btnOpenShadersDir').onclick = async () => {
  const srv = getActiveServerObj()
  await window.lesonAPI.openShadersDir(srv.id)
  showToast('Открыта папка shaderpacks/ — можно закинуть любые .zip шейдеры Iris')
}
$('btnRefreshShaders').onclick = () => loadShaders().then(() => showToast('Список шейдеров обновлён'))

// Auth tabs & forms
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
      lastProfileRefreshTs = Date.now()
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
      refreshProfileFromSite(false)
      showToast(`Microsoft вход выполнен: ${res.account.displayName}`)
    }
  } catch (err) {
    $('msError').textContent = err.message || 'Ошибка авторизации Microsoft'
  } finally {
    $('btnMsAuth').disabled = false
  }
}

// Launch button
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

// Settings controls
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
$('selThemeOverride').onchange = () => {
  const v = $('selThemeOverride').value
  if (v === 'auto') initSeasonalTheme()
  else applySeasonalTheme(v)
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
    jvmOpts: $('inpJvmOpts').value.trim(),
    themeOverride: $('selThemeOverride').value || 'auto'
  }
  appState.settings = await window.lesonAPI.saveSettings(patch)
  renderHeroAndServers()
  initSeasonalTheme()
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
    showToast('Список серверов обновлён!')
  } catch {
    showToast('Не удалось обновить список серверов')
  }
}

$('btnReloadNews').onclick = () => refreshNews().then(() => showToast('Новости обновлены'))
$('btnCheckUpd').onclick = () => window.lesonAPI.checkUpdates().then(() => showToast('Проверка обновлений...'))

// Main process event listeners
window.lesonAPI.onProgress(d => {
  $('progressWrap').style.display = 'block'
  $('progressMsg').textContent = d.message || ''
  $('progressPct').textContent = `${d.percent || 0}%`
  $('progressFill').style.width = `${d.percent || 0}%`
})
window.lesonAPI.onLog(d => appendLog(d.text || ''))
window.lesonAPI.onGameState(d => setPlayingUI(!!d.running))
window.lesonAPI.onShaderProgress(d => {
  $('shaderProgressWrap').style.display = 'block'
  $('shaderProgressMsg').textContent = d.message || ''
  $('shaderProgressPct').textContent = `${d.percent || 0}%`
  $('shaderProgressFill').style.width = `${d.percent || 0}%`
})
window.lesonAPI.onUpdateEvent(ev => {
  if (ev.type === 'available') showToast(`Доступно обновление v${ev.version}, загружаем...`, 5000)
  else if (ev.type === 'downloaded') {
    showToast(`Обновление v${ev.version} готово! Перезапуск через 3 сек...`, 4000)
    setTimeout(() => window.lesonAPI.installUpdate(), 3000)
  } else if (ev.type === 'none') showToast('У вас установлена последняя версия лаунчера!')
})

// === BOOTSTRAP ===
;(async () => {
  const boot = await window.lesonAPI.getBootstrap()
  appState = { ...appState, ...boot }
  $('verPill').textContent = `v${boot.version}`
  $('consoleBox').textContent = `[LesonOS Launcher v${boot.version}] Готов к запуску.`

  renderAccount()
  renderHeroAndServers()
  renderSettings()
  setPlayingUI(boot.running)
  initSeasonalTheme()
  loadShaders()

  if (!boot.selectedAccount) {
    openAuthModal()
  } else {
    refreshProfileFromSite(false)
  }

  refreshStatus()
  refreshNews()
  setInterval(refreshStatus, 30000)
})()
