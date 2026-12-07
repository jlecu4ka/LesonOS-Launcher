const AdmZip = require('adm-zip')
const child_process = require('child_process')
const crypto = require('crypto')
const fs = require('fs-extra')
const os = require('os')
const path = require('path')
const { getMojangOS, isLibraryCompatible, mcVersionAtLeast } = require('helios-core/common')
const { Type } = require('helios-distribution-types')
const cfg = require('./config')

class LesonProcessBuilder {
    constructor(distroServer, vanillaManifest, modManifest, authUser, javaExec, launcherVersion) {
        this.server = distroServer
        this.vanillaManifest = vanillaManifest
        this.modManifest = modManifest
        this.authUser = authUser
        this.javaExec = javaExec
        this.launcherVersion = launcherVersion
        this.commonDir = cfg.getCommonDir()
        this.gameDir = path.join(cfg.getInstancesDir(), distroServer.rawServer.id)
        this.libPath = path.join(this.commonDir, 'libraries')
        this.usingFabricLoader = distroServer.modules.some(m => m.rawModule.type === Type.Fabric)
    }

    build(onLog, onExit) {
        fs.ensureDirSync(this.gameDir)
        const tempNativePath = path.join(os.tmpdir(), 'lesonos-natives', crypto.randomBytes(8).toString('hex'))
        fs.ensureDirSync(tempNativePath)

        const modFiles = this.collectServerMods()
        let args = this.constructJVMArguments(modFiles, tempNativePath)

        const child = child_process.spawn(this.javaExec, args, {
            cwd: this.gameDir,
            detached: false
        })

        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')

        child.stdout.on('data', data => {
            if (onLog) onLog('info', data.toString())
        })
        child.stderr.on('data', data => {
            if (onLog) onLog('warn', data.toString())
        })
        child.on('close', code => {
            fs.remove(tempNativePath).catch(() => {})
            if (onExit) onExit(code)
        })

        return child
    }

    collectServerMods() {
        const mods = []
        const walk = list => {
            for (const mdl of list || []) {
                const t = mdl.rawModule.type
                if (t === Type.FabricMod || t === Type.ForgeMod) {
                    mods.push(mdl)
                }
                if (mdl.subModules && mdl.subModules.length) {
                    walk(mdl.subModules)
                }
            }
        }
        walk(this.server.modules)
        return mods
    }

    constructJVMArguments(mods, tempNativePath) {
        const settings = cfg.getSettings()
        const mcVer = this.server.rawServer.minecraftVersion
        const isModern = mcVersionAtLeast('1.13', mcVer)

        let args = []
        args.push(`-Xms${settings.ramMin || 2048}M`)
        args.push(`-Xmx${settings.ramMax || 4096}M`)
        args.push('-XX:+UnlockExperimentalVMOptions')
        args.push('-XX:+UseG1GC')
        args.push('-XX:G1NewSizePercent=20')
        args.push('-XX:G1ReservePercent=20')
        args.push('-XX:MaxGCPauseMillis=50')
        args.push('-XX:G1HeapRegionSize=32M')

        if (settings.jvmOpts && settings.jvmOpts.trim()) {
            args.push(...settings.jvmOpts.trim().split(/\s+/))
        }

        if (process.platform === 'darwin') {
            args.push('-XstartOnFirstThread')
        }

        const cp = this.constructClassPath(mods, tempNativePath)
        const cpSep = process.platform === 'win32' ? ';' : ':'

        args.push(`-Djava.library.path=${tempNativePath}`)
        const modPaths = (mods || []).map(m => m.getPath()).filter(p => p && fs.existsSync(p))
        if (this.usingFabricLoader && modPaths.length) {
            args.push(`-Dfabric.addMods=${modPaths.join(path.delimiter)}`)
        }
        args.push('--enable-native-access=ALL-UNNAMED')
        args.push('-Dminecraft.launcher.brand=LesonOS-Launcher')
        args.push(`-Dminecraft.launcher.version=${this.launcherVersion}`)

        if (this.modManifest && Array.isArray(this.modManifest.arguments?.jvm)) {
            for (const a of this.modManifest.arguments.jvm) {
                if (typeof a === 'string') {
                    args.push(this.replaceArgVars(a, tempNativePath, cp.join(cpSep)))
                }
            }
        }

        if (!args.includes('-cp') && !args.includes('-classpath')) {
            args.push('-cp', cp.join(cpSep))
        }

        const mainClass = (this.modManifest && this.modManifest.mainClass) || this.vanillaManifest.mainClass
        args.push(mainClass)

        // Game arguments
        const gameArgs = []
        if (isModern && this.vanillaManifest.arguments?.game) {
            for (const a of this.vanillaManifest.arguments.game) {
                if (typeof a === 'string') {
                    gameArgs.push(this.replaceArgVars(a, tempNativePath, cp.join(cpSep)))
                }
            }
        } else if (this.vanillaManifest.minecraftArguments) {
            for (const a of this.vanillaManifest.minecraftArguments.split(' ')) {
                gameArgs.push(this.replaceArgVars(a, tempNativePath, cp.join(cpSep)))
            }
        }

        if (this.modManifest && Array.isArray(this.modManifest.arguments?.game)) {
            for (const a of this.modManifest.arguments.game) {
                if (typeof a === 'string') {
                    gameArgs.push(this.replaceArgVars(a, tempNativePath, cp.join(cpSep)))
                }
            }
        }

        // Window resolution / fullscreen
        if (settings.fullscreen) {
            gameArgs.push('--fullscreen')
        } else {
            gameArgs.push('--width', String(settings.resWidth || 1280))
            gameArgs.push('--height', String(settings.resHeight || 720))
        }

        // Auto-connect to LesonOS server
        if (settings.autoConnect && this.server.rawServer.address) {
            const addr = this.server.rawServer.address
            if (mcVersionAtLeast('1.20', mcVer)) {
                gameArgs.push('--quickPlayMultiplayer', addr.includes(':') ? addr : `${addr}:25565`)
            } else {
                const [host, port] = addr.split(':')
                gameArgs.push('--server', host)
                if (port) gameArgs.push('--port', port)
            }
        }

        return args.concat(gameArgs)
    }

