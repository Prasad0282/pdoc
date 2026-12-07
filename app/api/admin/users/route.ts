import { NextResponse, type NextRequest } from "next/server";
import { getUsers, invalidateUsers } from "@/lib/cache";
import { UserAddInput, type User } from "@/lib/schema";
import { requireAdmin } from "@/lib/session";
import { addUser, appendAudit } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Product cap. Bump this one number if the user base ever grows past 3.
const MAX_ACTIVE_USERS = 3;

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return NextResponse.json({ users: await getUsers() });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  let input;
  try {
    input = UserAddInput.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }
  const email = input.email.trim().toLowerCase();

  const users = await getUsers();
  if (users.some((u) => u.email === email)) {
    return NextResponse.json({ error: "user already exists" }, { status: 409 });
  }
  if (users.filter((u) => u.active).length >= MAX_ACTIVE_USERS) {
    return NextResponse.json({ error: `max ${MAX_ACTIVE_USERS} active users` }, { status: 409 });
  }

  const user: User = {
    email,
    role: input.role,
    display_name: input.display_name,
    access: input.access,
    active: true,
    created_at: new Date().toISOString(),
  };
  await addUser(user);
  await invalidateUsers();
  await appendAudit({ email: admin.email, event: "add_user", detail: email });
  return NextResponse.json({ user }, { status: 201 });
}
