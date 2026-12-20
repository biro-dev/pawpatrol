package com.pawping.overlay

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/**
 * Registers [FloatingAvatarModule] with the React Native runtime.
 * Automatically wired into `MainApplication.kt` by `plugins/withFloatingAvatar.ts` during `expo prebuild`.
 */
class FloatingAvatarPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(FloatingAvatarModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
