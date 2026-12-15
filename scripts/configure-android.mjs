import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const androidResDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');
const manifestPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

// 1. Enable cleartext HTTP proxy URLs in AndroidManifest.xml
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  if (!manifest.includes('usesCleartextTraffic')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:usesCleartextTraffic="true"'
    );
  }
  if (!manifest.includes('android.permission.INTERNET')) {
    manifest = manifest.replace(
      '</manifest>',
      '    <uses-permission android:name="android.permission.INTERNET" />\n</manifest>'
    );
  }
  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Updated AndroidManifest.xml');
}

// 1b. Ensure Android app display name is MMWN
const stringsPath = path.join(androidResDir, 'values', 'strings.xml');
if (fs.existsSync(stringsPath)) {
  let stringsXml = fs.readFileSync(stringsPath, 'utf8');
  stringsXml = stringsXml.replace(
    /<string name="app_name">[^<]*<\/string>/,
    '<string name="app_name">MMWN</string>'
  );
  stringsXml = stringsXml.replace(
    /<string name="title_activity_main">[^<]*<\/string>/,
    '<string name="title_activity_main">MMWN</string>'
  );
  fs.writeFileSync(stringsPath, stringsXml, 'utf8');
  console.log('Updated Android app display name to MMWN');
}

// 2. Sync ShweNovel launcher icons into mipmap-* folders
const iconAny = path.join(rootDir, 'public', 'pwa-512x512.png');
const iconMaskable = path.join(rootDir, 'public', 'pwa-maskable-512x512.png');
const fallbackIcon = fs.existsSync(iconAny) ? iconAny : iconMaskable;
const foregroundIcon = fs.existsSync(iconMaskable) ? iconMaskable : iconAny;

