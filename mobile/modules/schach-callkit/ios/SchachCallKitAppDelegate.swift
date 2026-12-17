import ExpoModulesCore

/// T031: PushKit must be registered while the app finishes launching, so a
/// VoIP push that launched the app in the background is delivered (and
/// reported to CallKit) before any JavaScript runs.
public class SchachCallKitAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    SchachCallKitController.shared.launch()
    return true
  }
}
