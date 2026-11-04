/* 本机只需 Xcode Command Line Tools；账号/profile 不进入源码。 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
const root = new URL('..', import.meta.url).pathname
const app = join(root, 'desktop/native/build/ShuanCloudSync.app')
const binary = join(app, 'Contents/MacOS/ShuanCloudSync')
const arch = process.env.SHUAN_MAC_ARCH || process.arch
if (!['arm64', 'x64'].includes(arch)) throw new Error('仅支持 arm64 或 x64 Mac')
mkdirSync(join(app, 'Contents/MacOS'), { recursive: true })
execFileSync('xcrun', ['swiftc', '-parse-as-library', '-swift-version', '5', '-O', '-target', `${arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macos14.0`, join(root, 'desktop/native/CloudSync.swift'), '-o', binary], { stdio: 'inherit' })
const bundle = process.env.SHUAN_BUNDLE_ID || 'cn.shuan.bookdesk'
if (!/^[a-zA-Z0-9.-]+$/.test(bundle)) throw new Error('Bundle ID 无效')
writeFileSync(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundle}.cloudsync</string><key>CFBundleExecutable</key><string>ShuanCloudSync</string><key>CFBundleName</key><string>ShuanCloudSync</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>LSMinimumSystemVersion</key><string>14.0</string><key>LSUIElement</key><true/></dict></plist>`)
console.log(`✓ 已编译 CloudKit 接入：${binary}`)
const container = process.env.SHUAN_ICLOUD_CONTAINER
if (container) {
  if (!/^iCloud\.[a-zA-Z0-9.-]+$/.test(container)) throw new Error('iCloud Container ID 无效')
  const profile = process.env.SHUAN_CLOUD_PROFILE, identity = process.env.SHUAN_CLOUD_IDENTITY
  if (!profile || !identity) throw new Error('iCloud 构建需要 SHUAN_CLOUD_PROFILE 和 SHUAN_CLOUD_IDENTITY')
  const xml = execFileSync('security', ['cms', '-D', '-i', profile])
  const entitlements = JSON.parse(execFileSync('plutil', ['-extract', 'Entitlements', 'json', '-o', '-', '-'], { input: xml, encoding: 'utf8' }))
  const identifier = entitlements['com.apple.application-identifier']
  if (typeof identifier !== 'string' || !identifier.endsWith('.' + bundle + '.cloudsync')) throw new Error('profile 的 App ID 必须对应 CloudSync helper 的 Bundle ID')
  if (!entitlements['com.apple.developer.icloud-container-identifiers']?.includes(container) || !entitlements['com.apple.developer.icloud-services']?.includes('CloudKit')) throw new Error('profile 未包含指定 CloudKit 容器权限')
  const plistFile = join(root, 'desktop/native/build/cloud.entitlements.plist')
  writeFileSync(plistFile, JSON.stringify(entitlements))
  execFileSync('plutil', ['-convert', 'xml1', plistFile])
  copyFileSync(profile, join(app, 'Contents/embedded.provisionprofile'))
  execFileSync('codesign', ['--force', '--sign', identity, '--options', 'runtime', '--entitlements', plistFile, app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--strict', app], { stdio: 'inherit' })
  writeFileSync(join(root, 'desktop/icloud-build.json'), JSON.stringify({ container, bundle, environment: entitlements['com.apple.developer.icloud-container-environment'] ?? 'Development' }))
  console.log('✓ 已配置 iCloud 容器与 helper 签名；真实同步仍需双机验收')
} else writeFileSync(join(root, 'desktop/icloud-build.json'), '{}\n')
