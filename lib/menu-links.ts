import type { MeResponse } from "./account-types";
import type { Key } from "./i18n";

export type MenuLink = { href: string; label: Key };

/** The money and people entries of the account menus: Pricing signed out,
 * Upgrade without a plan, Billing and Usage with one; Friends once signed in. */
export function accountLinks(me: MeResponse | null): MenuLink[] {
  if (!me?.user) return [{ href: "/pricing", label: "nav.pricing" }];
  const plan: MenuLink[] = me.entitlement?.subscription
    ? [
        { href: "/billing", label: "billing.title" },
        { href: "/usage", label: "usage.title" },
      ]
    : [{ href: "/upgrade", label: "upgrade.action" }];
  return [{ href: "/friends", label: "friends.title" }, ...plan];
}
