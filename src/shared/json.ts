export function parseUniqueJson(raw: string): unknown {
  let count = 0;
  const parsed = JSON.parse(raw, (_, value) => {
    if (value && typeof value === "object" && !Array.isArray(value))
      count += Object.keys(value).length;
    return value;
  });
  // Each colon outside a string declares a key. JSON.parse collapses duplicates,
  // including keys written with different Unicode escapes.
  const keys = raw.replace(/"(?:[^"\\]|\\.)*"/g, "").match(/:/g);
  if (count !== (keys?.length ?? 0)) throw new Error("duplicate-json-key");
  return parsed;
}
