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

export async function restoreSubscriptions(): Promise<StoreKitPurchaseResult[]> {
  if (!storeKit?.restorePurchases) return [];
  try {
    return await storeKit.restorePurchases();
  } catch {
    return [];
  }
}
