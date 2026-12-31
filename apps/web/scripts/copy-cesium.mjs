// Cesium loads its workers and textures by address, so they are served as they are.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const from = 'node_modules/cesium/Build/Cesium'
const to = 'public/cesium'
const version = JSON.parse(readFileSync('node_modules/cesium/package.json')).version
if (!existsSync(`${to}/version`) || readFileSync(`${to}/version`, 'utf8') !== version) {
  rmSync(to, { recursive: true, force: true })
  for (const part of ['Workers', 'ThirdParty', 'Assets']) cpSync(`${from}/${part}`, `${to}/${part}`, { recursive: true })
  writeFileSync(`${to}/version`, version)
}
