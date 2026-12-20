import configPlugins from '@expo/config-plugins';
import type {
  AndroidConfig as AndroidConfigTypes,
  ConfigPlugin,
} from '@expo/config-plugins';
import * as fs from 'fs';
import * as path from 'path';

const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = configPlugins;

const PLUGIN_NAME = 'with-pawping-floating-avatar';
const PLUGIN_VERSION = '1.0.0';

const OVERLAY_SERVICE_NAME = 'com.pawping.overlay.FloatingAvatarService';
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
] as const;

const KOTLIN_SOURCE_FILES = [
  'AvatarBubbleView.kt',
  'FloatingAvatarService.kt',
  'FloatingAvatarModule.kt',
  'FloatingAvatarPackage.kt',
] as const;

type ManifestProperty = {
  $: {
    'android:name': string;
    'android:value'?: string;
    'android:resource'?: string;
  };
};

type BaseManifestService = NonNullable<
  AndroidConfigTypes.Manifest.ManifestApplication['service']
>[number];

type ManifestServiceWithProperty = Omit<BaseManifestService, '$'> & {
  $: BaseManifestService['$'] & {
    'android:stopWithTask'?: AndroidConfigTypes.Manifest.StringBoolean;
  };
  property?: ManifestProperty[];
};

function ensureManifestPermissions(
  androidManifest: AndroidConfigTypes.Manifest.AndroidManifest,
): void {
  if (!Array.isArray(androidManifest.manifest['uses-permission'])) {
    androidManifest.manifest['uses-permission'] = [];
  }
  const existingPermissions = androidManifest.manifest['uses-permission'];

  for (const permission of REQUIRED_PERMISSIONS) {
    const alreadyPresent = existingPermissions.some(
      (item) => item?.$?.['android:name'] === permission,
    );
    if (!alreadyPresent) {
      existingPermissions.push({
        $: {
          'android:name': permission,
        },
      });
    }
  }
}

function ensureFloatingAvatarService(
  androidManifest: AndroidConfigTypes.Manifest.AndroidManifest,
): void {
  const mainApplication =
    AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);

  if (!Array.isArray(mainApplication.service)) {
    mainApplication.service = [];
  }

  const services = mainApplication.service as ManifestServiceWithProperty[];
  let serviceEntry = services.find(
    (item) =>
      item?.$?.['android:name'] === OVERLAY_SERVICE_NAME ||
      item?.$?.['android:name'] === '.overlay.FloatingAvatarService',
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
    (prop) => prop?.$?.['android:name'] === SPECIAL_USE_PROPERTY,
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

export function injectFloatingAvatarPackage(
  contents: string,
  language: 'kt' | 'java' = 'kt',
): string {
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

  // 1. Standard Expo SDK 50–52+ Kotlin MainApplication.kt (`PackageList(this).packages.apply { ... }`)
  const applyBlockRegex = /PackageList\(this\)\.packages\.apply\s*\{/;
  if (applyBlockRegex.test(updated)) {
    return updated.replace(
      applyBlockRegex,
      (match) => `${match}\n              add(FloatingAvatarPackage())`,
    );
  }

  // 2. Kotlin fallback (`val packages = PackageList(this).packages`)
  const valPackagesRegex =
    /(val\s+packages[^\r\n]*=\s*PackageList\(this\)\.packages\b(?!\s*\.apply))/;
  if (valPackagesRegex.test(updated)) {
    return updated.replace(
      valPackagesRegex,
      '$1\n            packages.add(FloatingAvatarPackage())',
    );
  }

  // 3. Kotlin single-expression fallback (`return PackageList(this).packages`)
  const returnPackagesRegex =
    /return\s+PackageList\(this\)\.packages\b(?!\s*\.apply)/;
  if (returnPackagesRegex.test(updated)) {
    return updated.replace(
      returnPackagesRegex,
      'return PackageList(this).packages.apply {\n              add(FloatingAvatarPackage())\n            }',
    );
  }

  // 4. Legacy Java MainApplication.java fallback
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

const withFloatingAvatarManifest: ConfigPlugin = (config) =>
  withAndroidManifest(config, (modConfig) => {
    ensureManifestPermissions(modConfig.modResults);
    ensureFloatingAvatarService(modConfig.modResults);
    return modConfig;
  });

const withFloatingAvatarSources: ConfigPlugin = (config) =>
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

      return modConfig;
    },
  ]);

const withFloatingAvatarMainApplication: ConfigPlugin = (config) =>
  withMainApplication(config, (modConfig) => {
    const language = modConfig.modResults.language === 'java' ? 'java' : 'kt';
    modConfig.modResults.contents = injectFloatingAvatarPackage(
      modConfig.modResults.contents,
      language,
    );
    return modConfig;
  });

export const withFloatingAvatar: ConfigPlugin = (config) => {
  let nextConfig = withFloatingAvatarManifest(config);
  nextConfig = withFloatingAvatarSources(nextConfig);
  nextConfig = withFloatingAvatarMainApplication(nextConfig);
  return nextConfig;
};

export default createRunOncePlugin(
  withFloatingAvatar,
  PLUGIN_NAME,
  PLUGIN_VERSION,
);
