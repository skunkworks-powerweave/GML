Pod::Spec.new do |s|
  s.name           = 'LeaveOutOfBackup'
  s.version        = '1.0.0'
  s.summary        = 'Leaves a folder of the app out of the iCloud backup'
  s.author         = 'GML'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
