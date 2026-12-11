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