if (fs.existsSync(androidResDir) && fs.existsSync(fallbackIcon)) {
  const densities = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
  for (const density of densities) {
    const dir = path.join(androidResDir, `mipmap-${density}`);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.copyFileSync(fallbackIcon, path.join(dir, 'ic_launcher.png'));
    fs.copyFileSync(fallbackIcon, path.join(dir, 'ic_launcher_round.png'));
    fs.copyFileSync(foregroundIcon, path.join(dir, 'ic_launcher_foreground.png'));
  }

  // Update adaptive icon background color to match ShweNovel dark charcoal-stone (#1C1917)
  const bgValuesPath = path.join(androidResDir, 'values', 'ic_launcher_background.xml');
  if (!fs.existsSync(path.dirname(bgValuesPath))) {
    fs.mkdirSync(path.dirname(bgValuesPath), { recursive: true });
  }
  fs.writeFileSync(
    bgValuesPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#1C1917</color>\n</resources>\n`,
    'utf8'
  );

  // Ensure adaptive icon XML uses @color/ic_launcher_background and @mipmap/ic_launcher_foreground
  const anydpiDir = path.join(androidResDir, 'mipmap-anydpi-v26');
  if (fs.existsSync(anydpiDir)) {
    const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n`;
    fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
    fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');
  }

  console.log('Synced ShweNovel launcher icons into Android resources');
}

// 3. Configure Release Signing (only when CI provides ANDROID_KEYSTORE_PATH & credentials)
const keystorePath = process.env.ANDROID_KEYSTORE_PATH;
const keystorePassword = process.env.ANDROID_KEYSTORE_PASSWORD;
const keyAlias = process.env.ANDROID_KEY_ALIAS;
const keyPassword = process.env.ANDROID_KEY_PASSWORD;
const versionCodeRaw = process.env.ANDROID_VERSION_CODE;
const versionNameRaw = process.env.ANDROID_VERSION_NAME;

const appGradleGroovy = path.join(rootDir, 'android', 'app', 'build.gradle');
const appGradleKts = path.join(rootDir, 'android', 'app', 'build.gradle.kts');

if (keystorePath && fs.existsSync(keystorePath) && keystorePassword && keyAlias && keyPassword) {
  const marker = '// ShweNovel Release Signing Config';
  if (fs.existsSync(appGradleGroovy)) {
    let gradle = fs.readFileSync(appGradleGroovy, 'utf8');
    if (!gradle.includes(marker)) {
      const versionLines = [
        versionCodeRaw && /^\d+$/.test(versionCodeRaw.trim())
          ? `        versionCode ${versionCodeRaw.trim()}`
          : '',
        versionNameRaw ? `        versionName "${versionNameRaw.trim()}"` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const signingBlock = `
${marker}
android {
    signingConfigs {
        release {
            def ksStorePass = System.getenv("ANDROID_KEYSTORE_PASSWORD").replaceAll(/[\r\n]/, "")
            def ksRawKeyPass = System.getenv("ANDROID_KEY_PASSWORD").replaceAll(/[\r\n]/, "")
            def ksAlias = (System.getenv("ANDROID_RESOLVED_KEY_ALIAS") ?: System.getenv("ANDROID_KEY_ALIAS")).trim()
            def ksType = (System.getenv("ANDROID_KEYSTORE_TYPE") ?: "").trim()
            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH").trim())
            if (ksType) {
                storeType ksType
            }
            storePassword ksStorePass
            keyAlias ksAlias
            keyPassword (System.getenv("USE_STOREPASS_AS_KEYPASS") == "true" ? ksStorePass : ksRawKeyPass)
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
            minifyEnabled false
        }
    }${versionLines ? `\n    defaultConfig {\n${versionLines}\n    }` : ''}
}
`;
      gradle = `${gradle.trimEnd()}\n${signingBlock}`;
      fs.writeFileSync(appGradleGroovy, gradle, 'utf8');
      console.log('Configured release signing in android/app/build.gradle');
    }
  } else if (fs.existsSync(appGradleKts)) {
    let gradleKts = fs.readFileSync(appGradleKts, 'utf8');
    if (!gradleKts.includes(marker)) {
      const signingBlock = `
${marker}
android {
    signingConfigs {
        create("release") {
            storeFile = file(System.getenv("ANDROID_KEYSTORE_PATH"))
            storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("ANDROID_KEY_ALIAS")
            keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
    buildTypes {
        getByName("release") {
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
        }
    }
}
`;
      gradleKts = `${gradleKts.trimEnd()}\n${signingBlock}`;
      fs.writeFileSync(appGradleKts, gradleKts, 'utf8');
      console.log('Configured release signing in android/app/build.gradle.kts');
    }
  }
} else {
  console.log('No release keystore env vars detected — keeping debug build config.');
}

// 4. Enable Google Sign-In in @capacitor-firebase/authentication
const variablesGradlePath = path.join(rootDir, 'android', 'variables.gradle');
if (fs.existsSync(variablesGradlePath)) {
  let varsContent = fs.readFileSync(variablesGradlePath, 'utf8');
  if (!varsContent.includes('rgcfaIncludeGoogle')) {
    varsContent = varsContent.replace(
      /ext\s*\{/,
      'ext {\n    rgcfaIncludeGoogle = true'
    );
    fs.writeFileSync(variablesGradlePath, varsContent, 'utf8');
    console.log('Enabled rgcfaIncludeGoogle = true in android/variables.gradle');
  } else {
    varsContent = varsContent.replace(
      /rgcfaIncludeGoogle\s*=\s*(false|true)/,
      'rgcfaIncludeGoogle = true'
    );
    fs.writeFileSync(variablesGradlePath, varsContent, 'utf8');
  }
}

// 5. Wire google-services.json plugin when present (decoded from GOOGLE_SERVICES_JSON_BASE64 in CI)
const googleServicesPath = path.join(rootDir, 'android', 'app', 'google-services.json');
const rootBuildGradlePath = path.join(rootDir, 'android', 'build.gradle');
if (fs.existsSync(googleServicesPath)) {
  if (fs.existsSync(rootBuildGradlePath)) {
    let rootGradle = fs.readFileSync(rootBuildGradlePath, 'utf8');
    if (!rootGradle.includes('com.google.gms:google-services')) {
      rootGradle = rootGradle.replace(
        /dependencies\s*\{/,
        "dependencies {\n        classpath 'com.google.gms:google-services:4.4.2'"
      );
      fs.writeFileSync(rootBuildGradlePath, rootGradle, 'utf8');
      console.log('Added com.google.gms:google-services classpath to android/build.gradle');
    }
  }
  if (fs.existsSync(appGradleGroovy)) {
    let appGradle = fs.readFileSync(appGradleGroovy, 'utf8');
    if (!appGradle.includes("com.google.gms.google-services")) {
      appGradle = `${appGradle.trimEnd()}\n\napply plugin: 'com.google.gms.google-services'\n`;
      fs.writeFileSync(appGradleGroovy, appGradle, 'utf8');
      console.log('Applied com.google.gms.google-services plugin in android/app/build.gradle');
    }
  }
} else {
  console.log('google-services.json not found — skipping com.google.gms.google-services plugin.');
}

