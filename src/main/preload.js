const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('lesonAPI', {
    // Window controls
    minimize: () => ipcRenderer.send('win:minimize'),
    maximize: () => ipcRenderer.send('win:maximize'),
    close: () => ipcRenderer.send('win:close'),
    openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
    openGameFolder: (serverId) => ipcRenderer.invoke('app:openGameFolder', serverId),
    clearCache: () => ipcRenderer.invoke('app:clearCache'),
    pickJava: () => ipcRenderer.invoke('app:pickJava'),

    // App & state
    getBootstrap: () => ipcRenderer.invoke('app:bootstrap'),
    getSettings: () => ipcRenderer.invoke('settings:get'),
    saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
    selectServer: (id) => ipcRenderer.invoke('server:select', id),
    refreshDistro: () => ipcRenderer.invoke('distro:refresh'),

    // Auth & Profile
    loginLeson: (payload) => ipcRenderer.invoke('auth:loginLeson', payload),
    loginMicrosoft: () => ipcRenderer.invoke('auth:loginMicrosoft'),
    selectAccount: (uuid) => ipcRenderer.invoke('auth:select', uuid),
    logoutAccount: (uuid) => ipcRenderer.invoke('auth:logout', uuid),
    refreshProfile: (username) => ipcRenderer.invoke('profile:refresh', username),

    // Live website data
    getServerStatus: () => ipcRenderer.invoke('net:serverStatus'),
    getNews: () => ipcRenderer.invoke('net:news'),
    getSiteTheme: () => ipcRenderer.invoke('net:siteTheme'),

    // Iris Shaders
    listShaders: (serverId) => ipcRenderer.invoke('shaders:list', serverId),
    setShaderConfig: (payload) => ipcRenderer.invoke('shaders:set', payload),
    openShadersDir: (serverId) => ipcRenderer.invoke('shaders:openDir', serverId),
    importShaders: (serverId) => ipcRenderer.invoke('shaders:import', serverId),
    deleteShader: (payload) => ipcRenderer.invoke('shaders:delete', payload),
    getShaderCatalog: () => ipcRenderer.invoke('shaders:catalog'),
    downloadShader: (payload) => ipcRenderer.invoke('shaders:download', payload),

    // Launch
    launch: (serverId) => ipcRenderer.invoke('game:launch', serverId),

    // Updater
    checkUpdates: () => ipcRenderer.invoke('updater:check'),
    installUpdate: () => ipcRenderer.invoke('updater:install'),

    // Events
    onProgress: (cb) => ipcRenderer.on('game:progress', (_, data) => cb(data)),
    onLog: (cb) => ipcRenderer.on('game:log', (_, data) => cb(data)),
    onGameState: (cb) => ipcRenderer.on('game:state', (_, data) => cb(data)),
    onUpdateEvent: (cb) => ipcRenderer.on('updater:event', (_, data) => cb(data)),
    onShaderProgress: (cb) => ipcRenderer.on('shaders:progress', (_, data) => cb(data))
})
