package expo.modules.schachcallmedia

// T032 (Connect 2.0): call media events for Workspace calls on Android.
//  - onInterruption: a phone call (audio mode leaves MODE_IN_COMMUNICATION,
//    API 31+) or the system silencing this app's recording (another app took
//    the microphone, API 29+). LiveKit's AudioSwitch keeps owning audio
//    focus; this module only observes, it never requests focus.
//  - onRouteChange: a Bluetooth or wired headset connected or disconnected.
//  - onShareStopRequested: "Stop sharing" on the sharing notification.
//  - allowRotation: lets the call screen rotate while a call shows video.
//  - startWaitingTone: what the caller hears until somebody answers. It is played
//    as the sound of a call and asks for no audio focus: while a call runs, Telecom
//    locks the focus, and a player that asks for it waits until the call is over.
// The MediaProjection foreground service itself is react-native-webrtc's
// MediaProjectionService, enabled by @livekit/react-native-expo-plugin
// (enableScreenShareService) and checked by plugins/withScreenShare.js.

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioRecordingConfiguration
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.core.os.bundleOf
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val SHARE_CHANNEL = "schach-screen-share"
private const val SHARE_NOTICE_ID = 4108
private const val ACTION_STOP_SHARE = "com.schachengineers.workspace.STOP_SCREEN_SHARE"
private const val PROJECTION_SERVICE = "com.oney.WebRTCModule.MediaProjectionService"
private const val PROJECTION_CHANNEL = "OngoingConferenceChannel"
private const val LIVEKIT_SHARE_KEY = "io.livekit.reactnative.expo.ENABLE_SCREEN_SHARE_SERVICE"

class SchachCallMediaModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var routesObserved = false
  private var interruptionsObserved = false
  private var initialDevices = true
  private var silenced = false
  private val ownSessions = mutableMapOf<Int, Boolean>()
  private var inPhoneCall = false
  private var modeListener: AudioManager.OnModeChangedListener? = null
  private var stopReceiver: BroadcastReceiver? = null
  private var waitingTone: MediaPlayer? = null

  private val context: Context?
    get() = appContext.reactContext?.applicationContext

  private val audio: AudioManager?
    get() = context?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

  override fun definition() = ModuleDefinition {
    Name("SchachCallMedia")
    Events("onInterruption", "onRouteChange", "onShareStopRequested", "onBroadcast")

    // One native source per event. Expo calls these when the first JS
    // listener of that event is added and after its last one is removed, so
    // the call controls unmounting in the background (no more route
    // listener) never stops the "Stop sharing" receiver or the interruption
    // listeners. The JS side (nativeCallMedia.ts) also keeps a single native
    // subscription per event.
    OnStartObserving("onRouteChange") { startRoutes() }
    OnStopObserving("onRouteChange") { stopRoutes() }
    OnStartObserving("onInterruption") { startInterruptions() }
    OnStopObserving("onInterruption") { stopInterruptions() }
    OnStartObserving("onShareStopRequested") { startStopReceiver() }
    OnStopObserving("onShareStopRequested") { stopStopReceiver() }
    OnDestroy {
      stopRoutes()
      stopInterruptions()
      stopStopReceiver()
      hideShareNotice()
      stopWaitingTone()
      allowRotation(false)
    }

    Function("capabilities") {
      mapOf("platform" to "android", "screenShare" to screenShareAvailable(), "sdk" to Build.VERSION.SDK_INT)
    }
    Function("showShareNotice") { title: String -> showShareNotice(title) }
    Function("hideShareNotice") { hideShareNotice() }
    Function("allowRotation") { allowed: Boolean -> allowRotation(allowed) }
    Function("startWaitingTone") { uri: String -> startWaitingTone(uri) }
    Function("stopWaitingTone") { stopWaitingTone() }
  }

  /** Again and again until it is stopped. It follows the ear, the speaker or the headset of the call. */
  @Synchronized private fun startWaitingTone(uri: String) {
    stopWaitingTone()
    val ctx = context ?: return
    val player = MediaPlayer()
    try {
      player.setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build(),
      )
      player.setDataSource(ctx, Uri.parse(uri))
      player.isLooping = true
      player.prepare()
      player.start()
      waitingTone = player
    } catch (_: Exception) {
      // No sound: the page still says that it rings
      player.release()
    }
  }

  @Synchronized private fun stopWaitingTone() {
    waitingTone?.release()
    waitingTone = null
  }

  private fun port(type: Int): String = when (type) {
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "bluetooth"
    AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER -> "bluetooth"
    AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET -> "headset"
    else -> "other"
  }

  private val deviceCallback = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) {
      // Registration reports the devices already connected: not a change.
      if (initialDevices) {
        initialDevices = false
        return
      }
      emitRoutes("connected", added)
    }

    override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = emitRoutes("disconnected", removed)
  }

  private fun emitRoutes(reason: String, devices: Array<out AudioDeviceInfo>) {
    devices.filter { it.isSink }.map { port(it.type) }.filter { it != "other" }.distinct().forEach {
      sendEvent("onRouteChange", bundleOf("reason" to reason, "port" to it))
    }
  }

  private val recordingCallback = object : AudioManager.AudioRecordingCallback() {
    override fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
      // Only the call's own recording counts. Android reports other apps'
      // recordings too (anonymized, without their uid), so the call's
      // sessions are learned by id: a voice-communication recording first
      // seen while not silenced is ours (the call opens its microphone in
      // the foreground); one first seen already silenced is another app's.
      for (config in configs) {
        if (config.clientAudioSource != MediaRecorder.AudioSource.VOICE_COMMUNICATION) continue
        ownSessions.getOrPut(config.clientAudioSessionId) { !config.isClientSilenced }
      }
      val now = configs.any { it.isClientSilenced && ownSessions[it.clientAudioSessionId] == true }
      if (now == silenced) return
      silenced = now
      if (now) sendEvent("onInterruption", bundleOf("type" to "began", "cause" to "audio_focus"))
      else if (!inPhoneCall) sendEvent("onInterruption", bundleOf("type" to "ended", "shouldResume" to true))
    }
  }

  private fun modeChanged(mode: Int) {
    val phone = mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_RINGTONE ||
      (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && mode == AudioManager.MODE_CALL_SCREENING)
    if (phone == inPhoneCall) return
    inPhoneCall = phone
    if (phone) sendEvent("onInterruption", bundleOf("type" to "began", "cause" to "phone_call"))
    else sendEvent("onInterruption", bundleOf("type" to "ended", "shouldResume" to true))
  }

  private fun startRoutes() {
    if (routesObserved) return
    val manager = audio ?: return
    routesObserved = true
    initialDevices = true
    manager.registerAudioDeviceCallback(deviceCallback, main)
  }

  private fun stopRoutes() {
    if (!routesObserved) return
    routesObserved = false
    audio?.unregisterAudioDeviceCallback(deviceCallback)
  }

  private fun startInterruptions() {
    if (interruptionsObserved) return
    val manager = audio ?: return
    val ctx = context ?: return
    interruptionsObserved = true
    silenced = false
    inPhoneCall = false
    ownSessions.clear()
    manager.registerAudioRecordingCallback(recordingCallback, main)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val listener = AudioManager.OnModeChangedListener { mode -> main.post { modeChanged(mode) } }
      modeListener = listener
      manager.addOnModeChangedListener(ContextCompat.getMainExecutor(ctx), listener)
    }
  }

  private fun stopInterruptions() {
    if (!interruptionsObserved) return
    interruptionsObserved = false
    audio?.let { manager ->
      manager.unregisterAudioRecordingCallback(recordingCallback)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) modeListener?.let { manager.removeOnModeChangedListener(it) }
    }
    modeListener = null
  }

  private fun startStopReceiver() {
    if (stopReceiver != null) return
    val ctx = context ?: return
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(ctx: Context?, intent: Intent?) {
        if (intent?.action == ACTION_STOP_SHARE) sendEvent("onShareStopRequested", bundleOf())
      }
    }
    stopReceiver = receiver
    ContextCompat.registerReceiver(ctx, receiver, IntentFilter(ACTION_STOP_SHARE), ContextCompat.RECEIVER_NOT_EXPORTED)
  }

  private fun stopStopReceiver() {
    stopReceiver?.let { receiver -> runCatching { context?.unregisterReceiver(receiver) } }
    stopReceiver = null
  }

  /** The projection service is declared and LiveKit enables it at startup. */
  private fun screenShareAvailable(): Boolean {
    val ctx = context ?: return false
    return runCatching {
      ctx.packageManager.getServiceInfo(ComponentName(ctx, PROJECTION_SERVICE), 0)
      val meta = ctx.packageManager.getApplicationInfo(ctx.packageName, PackageManager.GET_META_DATA).metaData
      meta?.getBoolean(LIVEKIT_SHARE_KEY, false) == true
    }.getOrDefault(false)
  }

  /**
   * An ongoing notice with "Stop sharing", so the sharer can stop from any
   * app. Without the notification permission the system projection chip and
   * the in-app banner remain.
   */
  private fun showShareNotice(title: String) {
    val ctx = context ?: return
    val manager = ctx.getSystemService(NotificationManager::class.java) ?: return
    // One notice, not two: when react-native-webrtc's projection service
    // notification id can be read, this notice replaces its content on the
    // service's channel (the service removes it when the projection stops).
    // Otherwise a separate notice is shown next to the service's own.
    val serviceId = projectionNoticeId()
    val channel = if (serviceId != null && manager.getNotificationChannel(PROJECTION_CHANNEL) != null) PROJECTION_CHANNEL else SHARE_CHANNEL
    if (channel == SHARE_CHANNEL) {
      manager.createNotificationChannel(NotificationChannel(SHARE_CHANNEL, "Screen sharing", NotificationManager.IMPORTANCE_LOW))
    }
    val stop = PendingIntent.getBroadcast(
      ctx, 0, Intent(ACTION_STOP_SHARE).setPackage(ctx.packageName),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
    val open = launch?.let { PendingIntent.getActivity(ctx, 1, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
    val notice = Notification.Builder(ctx, channel)
      .setContentTitle(title)
      .setContentText("Everyone in the call can see your screen.")
      .setSmallIcon(android.R.drawable.ic_menu_share)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(open)
      .addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, "Stop sharing", stop).build())
      .build()
    shownNoticeId = if (channel == PROJECTION_CHANNEL) serviceId!! else SHARE_NOTICE_ID
    runCatching { manager.notify(shownNoticeId, notice) }
  }

  private var shownNoticeId = SHARE_NOTICE_ID

  /** MediaProjectionService.NOTIFICATION_ID (package-private, chosen at random per process). */
  private fun projectionNoticeId(): Int? = runCatching {
    Class.forName(PROJECTION_SERVICE).getDeclaredField("NOTIFICATION_ID").apply { isAccessible = true }.getInt(null)
  }.getOrNull()

  private fun hideShareNotice() {
    val manager = context?.getSystemService(NotificationManager::class.java) ?: return
    // Always cancel the id that was used. A separate notice goes at once.
    // For the projection service's id, the system ignores the cancel while
    // the service still runs (its notification goes with the service), and
    // it removes a notice re-posted by a late notify() after the service
    // stopped, so no stale ongoing notice is left behind.
    manager.cancel(shownNoticeId)
    shownNoticeId = SHARE_NOTICE_ID
  }

  private fun allowRotation(allowed: Boolean) {
    val activity: Activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      activity.requestedOrientation =
        if (allowed) ActivityInfo.SCREEN_ORIENTATION_FULL_USER else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }
  }
}
