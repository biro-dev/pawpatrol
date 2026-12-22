const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withDangerousMod,
  withGradleProperties,
  withMainApplication,
  withProjectBuildGradle,
} = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const PLUGIN_NAME = 'with-pawping-floating-avatar';
const PLUGIN_VERSION = '1.0.0';

const OVERLAY_SERVICE_NAME = 'com.pawping.overlay.FloatingAvatarService';
const BOOT_RECEIVER_NAME = 'com.pawping.overlay.BootReceiver';
const RESTART_RECEIVER_NAME = 'com.pawping.overlay.OverlayRestartReceiver';
const WATCHDOG_JOB_SERVICE_NAME = 'com.pawping.overlay.OverlayWatchdogJobService';
const OVERLAY_PACKAGE_IMPORT = 'com.pawping.overlay.FloatingAvatarPackage';
const SPECIAL_USE_PROPERTY = 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE';
const SPECIAL_USE_EXPLANATION =
  'Displays persistent floating partner and friend-circle animal avatar overlay bubbles for live battery/mood status, tap-and-buzz reactions, and proximity alerts.';

const REQUIRED_PERMISSIONS = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.VIBRATE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.PACKAGE_USAGE_STATS',
];

const KOTLIN_SOURCE_FILES = [
  'AvatarBubbleView.kt',
  'BootReceiver.kt',
  'DeviceActivityHelper.kt',
  'FloatingAvatarService.kt',
  'FloatingAvatarModule.kt',
  'FloatingAvatarPackage.kt',
  'OverlayRestartReceiver.kt',
  'OverlayWatchdogJobService.kt',
];

function ensureManifestPermissions(androidManifest) {
  if (!androidManifest.manifest.$) {
    androidManifest.manifest.$ = {};
  }
  if (!androidManifest.manifest.$['xmlns:tools']) {
    androidManifest.manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
  }
  if (!Array.isArray(androidManifest.manifest['uses-permission'])) {
    androidManifest.manifest['uses-permission'] = [];
  }
  const existingPermissions = androidManifest.manifest['uses-permission'];

  for (const permission of REQUIRED_PERMISSIONS) {
    const existing = existingPermissions.find(
      (item) => item && item.$ && item.$['android:name'] === permission,
    );
    if (!existing) {
      const attrs = { 'android:name': permission };
      if (permission === 'android.permission.PACKAGE_USAGE_STATS') {
        attrs['tools:ignore'] = 'ProtectedPermissions';
      }
      existingPermissions.push({ $: attrs });
    } else if (
      permission === 'android.permission.PACKAGE_USAGE_STATS' &&
      !existing.$['tools:ignore']
    ) {
      existing.$['tools:ignore'] = 'ProtectedPermissions';
    }
  }
}

function ensureFloatingAvatarService(androidManifest) {
  const mainApplication =
    AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);

  if (!Array.isArray(mainApplication.service)) {
    mainApplication.service = [];
  }

  const services = mainApplication.service;
  let serviceEntry = services.find(
    (item) =>
      item &&
      item.$ &&
      (item.$['android:name'] === OVERLAY_SERVICE_NAME ||
        item.$['android:name'] === '.overlay.FloatingAvatarService'),
  );

  if (!serviceEntry) {
    serviceEntry = {
      $: {
        'android:name': OVERLAY_SERVICE_NAME,
      },
    };
    services.push(serviceEntry);
  }

  serviceEntry.$ = {
    ...serviceEntry.$,
    'android:name': OVERLAY_SERVICE_NAME,
    'android:enabled': 'true',
    'android:exported': 'false',
    'android:stopWithTask': 'false',
    'android:foregroundServiceType': 'specialUse',
  };

  if (!Array.isArray(serviceEntry.property)) {
    serviceEntry.property = [];
  }

  const subtypeProp = serviceEntry.property.find(
    (prop) => prop && prop.$ && prop.$['android:name'] === SPECIAL_USE_PROPERTY,
  );
  if (subtypeProp) {
    subtypeProp.$['android:value'] = SPECIAL_USE_EXPLANATION;
  } else {
    serviceEntry.property.push({
      $: {
        'android:name': SPECIAL_USE_PROPERTY,
        'android:value': SPECIAL_USE_EXPLANATION,
      },
    });
  }
}

const BOOT_RECEIVER_ACTIONS = [
  'android.intent.action.BOOT_COMPLETED',
  'android.intent.action.LOCKED_BOOT_COMPLETED',
  'android.intent.action.MY_PACKAGE_REPLACED',
  'android.intent.action.QUICKBOOT_POWERON',
  'com.htc.intent.action.QUICKBOOT_POWERON',
];

