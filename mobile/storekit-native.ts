// StoreKit 2 bridge interface for BeyondRep iOS subscriptions.
// Physical iPhone + StoreKit sandbox / TestFlight verification is required for real Apple purchases.
import { requireOptionalNativeModule } from 'expo';

export type StoreKitProduct = {
  id: string;
  displayName: string;
  displayPrice: string;
  description: string;
  periodUnit?: string;
  periodValue?: number;
  trialUnit?: string;
  trialValue?: number;
};

export type StoreKitPurchaseResult = {
  status: 'purchased' | 'pending' | 'cancelled' | 'failed';
  productId?: string;
  transactionId?: string;
  originalTransactionId?: string;
  signedTransactionInfo?: string;
  expiresDateMs?: number;
  inAppOwnershipType?: 'PURCHASED' | 'FAMILY_SHARED';
  error?: string;
};

type StoreKitModule = {
  loadProducts(ids: string[]): Promise<StoreKitProduct[]>;
  purchase(productId: string, accountToken: string): Promise<StoreKitPurchaseResult>;
  finishTransaction(transactionId: string): Promise<boolean>;
  restorePurchases(): Promise<StoreKitPurchaseResult[]>;
  pendingTransactions(): Promise<StoreKitPurchaseResult[]>;
  currentEntitlements(): Promise<StoreKitPurchaseResult[]>;
  addListener(name: 'onTransactionUpdate', listener: (event: StoreKitPurchaseResult) => void): { remove(): void };
};

const storeKit = requireOptionalNativeModule<StoreKitModule>('BeyondRepStoreKit');
export const nativeStoreKitAvailable = !!storeKit;

// Essential is free and has no App Store product.
export const DEFAULT_PRODUCT_IDS = [
  'com.beyondrep.pro.monthly',
  'com.beyondrep.pro.annual',
  'com.beyondrep.elite.monthly',
  'com.beyondrep.elite.annual',
];

export async function loadSubscriptionProducts(ids: string[] = DEFAULT_PRODUCT_IDS): Promise<StoreKitProduct[]> {
  if (!storeKit) return [];
  try {
    return await storeKit.loadProducts(ids);
  } catch {
    return [];
  }
}

export async function purchaseSubscription(productId: string, accountToken: string): Promise<StoreKitPurchaseResult> {
  if (!storeKit) return { status: 'failed', error: 'Native StoreKit is unavailable in this build.' };
  try {
    return await storeKit.purchase(productId, accountToken);
  } catch (e: any) {
    return { status: 'failed', error: String(e?.message || 'Purchase failed.') };
  }
}

// Only after the server has saved the access this transaction pays for.
export async function finishSubscription(transactionId: string): Promise<boolean> {
  try { return (await storeKit?.finishTransaction(transactionId)) === true; } catch { return false; }
}

export async function restoreSubscriptions(): Promise<{ ok: boolean; transactions: StoreKitPurchaseResult[] }> {
  if (!storeKit) return { ok: false, transactions: [] };
  try {
    return { ok: true, transactions: await storeKit.restorePurchases() };
  } catch {
    return { ok: false, transactions: [] };
  }
}

export async function pendingSubscriptions(): Promise<StoreKitPurchaseResult[]> {
  try { return (await storeKit?.pendingTransactions()) ?? []; } catch { return []; }
}

export function onSubscriptionUpdate(listener: (result: StoreKitPurchaseResult) => void): () => void {
  if (!storeKit) return () => {};
  const sub = storeKit.addListener('onTransactionUpdate', listener);
  return () => sub.remove();
}
