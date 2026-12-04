import { getLocale } from "next-intl/server";
import { auth } from "@/auth";
import { redirect } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";

/** Check before loading admin data, even if middleware did not run. */
export async function requireAdminPage(): Promise<void> {
  const session = await auth();
  if (session?.user?.role === "ADMIN") return;

  const locale = await getLocale() as Locale;
  redirect({ href: session?.user ? "/flights" : "/login", locale });
}
