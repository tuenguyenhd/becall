// Release signing for `expo prebuild`: reads the keystore from Gradle properties
// (BECALL_UPLOAD_*), kept in ~/.gradle/gradle.properties, never in the repo.
// Without those properties the release build falls back to the debug key, so CI and
// other machines can still build.
const { withAppBuildGradle } = require('expo/config-plugins')

const SIGNING = `
        release {
            if (project.hasProperty('BECALL_UPLOAD_STORE_FILE')) {
                storeFile file(BECALL_UPLOAD_STORE_FILE)
                storePassword BECALL_UPLOAD_STORE_PASSWORD
                keyAlias BECALL_UPLOAD_KEY_ALIAS
                keyPassword BECALL_UPLOAD_KEY_PASSWORD
            }
        }`

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let g = cfg.modResults.contents
    if (!g.includes('BECALL_UPLOAD_STORE_FILE')) {
      g = g.replace(/signingConfigs \{\n(\s+debug \{[\s\S]*?\n\s+\})/, (m) => m + SIGNING)
      g = g.replace(
        /(release \{\n(?:\s*\/\/.*\n)*\s*)signingConfig signingConfigs\.debug/,
        "$1signingConfig project.hasProperty('BECALL_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug",
      )
    }
    cfg.modResults.contents = g
    return cfg
  })
}
