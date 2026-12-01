import { z } from "zod";

export const entityType = z.enum(["contact", "company", "deal"]);
export const fieldType = z.enum(["text", "number", "date", "boolean", "select"]);
export const fieldKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
export const fieldValue = z.union([z.string().trim().max(1000), z.number().finite(), z.boolean(), z.null()]);
export const fieldValues = z.record(fieldKey, fieldValue);
export type EntityType = z.infer<typeof entityType>;
export type FieldValue = z.infer<typeof fieldValue>;
export type FieldValues = z.infer<typeof fieldValues>;
export type CustomField = {
  entity: EntityType; key: string; label: string; kind: z.infer<typeof fieldType>; choices: string[]; active: boolean;
};

export function parseField(field: CustomField, value: FieldValue): FieldValue {
  if (value === null || value === "") return null;
  switch (field.kind) {
    case "text": return z.string().trim().max(1000).parse(value);
    case "number": return z.number().finite().parse(typeof value === "string" ? Number(value) : value);
    case "date": return z.iso.date().parse(value);
    case "boolean": return z.boolean().parse(
      typeof value === "string" && /^(true|false)$/i.test(value) ? value.toLowerCase() === "true" : value);
    case "select": return z.string().refine((choice) => field.choices.includes(choice)).parse(value);
  }
}
