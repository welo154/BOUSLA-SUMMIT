import { PageLoading } from "@/components/site/page-loading";

/** Shown inside the admin shell (header and tabs stay put) while a tab loads. */
export default function Loading() {
  return <PageLoading variant="panel" />;
}
