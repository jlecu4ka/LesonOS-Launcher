
const fs = require('fs-extra')
const path = require('path')
const { DistributionAPI } = require('helios-core/common')
const { FullRepair, downloadQueue } = require('helios-core/dl')
const {
    validateSelectedJvm,
    ensureJavaDirIsRoot,
    javaExecFromRoot,
    discoverBestJvmInstallation,
    latestOpenJDK,
    extractJdk
} = require('helios-core/java')
const cfg = require('./config')
const LesonProcessBuilder = require('./processBuilder')

const DISTRO_URL = 'https://leson-os.online/launcher/distribution.json'
const CLIENT_DEFAULTS_URL = 'https://leson-os.online/launcher/client_defaults.json'

const FALLBACK_CLIENT_DEFAULTS = {
    defaultsVersion: 'v2',
    fov: 0.75, // 100° in Minecraft options.txt scale: (deg - 70) / 40
    soundMaster: 0.1,
    soundMusic: 0.1,
    skipOnboarding: true,
    autoEnableResourcePacks: ['file/lesonpack.zip'],
    resourcePackUrls: {
        'lesonpack.zip': 'https://leson-os.online/launcher/resourcepacks/lesonpack.zip'
    }
}

async function fetchClientDefaults() {
    try {
        const res = await fetch(CLIENT_DEFAULTS_URL, { signal: AbortSignal.timeout(4000) })
        if (res.ok) {
            const d = await res.json()
            if (d && typeof d === 'object') {
                return { ...FALLBACK_CLIENT_DEFAULTS, ...d }
            }
        }
    } catch {}
    return { ...FALLBACK_CLIENT_DEFAULTS }
}

const REQUIRED_SERVERS = [
    { name: 'LesonOS-MC (RU)', ip: 'leson-os.online' },
    { name: 'LesonOS-MC (Global)', ip: 'eu.leson-os.online' }
]

// Minimal uncompressed NBT parser for Minecraft servers.dat (preserves custom user servers)
function parseServersDat(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 5 || buf[0] !== 10) return []
    let pos = 1
    const rByte = () => { const v = buf.readInt8(pos); pos += 1; return v }
    const rShort = () => { const v = buf.readUInt16BE(pos); pos += 2; return v }
    const rInt = () => { const v = buf.readInt32BE(pos); pos += 4; return v }
    const rStr = () => { const len = rShort(); const s = buf.toString('utf8', pos, pos + len); pos += len; return s }
    const skipPayload = type => {
        switch (type) {
            case 1: pos += 1; break
            case 2: pos += 2; break
            case 3: case 5: pos += 4; break
            case 4: case 6: pos += 8; break
            case 7: pos += rInt(); break
            case 8: pos += rShort(); break
            case 9: { const et = rByte(); const n = rInt(); for (let i = 0; i < n; i++) skipPayload(et); break }
            case 10: while (pos < buf.length) { const t = rByte(); if (t === 0) break; rStr(); skipPayload(t) } break
            case 11: pos += rInt() * 4; break
            case 12: pos += rInt() * 8; break
            default: throw new Error('Unknown NBT tag ' + type)
        }
    }
    try {
        rStr() // root name
        while (pos < buf.length) {
            const tag = rByte()
            if (tag === 0) break
            const name = rStr()
            if (tag === 9 && name === 'servers') {
                const elemType = rByte()
                const count = rInt()
                if (elemType !== 10) return []
                const out = []
                for (let i = 0; i < count; i++) {
                    const entry = {}
                    while (pos < buf.length) {
                        const ct = rByte()
                        if (ct === 0) break
                        const cn = rStr()
                        if (ct === 8) entry[cn] = rStr()
                        else if (ct === 1) entry[cn] = rByte()
                        else skipPayload(ct)
                    }
                    if (entry.ip) out.push(entry)
                }
                return out
            }
            skipPayload(tag)
        }
    } catch {}
    return []
}

