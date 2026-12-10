import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { NOTIFICATIONS_CHANGED_EVENT } from "@/lib/hooks/useNotifications";
import type { NotificationListResponse } from "@/lib/api/notifications";

// Mock next-auth/react
const mockSession = {
  accessToken: "test-token",
  user: { name: "Alice" },
  expires: "2099-01-01",
};
vi.mock("next-auth/react", () => ({
  useSession: vi.fn(() => ({
    data: mockSession,
    status: "authenticated",
  })),
}));

vi.mock("@/lib/api/notifications", () => ({
  notificationsApi: {
    list: vi.fn(),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
  },
}));

import { useSession } from "next-auth/react";
import { notificationsApi } from "@/lib/api/notifications";
import { useNotifications } from "@/lib/hooks/useNotifications";

const mockedList = notificationsApi.list as ReturnType<typeof vi.fn>;
const mockedMarkAsRead = notificationsApi.markAsRead as ReturnType<typeof vi.fn>;
const mockedMarkAllAsRead = notificationsApi.markAllAsRead as ReturnType<typeof vi.fn>;
const mockedUseSession = useSession as ReturnType<typeof vi.fn>;

const mockNotifications: NotificationListResponse = {
  items: [
    {
      id: "n1",
      type: "pr_opened",
      title: "PR opened",
      project_id: "proj-1",
      project_name: "Test",
      is_read: false,
      created_at: "2024-06-01T00:00:00Z",
    },
    {
      id: "n2",
      type: "suggestion_approved",
      title: "Suggestion approved",
      project_id: null,
      project_name: null,
      is_read: true,
      created_at: "2024-06-01T01:00:00Z",
    },
  ],
  total: 2,
  unread_count: 1,
};

