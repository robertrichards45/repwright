Pod::Spec.new do |s|
  s.name = 'BeyondRepMusic'
  s.version = '1.0.0'
  s.summary = 'Local Apple Music library playback for BeyondRep'
  s.description = 'Controls the system music player without navigating away from the workout.'
  s.author = 'BeyondRep'
  s.homepage = 'https://github.com/robertrichards45/repwright'
  s.license = 'MIT'
  s.platforms = { :ios => '15.1' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'MediaPlayer', 'MusicKit', 'AVFoundation'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
  s.source_files = "**/*.{h,m,swift}"
end
