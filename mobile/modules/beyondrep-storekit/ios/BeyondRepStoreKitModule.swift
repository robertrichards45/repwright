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
      let products = try await Product.products(for: [productId])
      guard let product = products.first else {
        return ["status": "failed", "error": "Product not found in App Store."]
      }
      let result = try await product.purchase()
      switch result {
      case .success(let verification):
        switch verification {
        case .verified(let transaction):
          await transaction.finish()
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
