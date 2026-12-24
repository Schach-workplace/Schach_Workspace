import AVFAudio
import CallKit
import Foundation
import PushKit
import UIKit
#if canImport(LiveKitWebRTC)
import LiveKitWebRTC
#endif

/// T031: the single owner of CallKit and PushKit state in the app process.
///
/// iOS 13+ terminates an app that receives a VoIP push and does not report an
/// incoming call to CallKit before the push completion handler returns, and
/// stops delivering VoIP pushes to apps that repeatedly fail. So every VoIP
/// push is reported here, natively, before JavaScript runs: a ring is shown at
/// once; a cancel for a ringing call ends it; a malformed, stale or unknown
/// push is reported and ended in the same pass. JavaScript then revalidates the
/// call with the server (T028) in parallel and ends it with the right
/// CXCallEndedReason when the invitation is gone.
///
/// All CallKit and PushKit work happens on the main queue. JavaScript reads a
/// lock-protected snapshot for the synchronous getters.
final class SchachCallKitController: NSObject {
  static let shared = SchachCallKitController()

  // CXCallEndedReason raw values shared with JavaScript (iosCallKitPolicy.ts).
  enum Ended: Int {
    case failed = 1, remoteEnded = 2, unanswered = 3, answeredElsewhere = 4, declinedElsewhere = 5
    var reason: CXCallEndedReason { CXCallEndedReason(rawValue: rawValue) ?? .failed }
  }

  enum Phase: String { case ringing, answering, active, outgoing, ended }

  struct Call {
    let uuid: UUID
    let callId: String
    var companyId: String
    var conversationId: String
    var deviceId: String
    var kind: String
    var callerName: String
    var groupName = "" // empty between two people
    var expiresAt: Double // unix milliseconds
    var phase: Phase
  }

  private static let enabledKey = "schach.callkit.voipEnabled"
  private static let idPattern = try! NSRegularExpression(pattern: "^[A-Za-z0-9_-]{1,100}$")
  private static let answerTimeout: TimeInterval = 20
  private static let pendingLimit = 64
  /// Shown when the push has no usable name.
  private static let generalName = "Workplace call"

  private let provider: CXProvider
  private let controller = CXCallController()
  private var registry: PKPushRegistry?
  private var calls: [String: Call] = [:]          // by call id
  private var callIds: [UUID: String] = [:]         // CallKit UUID -> call id
  private var ended: [String] = []                  // recently ended call ids (bounded)
  private var expiry: [String: DispatchWorkItem] = [:]
  private var pendingAnswers: [String: CXAnswerCallAction] = [:]
  private var answerTimers: [String: DispatchWorkItem] = [:]
  private var pending: [[String: Any]] = []
  private var emitter: ((String, [String: Any]) -> Void)?

  private let lock = NSLock()
  private var snapshotToken: [String: Any]?

  private override init() {
    let configuration = CXProviderConfiguration()
    configuration.supportsVideo = true
    configuration.maximumCallGroups = 1
    configuration.maximumCallsPerCallGroup = 1
    configuration.supportedHandleTypes = [.generic]
    // Our calls cannot be redialled from the Phone app's Recents.
    configuration.includesCallsInRecents = false
    // The name of the app beside the call is the display name of the app, and
    // without ringtoneSound the iPhone plays its standard ringtone (M10-T10).
    configuration.iconTemplateImageData = Self.callIcon()
    provider = CXProvider(configuration: configuration)
    super.init()
    provider.setDelegate(self, queue: nil)
  }

