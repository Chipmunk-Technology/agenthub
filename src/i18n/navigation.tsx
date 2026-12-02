"use client";

import NextLink from "next/link";
import { usePathname as useRawPathname, useRouter as useNextRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { localizePath, stripLocale } from "./config";
import { useLocale } from "./client";

/**
 * Links and navigation that keep the visitor in their language. Write paths without a prefix ("/chat");
 * the prefix (/en/chat) is added here when the language needs one.
 */

type LinkProps = Omit<ComponentProps<typeof NextLink>, "href"> & { href: string };

export function Link({ href, ...props }: LinkProps) {
  const locale = useLocale();
  // External addresses, mailto: and in-page anchors are left alone.
  const external = !href.startsWith("/") || href.startsWith("//");
  return <NextLink href={external ? href : localizePath(href, locale)} {...props} />;
}

/** The current path without the language prefix, for "which menu item is active". */
export function usePathname(): string {
  return stripLocale(useRawPathname()).path;
}

export function useRouter() {
  const router = useNextRouter();
  const locale = useLocale();
  return {
    push: (path: string) => router.push(localizePath(path, locale)),
    replace: (path: string) => router.replace(localizePath(path, locale)),
    refresh: () => router.refresh(),
  };
}
