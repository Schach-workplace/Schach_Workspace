// T032.02: Workspace broadcast upload extension (iOS screen sharing).
// ReplayKit hands this extension the screen frames after the person chose
// Workspace in the system broadcast picker (the consent). Frames go to the
// app over a Unix socket in the shared App Group container, in the format
// react-native-webrtc's ScreenCapturer reads (LiveKit React Native SDK).
// The app publishes the screen only after the "started" notification below
// and unpublishes on "stopped" (Control Center, red status pill, or the app).
import ReplayKit

private let socketName = "rtc_SSFD"

class SampleHandler: RPBroadcastSampleHandler {
  private var connection: SocketConnection?
  private var uploader: SampleUploader?
  private var frames = 0
  private var connectAttempts = 0

  private var appGroup: String {
    Bundle.main.object(forInfoDictionaryKey: "RTCAppGroupIdentifier") as? String ?? ""
  }

  private var socketPath: String {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
      .appendingPathComponent(socketName).path ?? ""
  }

  override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
    guard !appGroup.isEmpty, let connection = SocketConnection(filePath: socketPath) else {
      finish("Open a Workplace call and start sharing from there.")
      return
    }
    self.connection = connection
    uploader = SampleUploader(connection: connection)
    connection.didClose = { [weak self] error in
      self?.finish(error == nil ? "Screen sharing stopped in Workplace." : "Workplace stopped receiving your screen.")
    }
    DarwinNotification.post("\(appGroup).broadcast.started")
    connect()
  }

  override func broadcastFinished() {
    DarwinNotification.post("\(appGroup).broadcast.stopped")
    connection?.close()
  }

  override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
    guard sampleBufferType == .video else { return }
    frames += 1
    // ReplayKit delivers up to 30 fps; every second frame keeps 15 fps.
    if frames % 2 == 0 { uploader?.send(sample: sampleBuffer) }
  }

  /// The app opens the socket when it receives "started": retry for 10 s.
  private func connect() {
    guard let connection else { return }
    if connection.open() { return }
    connectAttempts += 1
    if connectAttempts > 100 {
      finish("Workplace did not start sharing. Try again from the call.")
      return
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in self?.connect() }
  }

  private func finish(_ reason: String) {
    DarwinNotification.post("\(appGroup).broadcast.stopped")
    finishBroadcastWithError(NSError(domain: "WorkspaceScreenShare", code: 0, userInfo: [NSLocalizedFailureReasonErrorKey: reason]))
  }
}

enum DarwinNotification {
  static func post(_ name: String) {
    CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(name as CFString), nil, nil, true)
  }
}