    replaceArgVars(str, tempNativePath, cpStr) {
        const assetsDir = path.join(this.commonDir, 'assets')
        const map = {
            '${auth_player_name}': this.authUser.displayName || this.authUser.username,
            '${version_name}': this.server.rawServer.id,
            '${game_directory}': this.gameDir,
            '${assets_root}': assetsDir,
            '${assets_index_name}': this.vanillaManifest.assets,
            '${auth_uuid}': (this.authUser.uuid || '').replace(/-/g, ''),
            '${auth_access_token}': this.authUser.accessToken || 'offline',
            '${user_type}': this.authUser.type === 'microsoft' ? 'msa' : 'legacy',
            '${version_type}': this.vanillaManifest.type || 'release',
            '${natives_directory}': tempNativePath,
            '${launcher_name}': 'LesonOS-Launcher',
            '${launcher_version}': this.launcherVersion,
            '${classpath}': cpStr,
            '${user_properties}': '{}',
            '${clientid}': 'LesonOS',
            '${auth_xuid}': '0'
        }
        let out = str
        for (const [k, v] of Object.entries(map)) {
            if (out.includes(k)) out = out.split(k).join(v)
        }
        return out
    }

    constructClassPath(mods, tempNativePath) {
        const libs = new Map()
        const libKey = name => {
            const p = String(name || '').split(':')
            return p.length >= 4 ? `${p[0]}:${p[1]}:${p[3]}` : `${p[0]}:${p[1]}`
        }
        const addLib = (key, filePath) => {
            if (filePath && fs.existsSync(filePath)) {
                libs.set(key, filePath)
            }
        }

        // 1. Vanilla libraries + natives
        const mojangOS = getMojangOS()
        for (const lib of this.vanillaManifest.libraries || []) {
            if (!isLibraryCompatible(lib.rules, lib.natives)) continue
            if (lib.natives && lib.natives[mojangOS]) {
                const classifier = lib.natives[mojangOS].replace('${arch}', process.arch === 'x64' ? '64' : '32')
                const dl = lib.downloads?.classifiers?.[classifier]
                if (dl?.path) {
                    const np = path.join(this.libPath, dl.path)
                    if (fs.existsSync(np)) {
                        try {
                            const zip = new AdmZip(np)
                            const excludes = lib.extract?.exclude || []
                            for (const entry of zip.getEntries()) {
                                if (entry.isDirectory) continue
                                if (excludes.some(ex => entry.entryName.startsWith(ex))) continue
                                const outP = path.join(tempNativePath, entry.entryName)
                                fs.ensureDirSync(path.dirname(outP))
                                fs.writeFileSync(outP, entry.getData())
                            }
                        } catch {}
                    }
                }
            }
            if (lib.downloads?.artifact?.path) {
                const key = libKey(lib.name)
                addLib(key, path.join(this.libPath, lib.downloads.artifact.path))
            }
        }

        // 2. Mod loader manifest libraries (Fabric/Forge)
        if (this.modManifest && Array.isArray(this.modManifest.libraries)) {
            for (const lib of this.modManifest.libraries) {
                if (lib.downloads?.artifact?.path) {
                    const key = libKey(lib.name)
                    addLib(key, path.join(this.libPath, lib.downloads.artifact.path))
                } else if (lib.name) {
                    const parts = lib.name.split(':')
                    if (parts.length >= 3) {
                        const rel = path.join(...parts[0].split('.'), parts[1], parts[2], `${parts[1]}-${parts[2]}.jar`)
                        addLib(libKey(lib.name), path.join(this.libPath, rel))
                    }
                }
            }
        }

        // 3. Distribution server library & loader modules
        const walkLibs = list => {
            for (const mdl of list || []) {
                const t = mdl.rawModule.type
                if (t === Type.Library || t === Type.Fabric || t === Type.ForgeHosted) {
                    const key = libKey(mdl.rawModule.id)
                    addLib(key, mdl.getPath())
                }
                if (mdl.subModules && mdl.subModules.length) walkLibs(mdl.subModules)
            }
        }
        walkLibs(this.server.modules)

        // 4. Client Minecraft JAR
        const mcVer = this.server.rawServer.minecraftVersion
        const clientJar = path.join(this.commonDir, 'versions', mcVer, `${mcVer}.jar`)
        addLib('minecraft:client', clientJar)

        return Array.from(libs.values())
    }
}

module.exports = LesonProcessBuilder
