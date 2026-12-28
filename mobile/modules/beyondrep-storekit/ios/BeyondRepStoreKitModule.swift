import ExpoModulesCore
import Foundation
import StoreKit
import UIKit

private final class RejectStoreKitRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

@available(iOS 15.0, *)
public class BeyondRepStoreKitModule: Module {
  private var updatesTask: Task<Void, Never>?

  public func definition() -> ModuleDefinition {
    Name("BeyondRepStoreKit")

    Events("onTransactionUpdate")

    OnCreate {
      self.updatesTask?.cancel()
      self.updatesTask = Task.detached { [weak self] in
        for await verification in StoreKit.Transaction.updates {
          guard let self else { return }
          if case .verified(let transaction) = verification {
            var payload = Self.serialize(transaction, status: "purchased")
            payload["signedTransactionInfo"] = verification.jwsRepresentation
            self.sendEvent("onTransactionUpdate", payload)
          }
        }
      }
    }

    OnDestroy {
      self.updatesTask?.cancel()
      self.updatesTask = nil
    }

    AsyncFunction("loadProducts") { (ids: [String]) async throws -> [[String: Any]] in
      let products = try await Product.products(for: ids)
      var out: [[String: Any]] = []
      for p in products {
        var item: [String: Any] = [
          "id": p.id,
          "displayName": p.displayName,
          "displayPrice": p.displayPrice,
          "description": p.description,
          "price": NSDecimalNumber(decimal: p.price).doubleValue,
          "currencyCode": p.priceFormatStyle.currencyCode,
        ]
        if let sub = p.subscription {
          item["subscriptionPeriodUnit"] = Self.periodUnit(sub.subscriptionPeriod.unit)
          item["subscriptionPeriodValue"] = sub.subscriptionPeriod.value
          let eligible = await sub.isEligibleForIntroOffer
          item["isEligibleForIntroOffer"] = eligible
          if let intro = sub.introductoryOffer {
            item["introOffer"] = [
              "displayPrice": intro.displayPrice,
              "paymentMode": Self.paymentMode(intro.paymentMode),
              "periodUnit": Self.periodUnit(intro.period.unit),
              "periodValue": intro.period.value,
              "periodCount": intro.periodCount,
            ]
          }
        } else {
          item["isEligibleForIntroOffer"] = false
        }
        out.append(item)
      }
      return out
    }

    // Purchase NEVER calls transaction.finish() prematurely. The app must verify the signed JWS
    // with the server, receive a finishTicket confirming durable entitlement storage, and only
    // then call finishTransaction(). Unfinished transactions are retried on launch and via
    // Transaction.updates.
    AsyncFunction("purchase") { (productId: String, appAccountToken: String?) async throws -> [String: Any] in
      let products = try await Product.products(for: [productId])
      guard let product = products.first else {
        return ["status": "failed", "error": "Product not found in App Store."]
      }
      var options: Set<Product.PurchaseOption> = []
      if let rawToken = appAccountToken?.trimmingCharacters(in: .whitespacesAndNewlines), !rawToken.isEmpty {
        guard let uuid = UUID(uuidString: rawToken) else {
          return ["status": "failed", "error": "Invalid appAccountToken UUID."]
        }
        options.insert(.appAccountToken(uuid))
      }
      let result = try await product.purchase(options: options)
      switch result {
      case .success(let verification):
        switch verification {
        case .verified(let transaction):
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

    // Calls transaction.finish() ONLY after the BeyondRep server confirms the single-use
    // finishTicket and durable entitlement persistence.
    AsyncFunction("finishTransaction") { (transactionId: String, ticket: String, baseURL: String, appAccountToken: String?) async throws -> [String: Any] in
      let txId = transactionId.trimmingCharacters(in: .whitespacesAndNewlines)
      let trimmedTicket = ticket.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !txId.isEmpty, !trimmedTicket.isEmpty else {
        return ["finished": false, "error": "Missing transactionId or finish ticket."]
      }
      guard let endpoint = Self.finishTicketURL(baseURL: baseURL) else {
        return ["finished": false, "error": "Invalid finish-ticket server URL."]
      }
      let token = appAccountToken?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      if let token, !token.isEmpty, UUID(uuidString: token) == nil {
        return ["finished": false, "error": "Invalid appAccountToken UUID."]
      }

      var req = URLRequest(url: endpoint)
      req.httpMethod = "POST"
      req.timeoutInterval = 15
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      var payload: [String: Any] = [
        "ticket": trimmedTicket,
        "transactionId": txId,
      ]
      if let token, !token.isEmpty {
        payload["appAccountToken"] = token
      }
      req.httpBody = try JSONSerialization.data(withJSONObject: payload)

      let session = URLSession(configuration: .ephemeral, delegate: RejectStoreKitRedirects(), delegateQueue: nil)
      defer { session.finishTasksAndInvalidate() }

      let (data, response) = try await session.data(for: req)
      guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
        return ["finished": false, "error": "Server did not confirm durable entitlement save."]
      }
      guard
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        (json["ok"] as? Bool) == true,
        (json["finish"] as? Bool) == true
      else {
        return ["finished": false, "error": "Invalid finish confirmation from server."]
      }

      var finishedAny = false
      for await verification in StoreKit.Transaction.unfinished {
        guard case .verified(let transaction) = verification else { continue }
        guard String(transaction.id) == txId else { continue }
        if let token, !token.isEmpty, let txToken = transaction.appAccountToken?.uuidString.lowercased(), txToken != token {
          continue
        }
        await transaction.finish()
        finishedAny = true
      }
      if !finishedAny {
        for await verification in StoreKit.Transaction.currentEntitlements {
          guard case .verified(let transaction) = verification else { continue }
          guard String(transaction.id) == txId else { continue }
          if let token, !token.isEmpty, let txToken = transaction.appAccountToken?.uuidString.lowercased(), txToken != token {
            continue
          }
          await transaction.finish()
          finishedAny = true
        }
      }
      return ["finished": true, "matched": finishedAny]
    }

    AsyncFunction("unfinishedTransactions") { () async throws -> [[String: Any]] in
      var list: [[String: Any]] = []
      for await verification in StoreKit.Transaction.unfinished {
        if case .verified(let transaction) = verification {
          var out = Self.serialize(transaction, status: "purchased")
          out["signedTransactionInfo"] = verification.jwsRepresentation
          list.append(out)
        }
      }
      return list
    }

    AsyncFunction("restorePurchases") { () async throws -> [[String: Any]] in
      try await AppStore.sync()
      var list: [[String: Any]] = []
      var seen: Set<String> = []
      for await verification in StoreKit.Transaction.currentEntitlements {
        if case .verified(let transaction) = verification {
          let txId = String(transaction.id)
          if seen.insert(txId).inserted {
            var out = Self.serialize(transaction, status: "purchased")
            out["signedTransactionInfo"] = verification.jwsRepresentation
            list.append(out)
          }
        }
      }
      for await verification in StoreKit.Transaction.unfinished {
        if case .verified(let transaction) = verification {
          let txId = String(transaction.id)
          if seen.insert(txId).inserted {
            var out = Self.serialize(transaction, status: "purchased")
            out["signedTransactionInfo"] = verification.jwsRepresentation
            list.append(out)
          }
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

    AsyncFunction("showManageSubscriptions") { () async throws -> [String: Any] in
      let windowScene: UIWindowScene? = await MainActor.run {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
      }
      guard let scene = windowScene else {
        return ["ok": false, "error": "No active window scene."]
      }
      try await AppStore.showManageSubscriptions(in: scene)
      return ["ok": true]
    }
  }

  private static func finishTicketURL(baseURL: String) -> URL? {
    guard let base = URL(string: baseURL.trimmingCharacters(in: .whitespacesAndNewlines)),
          let scheme = base.scheme?.lowercased(),
          let host = base.host?.lowercased()
    else { return nil }
    let isLocal = (host == "127.0.0.1" || host == "localhost")
    guard scheme == "https" || (scheme == "http" && isLocal) else { return nil }
    var comps = URLComponents()
    comps.scheme = scheme
    comps.host = host
    comps.port = base.port
    comps.path = "/api/subscriptions/finish-ticket"
    return comps.url
  }

  private static func periodUnit(_ unit: Product.SubscriptionPeriod.Unit) -> String {
    switch unit {
    case .day: return "day"
    case .week: return "week"
    case .month: return "month"
    case .year: return "year"
    @unknown default: return "unknown"
    }
  }

  private static func paymentMode(_ mode: Product.SubscriptionOffer.PaymentMode) -> String {
    switch mode {
    case .freeTrial: return "freeTrial"
    case .payAsYouGo: return "payAsYouGo"
    case .payUpFront: return "payUpFront"
    default: return "unknown"
    }
  }

  private static func serialize(_ tx: StoreKit.Transaction, status: String) -> [String: Any] {
    var out: [String: Any] = [
      "status": status,
      "productId": tx.productID,
      "transactionId": String(tx.id),
      "originalTransactionId": String(tx.originalID),
      "purchaseDateMs": Int(tx.purchaseDate.timeIntervalSince1970 * 1000),
      "inAppOwnershipType": tx.ownershipType == .familyShared ? "FAMILY_SHARED" : "PURCHASED",
    ]
    if let exp = tx.expirationDate {
      out["expiresDateMs"] = Int(exp.timeIntervalSince1970 * 1000)
    }
    if let rev = tx.revocationDate {
      out["revocationDateMs"] = Int(rev.timeIntervalSince1970 * 1000)
    }
    if let token = tx.appAccountToken {
      out["appAccountToken"] = token.uuidString.lowercased()
    }
    if #available(iOS 16.0, *) {
      out["environment"] = tx.environment.rawValue
    }
    return out
  }
}
