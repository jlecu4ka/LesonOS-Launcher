const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron')
const path = require('path')
const fs = require('fs-extra')
const { autoUpdater } = require('electron-updater')
const { MicrosoftAuth } = require('helios-core/microsoft')
const { RestResponseStatus } = require('helios-core/common')
const cfg = require('./config')
const engine = require('./launchEngine')

const SITE_URL = 'https://leson-os.online'
const MS_CLIENT_ID = '00000000402b5328'
const MS_REDIRECT = 'https://login.live.com/oauth20_desktop.srf'

const SHADER_CATALOG = [
    {
        slug: 'complementary-reimagined',
        name: 'Complementary Reimagined',
        tier: 'Средний',
        desc: 'Эталонные ванильные шейдеры с объёмными облаками, мягким светом и высоким FPS.'
    },
    {
        slug: 'complementary-unbound',
        name: 'Complementary Unbound',
        tier: 'Средний / Высокий',
        desc: 'Более реалистичные вода и облака на базе Complementary, отлично смотрится на 26.3.'
    },
    {
        slug: 'makeup-ultra-fast-shaders',
        name: 'MakeUp - Ultra Fast',
        tier: 'Лёгкий (макс. FPS)',
        desc: 'Сверхлёгкие шейдеры с тенями и бликами даже для слабых ПК и ноутбуков.'
    },
    {
        slug: 'bsl-shaders',
        name: 'BSL Shaders',
        tier: 'Средний',
        desc: 'Тёплое кинематографичное освещение, плавная вода и мягкий bloom.'
    },
    {
        slug: 'solas-shader',
        name: 'Solas Shader',
        tier: 'Средний / Высокий',
        desc: 'Красивое ночное небо с полярным сиянием, динамический цветной свет и высокий FPS.'
    }
]

function getInstanceDir(serverId) {
    const id = serverId || cfg.getSelectedServer() || 'LesonOS-Main-RU'
    return path.join(cfg.getInstancesDir(), id)
}

function getShaderpacksDir(serverId) {
    return path.join(getInstanceDir(serverId), 'shaderpacks')
}

function getIrisPropsPath(serverId) {
    return path.join(getInstanceDir(serverId), 'config', 'iris.properties')
}

function readIrisConfig(serverId) {
    const p = getIrisPropsPath(serverId)
    const out = { enabled: false, activePack: '' }
    if (!fs.existsSync(p)) return out
    try {
        const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/)
        for (const raw of lines) {
            const line = raw.trim()
            if (!line || line.startsWith('#')) continue
            const eq = line.indexOf('=')
            if (eq === -1) continue
            const k = line.slice(0, eq).trim()
            const v = line.slice(eq + 1).trim()
            if (k === 'enableShaders') out.enabled = (v.toLowerCase() === 'true')
            if (k === 'shaderPack') out.activePack = (v === '(internal)' || v === '(off)') ? '' : v
        }
    } catch {}
    return out
}

function writeIrisConfig(serverId, { enabled, shaderPack }) {
    const p = getIrisPropsPath(serverId)
    fs.ensureDirSync(path.dirname(p))
    const existing = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split(/\r?\n/) : ['# Iris Shaders config (managed by LesonOS Launcher)']
    let hasEnabled = false
    let hasPack = false
    const updated = existing.map(line => {
        const trimmed = line.trim()
        if (trimmed.startsWith('enableShaders=')) {
            hasEnabled = true
            return `enableShaders=${enabled ? 'true' : 'false'}`
        }
        if (trimmed.startsWith('shaderPack=')) {
            hasPack = true
            return `shaderPack=${shaderPack || ''}`
        }
        return line
    })
    if (!hasEnabled) updated.push(`enableShaders=${enabled ? 'true' : 'false'}`)
    if (!hasPack) updated.push(`shaderPack=${shaderPack || ''}`)
    fs.writeFileSync(p, updated.join('\n').replace(/\n+$/, '\n'), 'utf8')
}

