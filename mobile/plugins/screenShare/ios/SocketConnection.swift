// T032.02: the extension's end of the Unix socket to the Workspace app.
import Foundation

final class SocketConnection: NSObject {
  var didOpen: (() -> Void)?
  var didClose: ((Error?) -> Void)?
  var streamHasSpaceAvailable: (() -> Void)?

  private let filePath: String
  private var socketHandle: Int32 = -1
  private var inputStream: InputStream?
  private var outputStream: OutputStream?
  private var networkQueue: DispatchQueue?
  private var keepRunning = false

  init?(filePath: String) {
    self.filePath = filePath
    super.init()
    socketHandle = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
    if socketHandle == -1 { return nil }
  }

  func open() -> Bool {
    guard FileManager.default.fileExists(atPath: filePath), connectSocket() else { return false }
    var readStream: Unmanaged<CFReadStream>?
    var writeStream: Unmanaged<CFWriteStream>?
    CFStreamCreatePairWithSocket(kCFAllocatorDefault, socketHandle, &readStream, &writeStream)
    inputStream = readStream?.takeRetainedValue()
    outputStream = writeStream?.takeRetainedValue()
    inputStream?.delegate = self
    outputStream?.delegate = self
    schedule()
    inputStream?.open()
    outputStream?.open()
    return true
  }

  func close() {
    unschedule()
    inputStream?.delegate = nil
    outputStream?.delegate = nil
    inputStream?.close()
    outputStream?.close()
    inputStream = nil
    outputStream = nil
  }

  func write(_ buffer: UnsafePointer<UInt8>, maxLength length: Int) -> Int {
    outputStream?.write(buffer, maxLength: length) ?? 0
  }

  private func connectSocket() -> Bool {
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let capacity = MemoryLayout.size(ofValue: address.sun_path)
    guard filePath.utf8.count < capacity else { return false }
    withUnsafeMutableBytes(of: &address.sun_path) { raw in
      raw.copyBytes(from: Array(filePath.utf8) + [0])
    }
    let status = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.connect(socketHandle, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
      }
    }
    return status == 0
  }

  private func schedule() {
    keepRunning = true
    let queue = DispatchQueue.global(qos: .userInitiated)
    networkQueue = queue
    queue.async { [weak self] in
      self?.inputStream?.schedule(in: .current, forMode: .common)
      self?.outputStream?.schedule(in: .current, forMode: .common)
      var running = true
      while running, self?.keepRunning == true {
        running = RunLoop.current.run(mode: .default, before: .distantFuture)
      }
    }
  }

  private func unschedule() {
    keepRunning = false
    networkQueue?.sync { [weak self] in
      self?.inputStream?.remove(from: .current, forMode: .common)
      self?.outputStream?.remove(from: .current, forMode: .common)
    }
  }
}

extension SocketConnection: StreamDelegate {
  func stream(_ stream: Stream, handle eventCode: Stream.Event) {
    switch eventCode {
    case .openCompleted:
      if stream == outputStream { didOpen?() }
    case .hasBytesAvailable:
      // The app closes its end when it stops sharing.
      if stream == inputStream {
        var byte: UInt8 = 0
        let read = inputStream?.read(&byte, maxLength: 1) ?? 0
        if read == 0, inputStream?.streamStatus == .atEnd {
          close()
          didClose?(nil)
        }
      }
    case .hasSpaceAvailable:
      if stream == outputStream { streamHasSpaceAvailable?() }
    case .errorOccurred:
      close()
      didClose?(stream.streamError)
    default:
      break
    }
  }
}
