// T032.04: the call screen may rotate while a call shows video or a shared
// screen; every other screen keeps the orientations of Info.plist (the app
// is portrait on iPhone). ExpoAppDelegate intersects the masks of all
// subscribers that answer supportedInterfaceOrientationsFor, so this
// subscriber returns the Info.plist mask whenever rotation is not allowed.
import ExpoModulesCore
import UIKit

enum SchachCallOrientation {
  private(set) static var allowed = false

  @MainActor static func allow(_ value: Bool) {
    guard allowed != value else { return }
    allowed = value
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    for scene in scenes {
      for window in scene.windows {
        window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
      }
      if !value {
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: infoPlistMask())) { _ in }
      }
    }
  }

  static func infoPlistMask() -> UIInterfaceOrientationMask {
    let pad = UIDevice.current.userInterfaceIdiom == .pad
    let key = pad ? "UISupportedInterfaceOrientations~ipad" : "UISupportedInterfaceOrientations"
    let values = (Bundle.main.object(forInfoDictionaryKey: key) as? [String])
      ?? (Bundle.main.object(forInfoDictionaryKey: "UISupportedInterfaceOrientations") as? [String])
      ?? []
    var mask: UIInterfaceOrientationMask = []
    for value in values {
      switch value {
      case "UIInterfaceOrientationPortrait": mask.insert(.portrait)
      case "UIInterfaceOrientationPortraitUpsideDown": mask.insert(.portraitUpsideDown)
      case "UIInterfaceOrientationLandscapeLeft": mask.insert(.landscapeLeft)
      case "UIInterfaceOrientationLandscapeRight": mask.insert(.landscapeRight)
      default: break
      }
    }
    return mask.isEmpty ? .portrait : mask
  }
}

public class SchachCallOrientationSubscriber: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
    SchachCallOrientation.allowed ? .allButUpsideDown : SchachCallOrientation.infoPlistMask()
  }
}
