import ExpoModulesCore

/// T031: the JavaScript face of SchachCallKitController. The contract is typed
/// in mobile/src/callsNative/iosCallKitNative.ts; keep both in step.
public class SchachCallKitModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SchachCallKit")

    Events(
      "voipToken", "voipTokenInvalidated", "incomingPush", "cancelPush",
      "answer", "end", "mute", "audioActivated", "audioDeactivated", "reportFailed"
    )

    OnStartObserving {
      SchachCallKitController.shared.attach { [weak self] name, body in
        self?.sendEvent(name, body)
      }
    }

    OnStopObserving {
      SchachCallKitController.shared.detach()
    }

    Function("takePendingEvents") { () -> [[String: Any]] in
      SchachCallKitController.shared.takePendingEvents()
    }

    Function("enableVoIP") {
      SchachCallKitController.shared.enableVoIP()
    }

    Function("isVoIPEnabled") { () -> Bool in
      SchachCallKitController.shared.voipEnabled
    }

    Function("voipRegistration") { () -> [String: Any]? in
      SchachCallKitController.shared.voipRegistration
    }

    AsyncFunction("reportIncomingCall") { (invitation: [String: Any], promise: Promise) in
      SchachCallKitController.shared.reportRing(invitation, fromPush: false) { error in
        if let error = error {
          promise.reject("callkit_report", "The call could not be shown: \((error as NSError).code)")
        } else {
          promise.resolve(nil)
        }
      }
    }

    Function("reportEnded") { (callId: String, reason: Int) in
      SchachCallKitController.shared.reportEnded(callId, reason: reason)
    }

    Function("requestEnd") { (callId: String) in
      SchachCallKitController.shared.requestEnd(callId)
    }

    Function("fulfillAnswer") { (callId: String) in
      SchachCallKitController.shared.fulfillAnswer(callId)
    }

    Function("failAnswer") { (callId: String, reason: Int) in
      SchachCallKitController.shared.failAnswer(callId, reason: reason)
    }

    Function("startOutgoingCall") { (callId: String, kind: String, displayName: String) in
      SchachCallKitController.shared.startOutgoing(callId, kind: kind, displayName: displayName)
    }

    Function("reportOutgoingConnected") { (callId: String) in
      SchachCallKitController.shared.reportOutgoingConnected(callId)
    }

    Function("setMuted") { (callId: String, muted: Bool) in
      SchachCallKitController.shared.setMuted(callId, muted: muted)
    }

    Function("managesAudio") { () -> Bool in
      SchachCallKitController.shared.managesAudio
    }

    Function("signOut") {
      SchachCallKitController.shared.signOut()
    }
  }
}