async function listShadersForServer(serverId) {
    const dir = getShaderpacksDir(serverId)
    await fs.ensureDir(dir)
    const iris = readIrisConfig(serverId)
    const entries = await fs.readdir(dir, { withFileTypes: true })
    const packs = []
    for (const ent of entries) {
        if (ent.name.startsWith('.')) continue
        const full = path.join(dir, ent.name)
        if (ent.isFile() && ent.name.toLowerCase().endsWith('.zip')) {
            const st = await fs.stat(full)
            packs.push({
                fileName: ent.name,
                displayName: ent.name.replace(/\.zip$/i, '').replace(/[_+]+/g, ' '),
                sizeBytes: st.size,
                isDir: false,
                modifiedAt: st.mtimeMs
            })
        } else if (ent.isDirectory()) {
            const st = await fs.stat(full)
            packs.push({
                fileName: ent.name,
                displayName: ent.name.replace(/[_+]+/g, ' '),
                sizeBytes: 0,
                isDir: true,
                modifiedAt: st.mtimeMs
            })
        }
    }
    packs.sort((a, b) => a.displayName.localeCompare(b.displayName, 'ru'))
    return {
        serverId: serverId || cfg.getSelectedServer() || 'LesonOS-Main-RU',
        dir,
        enabled: iris.enabled,
        activePack: iris.activePack,
        packs
    }
}

function resolveDateSeasonTheme() {
    const now = new Date()
    const mm = String(now.getMonth() + 1).padStart(2, '0')
    const dd = String(now.getDate()).padStart(2, '0')
    const md = `${mm}-${dd}`
    if (md >= '12-20' || md <= '01-15') return 'newyear'
    if (md >= '10-25' && md <= '11-05') return 'halloween'
    if (md >= '12-01' || md <= '02-28') return 'winter'
    if (md >= '03-01' && md <= '05-31') return 'spring'
    if (md >= '06-01' && md <= '08-31') return 'default' // Summer = stock orange!
    if (md >= '09-01' && md <= '11-30') return 'autumn'
    return 'default'
}

function mapProfileFields(data, username) {
    return {
        rank: data.rank || 'Игрок',
        rankId: data.rank_id || 'default',
        coins: Number(data.coins || 0),
        activityPoints: Number(data.activity_points || 0),
        activityRank: data.activity_rank || null,
        activityPos: data.activity_pos ?? null,
        streakDays: Number(data.streak_days || 0),
        serverMinutes: Number(data.server_minutes || 0),
        playtimeHours: Number(data.playtime_hours || 0),
        regDate: data.reg_date || '',
        bio: data.bio || '',
        avatar: data.avatar || `${SITE_URL}/get_avatar.php?username=${encodeURIComponent(username)}`,
        skinUrl: data.skin_url || `${SITE_URL}/skin_api.php?mode=proxy&username=${encodeURIComponent(username)}`,
        hasCustomSkin: !!data.has_custom_skin,
        hasUploadedAvatar: !!data.has_uploaded_avatar,
        profileUrl: data.profile_url || `${SITE_URL}/#profile/${encodeURIComponent(username)}`
    }
}

let mainWin = null

function createWindow() {
    mainWin = new BrowserWindow({
        width: 1140,
        height: 710,
        minWidth: 960,
        minHeight: 620,
        frame: false,
        backgroundColor: '#050505',
        icon: path.join(__dirname, '../../build/icon.png'),
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    })
    mainWin.loadFile(path.join(__dirname, '../renderer/index.html'))
    mainWin.on('closed', () => { mainWin = null })
}

app.whenReady().then(() => {
    cfg.init()
    createWindow()
    setupAutoUpdater()
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
})

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
})

function sendToUI(channel, data) {
    if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send(channel, data)
    }
}

