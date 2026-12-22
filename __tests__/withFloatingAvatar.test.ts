import fs from 'fs';
import path from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const plugin = require('../plugins/withFloatingAvatar');

interface ManifestNode {
  $: Record<string, string>;
  property?: Array<{ $: Record<string, string> }>;
  'intent-filter'?: Array<{ action?: Array<{ $: Record<string, string> }> }>;
}

describe('withFloatingAvatar config plugin manifest wiring', () => {
  it('registers FloatingAvatarService, OverlayWatchdogJobService, BootReceiver, and OverlayRestartReceiver', () => {
    const manifest = {
      manifest: {
        $: {},
        'uses-permission': [],
        application: [
          {
            $: { 'android:name': '.MainApplication' },
            service: [] as ManifestNode[],
            receiver: [] as ManifestNode[],
          },
        ],
      },
    };

    plugin.applyFloatingAvatarManifest(manifest);

    const app = manifest.manifest.application[0];
    const overlaySvc = app.service.find(
      (s) => s.$['android:name'] === 'com.pawping.overlay.FloatingAvatarService',
    );
    expect(overlaySvc).toBeDefined();
    expect(overlaySvc?.$['android:stopWithTask']).toBe('false');
    expect(overlaySvc?.$['android:foregroundServiceType']).toBe('specialUse');

    const watchdogJob = app.service.find(
      (s) => s.$['android:name'] === 'com.pawping.overlay.OverlayWatchdogJobService',
    );
    expect(watchdogJob).toBeDefined();
    expect(watchdogJob?.$['android:permission']).toBe('android.permission.BIND_JOB_SERVICE');
    expect(watchdogJob?.$['android:exported']).toBe('false');

    const restartRx = app.receiver.find(
      (r) => r.$['android:name'] === 'com.pawping.overlay.OverlayRestartReceiver',
    );
    expect(restartRx).toBeDefined();
    const restartActions = (restartRx?.['intent-filter']?.[0]?.action ?? []).map(
      (a) => a.$['android:name'],
    );
    expect(restartActions).toEqual(
      expect.arrayContaining([
        'com.pawping.overlay.action.RESTART_OVERLAY',
        'com.pawping.overlay.action.POLL_WAKE',
      ]),
    );

    const bootRx = app.receiver.find(
      (r) => r.$['android:name'] === 'com.pawping.overlay.BootReceiver',
    );
    expect(bootRx).toBeDefined();
    const bootActions = (bootRx?.['intent-filter']?.[0]?.action ?? []).map(
      (a) => a.$['android:name'],
    );
    expect(bootActions).toEqual(
      expect.arrayContaining([
        'android.intent.action.BOOT_COMPLETED',
        'android.intent.action.LOCKED_BOOT_COMPLETED',
        'android.intent.action.MY_PACKAGE_REPLACED',
        'android.intent.action.QUICKBOOT_POWERON',
      ]),
    );
  });

  it('ships every Kotlin source file referenced by the config plugin', () => {
    const dir = path.join(
      __dirname,
      '..',
      'android-overlay',
      'src',
      'main',
      'java',
      'com',
      'pawping',
      'overlay',
    );
    const expected = [
      'AvatarBubbleView.kt',
      'BootReceiver.kt',
      'DeviceActivityHelper.kt',
      'FloatingAvatarModule.kt',
      'FloatingAvatarPackage.kt',
      'FloatingAvatarService.kt',
      'OverlayRestartReceiver.kt',
      'OverlayWatchdogJobService.kt',
    ];
    for (const file of expected) {
      expect(fs.existsSync(path.join(dir, file))).toBe(true);
    }
  });
});