const RESTART_RECEIVER_ACTIONS = [
  'com.pawping.overlay.action.RESTART_OVERLAY',
  'com.pawping.overlay.action.POLL_WAKE',
];

function ensureOverlayWatchdogJobService(androidManifest) {
  const mainApplication =
    AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);

  if (!Array.isArray(mainApplication.service)) {
    mainApplication.service = [];
  }

  const services = mainApplication.service;
  let jobEntry = services.find(
    (item) =>
      item &&
      item.$ &&
      (item.$['android:name'] === WATCHDOG_JOB_SERVICE_NAME ||
        item.$['android:name'] === '.overlay.OverlayWatchdogJobService'),
  );

  if (!jobEntry) {
    jobEntry = { $: { 'android:name': WATCHDOG_JOB_SERVICE_NAME } };
    services.push(jobEntry);
  }

  jobEntry.$ = {
    ...jobEntry.$,
    'android:name': WATCHDOG_JOB_SERVICE_NAME,
    'android:enabled': 'true',
    'android:exported': 'false',
    'android:permission': 'android.permission.BIND_JOB_SERVICE',
  };
}

function ensureOverlayRestartReceiver(androidManifest) {
  const mainApplication =
    AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);

  if (!Array.isArray(mainApplication.receiver)) {
    mainApplication.receiver = [];
  }

  const receivers = mainApplication.receiver;
  let receiverEntry = receivers.find(
    (item) =>
      item &&
      item.$ &&
      (item.$['android:name'] === RESTART_RECEIVER_NAME ||
        item.$['android:name'] === '.overlay.OverlayRestartReceiver'),
  );

  if (!receiverEntry) {
    receiverEntry = { $: { 'android:name': RESTART_RECEIVER_NAME } };
    receivers.push(receiverEntry);
  }

  receiverEntry.$ = {
    ...receiverEntry.$,
    'android:name': RESTART_RECEIVER_NAME,
    'android:enabled': 'true',
    'android:exported': 'false',
  };

  if (!Array.isArray(receiverEntry['intent-filter'])) {
    receiverEntry['intent-filter'] = [];
  }

  let intentFilter = receiverEntry['intent-filter'][0];
  if (!intentFilter) {
    intentFilter = { action: [] };
    receiverEntry['intent-filter'].push(intentFilter);
  }
  if (!Array.isArray(intentFilter.action)) {
    intentFilter.action = [];
  }

  for (const actionName of RESTART_RECEIVER_ACTIONS) {
    const hasAction = intentFilter.action.some(
      (a) => a && a.$ && a.$['android:name'] === actionName,
    );
    if (!hasAction) {
      intentFilter.action.push({ $: { 'android:name': actionName } });
    }
  }
}

function ensureBootReceiver(androidManifest) {
  const mainApplication =
    AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);

  if (!Array.isArray(mainApplication.receiver)) {
    mainApplication.receiver = [];
  }

  const receivers = mainApplication.receiver;
  let receiverEntry = receivers.find(
    (item) =>
      item &&
      item.$ &&
      (item.$['android:name'] === BOOT_RECEIVER_NAME ||
        item.$['android:name'] === '.overlay.BootReceiver'),
  );

  if (!receiverEntry) {
    receiverEntry = {
      $: {
        'android:name': BOOT_RECEIVER_NAME,
      },
    };
    receivers.push(receiverEntry);
  }

  receiverEntry.$ = {
    ...receiverEntry.$,
    'android:name': BOOT_RECEIVER_NAME,
    'android:enabled': 'true',
    'android:exported': 'true',
  };

  if (!Array.isArray(receiverEntry['intent-filter'])) {
    receiverEntry['intent-filter'] = [];
  }

  let intentFilter = receiverEntry['intent-filter'][0];
  if (!intentFilter) {
    intentFilter = { action: [] };
    receiverEntry['intent-filter'].push(intentFilter);
  }
  if (!Array.isArray(intentFilter.action)) {
    intentFilter.action = [];
  }

  for (const actionName of BOOT_RECEIVER_ACTIONS) {
    const hasAction = intentFilter.action.some(
      (a) => a && a.$ && a.$['android:name'] === actionName,
    );
    if (!hasAction) {
      intentFilter.action.push({
        $: {
          'android:name': actionName,
        },
      });
    }
  }
}

