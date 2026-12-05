require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'WalkUpNative'
  s.version        = package['version']
  s.summary        = 'Walk-Up native alarm engine (AlarmKit, notification chain, audio, pedometer)'
  s.description    = s.summary
  s.license        = 'MIT'
  s.author         = 'Walk-Up'
  s.homepage       = 'https://example.invalid/walk-up'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Podspec lives at the module root so one copy of the generated audio serves both platforms.
  s.source_files   = 'ios/**/*.swift'
  s.resource_bundles = { 'WalkUpSounds' => ['assets/audio/*.wav', 'ios/Sounds/*.caf'] }
  # AlarmKit is iOS 26+: weak-link so the binary still launches on 16.4-25.x.
  s.weak_frameworks = 'AlarmKit', 'AppIntents', 'ActivityKit'
  s.frameworks     = 'AVFoundation', 'CoreMotion', 'CoreHaptics', 'UserNotifications', 'BackgroundTasks', 'MediaPlayer'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
