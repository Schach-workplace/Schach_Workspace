// RTC connectivity and adaptive media on the client (Connect 2.0 T029).
// Pure policy shared by web and native, split by concern; this module
// re-exports all of it so existing imports keep working:
//   callRtc          ICE routes from the join grant, connect options (T029.01)
//   callPrejoin      prejoin checks (T029.02)
//   callAdaptive     adaptive subscription, codecs, audio-first (T029.03)
//   callConnectivity status label, connectivity failure, ICE probe
//   callStats        join timing and bounded WebRTC stats (T029.04)

export * from "./callRtc";
export * from "./callPrejoin";
export * from "./callAdaptive";
export * from "./callConnectivity";
export * from "./callStats";