const twoUnread: NotificationListResponse = {
  ...mockNotifications,
  items: mockNotifications.items.map((notification) => ({ ...notification, is_read: false })),
  unread_count: 2,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe("useNotifications", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedUseSession.mockReturnValue({
      data: mockSession,
      status: "authenticated",
    });
    mockedList.mockResolvedValue(mockNotifications);
    mockedMarkAsRead.mockResolvedValue(undefined);
    mockedMarkAllAsRead.mockResolvedValue(undefined);
  });

  it("fetches notifications on mount", async () => {
    const { result } = renderHook(() => useNotifications());

    await waitFor(() => {
      expect(result.current.notifications).toEqual(mockNotifications.items);
    });
    expect(mockedList).toHaveBeenCalledWith("test-token");
    expect(result.current.unreadCount).toBe(1);
  });

  it("does not fetch when unauthenticated", async () => {
    mockedUseSession.mockReturnValue({
      data: null,
      status: "unauthenticated",
    });

    const { result } = renderHook(() => useNotifications());

    // Give a tick for the effect to run
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(mockedList).not.toHaveBeenCalled();
    expect(result.current.notifications).toEqual([]);
  });

  it("decrements once for repeated successful reads and reconciles the server count", async () => {
    const firstList = deferred<NotificationListResponse>();
    const secondList = deferred<NotificationListResponse>();
    mockedList.mockResolvedValueOnce(twoUnread)
      .mockReturnValueOnce(firstList.promise)
      .mockReturnValueOnce(secondList.promise);
    const { result } = renderHook(() => useNotifications());

    await waitFor(() => expect(result.current.unreadCount).toBe(2));

    await act(async () => {
      await result.current.markAsRead("n1");
    });

    expect(mockedMarkAsRead).toHaveBeenCalledWith("n1", "test-token");
    expect(result.current.notifications[0].is_read).toBe(true);
    expect(result.current.unreadCount).toBe(1);

    await act(async () => {
      await result.current.markAsRead("n1");
    });

    expect(mockedMarkAsRead).toHaveBeenCalledTimes(2);
    expect(result.current.unreadCount).toBe(1);

    const serverItems = twoUnread.items.map((notification) =>
      notification.id === "n1" ? { ...notification, is_read: true } : notification,
    );
    await act(async () => {
      secondList.resolve({ items: serverItems, total: 6, unread_count: 5 });
    });
    expect(result.current.notifications).toEqual(serverItems);
    expect(result.current.unreadCount).toBe(5);

    await act(async () => {
      firstList.resolve({ items: serverItems, total: 2, unread_count: 1 });
    });
    expect(result.current.unreadCount).toBe(5);
  });

  it.each([
    { firstId: "n1", expectedCount: 1, expectedRead: [true, false] },
    { firstId: "n2", expectedCount: 0, expectedRead: [true, true] },
  ])("handles overlapping reads of $firstId and n1", async ({ firstId, expectedCount, expectedRead }) => {
    const firstRead = deferred<void>();
    const secondRead = deferred<void>();
    const firstList = deferred<NotificationListResponse>();
    const secondList = deferred<NotificationListResponse>();
    mockedMarkAsRead.mockReturnValueOnce(firstRead.promise).mockReturnValueOnce(secondRead.promise);
    mockedList.mockResolvedValueOnce(twoUnread)
      .mockReturnValueOnce(firstList.promise)
      .mockReturnValueOnce(secondList.promise);
    const { result } = renderHook(() => useNotifications());
    await waitFor(() => expect(result.current.unreadCount).toBe(2));

    act(() => {
      void result.current.markAsRead(firstId);
      void result.current.markAsRead("n1");
    });
    await act(async () => secondRead.resolve());
    expect(result.current.unreadCount).toBe(1);
    await act(async () => firstRead.resolve());

    expect(result.current.notifications.map((notification) => notification.is_read)).toEqual(expectedRead);
    expect(result.current.unreadCount).toBe(expectedCount);
    await act(async () => {
      firstList.resolve(twoUnread);
      secondList.resolve({
        ...twoUnread,
        items: twoUnread.items.map((notification, index) => ({ ...notification, is_read: expectedRead[index] })),
        unread_count: expectedCount,
      });
    });
    expect(result.current.unreadCount).toBe(expectedCount);
  });

  it("ignores a list started before mark-all and reconciles with the current list", async () => {
    const staleList = deferred<NotificationListResponse>();
    const freshList = deferred<NotificationListResponse>();
    mockedList.mockResolvedValueOnce(twoUnread)
      .mockReturnValueOnce(staleList.promise)
      .mockReturnValueOnce(freshList.promise);
    const { result } = renderHook(() => useNotifications());
    await waitFor(() => expect(result.current.unreadCount).toBe(2));
    act(() => {
      result.current.refetch();
    });
    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      await result.current.markAllAsRead();
    });
    expect(mockedMarkAllAsRead).toHaveBeenCalledWith("test-token");
    expect(result.current.notifications.every((n) => n.is_read)).toBe(true);
    expect(result.current.unreadCount).toBe(0);

    await act(async () => staleList.resolve(twoUnread));
    expect(result.current.notifications.every((n) => n.is_read)).toBe(true);
    expect(result.current.unreadCount).toBe(0);
    expect(result.current.isLoading).toBe(true);

    await act(async () => freshList.resolve(mockNotifications));
    expect(result.current.notifications).toEqual(mockNotifications.items);
    expect(result.current.unreadCount).toBe(1);
    expect(result.current.isLoading).toBe(false);
  });

  it("retains state and skips reconciliation when read mutations fail", async () => {
    mockedMarkAsRead.mockRejectedValueOnce(new Error("Single read failed"));
    mockedMarkAllAsRead.mockRejectedValueOnce(new Error("Mark all failed"));
    const { result } = renderHook(() => useNotifications());
    await waitFor(() => expect(result.current.unreadCount).toBe(1));

    await act(async () => {
      await result.current.markAsRead("n1");
      await result.current.markAllAsRead();
    });

    expect(result.current.notifications).toEqual(mockNotifications.items);
    expect(result.current.unreadCount).toBe(1);
    expect(mockedList).toHaveBeenCalledTimes(1);
  });

  it("ignores a read that completes after the account changes", async () => {
    const read = deferred<void>();
    mockedMarkAsRead.mockReturnValueOnce(read.promise);
    const { result, rerender } = renderHook(() => useNotifications());
    await waitFor(() => expect(result.current.unreadCount).toBe(1));
    act(() => {
      void result.current.markAsRead("n1");
    });

    mockedUseSession.mockReturnValue({
      data: { ...mockSession, accessToken: "other-token" },
      status: "authenticated",
    });
    mockedList.mockResolvedValueOnce(twoUnread);
    rerender();
    await waitFor(() => expect(result.current.unreadCount).toBe(2));
    await act(async () => read.resolve());

    expect(result.current.notifications).toEqual(twoUnread.items);
    expect(result.current.unreadCount).toBe(2);
    expect(mockedList.mock.calls).toEqual([["test-token"], ["other-token"]]);
  });

  it("refetches on custom event dispatch", async () => {
    const { result } = renderHook(() => useNotifications());

    await waitFor(() => expect(result.current.notifications.length).toBe(2));
    const callCount = mockedList.mock.calls.length;

    await act(async () => {
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(mockedList.mock.calls.length).toBeGreaterThan(callCount);
  });

  it("stops polling on 401 error", async () => {
    mockedList.mockRejectedValueOnce({ status: 401 });

    const { result } = renderHook(() => useNotifications());

    // Wait for the initial fetch to complete (which will fail with 401)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(result.current.notifications).toEqual([]);
    expect(result.current.isLoading).toBe(false);

    // Record call count after 401, then trigger a polling event
    const callCountAfter401 = mockedList.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
      await new Promise((r) => setTimeout(r, 10));
    });

    // Polling should have stopped — no additional calls
    expect(mockedList.mock.calls.length).toBe(callCountAfter401);
  });

  it("handles fetch errors gracefully", async () => {
    mockedList.mockRejectedValueOnce(new Error("Network error"));

    const { result } = renderHook(() => useNotifications());

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // No crash, empty state remains
    expect(result.current.notifications).toEqual([]);
    expect(result.current.unreadCount).toBe(0);
  });

  it("markAsRead does nothing without session", async () => {
    mockedUseSession.mockReturnValue({
      data: null,
      status: "unauthenticated",
    });

    const { result } = renderHook(() => useNotifications());

    await act(async () => {
      await result.current.markAsRead("n1");
    });

    expect(mockedMarkAsRead).not.toHaveBeenCalled();
  });
});
