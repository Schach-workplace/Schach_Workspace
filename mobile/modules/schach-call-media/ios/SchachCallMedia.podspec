Pod::Spec.new do |s|
  s.name           = 'SchachCallMedia'
  s.version        = '0.1.0'
  s.summary        = 'Workspace call media events (T032)'
  s.description    = 'Interruptions, audio routes, broadcast start/stop and call rotation for Workspace calls.'
  s.license        = 'UNLICENSED'
  s.author         = 'Schach Engineers'
  s.homepage       = 'https://schachengineers.com'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  # Swift 5 language mode (ExpoModulesCore itself builds in Swift 6 mode;
  # this module keeps the Swift 5 concurrency checks).
  s.swift_version  = '5.9'

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