  /// The helmet, 40 x 40 points as CallKit wants it. CallKit uses only its
  /// shape. plugins/withCallKit.js puts the picture into the app.
  private static func callIcon() -> Data? {
    guard let image = UIImage(named: "CallKitIcon") else { return nil }
    let size = CGSize(width: 40, height: 40)
    return UIGraphicsImageRenderer(size: size).pngData { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
  }

  // MARK: launch and JavaScript bridge

  /// Called from didFinishLaunching (SchachCallKitAppDelegate) so a VoIP push
  /// that launched the app is delivered. PushKit stays off after sign-out.
  func launch() {
    onMain {
      if UserDefaults.standard.bool(forKey: Self.enabledKey) { self.startRegistry() }
    }
  }

  func enableVoIP() {
    onMain {
      UserDefaults.standard.set(true, forKey: Self.enabledKey)
      self.startRegistry()
      if let token = self.registry?.pushToken(for: .voIP) { self.publish(token: token) }
    }
  }

  var voipEnabled: Bool { UserDefaults.standard.bool(forKey: Self.enabledKey) }

  var voipRegistration: [String: Any]? {
    lock.lock(); defer { lock.unlock() }
    return snapshotToken
  }

  /// The server reported the registered token retired (APNs Unregistered):
  /// recreate the registry so PushKit hands over its current token. PushKit
  /// usually returns the same token for the life of an install; JavaScript
  /// calls this at most once per token and session and stops registering
  /// when the token comes back unchanged. The old registry is detached first
  /// so its invalidation callback cannot trigger an unregister.
  func refreshVoIP() {
    onMain {
      guard UserDefaults.standard.bool(forKey: Self.enabledKey) else { return }
      self.registry?.delegate = nil
      self.registry?.desiredPushTypes = []
      self.registry = nil
      self.lock.lock(); self.snapshotToken = nil; self.lock.unlock()
      self.startRegistry()
      if let token = self.registry?.pushToken(for: .voIP) { self.publish(token: token) }
    }
  }

  /// Live events go to JavaScript from now on. Events queued before stay
  /// queued until JavaScript drains them with takePendingEvents(), after it
  /// subscribed to every event name (an event sent before its listener
  /// exists would be lost).
  func attach(_ emit: @escaping (String, [String: Any]) -> Void) {
    onMain { self.emitter = emit }
  }

  func detach() { onMain { self.emitter = nil } }

  /// Events emitted before JavaScript observed them (cold launch by a push).
  func takePendingEvents() -> [[String: Any]] {
    var out: [[String: Any]] = []
    onMainSync {
      out = self.pending
      self.pending.removeAll()
    }
    return out
  }

  private func emit(_ name: String, _ body: [String: Any]) {
    if let emitter = emitter {
      emitter(name, body)
      return
    }
    pending.append(["name": name, "body": body])
    if pending.count > Self.pendingLimit { pending.removeFirst(pending.count - Self.pendingLimit) }
  }

  // MARK: PushKit

  private func startRegistry() {
    if registry != nil { return }
    let registry = PKPushRegistry(queue: .main)
    registry.delegate = self
    registry.desiredPushTypes = [.voIP]
    self.registry = registry
  }

  private func publish(token: Data) {
    let hex = token.map { String(format: "%02x", $0) }.joined()
    let registration: [String: Any] = ["token": hex, "environment": Self.apnsEnvironment]
    lock.lock(); snapshotToken = registration; lock.unlock()
    emit("voipToken", registration)
  }

  /// The APNs environment of this build's push entitlement, read from the
  /// embedded provisioning profile (development and ad-hoc/enterprise
  /// builds carry one). App Store and TestFlight builds have no embedded
  /// profile and always use production. If a profile exists but cannot be
  /// read, the build configuration decides (Debug: sandbox). The server
  /// retries a BadDeviceToken once in the other environment and stores the
  /// one that worked, so a wrong guess heals on the first ring.
  static let apnsEnvironment: String = {
    guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision") else {
      return "production"
    }
    if let data = try? Data(contentsOf: url),
       let text = String(data: data, encoding: .isoLatin1),
       let start = text.range(of: "<?xml"),
       let end = text.range(of: "</plist>", range: start.upperBound..<text.endIndex),
       let plistData = String(text[start.lowerBound..<end.upperBound]).data(using: .isoLatin1),
       let plist = try? PropertyListSerialization.propertyList(from: plistData, options: [], format: nil) as? [String: Any],
       let entitlements = plist["Entitlements"] as? [String: Any],
       let aps = entitlements["aps-environment"] as? String {
      return aps == "production" ? "production" : "sandbox"
    }
    #if DEBUG
    return "sandbox"
    #else
    return "production"
    #endif
  }()

