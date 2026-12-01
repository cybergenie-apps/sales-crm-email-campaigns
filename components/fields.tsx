"use client";

import type { CustomField, FieldValue, FieldValues } from "@/lib/fields";

export function FieldInput({ definition, value, fieldName, label }: {
  definition: CustomField; value?: FieldValue; fieldName: string; label?: string;
}) {
  const initial = value == null ? "" : String(value);
  return <label>{label ?? definition.label}
    {definition.kind === "select" || definition.kind === "boolean"
      ? <select name={fieldName} defaultValue={initial}><option value="">Unspecified</option>
        {definition.kind === "boolean" ? <><option value="true">Yes</option><option value="false">No</option></>
          : definition.choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}</select>
      : <input name={fieldName} type={definition.kind === "text" ? "text" : definition.kind}
          step={definition.kind === "number" ? "any" : undefined} maxLength={1000} defaultValue={initial}/>}
  </label>;
}

export function CustomFields({ fields, values }: { fields: CustomField[]; values?: FieldValues }) {
  if (!fields.length) return null;
  return <fieldset className="custom-fields"><legend>Custom fields</legend>
    <div className="form-grid">{fields.map((definition) => <FieldInput key={definition.key} definition={definition}
      fieldName={"custom." + definition.key} value={values?.[definition.key]}/>)}</div>
  </fieldset>;
}

export function collectFields(form: FormData, fields: CustomField[]): FieldValues {
  return Object.fromEntries(fields.map((definition) => [definition.key, String(form.get("custom." + definition.key) ?? "").trim() || null]));
}

export function CustomDetails({ fields, values }: { fields: CustomField[]; values: FieldValues }) {
  return <>{fields.filter((definition) => Object.hasOwn(values,definition.key)).map((definition) => {
    const value = values[definition.key];
    return <div key={definition.key}><dt>{definition.label}</dt><dd>{typeof value === "boolean" ? value ? "Yes" : "No" : String(value ?? "")}</dd></div>;
  })}</>;
}
