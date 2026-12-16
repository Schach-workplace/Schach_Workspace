// T032 (Connect 2.0): call media events for Workspace calls on iOS.
//  - onInterruption: AVAudioSession interruptions (a phone call, Siri or
//    another app's audio session), with the system's shouldResume hint.
//  - onRouteChange: a Bluetooth or wired headset connected or disconnected.
//  - onBroadcast: the Workspace broadcast upload extension started or
//    stopped (Darwin notifications posted by the extension; see
//    plugins/screenShare/ios). The app publishes the screen only after
//    "started", so a dismissed picker publishes nothing.
//  - allowRotation: lets the call screen rotate (SchachCallOrientation).
import AVFoundation
import ExpoModulesCore
import UIKit

public class SchachCallMediaModule: Module {
  private var observers: [NSObjectProtocol] = []
  private var darwinNames: [String] = []

  public func definition() -> ModuleDefinition {
    Name("SchachCallMedia")
    Events("onInterruption", "onRouteChange", "onShareStopRequested", "onBroadcast")

    OnStartObserving {
      self.startObserving()
    }
    OnStopObserving {
      self.stopObserving()
    }
    OnDestroy {
      self.stopObserving()
      SchachCallOrientation.allow(false)
    }

    Function("capabilities") { () -> [String: Any] in
      ["platform": "ios", "screenShare": SchachCallMediaModule.broadcastExtensionAvailable()]
    }
    // iOS shows its own red recording indicator with a stop control.
    Function("showShareNotice") { (_: String) in }
    Function("hideShareNotice") {}
    Function("allowRotation") { (allowed: Bool) in
      DispatchQueue.main.async { SchachCallOrientation.allow(allowed) }
    }
  }

  /** The app names an extension and that extension is in the app bundle. */
  static func broadcastExtensionAvailable() -> Bool {
    guard
      let extensionId = Bundle.main.object(forInfoDictionaryKey: "RTCScreenSharingExtension") as? String, !extensionId.isEmpty,
      let group = Bundle.main.object(forInfoDictionaryKey: "RTCAppGroupIdentifier") as? String, !group.isEmpty,
      let plugins = Bundle.main.builtInPlugInsURL,
      let items = try? FileManager.default.contentsOfDirectory(at: plugins, includingPropertiesForKeys: nil)
    else { return false }
    return items.contains { Bundle(url: $0)?.bundleIdentifier == extensionId }
  }

  private static func port(_ type: AVAudioSession.Port?) -> String {
    switch type {
    case .some(.bluetoothHFP), .some(.bluetoothA2DP), .some(.bluetoothLE): return "bluetooth"
    case .some(.headphones), .some(.usbAudio), .some(.headsetMic): return "headset"
    case .some(.builtInSpeaker): return "speaker"
    case .some(.builtInReceiver): return "earpiece"
    default: return "other"
    }
  }

  private func startObserving() {
    guard observers.isEmpty else { return }
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
      self?.interruption(note)
    })
    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
      self?.routeChange(note)
    })
    if let group = Bundle.main.object(forInfoDictionaryKey: "RTCAppGroupIdentifier") as? String, !group.isEmpty {
      darwinNames = ["\(group).broadcast.started", "\(group).broadcast.stopped"]
      let observer = Unmanaged.passUnretained(self).toOpaque()
      for name in darwinNames {
        CFNotificationCenterAddObserver(
          CFNotificationCenterGetDarwinNotifyCenter(), observer,
          { _, observer, name, _, _ in
            guard let observer = observer, let name = name?.rawValue as String? else { return }
            let module = Unmanaged<SchachCallMediaModule>.fromOpaque(observer).takeUnretainedValue()
            DispatchQueue.main.async { module.broadcast(name) }
          },
          name as CFString, nil, .deliverImmediately)
      }
    }
  }

  private func stopObserving() {
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers.removeAll()
    if !darwinNames.isEmpty {
      CFNotificationCenterRemoveEveryObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque())
      darwinNames.removeAll()
    }
  }

  private func interruption(_ note: Notification) {
    guard
      let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
      let type = AVAudioSession.InterruptionType(rawValue: raw)
    else { return }
    switch type {
    case .began:
      sendEvent("onInterruption", ["type": "began", "cause": "system"])
    case .ended:
      let options = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt).map(AVAudioSession.InterruptionOptions.init(rawValue:)) ?? []
      sendEvent("onInterruption", ["type": "ended", "shouldResume": options.contains(.shouldResume)])
    @unknown default:
      break
    }
  }

  private func routeChange(_ note: Notification) {
    guard
      let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
      let reason = AVAudioSession.RouteChangeReason(rawValue: raw)
    else { return }
    switch reason {
    case .newDeviceAvailable:
      let port = SchachCallMediaModule.port(AVAudioSession.sharedInstance().currentRoute.outputs.first?.portType)
      if port == "bluetooth" || port == "headset" { sendEvent("onRouteChange", ["reason": "connected", "port": port]) }
    case .oldDeviceUnavailable:
      let previous = note.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription
      let port = SchachCallMediaModule.port(previous?.outputs.first?.portType)
      if port == "bluetooth" || port == "headset" { sendEvent("onRouteChange", ["reason": "disconnected", "port": port]) }
    default:
      break
    }
  }

  fileprivate func broadcast(_ name: String) {
    sendEvent("onBroadcast", ["state": name.hasSuffix(".started") ? "started" : "stopped"])
  }
}
