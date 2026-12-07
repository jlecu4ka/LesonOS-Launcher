
function buildServersDatBuffer(entries) {
  const parts = [];
  const wByte = b => parts.push(Buffer.from([b & 0xff]));
  const wShort = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n, 0); parts.push(b); };
  const wInt = n => { const b = Buffer.alloc(4); b.writeInt32BE(n, 0); parts.push(b); };
  const wStr = s => { const sb = Buffer.from(String(s), 'utf8'); wShort(sb.length); parts.push(sb); };
  wByte(10); wStr(''); // Root TAG_Compound
  wByte(9); wStr('servers'); // TAG_List "servers"
  wByte(10); wInt(entries.length);
  for (const e of entries) {
    wByte(8); wStr('name'); wStr(e.name);
    wByte(8); wStr('ip'); wStr(e.ip);
    wByte(1); wStr('acceptTextures'); wByte(1); // 1 = Auto-accept server resource packs!
    wByte(0); // End compound
  }
  wByte(0); // End root
  return Buffer.concat(parts);
}

async function ensureAutoAcceptResourcePack(instanceDir) {
  try {
    const sdat = path.join(instanceDir, 'servers.dat');
    const buf = buildServersDatBuffer([
      { name: 'LesonOS-MC (RU)', ip: 'leson-os.online' },
      { name: 'LesonOS-MC (Global)', ip: 'eu.leson-os.online' }
    ]);
    await fs.writeFile(sdat, buf);
  } catch (_) {}
}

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

    const vanillaManifest = fullRepair.vanillaManifest
    const modManifest = fullRepair.modManifest
    fullRepair.destroyReceiver()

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
    isRunning
}
