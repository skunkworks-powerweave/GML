import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type en from "@/i18n/locales/en.json";

/** The name of the browser tab for a page that names nothing more exact: its word in the breadcrumb trail. */
export const tabName = (crumb: keyof typeof en.crumb) => async (): Promise<Metadata> => ({ title: (await getTranslations("crumb"))(crumb) });
