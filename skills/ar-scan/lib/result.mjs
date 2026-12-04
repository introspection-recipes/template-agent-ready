// What a rule returns. `places` name where to look, by path and line, never
// the text there. `detail` is the scanner's own words.

const MAX_PLACES = 50;

function result(status, detail, places = []) {
  const shown = places.filter(Boolean);
  return {
    status,
    detail,
    places: shown.slice(0, MAX_PLACES),
    ...(shown.length > MAX_PLACES ? { more_places: shown.length - MAX_PLACES } : {}),
  };
}

export const pass = (detail, places) => result("pass", detail, places);
export const fail = (detail, places) => result("fail", detail, places);
export const warn = (detail, places) => result("warn", detail, places);
export const na = (detail) => result("n/a", detail);

export function at(path, line) {
  return line ? { path, line } : { path };
}
