import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = SceneDelegate.self
    return configuration
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private var page: PageController? { window?.rootViewController as? PageController }

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    window.rootViewController = PageController(link: options.userActivities.compactMap(\.webpageURL).first)
    window.makeKeyAndVisible()
    self.window = window
  }
  /// Somebody tapped an invite while the app was open.
  func scene(_ scene: UIScene, continue activity: NSUserActivity) { if let link = activity.webpageURL { page?.open(link: link) } }
  func sceneWillEnterForeground(_ scene: UIScene) { page?.nearby.show(true) }
  func sceneDidEnterBackground(_ scene: UIScene) { page?.nearby.show(false) }
}
