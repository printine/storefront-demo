type Fields = Record<string, unknown>;

function namePart(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const part = value.trim();
  return part && part.length <= 100 && !/[\u0000-\u001f\u007f]/.test(part) ? part : null;
}

export function recipientFullName(firstName: unknown, lastName: unknown): string {
  const first = namePart(firstName), last = namePart(lastName);
  if (!first || !last) throw new Error("Enter both first name and last name.");
  const name = `${first} ${last}`;
  if (name.length > 200) throw new Error("Recipient name must be 200 characters or fewer.");
  return name;
}

// The Gateway accepts a full name. Keep the separate fields in the local intent
// so refreshing or retrying does not lose the merchant's name boundaries.
export function changePayloadForPrintine(payload: Fields): Fields {
  if (payload.type !== "change_recipient" || !payload.recipient || typeof payload.recipient !== "object" || Array.isArray(payload.recipient)) return payload;
  const recipient = payload.recipient as Fields;
  if (!("first_name" in recipient) && !("last_name" in recipient)) return payload;
  const name = recipientFullName(recipient.first_name, recipient.last_name);
  return { ...payload, recipient: { ...Object.fromEntries(Object.entries(recipient).filter(([key]) => key !== "first_name" && key !== "last_name")), name } };
}

export function recipientWithNames(recipient: Record<string, string>, candidates: Fields[]): Record<string, string> {
  for (const candidate of candidates) {
    const first = namePart(candidate.first_name), last = namePart(candidate.last_name);
    if (first && last && `${first} ${last}` === recipient.name?.trim()) {
      return { ...recipient, first_name: first, last_name: last };
    }
  }
  // A full name alone cannot reliably identify international first/last names.
  return { ...recipient, first_name: "", last_name: "" };
}