function injectFloatingAvatarPackage(contents, language = 'kt') {
  const isJava = language === 'java';
  const importStatement = isJava
    ? `import ${OVERLAY_PACKAGE_IMPORT};`
    : `import ${OVERLAY_PACKAGE_IMPORT}`;

  let updated = contents;

  if (!updated.includes(`import ${OVERLAY_PACKAGE_IMPORT}`)) {
    const packageMatch = updated.match(/^package\s+[^\r\n]+/m);
    if (packageMatch && packageMatch.index !== undefined) {
      const insertAt = packageMatch.index + packageMatch[0].length;
      updated =
        updated.slice(0, insertAt) +
        `\n\n${importStatement}` +
        updated.slice(insertAt);
    } else {
      updated = `${importStatement}\n${updated}`;
    }
  }

  if (updated.includes('FloatingAvatarPackage(')) {
    return updated;
  }

  const applyBlockRegex = /PackageList\(this\)\.packages\.apply\s*\{/;
  if (applyBlockRegex.test(updated)) {
    return updated.replace(
      applyBlockRegex,
      (match) => `${match}\n              add(FloatingAvatarPackage())`,
    );
  }

  const valPackagesRegex =
    /(val\s+packages[^\r\n]*=\s*PackageList\(this\)\.packages\b(?!\s*\.apply))/;
  if (valPackagesRegex.test(updated)) {
    return updated.replace(
      valPackagesRegex,
      '$1\n            packages.add(FloatingAvatarPackage())',
    );
  }

  const returnPackagesRegex =
    /return\s+PackageList\(this\)\.packages\b(?!\s*\.apply)/;
  if (returnPackagesRegex.test(updated)) {
    return updated.replace(
      returnPackagesRegex,
      'return PackageList(this).packages.apply {\n              add(FloatingAvatarPackage())\n            }',
    );
  }

  const javaPackagesRegex =
    /(List<ReactPackage>\s+packages\s*=\s*new\s+PackageList\(this\)\.getPackages\(\);)/;
  if (javaPackagesRegex.test(updated)) {
    return updated.replace(
      javaPackagesRegex,
      '$1\n          packages.add(new FloatingAvatarPackage());',
    );
  }

  throw new Error(
    `[${PLUGIN_NAME}] Could not locate PackageList(this).packages in MainApplication.${language} to register FloatingAvatarPackage().`,
  );
}

function ensureLauncherQueries(androidManifest) {
  if (!Array.isArray(androidManifest.manifest.queries)) {
    androidManifest.manifest.queries = [];
  }
  let queriesBlock = androidManifest.manifest.queries[0];
  if (!queriesBlock) {
    queriesBlock = { intent: [] };
    androidManifest.manifest.queries.push(queriesBlock);
  }
  if (!Array.isArray(queriesBlock.intent)) {
    queriesBlock.intent = [];
  }
  const hasLauncherQuery = queriesBlock.intent.some((intent) => {
    const actions = Array.isArray(intent.action) ? intent.action : [];
    const cats = Array.isArray(intent.category) ? intent.category : [];
    return (
      actions.some((a) => a && a.$ && a.$['android:name'] === 'android.intent.action.MAIN') &&
      cats.some((c) => c && c.$ && c.$['android:name'] === 'android.intent.category.LAUNCHER')
    );
  });
  if (!hasLauncherQuery) {
    queriesBlock.intent.push({
      action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
      category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
    });
  }
}

function applyFloatingAvatarManifest(androidManifest) {
  ensureManifestPermissions(androidManifest);
  ensureLauncherQueries(androidManifest);
  ensureFloatingAvatarService(androidManifest);
  ensureOverlayWatchdogJobService(androidManifest);
  ensureBootReceiver(androidManifest);
  ensureOverlayRestartReceiver(androidManifest);
  return androidManifest;
}

const withFloatingAvatarManifest = (config) =>
  withAndroidManifest(config, (modConfig) => {
    applyFloatingAvatarManifest(modConfig.modResults);
    return modConfig;
  });

const withFloatingAvatarSources = (config) =>
  withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const { projectRoot, platformProjectRoot } = modConfig.modRequest;
      const sourceDir = path.join(
        projectRoot,
        'android-overlay',
        'src',
        'main',
        'java',
        'com',
        'pawping',
        'overlay',
      );
      const targetDir = path.join(
        platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'pawping',
        'overlay',
      );

      if (!fs.existsSync(sourceDir)) {
        throw new Error(
          `[${PLUGIN_NAME}] Missing Kotlin overlay source directory: ${sourceDir}`,
        );
      }

      fs.mkdirSync(targetDir, { recursive: true });

      const discoveredFiles = fs
        .readdirSync(sourceDir)
        .filter((file) => file.endsWith('.kt'));

      for (const requiredFile of KOTLIN_SOURCE_FILES) {
        if (!discoveredFiles.includes(requiredFile)) {
          throw new Error(
            `[${PLUGIN_NAME}] Required Kotlin source "${requiredFile}" not found in ${sourceDir}`,
          );
        }
      }

      for (const fileName of discoveredFiles) {
        fs.copyFileSync(
          path.join(sourceDir, fileName),
          path.join(targetDir, fileName),
        );
      }

      // Copy illustrated mascot PNG drawables into android/app/src/main/res/drawable-nodpi/
      const drawableSrcDir = path.join(
        projectRoot,
        'android-overlay',
        'src',
        'main',
        'res',
        'drawable-nodpi',
      );
      if (fs.existsSync(drawableSrcDir)) {
        const drawableTargetDir = path.join(
          platformProjectRoot,
          'app',
          'src',
          'main',
          'res',
          'drawable-nodpi',
        );
        fs.mkdirSync(drawableTargetDir, { recursive: true });
        const pngFiles = fs
          .readdirSync(drawableSrcDir)
          .filter((file) => file.endsWith('.png'));
        for (const png of pngFiles) {
          fs.copyFileSync(
            path.join(drawableSrcDir, png),
            path.join(drawableTargetDir, png),
          );
        }
      }

      // Copy monochrome vector drawables (e.g. notification_icon.xml) into android/app/src/main/res/drawable/
      const vectorSrcDir = path.join(
        projectRoot,
        'android-overlay',
        'src',
        'main',
        'res',
        'drawable',
      );
      if (fs.existsSync(vectorSrcDir)) {
        const vectorTargetDir = path.join(
          platformProjectRoot,
          'app',
          'src',
          'main',
          'res',
          'drawable',
        );
        fs.mkdirSync(vectorTargetDir, { recursive: true });
        const xmlFiles = fs
          .readdirSync(vectorSrcDir)
          .filter((file) => file.endsWith('.xml'));
        for (const xml of xmlFiles) {
          fs.copyFileSync(
            path.join(vectorSrcDir, xml),
            path.join(vectorTargetDir, xml),
          );
        }
      }

      return modConfig;
    },
  ]);

