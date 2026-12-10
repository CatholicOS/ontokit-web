"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useSession } from "next-auth/react";
import {
  notificationsApi,
  type Notification,
} from "@/lib/api/notifications";
/** Event name dispatched to trigger an immediate notification refetch. */
export const NOTIFICATIONS_CHANGED_EVENT = "notifications:changed";

const POLL_INTERVAL = 30_000; // 30 seconds
const EMPTY_NOTIFICATIONS = { notifications: [] as Notification[], unreadCount: 0 };

export interface UseNotificationsReturn {
  notifications: Notification[];
  unreadCount: number;
  isLoading: boolean;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  refetch: () => void;
}

export function useNotifications(): UseNotificationsReturn {
  const { data: session, status } = useSession();
  const [{ notifications, unreadCount }, setNotificationState] = useState(EMPTY_NOTIFICATIONS);
  const [isLoading, setIsLoading] = useState(false);
  const stopPollingRef = useRef(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scopeRef = useRef(0);
  const requestRef = useRef(0);

  useEffect(() => {
    const scope = ++scopeRef.current;
    stopPollingRef.current = false;
    setNotificationState(EMPTY_NOTIFICATIONS);
    setIsLoading(false);
    return () => { scopeRef.current = scope + 1; };
  }, [session?.accessToken, status]);

  const fetchNotifications = useCallback(async () => {
    if (status !== "authenticated" || !session?.accessToken || stopPollingRef.current) return;
    const scope = scopeRef.current;
    const request = ++requestRef.current;
    const isCurrent = () => scope === scopeRef.current && request === requestRef.current;

    try {
      setIsLoading(true);
      const response = await notificationsApi.list(session.accessToken);
      if (!isCurrent()) return;
      setNotificationState({ notifications: response.items, unreadCount: response.unread_count });
    } catch (err) {
      if (!isCurrent()) return;
      // Stop polling on 401 (expired session)
      if (err && typeof err === "object" && "status" in err && (err as { status: number }).status === 401) {
        stopPollingRef.current = true;
      }
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  }, [session?.accessToken, status]);

  // Initial fetch + polling
  useEffect(() => {
    fetchNotifications();

    intervalRef.current = setInterval(fetchNotifications, POLL_INTERVAL);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [fetchNotifications]);

  // Listen for immediate refetch events
  useEffect(() => {
    const handler = () => fetchNotifications();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, handler);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, handler);
  }, [fetchNotifications]);

  const markAsRead = useCallback(async (id: string) => {
    if (!session?.accessToken) return;
    const scope = scopeRef.current;
    try {
      await notificationsApi.markAsRead(id, session.accessToken);
      if (scope !== scopeRef.current) return;
      setNotificationState((prev) => {
        const notification = prev.notifications.find((item) => item.id === id);
        if (!notification || notification.is_read) return prev;
        return {
          notifications: prev.notifications.map((item) =>
            item.id === id ? { ...item, is_read: true } : item,
          ),
          unreadCount: Math.max(0, prev.unreadCount - 1),
        };
      });
      // Starting a fresh list supersedes requests made before the read succeeded.
      void fetchNotifications();
    } catch {
      // Silently fail — not critical
    }
  }, [session?.accessToken, fetchNotifications]);

  const markAllAsRead = useCallback(async () => {
    if (!session?.accessToken) return;
    const scope = scopeRef.current;
    try {
      await notificationsApi.markAllAsRead(session.accessToken);
      if (scope !== scopeRef.current) return;
      setNotificationState((prev) => ({
        notifications: prev.notifications.map((item) => ({ ...item, is_read: true })),
        unreadCount: 0,
      }));
      void fetchNotifications();
    } catch {
      // Silently fail
    }
  }, [session?.accessToken, fetchNotifications]);

  return {
    notifications,
    unreadCount,
    isLoading,
    markAsRead,
    markAllAsRead,
    refetch: fetchNotifications,
  };
}
