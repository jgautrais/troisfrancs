/** The words of the navigation entries, apart from `lib/nav.ts` which stays free of the generated messages. */
import type { ManageKey, NavKey } from "../lib/nav";
import { m } from "../paraglide/messages";

export const navLabel = (key: NavKey): string =>
  ({
    home: m.nav_home,
    operations: m.nav_operations,
    accounts: m.nav_accounts,
    recurrences: m.nav_recurrences,
    budgets: m.nav_budgets,
    categories: m.nav_categories,
    payees: m.nav_payees,
    settings: m.user_settings,
  })[key]();

const COUNT_LABELS: Record<ManageKey, (params: { count: number }) => string> = {
  accounts: (p) => m.account_menu_count_label(p),
  recurrences: (p) => m.recur_menu_count_label(p),
  budgets: (p) => m.budget_menu_count_label(p),
  categories: (p) => m.category_menu_count_label(p),
  payees: (p) => m.payee_menu_count_label(p),
};

export const countLabel = (key: ManageKey, count: number) => COUNT_LABELS[key]({ count });