  // MARK: reporting

  private func valid(_ value: Any?) -> String? {
    guard let text = value as? String else { return nil }
    let range = NSRange(text.startIndex..., in: text)
    return Self.idPattern.firstMatch(in: text, range: range) != nil ? text : nil
  }

  private func update(for call: Call) -> CXCallUpdate {
    let update = CXCallUpdate()
    // An opaque handle: CallKit shows the localized caller name instead.
    update.remoteHandle = CXHandle(type: .generic, value: "workspace-call-" + call.callId)
    // CallKit has one line for a name: the group for a group call.
    update.localizedCallerName = call.groupName.isEmpty ? call.callerName : call.groupName
    update.hasVideo = call.kind == "video"
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    return update
  }

  private func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

  private func name(_ body: [String: Any], _ key: String) -> String? {
    (body[key] as? String).flatMap { $0.isEmpty ? nil : String($0.prefix(64)) }
  }

  /// Reports a ring (from a VoIP push or from the app's own polling) and calls
  /// completion once CallKit answered. Always reports something.
  func reportRing(_ body: [String: Any], fromPush: Bool, completion: @escaping (Error?) -> Void) {
    onMain {
      guard let callId = self.valid(body["callId"]), let companyId = self.valid(body["companyId"]) else {
        self.reportAndEnd(name: Self.generalName, reason: .failed, completion: completion)
        return
      }
      let expiresAt = (body["expiresAt"] as? NSNumber)?.doubleValue ?? 0
      if var existing = self.calls[callId], existing.phase != .ended {
        // The app itself shows only a general group name; the push has the one
        // that the person allows on the lock screen.
        if fromPush, existing.phase == .ringing, let group = self.name(body, "groupName"), group != existing.groupName {
          existing.groupName = group
          self.calls[callId] = existing
          self.provider.reportCall(with: existing.uuid, updated: self.update(for: existing))
        }
        // Already shown (push and polling raced, or a duplicate push): report
        // the same UUID again, which CallKit answers with "already exists".
        self.provider.reportNewIncomingCall(with: existing.uuid, update: self.update(for: existing)) { _ in completion(nil) }
        return
      }
      if self.ended.contains(callId) || expiresAt <= self.nowMs() {
        // A late or repeated ring for a call that is over here.
        self.reportAndEnd(name: self.name(body, "groupName") ?? self.name(body, "callerName") ?? Self.generalName, reason: expiresAt <= self.nowMs() ? .unanswered : .remoteEnded, completion: completion)
        return
      }
      let call = Call(uuid: UUID(), callId: callId, companyId: companyId,
                      conversationId: self.valid(body["conversationId"]) ?? "",
                      deviceId: self.valid(body["deviceId"]) ?? "",
                      kind: (body["kind"] as? String) == "video" ? "video" : "audio",
                      callerName: self.name(body, "callerName") ?? Self.generalName,
                      groupName: self.name(body, "groupName") ?? "", expiresAt: expiresAt, phase: .ringing)
      self.track(call)
      self.provider.reportNewIncomingCall(with: call.uuid, update: self.update(for: call)) { error in
        self.onMain {
          if let error = error {
            // Do not disturb, the user blocked calls, or too many calls.
            self.forget(callId, ended: true)
            self.emit("reportFailed", ["callId": callId, "error": (error as NSError).code])
            completion(error)
            return
          }
          self.scheduleExpiry(callId, at: expiresAt)
          var event: [String: Any] = ["callId": callId, "companyId": companyId, "conversationId": call.conversationId,
                                      "deviceId": call.deviceId, "kind": call.kind, "callerName": call.callerName,
                                      "expiresAt": expiresAt, "source": fromPush ? "push" : "app"]
          event["reported"] = true
          self.emit("incomingPush", event)
          completion(nil)
        }
      }
    }
  }

