const createdAtFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "longOffset",
});

// Match Rails' Eastern Time labels, including daylight-saving offsets.
export function bookOptionLabel(book: { id: number; title: string; created_at?: string | null }): string {
  const date = book.created_at ? new Date(book.created_at) : null;
  if (!date || Number.isNaN(date.getTime())) return `${book.title} (#${book.id}; creation time unavailable)`;
  const parts = Object.fromEntries(createdAtFormat.formatToParts(date).map(part => [part.type, part.value]));
  const offset = parts.timeZoneName === "GMT" ? "+0000" : parts.timeZoneName.replace("GMT", "").replace(":", "");
  return `${book.title} (created ${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${offset})`;
}
