import { customType } from "drizzle-orm/pg-core";

/** Match SQLite JSON-mode TEXT without changing plain JSON-string columns. */
export const pgJsonText = customType<{ data: unknown; driverData: string }>({
  dataType: () => "text",
  toDriver(value) {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new TypeError("JSON value is required");
    return encoded;
  },
  fromDriver: (value) => JSON.parse(value) as unknown,
});
