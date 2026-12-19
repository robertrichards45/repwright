Pod::Spec.new do |s|
  s.name = 'BeyondRepWatch'
  s.version = '1.0.0'
  s.summary = 'Sends BeyondRep workout status to the Apple Watch app'
  s.description = 'WatchConnectivity application context bridge. Read-only on the watch; nothing is logged there.'
  s.author = 'BeyondRep'
  s.homepage = 'https://github.com/robertrichards45/repwright'
  s.license = 'MIT'
  s.platforms = { :ios => '15.1' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'WatchConnectivity', 'HealthKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
  s.source_files = "**/*.{h,m,swift}"
end
