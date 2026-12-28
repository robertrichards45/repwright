// StoreKit 2 bridge interface for BeyondRep iOS subscriptions.
// Physical iPhone + StoreKit sandbox / TestFlight verification is required for real Apple purchases.
import { requireOptionalNativeModule } from 'expo';

export type StoreKitIntroOffer = {
  displayPrice: string;
  paymentMode: 'freeTrial' | 'payAsYouGo' | 'payUpFront' | 'unknown';
  periodUnit: 'day' | 'week' | 'month' | 'year' | 'unknown';
  periodValue: number;
  periodCount: number;
};

export type StoreKitProduct = {
  id: string;
  displayName: string;
  displayPrice: string;
  description: string;
  price?: number;
  currencyCode?: string;
  subscriptionPeriodUnit?: 'day' | 'week' | 'month' | 'year' | 'unknown';
  subscriptionPeriodValue?: number;
  isEligibleForIntroOffer?: boolean;
  introOffer?: StoreKitIntroOffer;
};

export type StoreKitPurchaseResult = {
  status: 'purchased' | 'pending' | 'cancelled' | 'failed';
  productId?: string;
  transactionId?: string;
  originalTransactionId?: string;
  signedTransactionInfo?: string;
  purchaseDateMs?: number;
  expiresDateMs?: number;
  revocationDateMs?: number;
  appAccountToken?: string;
  environment?: string;
  inAppOwnershipType?: 'PURCHASED' | 'FAMILY_SHARED';
  error?: string;
};

export type StoreKitFinishResult = {
  finished: boolean;
  matched?: boolean;
  error?: string;
};

type StoreKitModule = {
  loadProducts(ids: string[]): Promise<StoreKitProduct[]>;
  purchase(productId: string, appAccountToken?: string | null): Promise<StoreKitPurchaseResult>;
  finishTransaction?(transactionId: string, ticket: string, baseURL: string, appAccountToken?: string | null): Promise<StoreKitFinishResult>;
  unfinishedTransactions?(): Promise<StoreKitPurchaseResult[]>;
  restorePurchases(): Promise<StoreKitPurchaseResult[]>;
  currentEntitlements(): Promise<StoreKitPurchaseResult[]>;
  showManageSubscriptions?(): Promise<{ ok: boolean; error?: string }>;
  addListener?(name: 'onTransactionUpdate', listener: (event: StoreKitPurchaseResult) => void): { remove(): void };
};

const storeKit = requireOptionalNativeModule<StoreKitModule>('BeyondRepStoreKit');
export const nativeStoreKitAvailable = !!storeKit;

// Approved paid subscription products only (Essential is free and has no App Store product).
export const DEFAULT_PRODUCT_IDS = [
  'com.beyondrep.pro.monthly',
  'com.beyondrep.pro.annual',
  'com.beyondrep.elite.monthly',
  'com.beyondrep.elite.annual',
];

export async function loadSubscriptionProducts(ids: string[] = DEFAULT_PRODUCT_IDS): Promise<StoreKitProduct[]> {
  if (!storeKit?.loadProducts) return [];
  try {
    return await storeKit.loadProducts(ids);
  } catch {
    return [];
  }
}

export async function purchaseSubscription(productId: string, appAccountToken?: string | null): Promise<StoreKitPurchaseResult> {
  if (!storeKit?.purchase) return { status: 'failed', error: 'Native StoreKit is unavailable in this build.' };
  try {
    return await storeKit.purchase(productId, appAccountToken ?? null);
  } catch (e: any) {
    return { status: 'failed', error: String(e?.message || 'Purchase failed.') };
  }
}

export async function finishSubscriptionTransaction(
  transactionId: string,
  ticket: string,
  baseURL: string,
  appAccountToken?: string | null
): Promise<StoreKitFinishResult> {
  if (!storeKit?.finishTransaction) {
    return { finished: false, error: 'Native StoreKit finishTransaction is unavailable in this build.' };
  }
  try {
    return await storeKit.finishTransaction(transactionId, ticket, baseURL, appAccountToken ?? null);
  } catch (e: any) {
    return { finished: false, error: String(e?.message || 'Could not finish transaction.') };
  }
}

export async function getUnfinishedSubscriptions(): Promise<StoreKitPurchaseResult[]> {
  if (!storeKit?.unfinishedTransactions) return [];
  try {
    return await storeKit.unfinishedTransactions();
  } catch {
    return [];
  }
}

export async function restoreSubscriptions(): Promise<{ status: 'completed' | 'failed' | 'unavailable'; results: StoreKitPurchaseResult[]; error?: string }> {
  if (!storeKit?.restorePurchases) {
    return { status: 'unavailable', results: [], error: 'Native StoreKit is unavailable in this build.' };
  }
  try {
    const results = await storeKit.restorePurchases();
    return { status: 'completed', results: Array.isArray(results) ? results : [] };
  } catch (e: any) {
    return { status: 'failed', results: [], error: String(e?.message || 'Could not restore purchases from the App Store.') };
  }
}

export async function showManageSubscriptions(): Promise<{ ok: boolean; error?: string }> {
  if (!storeKit?.showManageSubscriptions) {
    return { ok: false, error: 'Manage Subscriptions is unavailable in this build.' };
  }
  try {
    return await storeKit.showManageSubscriptions();
  } catch (e: any) {
    return { ok: false, error: String(e?.message || 'Could not open Apple subscription management.') };
  }
}

export function onStoreKitTransactionUpdate(listener: (tx: StoreKitPurchaseResult) => void): () => void {
  if (!storeKit?.addListener) return () => {};
  try {
    const sub = storeKit.addListener('onTransactionUpdate', listener);
    return () => {
      try { sub?.remove?.(); } catch {}
    };
  } catch {
    return () => {};
  }
}
