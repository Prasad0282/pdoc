// Seed a bootstrap admin into the users tab. Usage: seed-admin <email>
import { addUser, listUsers } from "../lib/store";

async function main() {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  if (!email) {
    console.error("usage: seed-admin <email>");
    process.exit(1);
  }
  const users = await listUsers();
  if (users.some((u) => u.email === email)) {
    console.log("already exists:", email);
    return;
  }
  await addUser({
    email,
    role: "admin",
    display_name: "Admin",
    access: "all",
    active: true,
    created_at: new Date().toISOString(),
  });
  console.log("seeded admin:", email);
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  process.exit(1);
});
