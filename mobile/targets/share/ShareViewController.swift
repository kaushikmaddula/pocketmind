// Share extension entry point: hosts the SwiftUI sheet and owns the extension context.

import SwiftUI
import UIKit

final class ShareViewController: UIViewController {
  private lazy var model = ShareModel(
    items: (extensionContext?.inputItems as? [NSExtensionItem]) ?? [],
    finish: { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) },
    cancel: { [weak self] in
      self?.extensionContext?.cancelRequest(withError: NSError(domain: "PocketMindShare", code: NSUserCancelledError))
    }
  )

  override func viewDidLoad() {
    super.viewDidLoad()
    let host = UIHostingController(rootView: ShareSheetView(model: model))
    addChild(host)
    host.view.translatesAutoresizingMaskIntoConstraints = false
    host.view.backgroundColor = .clear
    view.addSubview(host.view)
    NSLayoutConstraint.activate([
      host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      host.view.topAnchor.constraint(equalTo: view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    host.didMove(toParent: self)
    Task { await model.load() }
  }
}