function buildServersDatBuffer(entries) {
    const parts = []
    const wByte = b => parts.push(Buffer.from([b & 0xff]))
    const wShort = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n, 0); parts.push(b) }
    const wInt = n => { const b = Buffer.alloc(4); b.writeInt32BE(n, 0); parts.push(b) }
    const wStr = s => { const sb = Buffer.from(String(s), 'utf8'); wShort(sb.length); parts.push(sb) }
    wByte(10); wStr('') // Root TAG_Compound
    wByte(9); wStr('servers') // TAG_List "servers"
    wByte(10); wInt(entries.length)
    for (const e of entries) {
        wByte(8); wStr('name'); wStr(e.name || e.ip)
        wByte(8); wStr('ip'); wStr(e.ip)
        if (typeof e.icon === 'string' && e.icon.length) {
            wByte(8); wStr('icon'); wStr(e.icon)
        }
        if (typeof e.hidden === 'number') {
            wByte(1); wStr('hidden'); wByte(e.hidden)
        }
        wByte(1); wStr('acceptTextures'); wByte(e.acceptTextures === undefined ? 1 : e.acceptTextures)
        wByte(0) // End entry compound
    }
    wByte(0) // End root compound
    return Buffer.concat(parts)
}

// First-launch defaults: FOV 100, master volume 10%, music 10%, no first-time accessibility onboarding.
// FOV/volume are applied only once (marker file) so the player's later changes are respected.
// First-launch defaults: FOV 100° (0.75), master/music volume 10%, skip onboarding,
// and auto-enable server resourcepacks (lesonpack.zip) configured in Launcher Studio.
async function ensureDefaultOptions(instanceDir, remoteDefaults = null) {
    try {
        await fs.ensureDir(instanceDir)
        const defaults = remoteDefaults || await fetchClientDefaults()
        const rpDir = path.join(instanceDir, 'resourcepacks')
        await fs.ensureDir(rpDir)

        // Ensure configured resourcepack .zip files exist in resourcepacks/ (fallback if not downloaded by Helios)
        const rpUrls = defaults.resourcePackUrls || {}
        for (const [fileName, url] of Object.entries(rpUrls)) {
            const safe = path.basename(fileName)
            const dest = path.join(rpDir, safe)
            if (!(await fs.pathExists(dest)) && typeof url === 'string' && /^https?:\/\//i.test(url)) {
                try {
                    const r = await fetch(url, { signal: AbortSignal.timeout(10000) })
                    if (r.ok) {
                        await fs.writeFile(dest, Buffer.from(await r.arrayBuffer()))
                    }
                } catch {}
            }
        }

        const optPath = path.join(instanceDir, 'options.txt')
        const verTag = String(defaults.defaultsVersion || 'v2').replace(/[^a-zA-Z0-9_-]/g, '')
        const marker = path.join(instanceDir, `.lesonos_defaults_${verTag}`)
        const lines = (await fs.pathExists(optPath))
            ? (await fs.readFile(optPath, 'utf8')).split(/\r?\n/).filter(l => l.length)
            : []

        const getKey = k => {
            const line = lines.find(l => l.startsWith(k + ':'))
            return line ? line.slice(k.length + 1) : null
        }
        const setKey = (k, v) => {
            const i = lines.findIndex(l => l.startsWith(k + ':'))
            if (i >= 0) lines[i] = `${k}:${v}`
            else lines.push(`${k}:${v}`)
        }

        // Always skip the first-time setup screen when enabled
        if (defaults.skipOnboarding !== false) {
            setKey('onboardAccessibility', 'false')
            setKey('joinedFirstServer', 'true')
        }

        // Normalize FOV if user had broken degree value (> 2.0) from v1.0.9
        const curFov = parseFloat(getKey('fov'))
        if (!Number.isNaN(curFov) && curFov > 2.0) {
            const norm = Math.max(-1.0, Math.min(1.5, (curFov - 70) / 40))
            setKey('fov', String(Number(norm.toFixed(4))))
        }

        // Apply FOV & volume once per defaultsVersion so player's later tweaks are preserved
        if (!(await fs.pathExists(marker))) {
            let fovVal = Number(defaults.fov ?? 0.75)
            if (fovVal > 2.0) fovVal = (fovVal - 70) / 40
            setKey('fov', String(Number(fovVal.toFixed(4))))
            setKey('soundCategory_master', String(Number(defaults.soundMaster ?? 0.1)))
            setKey('soundCategory_music', String(Number(defaults.soundMusic ?? 0.1)))
            await fs.writeFile(marker, new Date().toISOString())
        }

        // Auto-enable configured resourcepacks (e.g. "file/lesonpack.zip") in options.txt
        const autoPacks = Array.isArray(defaults.autoEnableResourcePacks) ? defaults.autoEnableResourcePacks : []
        if (autoPacks.length) {
            let currentPacks = ['vanilla']
            const rawRp = getKey('resourcePacks')
            if (rawRp) {
                try {
                    const parsed = JSON.parse(rawRp)
                    if (Array.isArray(parsed)) currentPacks = parsed
                } catch {}
            }
            if (!currentPacks.includes('vanilla')) currentPacks.unshift('vanilla')
            for (const packId of autoPacks) {
                const fileName = packId.startsWith('file/') ? packId.slice(5) : packId
                if (await fs.pathExists(path.join(rpDir, fileName))) {
                    if (!currentPacks.includes(packId)) {
                        currentPacks.push(packId)
                    }
                }
            }
            setKey('resourcePacks', JSON.stringify(currentPacks))
        }

        await fs.writeFile(optPath, lines.join('\n') + '\n')
        return true
    } catch {
        return false
    }
}