function setupAutoUpdater() {
    autoUpdater.autoDownload = true
    autoUpdater.on('update-available', info => sendToUI('updater:event', { type: 'available', version: info.version }))
    autoUpdater.on('download-progress', p => sendToUI('updater:event', { type: 'progress', percent: Math.round(p.percent || 0) }))
    autoUpdater.on('update-downloaded', info => sendToUI('updater:event', { type: 'downloaded', version: info.version }))
    autoUpdater.on('update-not-available', () => sendToUI('updater:event', { type: 'none' }))
    autoUpdater.on('error', err => sendToUI('updater:event', { type: 'error', message: String(err.message || err) }))
    setTimeout(() => {
        autoUpdater.checkForUpdates().catch(() => {})
    }, 4000)
}

// Window controls
ipcMain.on('win:minimize', () => mainWin && mainWin.minimize())
ipcMain.on('win:maximize', () => {
    if (!mainWin) return
    mainWin.isMaximized() ? mainWin.unmaximize() : mainWin.maximize()
})
ipcMain.on('win:close', () => mainWin && mainWin.close())

ipcMain.handle('app:openExternal', (_, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
        shell.openExternal(url)
    }
})

ipcMain.handle('app:openGameFolder', (_, serverId) => {
    const dir = serverId ? path.join(cfg.getInstancesDir(), serverId) : cfg.getDataDir()
    fs.ensureDirSync(dir)
    shell.openPath(dir)
})

ipcMain.handle('app:clearCache', async () => {
    const common = cfg.getCommonDir()
    await fs.remove(path.join(common, 'versions'))
    await fs.remove(path.join(common, 'libraries'))
    return { ok: true }
})

ipcMain.handle('app:pickJava', async () => {
    const res = await dialog.showOpenDialog(mainWin, {
        title: 'Выберите исполняемый файл Java (java / javaw.exe)',
        properties: ['openFile']
    })
    if (res.canceled || !res.filePaths.length) return null
    return res.filePaths[0]
})

ipcMain.handle('app:bootstrap', async () => {
    let servers = []
    try {
        const distro = await engine.getDistribution(false)
        servers = distro.servers.map(s => ({
            id: s.rawServer.id,
            name: s.rawServer.name,
            description: s.rawServer.description,
            version: s.rawServer.minecraftVersion,
            address: s.rawServer.address,
            icon: s.rawServer.icon,
            mainServer: !!s.rawServer.mainServer,
            ramRec: s.rawServer.javaOptions?.ram?.recommended || 4096,
            javaMajor: s.rawServer.javaOptions?.suggestedMajor || 25
        }))
    } catch {}
    return {
        version: app.getVersion(),
        totalRamMb: cfg.totalRamMb,
        settings: cfg.getSettings(),
        selectedServer: cfg.getSelectedServer(),
        selectedAccount: cfg.getSelectedAccount(),
        accounts: cfg.getAccounts(),
        servers,
        running: engine.isRunning()
    }
})

ipcMain.handle('distro:refresh', async () => {
    const distro = await engine.getDistribution(true)
    return distro.servers.map(s => ({
        id: s.rawServer.id,
        name: s.rawServer.name,
        description: s.rawServer.description,
        version: s.rawServer.minecraftVersion,
        address: s.rawServer.address,
        icon: s.rawServer.icon,
        mainServer: !!s.rawServer.mainServer,
        ramRec: s.rawServer.javaOptions?.ram?.recommended || 4096,
        javaMajor: s.rawServer.javaOptions?.suggestedMajor || 25
    }))
})

ipcMain.handle('settings:get', () => cfg.getSettings())
ipcMain.handle('settings:save', (_, patch) => cfg.updateSettings(patch))
ipcMain.handle('server:select', (_, id) => { cfg.setSelectedServer(id); return id })

