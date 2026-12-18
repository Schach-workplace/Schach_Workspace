Pod::Spec.new do |s|
  s.name           = 'SchachCallKit'
  s.version        = '1.0.0'
  s.summary        = 'Workspace CallKit provider and PushKit VoIP registration (T031)'
  s.description    = 'Reports Workspace calls to CallKit, owns the PushKit VoIP token lifecycle and hands the CallKit audio session to LiveKit WebRTC.'
  s.author         = 'Schach Engineers'
  s.homepage       = 'https://work.schachengineers.com'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.swift_version  = '5.9'

  s.dependency 'ExpoModulesCore'
  # The same WebRTC build livekit-react-native-webrtc links (LKRTC* classes);
  # its version is pinned by that pod.
  s.dependency 'LiveKitWebRTC'
  s.frameworks     = 'CallKit', 'PushKit', 'AVFAudio'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files   = '**/*.{h,m,swift}'
end
