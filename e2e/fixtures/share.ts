import type { Page } from "@playwright/test";

export function selectedEntityShareButton(page: Page, label: string) {
  const visibleLabel = label.length > 24 ? `${label.slice(0, 23)}…` : label;
  return page.getByRole("button", { name: `Share “${visibleLabel}”: copy link to ${label}`, exact: true });
}
