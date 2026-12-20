// StoreKit 2 bridge interface for BeyondRep iOS subscriptions.
// Physical iPhone + StoreKit sandbox / TestFlight verification is required for real Apple purchases.
import { requireOptionalNativeModule } from 'expo';

export type StoreKitProduct = {
  id: string;
  displayName: string;
  displayPrice: string;
  description: string;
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
  purchase(productId: string): Promise<StoreKitPurchaseResult>;
  purchaseForAccount?(productId: string, appAccountToken: string): Promise<StoreKitPurchaseResult>;
  finishForAccount?(transactionId: string, ticket: string, baseURL: string): Promise<boolean>;
  restorePurchases(): Promise<StoreKitPurchaseResult[]>;
  currentEntitlements(): Promise<StoreKitPurchaseResult[]>;
};

const storeKit = requireOptionalNativeModule<StoreKitModule>('BeyondRepStoreKit');
export const nativeStoreKitAvailable = !!storeKit;

export const DEFAULT_PRODUCT_IDS = [
  'com.beyondrep.essential.monthly',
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

export async function purchaseSubscription(productId: string): Promise<StoreKitPurchaseResult> {
  if (!storeKit?.purchase) return { status: 'failed', error: 'Native StoreKit is unavailable in this build.' };
  try {
    return await storeKit.purchase(productId);
  } catch (e: any) {
    return { status: 'failed', error: String(e?.message || 'Purchase failed.') };
  }
}

export async function purchaseSubscriptionForAccount(productId: string, appAccountToken: string): Promise<StoreKitPurchaseResult> {
  if (!storeKit?.purchaseForAccount) return { status: 'failed', error: 'This build does not support account purchase rehearsal.' };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(appAccountToken)) {
    return { status: 'failed', error: 'Sign in again before purchasing.' };
  }
  try {
    return await storeKit.purchaseForAccount(productId, appAccountToken);
  } catch {
    return { status: 'failed', error: 'Account purchase did not complete.' };
  }
}

export async function finishSubscriptionForAccount(transactionId: string, ticket: string, baseURL: string): Promise<boolean> {
  if (!storeKit?.finishForAccount) return false;
  try { return await storeKit.finishForAccount(transactionId, ticket, baseURL); }
  catch { return false; }
}

export type StoreKitRestoreResult =
  | { restoreStatus: 'completed'; results: StoreKitPurchaseResult[] }
  | { restoreStatus: 'failed' | 'unavailable' };

export async function restoreSubscriptions(): Promise<StoreKitRestoreResult> {
  if (!storeKit?.restorePurchases) return { restoreStatus: 'unavailable' };
  try {
    return { restoreStatus: 'completed', results: await storeKit.restorePurchases() };
  } catch {
    return { restoreStatus: 'failed' };
  }
}
