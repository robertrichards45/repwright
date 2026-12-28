import ExpoModulesCore
import StoreKit

@available(iOS 15.0, *)
public class BeyondRepStoreKitModule: Module {
  private var updatesTask: Task<Void, Never>?

  public func definition() -> ModuleDefinition {
    Name("BeyondRepStoreKit")

    Events("onTransactionUpdate")

    // Renewals, Ask to Buy approvals and purchases interrupted on another screen arrive here, not from purchase().
    OnCreate {
      self.updatesTask = Task { [weak self] in
        for await verification in StoreKit.Transaction.updates {
          guard case .verified(let transaction) = verification else { continue }
          self?.sendEvent("onTransactionUpdate", Self.signed(transaction, verification.jwsRepresentation))
        }
      }
    }

    OnDestroy {
      self.updatesTask?.cancel()
      self.updatesTask = nil
    }

    AsyncFunction("loadProducts") { (ids: [String]) async throws -> [[String: Any]] in
      let products = try await Product.products(for: ids)
      var list: [[String: Any]] = []
      for p in products {
        var out: [String: Any] = [
          "id": p.id,
          "displayName": p.displayName,
          "displayPrice": p.displayPrice,
          "description": p.description,
        ]
        if let sub = p.subscription {
          out["periodUnit"] = Self.unitName(sub.subscriptionPeriod.unit)
          out["periodValue"] = sub.subscriptionPeriod.value
          if let offer = sub.introductoryOffer, offer.paymentMode == .freeTrial, await sub.isEligibleForIntroOffer {
            out["trialUnit"] = Self.unitName(offer.period.unit)
            out["trialValue"] = offer.period.value * offer.periodCount
          }
        }
        list.append(out)
      }
      return list
    }

    // The transaction is deliberately left unfinished. The web app calls finishTransaction once the server has saved
    // the access it pays for; until then StoreKit keeps offering it, so a paid purchase is never lost.
    AsyncFunction("purchase") { (productId: String, accountToken: String) async throws -> [String: Any] in
      guard let token = UUID(uuidString: accountToken) else {
        return ["status": "failed", "productId": productId, "error": "Sign in to your BeyondRep account before subscribing."]
      }
      let products = try await Product.products(for: [productId])
      guard let product = products.first else {
        return ["status": "failed", "productId": productId, "error": "This plan isn't available from the App Store right now."]
      }
      let result = try await product.purchase(options: [.appAccountToken(token)])
      switch result {
      case .success(let verification):
        switch verification {
        case .verified(let transaction):
          return Self.signed(transaction, verification.jwsRepresentation)
        case .unverified(_, let error):
          return ["status": "failed", "productId": productId, "error": error.localizedDescription]
        }
      case .pending:
        return ["status": "pending", "productId": productId]
      case .userCancelled:
        return ["status": "cancelled", "productId": productId]
      @unknown default:
        return ["status": "failed", "productId": productId, "error": "Unknown StoreKit result."]
      }
    }

    AsyncFunction("finishTransaction") { (transactionId: String) async -> Bool in
      for await verification in StoreKit.Transaction.unfinished {
        if case .verified(let transaction) = verification, String(transaction.id) == transactionId {
          await transaction.finish()
          return true
        }
      }
      return false
    }

    AsyncFunction("restorePurchases") { () async throws -> [[String: Any]] in
      try await AppStore.sync()
      return await Self.current()
    }

    // Quiet check at launch: never shows an Apple sign-in sheet, unlike restorePurchases.
    AsyncFunction("pendingTransactions") { () async -> [[String: Any]] in
      var list: [[String: Any]] = []
      var seen = Set<UInt64>()
      for await verification in StoreKit.Transaction.unfinished {
        if case .verified(let transaction) = verification, seen.insert(transaction.id).inserted {
          list.append(Self.signed(transaction, verification.jwsRepresentation))
        }
      }
      for await verification in StoreKit.Transaction.currentEntitlements {
        if case .verified(let transaction) = verification, seen.insert(transaction.id).inserted {
          list.append(Self.signed(transaction, verification.jwsRepresentation))
        }
      }
      return list
    }

    AsyncFunction("currentEntitlements") { () async -> [[String: Any]] in
      await Self.current()
    }
  }

  private static func current() async -> [[String: Any]] {
    var list: [[String: Any]] = []
    for await verification in StoreKit.Transaction.currentEntitlements {
      if case .verified(let transaction) = verification {
        list.append(signed(transaction, verification.jwsRepresentation))
      }
    }
    return list
  }

  private static func unitName(_ unit: Product.SubscriptionPeriod.Unit) -> String {
    switch unit {
    case .day: return "day"
    case .week: return "week"
    case .month: return "month"
    case .year: return "year"
    @unknown default: return ""
    }
  }

  private static func signed(_ tx: StoreKit.Transaction, _ jws: String) -> [String: Any] {
    var out: [String: Any] = [
      "status": "purchased",
      "productId": tx.productID,
      "transactionId": String(tx.id),
      "originalTransactionId": String(tx.originalID),
      "inAppOwnershipType": tx.ownershipType == .familyShared ? "FAMILY_SHARED" : "PURCHASED",
    ]
    if let exp = tx.expirationDate {
      out["expiresDateMs"] = Int(exp.timeIntervalSince1970 * 1000)
    }
    out["signedTransactionInfo"] = jws
    return out
  }
}
