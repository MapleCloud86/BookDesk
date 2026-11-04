/* 无账号也可构建离线开发版；正式签名配置由发布环境提供。 */
module.exports = {
  appId: process.env.SHUAN_BUNDLE_ID || 'cn.shuan.bookdesk',
  productName: '书案',
  artifactName: 'Shuan-${version}-${arch}.${ext}',
  directories: { output: 'release' },
  asar: false,
  files: ['dist/**/*', 'desktop/**/*', 'server/**/*', 'package.json', '!desktop/native/CloudSync.swift', '!desktop/native/build/**/*'],
  extraResources: [{ from: 'desktop/native/build/ShuanCloudSync.app', to: 'cloud/ShuanCloudSync.app' }],
  mac: { category: 'public.app-category.books', minimumSystemVersion: '14.0', target: ['dmg'], identity: process.env.SHUAN_SIGN_IDENTITY || null, hardenedRuntime: true,
    entitlements: 'desktop/entitlements.mac.plist', entitlementsInherit: 'desktop/entitlements.mac.plist', signIgnore: ['ShuanCloudSync\\.app'] },
  dmg: { title: '书案' },
}