  /// A cancel push: end the ringing call; otherwise satisfy the PushKit rule.
  func reportCancel(_ body: [String: Any], completion: @escaping () -> Void) {
    onMain {
      let reason = Self.cancelReason(body["reason"] as? String)
      guard let callId = self.valid(body["callId"]) else {
        self.reportAndEnd(name: Self.generalName, reason: .failed) { _ in completion() }
        return
      }
      if let call = self.calls[callId], call.phase != .ended {
        // Report the same UUID (CallKit answers "already exists"), then end
        // a ringing call. An answered call on this device is left alone: the
        // server never cancels the device that holds the reservation.
        self.provider.reportNewIncomingCall(with: call.uuid, update: self.update(for: call)) { _ in
          self.onMain {
            if call.phase == .ringing {
              self.provider.reportCall(with: call.uuid, endedAt: Date(), reason: reason.reason)
              self.forget(callId, ended: true)
              self.emit("cancelPush", ["callId": callId, "reason": reason.rawValue, "handled": "ended"])
            } else {
              self.emit("cancelPush", ["callId": callId, "reason": reason.rawValue, "handled": "ignored_active"])
            }
            completion()
          }
        }
        return
      }
      // The ring never arrived (collapsed by APNs) or already ended here.
      self.reportAndEnd(name: Self.generalName, reason: reason) { _ in
        self.emit("cancelPush", ["callId": callId, "reason": reason.rawValue, "handled": "reported_and_ended"])
        completion()
      }
    }
  }

  static func cancelReason(_ reason: String?) -> Ended {
    switch reason {
    case "answered_elsewhere": return .answeredElsewhere
    case "declined_elsewhere": return .declinedElsewhere
    default: return .remoteEnded
    }
  }

