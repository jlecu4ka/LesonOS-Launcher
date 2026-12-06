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
        rank: data.rank || 'default',
        coins: data.coins || 0,
        avatar: data.avatar || `${SITE_URL}/get_avatar.php?username=${encodeURIComponent(data.username)}`
    })
    return { success: true, account: acc, accounts: cfg.getAccounts() }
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

// Live server status + dynamic RSS news
ipcMain.handle('net:serverStatus', async () => {
    try {
        const r = await fetch(`${SITE_URL}/server_status.php`)
        return await r.json()
    } catch {
        return { online: false, players: 0, max: 500 }
    }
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
