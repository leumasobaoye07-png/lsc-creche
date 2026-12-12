export const VIEW_KEY = (uid: string) => `lsc.view.${uid}`;
/** Staff who are also parents can switch between the staff and parent apps (per device). */
export function switchView(uid: string, view: "parent" | "staff") {
  if (view === "parent") localStorage.setItem(VIEW_KEY(uid), "parent"); else localStorage.removeItem(VIEW_KEY(uid));
  location.href = view === "parent" ? "/" : "/staff";
}
