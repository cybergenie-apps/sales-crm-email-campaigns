export const sectionNames = ["today", "leads", "contacts", "companies", "pipeline", "tasks", "campaigns", "reports", "settings"] as const;
export type Section = typeof sectionNames[number];
