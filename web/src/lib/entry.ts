/**
 * The link decides the app: "/" is the parent app, "/staff" is the staff app.
 * We remember a staff link per device, so a staff member who installed the app
 * (Home Screen opens "/") still lands on staff sign-up until they're approved.
 */
const KEY = "lsc.entry";

export function isStaffEntry(): boolean {
  if (location.pathname === "/staff" || location.pathname.startsWith("/staff/")) {
    localStorage.setItem(KEY, "staff");
    return true;
  }
  return localStorage.getItem(KEY) === "staff";
}

export function clearStaffEntry() { localStorage.removeItem(KEY); }
