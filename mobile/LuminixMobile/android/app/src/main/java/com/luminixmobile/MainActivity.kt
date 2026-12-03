package com.luminixmobile

import android.os.Bundle
import androidx.activity.result.ActivityResultLauncher
import androidx.health.connect.client.PermissionController
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

/**
 * Main React Native Activity hosting the official Health Connect PermissionController
 * ActivityResultLauncher so runtime consent flows resolve back to JS promises cleanly.
 */
class MainActivity : ReactActivity() {

  private var pendingPermissionCallback: ((Set<String>) -> Unit)? = null
  private lateinit var requestPermissionLauncher: ActivityResultLauncher<Set<String>>

  override fun getMainComponentName(): String = "LuminixMobile"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val contract = PermissionController.createRequestPermissionResultContract()
    requestPermissionLauncher = registerForActivityResult(contract) { granted ->
      val cb = pendingPermissionCallback
      pendingPermissionCallback = null
      cb?.invoke(granted)
    }
  }

  fun launchHealthConnectPermissions(
      permissions: Set<String>,
      callback: (Set<String>) -> Unit
  ) {
    if (pendingPermissionCallback != null) {
      callback(emptySet())
      return
    }
    pendingPermissionCallback = callback
    requestPermissionLauncher.launch(permissions)
  }
}
