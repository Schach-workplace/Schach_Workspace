// T032.02: frames as JPEG messages with the headers react-native-webrtc's
// ScreenCapturer reads (Content-Length, Buffer-Width, Buffer-Height,
// Buffer-Orientation). Frames are halved in size (the extension has a 50 MB
// memory limit) and sent one at a time: a frame arriving while the previous
// one is still being written is dropped, never queued.
import CoreImage
import ReplayKit

final class SampleUploader {
  private static let context = CIContext(options: nil)
  private static let chunk = 10_240
  private static let scale: CGFloat = 2

  private let connection: SocketConnection
  private let queue = DispatchQueue(label: "com.schachengineers.workspace.screenshare.uploader")
  private let lock = NSLock()
  private var ready = false
  private var pending: Data?
  private var offset = 0

  init(connection: SocketConnection) {
    self.connection = connection
    connection.didOpen = { [weak self] in self?.setReady(true) }
    connection.streamHasSpaceAvailable = { [weak self] in
      self?.queue.async { [weak self] in
        guard let self else { return }
        self.setReady(!self.sendChunk())
      }
    }
  }

  private func setReady(_ value: Bool) {
    lock.lock()
    ready = value
    lock.unlock()
  }

  private func takeReady() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard ready else { return false }
    ready = false
    return true
  }

  @discardableResult
  func send(sample: CMSampleBuffer) -> Bool {
    guard takeReady() else { return false }
    let data = SampleUploader.message(from: sample)
    queue.async { [weak self] in
      guard let self else { return }
      self.pending = data
      self.offset = 0
      self.setReady(!self.sendChunk())
    }
    return true
  }

  /// Writes the next chunk; false when nothing is left to send.
  private func sendChunk() -> Bool {
    guard let data = pending else { return false }
    let length = min(SampleUploader.chunk, data.count - offset)
    let written = data[offset..<(offset + length)].withUnsafeBytes { raw -> Int in
      guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return 0 }
      return connection.write(base, maxLength: length)
    }
    if written > 0 {
      offset += written
      if offset >= data.count {
        pending = nil
        offset = 0
      }
    }
    return true
  }

  private static func message(from sample: CMSampleBuffer) -> Data? {
    guard let buffer = CMSampleBufferGetImageBuffer(sample) else { return nil }
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    let width = Int(CGFloat(CVPixelBufferGetWidth(buffer)) / scale)
    let height = Int(CGFloat(CVPixelBufferGetHeight(buffer)) / scale)
    let orientation = (CMGetAttachment(sample, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil) as? NSNumber)?.uintValue ?? 0
    let image = CIImage(cvPixelBuffer: buffer).transformed(by: CGAffineTransform(scaleX: 1 / scale, y: 1 / scale))
    guard
      let colorSpace = image.colorSpace,
      let jpeg = context.jpegRepresentation(
        of: image, colorSpace: colorSpace,
        options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.9])
    else { return nil }
    let response = CFHTTPMessageCreateResponse(nil, 200, nil, kCFHTTPVersion1_1).takeRetainedValue()
    CFHTTPMessageSetHeaderFieldValue(response, "Content-Length" as CFString, String(jpeg.count) as CFString)
    CFHTTPMessageSetHeaderFieldValue(response, "Buffer-Width" as CFString, String(width) as CFString)
    CFHTTPMessageSetHeaderFieldValue(response, "Buffer-Height" as CFString, String(height) as CFString)
    CFHTTPMessageSetHeaderFieldValue(response, "Buffer-Orientation" as CFString, String(orientation) as CFString)
    CFHTTPMessageSetBody(response, jpeg as CFData)
    return CFHTTPMessageCopySerializedMessage(response)?.takeRetainedValue() as Data?
  }
}