// LesonOS Account Auth (with 2FA support)
ipcMain.handle('auth:loginLeson', async (_, { username, password, code }) => {
    const res = await fetch(`${SITE_URL}/launcher_auth.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, code: code || '' })
    })
    const data = await res.json()
    if (!data.success) {
        return data
    }
    const acc = cfg.upsertAccount({
        type: 'lesonos',
        username: data.username,
        displayName: data.username,
        uuid: data.uuid,
        accessToken: 'offline',
        ...mapProfileFields(data, data.username)
    })
    return { success: true, account: acc, accounts: cfg.getAccounts() }
})

// Live profile refresh from leson-os.online (rank, coins, activity, skin/avatar)
ipcMain.handle('profile:refresh', async (_, usernameOverride) => {
    const acc = cfg.getSelectedAccount()
    const targetName = usernameOverride || (acc && (acc.username || acc.displayName))
    if (!targetName) return { success: false, message: 'Не авторизован' }
    try {
        const res = await fetch(`${SITE_URL}/launcher_auth.php?action=profile&username=${encodeURIComponent(targetName)}`)
        const data = await res.json()
        if (!data || !data.success) {
            return { success: false, message: (data && data.message) || 'Профиль не найден на сайте', account: acc }
        }
        const patch = mapProfileFields(data, data.username || targetName)
        let updated = acc
        if (acc && (acc.username || '').toLowerCase() === (data.username || targetName).toLowerCase()) {
            updated = cfg.patchAccount(acc.uuid, {
                displayName: data.username || acc.displayName,
                ...patch
            })
        }
        return { success: true, profile: { username: data.username, ...patch }, account: updated, accounts: cfg.getAccounts() }
    } catch (e) {
        return { success: false, message: String(e.message || e), account: acc }
    }
})

// Optional Microsoft OAuth login
ipcMain.handle('auth:loginMicrosoft', async () => {
    const authUrl = `https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?prompt=select_account&client_id=${MS_CLIENT_ID}&response_type=code&scope=XboxLive.signin%20offline_access&redirect_uri=${encodeURIComponent(MS_REDIRECT)}`
    const code = await new Promise((resolve, reject) => {
        const win = new BrowserWindow({
            width: 520,
            height: 660,
            parent: mainWin,
            modal: true,
            backgroundColor: '#050505',
            webPreferences: { nodeIntegration: false, contextIsolation: true }
        })
        win.setMenuBarVisibility(false)
        win.loadURL(authUrl)
        let done = false
        const handleUrl = u => {
            if (u.startsWith(MS_REDIRECT)) {
                const parsed = new URL(u)
                const c = parsed.searchParams.get('code')
                const err = parsed.searchParams.get('error')
                done = true
                win.close()
                if (c) resolve(c)
                else reject(new Error(err || 'Авторизация Microsoft отменена'))
            }
        }
        win.webContents.on('will-redirect', (_, u) => handleUrl(u))
        win.webContents.on('did-navigate', (_, u) => handleUrl(u))
        win.on('closed', () => { if (!done) reject(new Error('Окно авторизации закрыто')) })
    })

    const accessToken = await MicrosoftAuth.getAccessToken(code, false, MS_CLIENT_ID)
    if (accessToken.responseStatus === RestResponseStatus.ERROR) throw new Error('Ошибка токена Microsoft')
    const xbl = await MicrosoftAuth.getXBLToken(accessToken.data.access_token)
    if (xbl.responseStatus === RestResponseStatus.ERROR) throw new Error('Ошибка Xbox Live')
    const xsts = await MicrosoftAuth.getXSTSToken(xbl.data)
    if (xsts.responseStatus === RestResponseStatus.ERROR) throw new Error('Ошибка XSTS')
    const mc = await MicrosoftAuth.getMCAccessToken(xsts.data)
    if (mc.responseStatus === RestResponseStatus.ERROR) throw new Error('Ошибка Minecraft токена')
    const prof = await MicrosoftAuth.getMCProfile(mc.data.access_token)
    if (prof.responseStatus === RestResponseStatus.ERROR) throw new Error('На этом аккаунте Microsoft нет Minecraft Java')

    const acc = cfg.upsertAccount({
        type: 'microsoft',
        username: prof.data.name,
        displayName: prof.data.name,
        uuid: prof.data.id,
        accessToken: mc.data.access_token,
        rank: 'microsoft',
        coins: 0,
        avatar: `${SITE_URL}/get_avatar.php?username=${encodeURIComponent(prof.data.name)}`
    })
    return { success: true, account: acc, accounts: cfg.getAccounts() }
})

ipcMain.handle('auth:select', (_, uuid) => ({ account: cfg.selectAccount(uuid), accounts: cfg.getAccounts() }))
ipcMain.handle('auth:logout', (_, uuid) => {
    cfg.removeAccount(uuid)
    return { account: cfg.getSelectedAccount(), accounts: cfg.getAccounts() }
})

// Live server status + dynamic RSS news + seasonal site theme
ipcMain.handle('net:serverStatus', async () => {
    try {
        const r = await fetch(`${SITE_URL}/server_status.php`)
        return await r.json()
    } catch {
        return { online: false, players: 0, max: 500 }
    }
})

ipcMain.handle('net:siteTheme', async () => {
    const fallback = resolveDateSeasonTheme()
    try {
        const r = await fetch(`${SITE_URL}/site_theme_api.php`)
        const d = await r.json()
        if (d && d.success && typeof d.active_theme === 'string') {
            // Summer is intentionally removed — always maps to stock orange ('default')
            const active = d.active_theme === 'summer' ? 'default' : d.active_theme
            return { theme: active, source: 'site', manual: d.manual_theme || 'auto' }
        }
    } catch {}
    return { theme: fallback, source: 'date', manual: 'auto' }
})

// Iris Shaders Management
ipcMain.handle('shaders:list', async (_, serverId) => listShadersForServer(serverId))

ipcMain.handle('shaders:set', async (_, { serverId, enabled, shaderPack }) => {
    const cur = readIrisConfig(serverId)
    const nextPack = shaderPack !== undefined ? shaderPack : cur.activePack
    const nextEnabled = enabled !== undefined ? !!enabled : cur.enabled
    writeIrisConfig(serverId, { enabled: nextEnabled && !!nextPack, shaderPack: nextPack })
    return listShadersForServer(serverId)
})

ipcMain.handle('shaders:openDir', async (_, serverId) => {
    const dir = getShaderpacksDir(serverId)
    await fs.ensureDir(dir)
    await shell.openPath(dir)
    return { ok: true, dir }
})

ipcMain.handle('shaders:import', async (_, serverId) => {
    const res = await dialog.showOpenDialog(mainWin, {
        title: 'Выберите архивы шейдеров Iris (.zip)',
        filters: [{ name: 'Shader Packs (.zip)', extensions: ['zip'] }],
        properties: ['openFile', 'multiSelections']
    })
    if (res.canceled || !res.filePaths.length) return { canceled: true }
    const dir = getShaderpacksDir(serverId)
    await fs.ensureDir(dir)
    let firstImported = null
    for (const src of res.filePaths) {
        const base = path.basename(src)
        await fs.copy(src, path.join(dir, base), { overwrite: true })
        if (!firstImported) firstImported = base
    }
    if (firstImported) {
        writeIrisConfig(serverId, { enabled: true, shaderPack: firstImported })
    }
    const state = await listShadersForServer(serverId)
    return { canceled: false, importedCount: res.filePaths.length, firstImported, state }
})

ipcMain.handle('shaders:delete', async (_, { serverId, fileName }) => {
    if (!fileName || path.basename(fileName) !== fileName) {
        throw new Error('Некорректное имя файла шейдера')
    }
    const dir = getShaderpacksDir(serverId)
    const full = path.join(dir, fileName)
    await fs.remove(full)
    await fs.remove(full + '.txt').catch(() => {})
    const cur = readIrisConfig(serverId)
    if (cur.activePack === fileName) {
        writeIrisConfig(serverId, { enabled: false, shaderPack: '' })
    }
    return listShadersForServer(serverId)
})

ipcMain.handle('shaders:catalog', () => SHADER_CATALOG)

ipcMain.handle('shaders:download', async (_, { serverId, slug }) => {
    const item = SHADER_CATALOG.find(x => x.slug === slug)
    if (!item) throw new Error('Шейдер не найден в каталоге')
    sendToUI('shaders:progress', { slug, percent: 5, message: `Поиск ${item.name} на Modrinth...` })
    const headers = { 'User-Agent': `LesonOS-Launcher/${app.getVersion()} (https://leson-os.online)` }
    let versions = []
    try {
        const r1 = await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}/version?loaders=%5B%22iris%22%5D`, { headers })
        if (r1.ok) versions = await r1.json()
    } catch {}
    if (!Array.isArray(versions) || !versions.length) {
        const r2 = await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}/version`, { headers })
        if (!r2.ok) throw new Error('Modrinth API временно недоступен')
        versions = await r2.json()
    }
    let chosenFile = null
    for (const ver of versions) {
        const files = ver.files || []
        const f = files.find(x => x.primary && /\.zip$/i.test(x.filename)) || files.find(x => /\.zip$/i.test(x.filename))
        if (f && f.url) { chosenFile = f; break }
    }
    if (!chosenFile) throw new Error('Не найден .zip архив шейдера для Iris')

    const dir = getShaderpacksDir(serverId)
    await fs.ensureDir(dir)
    const safeName = path.basename(chosenFile.filename)
    const destPath = path.join(dir, safeName)

    sendToUI('shaders:progress', { slug, percent: 15, message: `Загрузка ${safeName}...` })
    const dlRes = await fetch(chosenFile.url, { headers })
    if (!dlRes.ok) throw new Error(`Ошибка загрузки (${dlRes.status})`)
    const total = Number(dlRes.headers.get('content-length') || chosenFile.size || 0)
    const reader = dlRes.body.getReader()
    const chunks = []
    let received = 0
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(Buffer.from(value))
        received += value.length
        const pct = total > 0 ? Math.min(98, 15 + Math.round((received / total) * 80)) : 60
        sendToUI('shaders:progress', { slug, percent: pct, message: `Загрузка ${safeName}... ${pct}%` })
    }
    await fs.writeFile(destPath, Buffer.concat(chunks))
    writeIrisConfig(serverId, { enabled: true, shaderPack: safeName })
    sendToUI('shaders:progress', { slug, percent: 100, message: `${item.name} установлен и включён!` })
    const state = await listShadersForServer(serverId)
    return { ok: true, fileName: safeName, state }
})

