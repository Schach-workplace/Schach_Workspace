import Foundation
import Security
import UserNotifications

/// M10-T11: puts the names and words into an alert before the iPhone shows it.
///
/// Apple sees only ids, numbers and fixed words (D-NOTIF-02). This helper asks
/// our own server for the rest, with the sign-in the app keeps in the keychain.
/// The server marks an alert for it (mutable-content) only when the person
/// switched on "Show details on the lock screen"; with details off it does not
/// run at all. Whenever something is missing, the general words of the alert
/// stay, so an alert is never empty.
final class NotificationService: UNNotificationServiceExtension, URLSessionTaskDelegate {
  private static let answerTimeout: TimeInterval = 10 // the iPhone waits about 30 seconds

  private let lock = NSLock()
  private var deliver: ((UNNotificationContent) -> Void)?
  private var general: UNNotificationContent?

  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    lock.lock()
    deliver = contentHandler
    general = request.content
    lock.unlock()
    let alert = request.content.userInfo
    guard alert["showDetails"] as? String == "1",
          let company = identifier(alert["companyId"]), let event = identifier(alert["eventId"]),
          let ask = previewRequest(company: company, event: event) else {
      finish(request.content)
      return
    }
    let session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
    session.dataTask(with: ask) { data, response, _ in
      guard (response as? HTTPURLResponse)?.statusCode == 200, let data = data,
            let preview = try? JSONDecoder().decode(AlertPreview.self, from: data),
            preview.companyId == company, preview.eventId == event, preview.showDetails == true,
            let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
        self.finish(request.content)
        return
      }
      preview.write(into: content, now: Date())
      self.finish(content)
    }.resume()
    session.finishTasksAndInvalidate()
  }

  /// The iPhone does not wait any longer.
  override func serviceExtensionTimeWillExpire() {
    lock.lock()
    let content = general
    lock.unlock()
    if let content = content { finish(content) }
  }

  private func finish(_ content: UNNotificationContent) {
    lock.lock()
    let handler = deliver
    deliver = nil
    lock.unlock()
    handler?(content)
  }

  /// The sign-in goes to our own server only, never to where an answer points.
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }

  private func identifier(_ value: Any?) -> String? {
    guard let text = value as? String, text.range(of: "^[A-Za-z0-9_-]{1,100}$", options: .regularExpression) != nil else { return nil }
    return text
  }

  private func previewRequest(company: String, event: String) -> URLRequest? {
    // The names of the two values are those of mobile/src/client.ts.
    guard let token = saved("schach.session"), !token.isEmpty,
          let origin = saved("schach.endpoint"), let server = URLComponents(string: origin),
          server.scheme == "https", server.host?.isEmpty == false, server.user == nil, server.password == nil,
          server.path.isEmpty, server.query == nil, server.fragment == nil,
          let url = URL(string: origin + "/api/companies/\(company)/communication/notifications/\(event)/preview") else { return nil }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: Self.answerTimeout)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    request.setValue("ios/\(version) cap=1", forHTTPHeaderField: "X-Schach-Client")
    return request
  }

  /// Reads a value that expo-secure-store saved in the app (its key and service
  /// format). The entitlement of this helper opens the keychain group of the
  /// app, so there is no second copy of the sign-in, and sign-out removes it.
  private func saved(_ key: String) -> String? {
    let name = Data(key.utf8)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "app:no-auth",
      kSecAttrGeneric as String: name,
      kSecAttrAccount as String: name,
      kSecMatchLimit as String: kSecMatchLimitOne,
      kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }
}

/// GET .../notifications/{event}/preview (backend/platform/notification_preview.go).
struct AlertPreview: Decodable {
  let companyId: String
  let eventId: String
  let type: String
  let title: String
  let text: String?
  let format: String?
  let detail: String?
  let startAt: String?
  let count: Int?
  let showDetails: Bool?
  let actions: [String]?
  let group: Bool?
  let personName: String?
  let callKind: String?
  let waitingName: String?
  let waitingGuest: Bool?

  func write(into content: UNMutableNotificationContent, now: Date) {
    guard let shown = words(now: now), !shown.title.isEmpty else { return }
    // Without words (a photo) the second line is the general title, such as "New message".
    content.body = shown.body.isEmpty ? content.title : shown.body
    content.title = shown.title
    // The buttons this person may use now: the categories of iosAlertButtons.ts.
    let buttons = (actions ?? []).filter { $0 != "open" }
    content.categoryIdentifier = buttons.isEmpty ? "" : "actions_" + buttons.joined(separator: "_")
  }

  private func words(now: Date) -> (title: String, body: String)? {
    switch type {
    case "message", "mention":
      let new = (count ?? 0) > 1 ? ", \(count ?? 0) new" : ""
      let sender = (personName ?? "").split(separator: " ").first.map { "\($0): " } ?? ""
      return (title + new, plainText.isEmpty ? "" : (group == true ? sender : "") + plainText)
    case "missed_call":
      return ("Missed \(group == true ? "group " : "")\(callKind == "video" ? "video" : "voice") call", title)
    case "meeting_reminder":
      return (title, starts(now: now))
    case "meeting_invitation":
      return (title, personName.map { "\($0) invited you." } ?? "")
    case "meeting_lobby":
      guard let name = waitingName, !name.isEmpty else { return nil }
      return ("\(name) wants to join", (waitingGuest == true ? "Guest. " : "") + title)
    case "work":
      return (title, [plainText, detail ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
    default:
      return nil
    }
  }

  /// The phone counts the minutes when it shows the alert.
  private func starts(now: Date) -> String {
    let exact = ISO8601DateFormatter()
    exact.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let startAt = startAt, let start = exact.date(from: startAt) ?? ISO8601DateFormatter().date(from: startAt) else { return "" }
    let minutes = Int((start.timeIntervalSince(now) / 60).rounded(.up))
    if minutes <= 0 { return "Starts now." }
    if minutes > 60 { return "Starts at \(DateFormatter.localizedString(from: start, dateStyle: .none, timeStyle: .short))." }
    return "Starts in \(minutes) \(minutes == 1 ? "minute" : "minutes")."
  }

  /// The words without the signs of shared/communication/richText.ts.
  private var plainText: String {
    let text = (self.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard format == "connect.rich.v1" else { return text }
    let signs = [
      ("\\[([^\\]\\n]+)\\]\\([^)\\s]+\\)", "$1"), ("\\*\\*(.+?)\\*\\*", "$1"), ("~~(.+?)~~", "$1"), ("`([^`\\n]+)`", "$1"),
      ("(?<![\\w*])\\*([^*\\n]+)\\*(?![\\w*])", "$1"), ("(?<!\\w)_([^_\\n]+)_(?!\\w)", "$1"), ("(?m)^> ?", ""),
    ]
    return signs.reduce(text) { $0.replacingOccurrences(of: $1.0, with: $1.1, options: .regularExpression) }
  }
}
