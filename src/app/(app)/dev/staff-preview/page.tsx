import { notFound } from "next/navigation";
import { StaffManager } from "@/components/admin/staff-manager";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";

/**
 * DEVELOPMENT-ONLY harness: renders the team (staff permissions) screen with
 * sample people, without authentication. 404 in production.
 * ?added=1 shows the one-time sign-in details card.
 */
const BUS = {
  w1: "00000000-0000-4000-8000-0000000000b1",
  s1: "00000000-0000-4000-8000-0000000000b2",
  s2: "00000000-0000-4000-8000-0000000000b3",
};

export default async function StaffPreviewPage(props: PageProps<"/dev/staff-preview">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { t } = await getI18n();
  const added = (await props.searchParams).added === "1";
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Alert tone="warning" className="mb-5">
        Development preview — team screen only.
      </Alert>
      <StaffManager
        t={t}
        selfId="00000000-0000-4000-8000-000000000001"
        buses={[
          { id: BUS.w1, name: "Bus 1", plate: "ب ج د 123", day: "workshop", moderatorId: null, moderatorEmail: null },
          { id: BUS.s1, name: "Bus 1", plate: "ب ج د 123", day: "summit", moderatorId: "00000000-0000-4000-8000-000000000005", moderatorEmail: "karim.bus@example.com" },
          { id: BUS.s2, name: "Bus 2", plate: null, day: "summit", moderatorId: null, moderatorEmail: null },
        ]}
        initialState={added ? { outcome: "created", email: "mariam.gate@example.com", tempPassword: "Kp7m-Q2xz-9TfR" } : undefined}
        rows={[
          { userId: "00000000-0000-4000-8000-000000000001", email: "organiser@example.com", permissions: ["admin"], busIds: [], lastSignInText: "20 Dec, 8:40 PM" },
          { userId: "00000000-0000-4000-8000-000000000002", email: "omar.payments@example.com", permissions: ["approver"], busIds: [], lastSignInText: "19 Dec, 3:12 PM" },
          { userId: "00000000-0000-4000-8000-000000000003", email: "salma@example.com", permissions: ["staff", "approver"], busIds: [], lastSignInText: null },
          { userId: "00000000-0000-4000-8000-000000000004", email: "door.team@example.com", permissions: ["staff"], busIds: [], lastSignInText: null },
          { userId: "00000000-0000-4000-8000-000000000005", email: "karim.bus@example.com", permissions: [], busIds: [BUS.s1], lastSignInText: "22 Dec, 7:05 PM" },
        ]}
      />
    </div>
  );
}