async function ensureAutoAcceptResourcePack(instanceDir) {
    try {
        await fs.ensureDir(instanceDir)
        const sdat = path.join(instanceDir, 'servers.dat')
        let existing = []
        if (await fs.pathExists(sdat)) {
            existing = parseServersDat(await fs.readFile(sdat))
        }
        const byIp = new Map()
        for (const e of existing) {
            const key = String(e.ip || '').trim().toLowerCase()
            if (key) byIp.set(key, e)
        }
        const merged = []
        const seen = new Set()
        for (const req of REQUIRED_SERVERS) {
            const key = req.ip.toLowerCase()
            const prev = byIp.get(key) || {}
            merged.push({
                ...prev,
                name: req.name,
                ip: req.ip,
                acceptTextures: 1 // Always auto-accept LesonOS server resource packs!
            })
            seen.add(key)
        }
        for (const e of existing) {
            const key = String(e.ip || '').trim().toLowerCase()
            if (!key || seen.has(key)) continue
            // Also force acceptTextures: 1 for any *.leson-os.online subdomain
            const forceAccept = key.endsWith('leson-os.online') || key.endsWith('leson-os.online:25565')
            merged.push(forceAccept ? { ...e, acceptTextures: 1 } : e)
            seen.add(key)
        }
        await fs.writeFile(sdat, buildServersDatBuffer(merged))
        return true
    } catch {
        return false
    }
}

let distroApi = null
let activeChild = null

function getDistroApi() {
    if (!distroApi) {
        distroApi = new DistributionAPI(
            cfg.getLauncherDir(),
            cfg.getCommonDir(),
            cfg.getInstancesDir(),
            DISTRO_URL,
            false
        )
    }
    return distroApi
}

async function getDistribution(forceRefresh = false) {
    const api = getDistroApi()
    if (forceRefresh) {
        return await api.refreshDistributionOrFallback()
    }
    try {
        return await api.getDistribution()
    } catch {
        return await api.refreshDistributionOrFallback()
    }
}

async function ensureJava(server, onProgress) {
    const settings = cfg.getSettings()
    const javaOpts = server.effectiveJavaOptions

    // 1. User-configured Java path
    if (settings.javaPath && fs.existsSync(settings.javaPath)) {
        const res = await validateSelectedJvm(ensureJavaDirIsRoot(settings.javaPath), javaOpts.supported)
        if (res && res.valid) {
            return javaExecFromRoot(ensureJavaDirIsRoot(settings.javaPath))
        }
    }

    // 2. Discover system / runtime Java matching required version (25 for 26.3, 21 for 1.21.11)
    onProgress({ stage: 'java', percent: 5, message: `Поиск Java ${javaOpts.suggestedMajor}+...` })
    const discovered = await discoverBestJvmInstallation(cfg.getRuntimesDir(), javaOpts.supported)
    if (discovered) {
        return javaExecFromRoot(discovered.path)
    }

    // 3. Download Adoptium/Temurin OpenJDK automatically
    onProgress({ stage: 'java', percent: 10, message: `Загрузка OpenJDK ${javaOpts.suggestedMajor}...` })
    const jdkAsset = await latestOpenJDK(javaOpts.suggestedMajor, cfg.getRuntimesDir(), javaOpts.distribution)
    if (!jdkAsset) {
        throw new Error(`Не удалось найти OpenJDK ${javaOpts.suggestedMajor} для вашей ОС. Укажите путь к Java в настройках.`)
    }

    await downloadQueue([jdkAsset], (received, total) => {
        const pct = total > 0 ? Math.min(95, Math.round((received / total) * 100)) : 50
        onProgress({ stage: 'java', percent: pct, message: `Загрузка Java ${javaOpts.suggestedMajor}... ${pct}%` })
    })

    onProgress({ stage: 'java', percent: 97, message: 'Распаковка Java...' })
    const extractedRoot = await extractJdk(jdkAsset.path)
    return javaExecFromRoot(extractedRoot)
}

