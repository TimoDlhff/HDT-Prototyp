import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, '..');

const filesToPatch = [
  'node_modules/@capacitor/android/capacitor/build.gradle',
  'android/app/capacitor.build.gradle',
  'android/capacitor-cordova-android-plugins/build.gradle',
];

let touchedAnyFile = false;

for (const relativePath of filesToPatch) {
  const absolutePath = resolve(projectRoot, relativePath);

  if (!existsSync(absolutePath)) {
    continue;
  }

  const source = readFileSync(absolutePath, 'utf8');
  const patched = source.replaceAll(
    'JavaVersion.VERSION_21',
    'JavaVersion.VERSION_17',
  );

  if (source === patched) {
    continue;
  }

  writeFileSync(absolutePath, patched, 'utf8');
  touchedAnyFile = true;
  console.log(`[java-patch] Aktualisiert: ${relativePath}`);
}

const androidBuildGradlePath = resolve(projectRoot, 'android/build.gradle');
if (existsSync(androidBuildGradlePath)) {
  const source = readFileSync(androidBuildGradlePath, 'utf8');
  const patched = source.replace(
    "classpath 'com.android.tools.build:gradle:8.7.2'",
    "classpath 'com.android.tools.build:gradle:8.6.0'",
  );

  if (source !== patched) {
    writeFileSync(androidBuildGradlePath, patched, 'utf8');
    touchedAnyFile = true;
    console.log('[agp-patch] Aktualisiert: android/build.gradle');
  }
}

const gradleWrapperPath = resolve(
  projectRoot,
  'android/gradle/wrapper/gradle-wrapper.properties',
);
if (existsSync(gradleWrapperPath)) {
  const source = readFileSync(gradleWrapperPath, 'utf8');
  const patched = source.replace(
    'distributionUrl=https\\://services.gradle.org/distributions/gradle-8.11.1-all.zip',
    'distributionUrl=https\\://services.gradle.org/distributions/gradle-8.7-all.zip',
  );

  if (source !== patched) {
    writeFileSync(gradleWrapperPath, patched, 'utf8');
    touchedAnyFile = true;
    console.log(
      '[gradle-wrapper-patch] Aktualisiert: android/gradle/wrapper/gradle-wrapper.properties',
    );
  }
}

if (!touchedAnyFile) {
  console.log(
    '[android-patch] Keine Anpassung noetig oder Android-Projekt noch nicht erzeugt.',
  );
}
