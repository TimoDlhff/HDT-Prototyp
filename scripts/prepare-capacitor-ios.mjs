import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const infoPlistPath = 'ios/App/App/Info.plist';
const capacitorConfigPath = 'ios/App/App/capacitor.config.json';
const cameraUsageKey = 'NSCameraUsageDescription';
const cameraUsageText =
  'Die Kamera wird verwendet, um den blauen Sticker zu tracken und die Bildqualitaet vor der Aufnahme zu pruefen.';
const iosPluginClass = 'HdtDevice';

if (!existsSync(infoPlistPath)) {
  console.warn(`Skipping iOS camera permission setup. Missing ${infoPlistPath}.`);
  process.exit(0);
}

const plist = readFileSync(infoPlistPath, 'utf8');

if (!plist.includes(`<key>${cameraUsageKey}</key>`)) {
  const updatedPlist = plist.replace(
    '</dict>',
    `\t<key>${cameraUsageKey}</key>\n\t<string>${cameraUsageText}</string>\n</dict>`,
  );

  if (updatedPlist === plist) {
    console.warn(`Could not update ${infoPlistPath}. Please add ${cameraUsageKey} manually.`);
  } else {
    writeFileSync(infoPlistPath, updatedPlist);
    console.log('Added iOS camera permission text.');
  }
} else {
  console.log('iOS camera permission is already configured.');
}

if (!existsSync(capacitorConfigPath)) {
  console.warn(`Skipping iOS native plugin setup. Missing ${capacitorConfigPath}.`);
  process.exit(0);
}

try {
  const capacitorConfig = JSON.parse(readFileSync(capacitorConfigPath, 'utf8'));
  const packageClassList = Array.isArray(capacitorConfig.packageClassList)
    ? capacitorConfig.packageClassList
    : [];

  if (!packageClassList.includes(iosPluginClass)) {
    capacitorConfig.packageClassList = [...packageClassList, iosPluginClass];
    writeFileSync(capacitorConfigPath, `${JSON.stringify(capacitorConfig, null, '\t')}\n`);
    console.log(`Registered iOS native plugin ${iosPluginClass}.`);
  } else {
    console.log(`iOS native plugin ${iosPluginClass} is already registered.`);
  }
} catch (error) {
  console.warn(
    `Could not update ${capacitorConfigPath}. Please add ${iosPluginClass} to packageClassList manually.`,
    error,
  );
}