async function launchGame(serverId, authUser, launcherVersion, callbacks) {
    const { onProgress, onLog, onLaunched, onExit } = callbacks
    if (activeChild) {
        throw new Error('Игра уже запущена')
    }

    onProgress({ stage: 'distro', percent: 2, message: 'Получение конфигурации серверов...' })
    const distro = await getDistribution(true)
    const server = distro.getServerById(serverId) || distro.getMainServer()
    if (!server) {
        throw new Error('Сервер не найден в distribution.json')
    }

    const javaExec = await ensureJava(server, onProgress)

    onProgress({ stage: 'validate', percent: 15, message: 'Проверка файлов игры и модов...' })
    const fullRepair = new FullRepair(
        cfg.getCommonDir(),
        cfg.getInstancesDir(),
        cfg.getLauncherDir(),
        server.rawServer.id,
        false
    )
    fullRepair.spawnReceiver()
    fullRepair.childProcess.on('error', err => {
        if (onLog) onLog('error', String(err))
    })

    let invalidCount = 0
    try {
        invalidCount = await fullRepair.verifyFiles(percent => {
            onProgress({ stage: 'validate', percent: 15 + Math.round(percent * 0.35), message: `Проверка файлов... ${percent}%` })
        })
    } catch (err) {
        fullRepair.destroyReceiver()
        throw new Error(`Ошибка проверки файлов: ${err.message || err}`)
    }

    if (invalidCount > 0) {
        onProgress({ stage: 'download', percent: 50, message: `Загрузка файлов (${invalidCount})...` })
        try {
            await fullRepair.download(percent => {
                onProgress({ stage: 'download', percent: 50 + Math.round(percent * 0.45), message: `Загрузка ресурсов... ${percent}%` })
            })
        } catch (err) {
            fullRepair.destroyReceiver()
            throw new Error(`Ошибка загрузки файлов: ${err.message || err}`)
        }
    }

    fullRepair.destroyReceiver()

    // FullRepair is only an IPC transmitter: manifests must be read from disk
    const mcVer = server.rawServer.minecraftVersion
    const vanillaPath = path.join(cfg.getCommonDir(), 'versions', mcVer, `${mcVer}.json`)
    if (!(await fs.pathExists(vanillaPath))) {
        throw new Error(`Не найден манифест Minecraft ${mcVer}: ${vanillaPath}. Нажмите «Сбросить кэш файлов» в Настройках и повторите.`)
    }
    const vanillaManifest = await fs.readJson(vanillaPath)

    let modManifest = null
    const findManifestModule = list => {
        for (const m of list || []) {
            if (m.rawModule.type === 'VersionManifest') return m
            const sub = findManifestModule(m.subModules)
            if (sub) return sub
        }
        return null
    }
    const mm = findManifestModule(server.modules)
    if (mm) {
        const p = mm.getPath()
        if (await fs.pathExists(p)) {
            modManifest = await fs.readJson(p)
        } else if (onLog) {
            onLog('warn', `[LesonOS] Манифест загрузчика не найден: ${p}`)
        }
    }

    // Ensure servers.dat has LesonOS RU + Global with acceptTextures: 1 (auto-accept server resource packs)
    const instanceDir = path.join(cfg.getInstancesDir(), server.rawServer.id)
    await ensureDefaultOptions(instanceDir)
    const rpOk = await ensureAutoAcceptResourcePack(instanceDir)
    if (onLog && rpOk) {
        onLog('info', `[LesonOS] servers.dat синхронизирован (acceptTextures=1 для leson-os.online и eu.leson-os.online)`)
    }

    onProgress({ stage: 'launch', percent: 98, message: `Запуск Minecraft ${server.rawServer.minecraftVersion}...` })
    const pb = new LesonProcessBuilder(server, vanillaManifest, modManifest, authUser, javaExec, launcherVersion)
    activeChild = pb.build(onLog, code => {
        activeChild = null
        if (onExit) onExit(code)
    })

    onProgress({ stage: 'running', percent: 100, message: 'Minecraft запущен!' })
    if (onLaunched) onLaunched()
    return true
}

function isRunning() {
    return !!activeChild
}

module.exports = {
    DISTRO_URL,
    getDistribution,
    launchGame,
    isRunning,
    ensureAutoAcceptResourcePack,
    ensureDefaultOptions,
    parseServersDat,
    buildServersDatBuffer
}
