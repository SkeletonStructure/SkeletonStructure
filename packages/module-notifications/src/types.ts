export type NotificationDataValue = string | number | boolean | null;
export type NotificationData = Readonly<Record<string, NotificationDataValue>>;

export interface Notification {
  readonly id: string;
  readonly recipientRef: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly data: NotificationData;
  readonly dedupeKey?: string;
  readonly readAt?: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CreateNotificationInput {
  readonly recipientRef: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly data?: NotificationData;
  readonly dedupeKey?: string;
}

export interface ListNotificationsInput {
  readonly recipientRef: string;
  readonly limit?: number;
  readonly cursor?: string;
  readonly unreadOnly?: boolean;
}

export interface NotificationPage {
  readonly notifications: readonly Notification[];
  readonly nextCursor?: string;
}

export interface NotificationsConfig {
  readonly enabled?: boolean;
}
