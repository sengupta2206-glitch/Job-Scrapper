import { redirect } from "next/navigation";
import { isAuthed } from "../../lib/auth";
import Settings from "./settings";

export const dynamic = "force-dynamic";

export default function Page() {
  if (!isAuthed()) redirect("/login");
  return <Settings />;
}