const withFloatingAvatarMainApplication = (config) =>
  withMainApplication(config, (modConfig) => {
    const language = modConfig.modResults.language === 'java' ? 'java' : 'kt';
    modConfig.modResults.contents = injectFloatingAvatarPackage(
      modConfig.modResults.contents,
      language,
    );
    return modConfig;
  });

const withKotlinVersionFix = (config) => {
  let next = withGradleProperties(config, (modConfig) => {
    const key = 'android.kotlinVersion';
    const existing = modConfig.modResults.find(
      (item) => item.type === 'property' && item.key === key,
    );
    if (existing) {
      existing.value = '1.9.25';
    } else {
      modConfig.modResults.push({ type: 'property', key, value: '1.9.25' });
    }
    return modConfig;
  });

  next = withProjectBuildGradle(next, (modConfig) => {
    if (modConfig.modResults.contents) {
      modConfig.modResults.contents = modConfig.modResults.contents
        .replace(/(['"])1\.9\.24\1/g, "'1.9.25'")
        .replace(
          /classpath\(['"]org\.jetbrains\.kotlin:kotlin-gradle-plugin['"]\)/g,
          "classpath('org.jetbrains.kotlin:kotlin-gradle-plugin:1.9.25')",
        );
    }
    return modConfig;
  });

  return next;
};

const withFloatingAvatar = (config) => {
  let nextConfig = withFloatingAvatarManifest(config);
  nextConfig = withFloatingAvatarSources(nextConfig);
  nextConfig = withFloatingAvatarMainApplication(nextConfig);
  nextConfig = withKotlinVersionFix(nextConfig);
  return nextConfig;
};

module.exports = createRunOncePlugin(
  withFloatingAvatar,
  PLUGIN_NAME,
  PLUGIN_VERSION,
);
module.exports.injectFloatingAvatarPackage = injectFloatingAvatarPackage;
module.exports.applyFloatingAvatarManifest = applyFloatingAvatarManifest;
