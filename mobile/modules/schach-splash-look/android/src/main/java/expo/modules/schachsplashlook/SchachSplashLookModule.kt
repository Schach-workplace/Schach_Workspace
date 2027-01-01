package expo.modules.schachsplashlook

import android.content.res.Resources
import android.os.Build
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The first picture of the next start. Android 12 (API 31) and newer keeps it; an older phone keeps the one of the app. */
class SchachSplashLookModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SchachSplashLook")

    AsyncFunction("setLook") { look: String? ->
      val activity = appContext.currentActivity
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || activity == null) return@AsyncFunction false
      activity.splashScreen.setSplashScreenTheme(
        when (look) {
          "schach" -> R.style.SchachSplashLook_Schach
          "karotrip" -> R.style.SchachSplashLook_Karotrip
          else -> Resources.ID_NULL
        }
      )
      true
    }.runOnQueue(Queues.MAIN)
  }
}
