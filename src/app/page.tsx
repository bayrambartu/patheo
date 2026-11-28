import { redirect } from "next/navigation";

// The tracker redirects to /login when there is no session.
export default function Home() {
  redirect("/tracker");
}
