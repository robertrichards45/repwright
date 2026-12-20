Pod::Spec.new do |s|
  s.name = 'BeyondRepStoreKit'
  s.version = '1.0.0'
  s.summary = 'StoreKit 2 in-app purchase bridge for BeyondRep subscriptions'
  s.description = 'Loads subscription products, processes purchases, restores transactions, and queries currentEntitlements via StoreKit 2.'
  s.author = 'BeyondRep'
  s.homepage = 'https://github.com/robertrichards45/repwright'
  s.license = 'MIT'
  s.platforms = { :ios => '15.1' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'StoreKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
  s.source_files = "**/*.{h,m,swift}"
end