  /// Reports a call and ends it at once (stale, cancelled or malformed push).
  private func reportAndEnd(name: String, reason: Ended, completion: @escaping (Error?) -> Void) {
    let uuid = UUID()
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: "workspace-call")
    update.localizedCallerName = name
    provider.reportNewIncomingCall(with: uuid, update: update) { error in
      self.onMain {
        if error == nil { self.provider.reportCall(with: uuid, endedAt: Date(), reason: reason.reason) }
        completion(error)
      }
    }
  }

  private func track(_ call: Call) {
    calls[call.callId] = call
    callIds[call.uuid] = call.callId
  }

  private func forget(_ callId: String, ended wasEnded: Bool) {
    expiry.removeValue(forKey: callId)?.cancel()
    answerTimers.removeValue(forKey: callId)?.cancel()
    if let action = pendingAnswers.removeValue(forKey: callId) { action.fail() }
    if let call = calls.removeValue(forKey: callId) { callIds.removeValue(forKey: call.uuid) }
    if wasEnded {
      ended.append(callId)
      if ended.count > 64 { ended.removeFirst(ended.count - 64) }
    }
  }

  private func scheduleExpiry(_ callId: String, at expiresAt: Double) {
    let delay = max(0, (expiresAt - nowMs()) / 1000)
    let work = DispatchWorkItem { [weak self] in
      guard let self = self, let call = self.calls[callId], call.phase == .ringing else { return }
      self.provider.reportCall(with: call.uuid, endedAt: Date(), reason: .unanswered)
      self.forget(callId, ended: true)
      self.emit("end", ["callId": callId, "phase": "ringing", "reason": Ended.unanswered.rawValue, "byExpiry": true])
    }
    expiry[callId]?.cancel()
    expiry[callId] = work
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
  }

  // MARK: commands from JavaScript

  func reportEnded(_ callId: String, reason: Int) {
    onMain {
      guard let call = self.calls[callId] else { return }
      self.provider.reportCall(with: call.uuid, endedAt: Date(), reason: (Ended(rawValue: reason) ?? .failed).reason)
      self.forget(callId, ended: true)
    }
  }

  /// The app ended the call (Leave, End for everyone, sign-out): ask CallKit,
  /// so its UI and the audio session end with it.
  func requestEnd(_ callId: String) {
    onMain {
      guard let call = self.calls[callId] else { return }
      self.controller.request(CXTransaction(action: CXEndCallAction(call: call.uuid))) { error in
        if error != nil { self.onMain { self.reportEnded(callId, reason: Ended.remoteEnded.rawValue) } }
      }
    }
  }

  func fulfillAnswer(_ callId: String) {
    onMain {
      self.answerTimers.removeValue(forKey: callId)?.cancel()
      guard let action = self.pendingAnswers.removeValue(forKey: callId) else { return }
      self.calls[callId]?.phase = .active
      action.fulfill()
    }
  }

  func failAnswer(_ callId: String, reason: Int) {
    onMain {
      self.answerTimers.removeValue(forKey: callId)?.cancel()
      let action = self.pendingAnswers.removeValue(forKey: callId)
      action?.fail()
      if let call = self.calls[callId] {
        self.provider.reportCall(with: call.uuid, endedAt: Date(), reason: (Ended(rawValue: reason) ?? .failed).reason)
      }
      self.forget(callId, ended: true)
    }
  }

  func startOutgoing(_ callId: String, kind: String, displayName: String) {
    onMain {
      guard self.valid(callId) != nil, self.calls[callId] == nil else { return }
      let call = Call(uuid: UUID(), callId: callId, companyId: "", conversationId: "", deviceId: "", kind: kind == "video" ? "video" : "audio",
                      callerName: displayName.isEmpty ? Self.generalName :String(displayName.prefix(64)), expiresAt: 0, phase: .outgoing)
      self.track(call)
      let action = CXStartCallAction(call: call.uuid, handle: CXHandle(type: .generic, value: "workspace-call-" + callId))
      action.isVideo = call.kind == "video"
      action.contactIdentifier = call.callerName
      self.controller.request(CXTransaction(action: action)) { error in
        if error != nil { self.onMain { self.forget(callId, ended: false) } }
      }
    }
  }

  func reportOutgoingConnected(_ callId: String) {
    onMain {
      guard let call = self.calls[callId], call.phase == .outgoing else { return }
      self.provider.reportOutgoingCall(with: call.uuid, connectedAt: Date())
    }
  }

  func setMuted(_ callId: String, muted: Bool) {
    onMain {
      guard let call = self.calls[callId] else { return }
      self.controller.request(CXTransaction(action: CXSetMutedCallAction(call: call.uuid, muted: muted))) { _ in }
    }
  }

  /// Sign-out: end every CallKit call and stop receiving VoIP pushes. The
  /// server deletes the VoIP registration with the session.
  func signOut() {
    onMain {
      UserDefaults.standard.set(false, forKey: Self.enabledKey)
      for call in Array(self.calls.values) {
        self.provider.reportCall(with: call.uuid, endedAt: Date(), reason: .remoteEnded)
        self.forget(call.callId, ended: true)
      }
      self.registry?.desiredPushTypes = []
      self.registry = nil
      self.lock.lock(); self.snapshotToken = nil; self.lock.unlock()
    }
  }

  // MARK: audio session
  //
  // @livekit/react-native-webrtc 144 creates its peer connection factory with
  // the AVAudioEngine audio device module (WebRTCModule.m,
  // LKRTCAudioDeviceModuleTypeAudioEngine). Its engine is gated by "engine
  // availability" (AudioDeviceModule.setEngineAvailability in JavaScript), not
  // by LKRTCAudioSession.useManualAudio/isAudioEnabled, which only drive the
  // legacy VoiceProcessingIO module. The handoff is therefore:
  // 1. answer action: configure the category (never activate; CallKit does),
  //    and JavaScript sets engine availability to none so the engine cannot
  //    start (and activate the session itself) before CallKit activates it;
  // 2. didActivate: LKRTCAudioSession.audioSessionDidActivate (what
  //    RTCAudioSession.audioSessionDidActivate does in WebRTCModule), then
  //    JavaScript restores engine availability (input and output);
  // 3. didDeactivate: audioSessionDidDeactivate, and JavaScript sets
  //    availability to none while a CallKit call is still live (interruption),
  //    or back to the default when no call is left.
  // Unverified on a device: see docs/connect-2.0/lab/IOS_CALLKIT.md.

  private func configureAudio(video: Bool) {
    #if canImport(LiveKitWebRTC)
    let rtc = LKRTCAudioSession.sharedInstance()
    rtc.lockForConfiguration()
    defer { rtc.unlockForConfiguration() }
    #endif
    let options: AVAudioSession.CategoryOptions = video ? [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker] : [.allowBluetooth, .allowBluetoothA2DP]
    try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: video ? .videoChat : .voiceChat, options: options)
  }

  // MARK: helpers

  private func onMain(_ work: @escaping () -> Void) {
    if Thread.isMainThread { work() } else { DispatchQueue.main.async(execute: work) }
  }

  private func onMainSync(_ work: () -> Void) {
    if Thread.isMainThread { work() } else { DispatchQueue.main.sync(execute: work) }
  }

  fileprivate func callId(for uuid: UUID) -> String? { callIds[uuid] }
}

