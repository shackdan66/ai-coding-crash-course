import { Card, CardContent } from "~/components/ui/card";

export function StatCard({
  label,
  value,
  note,
}: {
  label: string;
  value: string | number;
  note?: string;
}) {
  return (
    <Card>
      <CardContent>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-3xl font-bold tabular-nums">{value}</p>
        {note && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}
