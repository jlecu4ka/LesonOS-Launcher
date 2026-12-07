const fs = require('fs-extra')
const os = require('os')
const path = require('path')
const { app } = require('electron')

const HOME = os.homedir()
const DEFAULT_DATA_DIR = process.platform === 'win32'
    ? path.join(process.env.APPDATA || HOME, '.lesonoslauncher')
    : process.platform === 'darwin'
        ? path.join(HOME, 'Library', 'Application Support', 'LesonOSLauncher')
        : path.join(HOME, '.lesonoslauncher')

const totalRamMb = Math.floor(os.totalmem() / (1024 * 1024))
const defaultMaxRam = totalRamMb >= 16000 ? 4096 : (totalRamMb >= 8000 ? 3072 : 2048)

const DEFAULTS = {
    version: '1.0.6',
    settings: {
        dataDirectory: DEFAULT_DATA_DIR,
        ramMin: 2048,
        ramMax: defaultMaxRam,
        resWidth: 1280,
        resHeight: 720,
        fullscreen: false,
        autoConnect: true,
        hideOnLaunch: true,
        javaPath: '',
        jvmOpts: '',
        themeOverride: 'auto'
    },
    selectedServer: 'LesonOS-Main-RU',
    selectedAccount: null,
    accounts: {}
}

let configPath = null
let state = null

function init() {
    const appVer = (app && typeof app.getVersion === 'function') ? app.getVersion() : DEFAULTS.version
    configPath = path.join(app.getPath('userData'), 'lesonos-config.json')
    fs.ensureDirSync(path.dirname(configPath))
    if (fs.existsSync(configPath)) {
        try {
            const loaded = fs.readJsonSync(configPath)
            state = {
                ...DEFAULTS,
                ...loaded,
                version: appVer,
                settings: { ...DEFAULTS.settings, ...(loaded.settings || {}) },
                accounts: loaded.accounts || {}
            }
        } catch {
            state = JSON.parse(JSON.stringify({ ...DEFAULTS, version: appVer }))
        }
    } else {
        state = JSON.parse(JSON.stringify({ ...DEFAULTS, version: appVer }))
    }
    fs.ensureDirSync(state.settings.dataDirectory)
    fs.ensureDirSync(getCommonDir())
    fs.ensureDirSync(getInstancesDir())
    save()
    return state
}

function save() {
    if (!configPath || !state) return
    fs.writeJsonSync(configPath, state, { spaces: 2 })
}

function getState() {
    if (!state) init()
    return state
}

function getSettings() {
    return getState().settings
}

function updateSettings(patch) {
    const s = getState()
    s.settings = { ...s.settings, ...patch }
    fs.ensureDirSync(s.settings.dataDirectory)
    save()
    return s.settings
}

function getLauncherDir() {
    return app.getPath('userData')
}

function getDataDir() {
    return getSettings().dataDirectory || DEFAULT_DATA_DIR
}

function getCommonDir() {
    return path.join(getDataDir(), 'common')
}

function getInstancesDir() {
    return path.join(getDataDir(), 'instances')
}

function getRuntimesDir() {
    return path.join(getDataDir(), 'runtime')
}

function getSelectedServer() {
    return getState().selectedServer
}

function setSelectedServer(serverId) {
    getState().selectedServer = serverId
    save()
}

function getAccounts() {
    return getState().accounts || {}
}

function getSelectedAccount() {
    const s = getState()
    if (!s.selectedAccount) return null
    return s.accounts[s.selectedAccount] || null
}

function upsertAccount(acc) {
    const s = getState()
    s.accounts[acc.uuid] = { ...(s.accounts[acc.uuid] || {}), ...acc }
    s.selectedAccount = acc.uuid
    save()
    return s.accounts[acc.uuid]
}

function patchAccount(uuid, patch) {
    const s = getState()
    if (!uuid || !s.accounts[uuid]) return null
    s.accounts[uuid] = { ...s.accounts[uuid], ...patch }
    save()
    return s.accounts[uuid]
}

function selectAccount(uuid) {
    const s = getState()
    if (s.accounts[uuid]) {
        s.selectedAccount = uuid
        save()
        return s.accounts[uuid]
    }
    return null
}

function removeAccount(uuid) {
    const s = getState()
    delete s.accounts[uuid]
    if (s.selectedAccount === uuid) {
        const keys = Object.keys(s.accounts)
        s.selectedAccount = keys.length ? keys[0] : null
    }
    save()
}

module.exports = {
    init,
    save,
    getState,
    getSettings,
    updateSettings,
    getLauncherDir,
    getDataDir,
    getCommonDir,
    getInstancesDir,
    getRuntimesDir,
    getSelectedServer,
    setSelectedServer,
    getAccounts,
    getSelectedAccount,
    upsertAccount,
    patchAccount,
    selectAccount,
    removeAccount,
    totalRamMb
}