// MARK: - PKPushRegistryDelegate

extension SchachCallKitController: PKPushRegistryDelegate {
  func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
    guard type == .voIP else { return }
    publish(token: pushCredentials.token)
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    guard type == .voIP else { return }
    lock.lock(); snapshotToken = nil; lock.unlock()
    emit("voipTokenInvalidated", [:])
  }

  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
    guard type == .voIP else {
      completion()
      return
    }
    let body = payload.dictionaryPayload as? [String: Any] ?? [:]
    if (body["type"] as? String) == "cancel" {
      reportCancel(body, completion: completion)
    } else {
      // "ring", and anything unknown: report first, always.
      reportRing(body, fromPush: true) { _ in completion() }
    }
  }
}

// MARK: - CXProviderDelegate

extension SchachCallKitController: CXProviderDelegate {
  func providerDidReset(_ provider: CXProvider) {
    for call in Array(calls.values) {
      forget(call.callId, ended: true)
      emit("end", ["callId": call.callId, "phase": call.phase.rawValue, "reset": true])
    }
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    guard let callId = callId(for: action.callUUID), var call = calls[callId], call.phase == .ringing else {
      action.fail()
      return
    }
    expiry.removeValue(forKey: callId)?.cancel()
    call.phase = .answering
    calls[callId] = call
    configureAudio(video: call.kind == "video")
    // JavaScript prejoins, takes T028's answer reservation, then fulfils or
    // fails the action. A silent JavaScript side fails it after a bound.
    pendingAnswers[callId] = action
    let timeout = DispatchWorkItem { [weak self] in
      guard let self = self, self.pendingAnswers[callId] != nil else { return }
      self.failAnswer(callId, reason: Ended.failed.rawValue)
      self.emit("end", ["callId": callId, "phase": "answering", "timedOut": true])
    }
    answerTimers[callId] = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.answerTimeout, execute: timeout)
    emit("answer", ["callId": callId])
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    guard let callId = callId(for: action.callUUID), let call = calls[callId] else {
      action.fulfill()
      return
    }
    forget(callId, ended: true)
    action.fulfill()
    emit("end", ["callId": callId, "phase": call.phase.rawValue])
  }

  func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    guard let callId = callId(for: action.callUUID), let call = calls[callId] else {
      action.fail()
      return
    }
    // The app already joined (LiveKit activated audio itself); CallKit takes
    // the session over and reports activation below.
    configureAudio(video: call.kind == "video")
    provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: Date())
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    guard let callId = callId(for: action.callUUID) else {
      action.fail()
      return
    }
    action.fulfill()
    emit("mute", ["callId": callId, "muted": action.isMuted])
  }

  func provider(_ provider: CXProvider, timedOutPerforming action: CXAction) {
    emit("reportFailed", ["callId": "", "error": "timed_out"])
  }

  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    #if canImport(LiveKitWebRTC)
    LKRTCAudioSession.sharedInstance().audioSessionDidActivate(audioSession)
    emit("audioActivated", ["handledNatively": true])
    #else
    emit("audioActivated", ["handledNatively": false])
    #endif
  }

  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    #if canImport(LiveKitWebRTC)
    LKRTCAudioSession.sharedInstance().audioSessionDidDeactivate(audioSession)
    emit("audioDeactivated", ["handledNatively": true])
    #else
    emit("audioDeactivated", ["handledNatively": false])
    #endif
  }
}
