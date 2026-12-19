Pod::Spec.new do |s|
  s.name = 'BeyondRepLiveActivity'
  s.version = '1.0.0'
  s.summary = 'Shows the active BeyondRep workout as a Live Activity'
  s.description = 'Starts, updates and ends the Lock Screen and Dynamic Island workout card (ActivityKit). The card itself lives in the widget extension.'
  s.author = 'BeyondRep'
  s.homepage = 'https://github.com/robertrichards45/repwright'
  s.license = 'MIT'
  s.platforms = { :ios => '15.1' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.weak_frameworks = 'ActivityKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
  s.source_files = "**/*.{h,m,swift}"
end
