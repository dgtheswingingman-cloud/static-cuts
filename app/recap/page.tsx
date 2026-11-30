// /recap goes to this year's year in review.
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function RecapIndex() {
  redirect(`/recap/${new Date().getUTCFullYear()}`);
}
