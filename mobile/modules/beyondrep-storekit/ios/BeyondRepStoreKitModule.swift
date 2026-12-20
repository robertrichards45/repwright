import Foundation
import ExpoModulesCore
import StoreKit

@available(iOS 15.0, *)
public class BeyondRepStoreKitModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BeyondRepStoreKit")

    AsyncFunction("loadProducts") { (ids: [String]) async throws -> [[String: Any]] in
      let products = try await Product.products(for: ids)
      return products.map { p in
        [
          "id": p.id,
          "displayName": p.displayName,
          "displayPrice": p.displayPrice,
          "description": p.description,
        ]
      }
    }

    AsyncFunction("purchase") { (productId: String) async throws -> [String: Any] in
      try await Self.purchaseProduct(productId: productId)
    }

    AsyncFunction("purchaseForAccount") { (productId: String, rawToken: String) async throws -> [String: Any] in
      guard Self.accountRehearsalEnabled else {
        return ["status": "failed", "error": "Account purchase rehearsal requires a debug build."]
      }
      guard let token = UUID(uuidString: rawToken) else {
        return ["status": "failed", "error": "Sign in again before purchasing."]
      }
      return try await Self.purchaseProduct(productId: productId, appAccountToken: token)
    }

    AsyncFunction("finishForAccount") { (transactionId: String, ticket: String, baseURL: String) async -> Bool in
      guard Self.accountRehearsalEnabled, transactionId.count <= 128, UUID(uuidString: ticket) != nil,
            var parts = URLComponents(string: baseURL), parts.scheme == "http",
            let host = parts.host, ["127.0.0.1", "localhost"].contains(host),
            parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
            parts.path == "" || parts.path == "/" else { return false }
      parts.path = "/api/subscriptions/finish-ticket"
      guard let url = parts.url else { return false }
      for await result in StoreKit.Transaction.unfinished {
        guard case .verified(let transaction) = result, String(transaction.id) == transactionId,
              transaction.ownershipType == .purchased, let token = transaction.appAccountToken else { continue }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 6
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: [
          "transactionId": transactionId, "ticket": ticket, "appAccountToken": token.uuidString,
        ])
        let session = URLSession(configuration: .ephemeral, delegate: RejectStoreKitRedirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        guard let (data, rawResponse) = try? await session.data(for: request),
              let response = rawResponse as? HTTPURLResponse, response.statusCode == 200, response.url == url,
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              json["ok"] as? Bool == true else { return false }
        await transaction.finish()
        return true
      }
      return false
    }

    AsyncFunction("restorePurchases") { () async throws -> [[String: Any]] in
      try await AppStore.sync()
      var list: [[String: Any]] = []
      for await verification in StoreKit.Transaction.currentEntitlements {
        if case .verified(let transaction) = verification {
          var out = Self.serialize(transaction, status: "purchased")
          out["signedTransactionInfo"] = verification.jwsRepresentation
          list.append(out)
        }
      }
      return list
    }

    AsyncFunction("currentEntitlements") { () async throws -> [[String: Any]] in
      var list: [[String: Any]] = []
      for await verification in StoreKit.Transaction.currentEntitlements {
        if case .verified(let transaction) = verification {
          var out = Self.serialize(transaction, status: "purchased")
          out["signedTransactionInfo"] = verification.jwsRepresentation
          list.append(out)
        }
      }
      return list
    }
  }

  // Keeping declarations outside conditional compilation lets unsigned
  // Release CI type-check the rehearsal code without enabling the behavior.
  private static var accountRehearsalEnabled: Bool {
    #if DEBUG
    return true
    #else
    return false
    #endif
  }

  private static func purchaseProduct(productId: String, appAccountToken: UUID? = nil) async throws -> [String: Any] {
    let products = try await Product.products(for: [productId])
    guard let product = products.first else {
      return ["status": "failed", "error": "Product not found in App Store."]
    }
    var options: Set<Product.PurchaseOption> = []
    if let token = appAccountToken {
      options.insert(.appAccountToken(token))
    }
    let result = try await product.purchase(options: options)
    switch result {
    case .success(let verification):
      switch verification {
      case .verified(let transaction):
        if let token = appAccountToken {
          guard transaction.appAccountToken == token else {
            return ["status": "failed", "error": "The App Store did not attach this purchase to the signed-in account."]
          }
          // The scoped path must not finish before durable server acknowledgment.
          // The legacy path retains its existing StoreKit behavior.
        } else {
          await transaction.finish()
        }
        var out = Self.serialize(transaction, status: "purchased")
        out["signedTransactionInfo"] = verification.jwsRepresentation
        return out
      case .unverified(_, let error):
        return ["status": "failed", "error": error.localizedDescription]
      }
    case .pending:
      return ["status": "pending", "productId": productId]
    case .userCancelled:
      return ["status": "cancelled", "productId": productId]
    @unknown default:
      return ["status": "failed", "error": "Unknown StoreKit result."]
    }
  }

  private static func serialize(_ tx: StoreKit.Transaction, status: String) -> [String: Any] {
    var out: [String: Any] = [
      "status": status,
      "productId": tx.productID,
      "transactionId": String(tx.id),
      "originalTransactionId": String(tx.originalID),
      "inAppOwnershipType": tx.ownershipType == .familyShared ? "FAMILY_SHARED" : "PURCHASED",
    ]
    if let exp = tx.expirationDate {
      out["expiresDateMs"] = Int(exp.timeIntervalSince1970 * 1000)
    }
    return out
  }
}


private final class RejectStoreKitRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}
