import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toggleFavoriteAction } from "../actions";

export function FavoriteButton({
  id,
  favorite,
  label,
}: {
  id: string;
  favorite: boolean;
  /** What it is called in the accessible name, e.g. the company. */
  label: string;
}) {
  return (
    <form action={toggleFavoriteAction}>
      <input type="hidden" name="id" value={id} />
      <Button
        type="submit"
        variant="ghost"
        size="icon-sm"
        aria-pressed={favorite}
        aria-label={favorite ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
      >
        <Star className={favorite ? "fill-primary text-primary" : "text-muted-foreground"} />
      </Button>
    </form>
  );
}
