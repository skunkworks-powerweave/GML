import ExpoModulesCore

public class LeaveOutOfBackupModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LeaveOutOfBackup")

    Function("leaveOut") { (folder: URL) in
      var url = folder
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
    }
  }
}