ipcMain.handle('net:news', async () => {
    try {
        const r = await fetch(`${SITE_URL}/launcher/rss.xml`)
        const xml = await r.text()
        const items = []
        const re = /<item>([\s\S]*?)<\/item>/gi
        let m
        while ((m = re.exec(xml)) !== null) {
            const blk = m[1]
            const pick = tag => {
                const mm = blk.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))
                return mm ? mm[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : ''
            }
            const rawBody = pick('content:encoded') || pick('description')
            const cleanBody = rawBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
            items.push({
                title: pick('title'),
                tag: pick('dc:creator') || 'Обновление',
                date: pick('pubDate'),
                link: pick('link') || SITE_URL,
                body: cleanBody
            })
        }
        return items
    } catch {
        return []
    }
})

// Launch game
ipcMain.handle('game:launch', async (_, serverId) => {
    const acc = cfg.getSelectedAccount()
    if (!acc) throw new Error('Сначала войдите в аккаунт LesonOS')
    const settings = cfg.getSettings()
    await engine.launchGame(serverId || cfg.getSelectedServer(), acc, app.getVersion(), {
        onProgress: data => sendToUI('game:progress', data),
        onLog: (level, text) => sendToUI('game:log', { level, text }),
        onLaunched: () => {
            sendToUI('game:state', { running: true })
            if (settings.hideOnLaunch && mainWin) mainWin.minimize()
        },
        onExit: code => {
            sendToUI('game:state', { running: false, code })
            if (mainWin && !mainWin.isDestroyed()) mainWin.restore()
        }
    })
    return { ok: true }
})

ipcMain.handle('updater:check', async () => {
    try {
        await autoUpdater.checkForUpdates()
        return { ok: true }
    } catch (e) {
        return { ok: false, error: String(e.message || e) }
    }
})

ipcMain.handle('updater:install', () => autoUpdater.quitAndInstall())
