// Generated from openapi/demo-openapi.json. Do not edit.
// Source SHA-256: 5d2de309a8c93cd1b52feac41b9d66bc81f68d2132f246a31efcc977cabec84c

export interface DemoCartLine {
  readonly itemId: string;
  readonly slug: string;
  readonly name: string;
  readonly sku: string;
  readonly unitAmount: number;
  readonly currency: string;
  readonly quantity: number;
  readonly lineAmount: number;
}

export interface DemoCart {
  readonly items: readonly DemoCartLine[];
  readonly itemCount: number;
  readonly totalAmount: number;
  readonly currency?: string;
  readonly lastOrderId?: string;
}

export interface DemoOrderSnapshot {
  readonly id: string;
  readonly status: string;
  readonly items: readonly Record<string, unknown>[];
  readonly totalAmount?: number;
  readonly currency?: string;
}

export interface DemoCheckoutResult {
  readonly order: DemoOrderSnapshot;
  readonly cartCleared: boolean;
}

export const DEMO_CART_PATHS = {
  getCart: '/v1/cart',
  setItem: '/v1/cart/items/{itemId}',
  removeItem: '/v1/cart/items/{itemId}',
  checkout: '/v1/cart/checkout',
} as const;
