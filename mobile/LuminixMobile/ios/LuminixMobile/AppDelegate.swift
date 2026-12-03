import UIKit
import BackgroundTasks
import HealthKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    if #available(iOS 13.0, *) {
      BGTaskScheduler.shared.register(
        forTaskWithIdentifier: "com.luminixmobile.healthsync",
        using: nil
      ) { task in
        guard let refreshTask = task as? BGAppRefreshTask else {
          task.setTaskCompleted(success: false)
          return
        }
        refreshTask.expirationHandler = {
          refreshTask.setTaskCompleted(success: false)
        }
        refreshTask.setTaskCompleted(success: HKHealthStore.isHealthDataAvailable())
      }
    }
    return true
  }
}
