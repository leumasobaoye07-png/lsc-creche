export type Role = "parent" | "staff" | "deputy_csl" | "csl" | "admin";
export interface AppUser { user_id: string; role: Role; full_name: string; phone: string; active: boolean; staff_requested_at?: string | null; holds_csl?: boolean }
export interface Child {
  id: string; family_id: string; full_name: string; dob: string; photo_path: string | null;
  allergies: string | null; medical_notes: string | null; consent_signed_at: string | null; active: boolean;
}
export interface Collector {
  id: string; family_id: string; guardian_user_id: string | null; kind: "guardian" | "permanent" | "one_off";
  full_name: string; phone: string; relationship: string; photo_path: string | null;
  status: "active" | "suspended"; valid_from: string; valid_to: string | null;
}
export interface Attendance {
  id: string; session_id: string; child_id: string; checked_in_at: string; checked_out_at: string | null;
  released_to_collector_id: string | null; release_method: string | null; release_locked: boolean;
}
export interface CollectorRequest {
  id: string; family_id: string; requested_by: string; kind: "permanent" | "one_off"; full_name: string;
  phone: string; relationship: string; photo_path: string | null; valid_from: string; valid_to: string | null;
  reason: string; status: "pending" | "approved" | "rejected" | "expired" | "cancelled";
  decision_note: string | null; decided_at: string | null; created_at: string;
}
export interface RosterRow {
  child_id: string; child_name: string; dob: string; photo_path: string | null; allergies: string | null;
  medical_notes: string | null; family_id: string; family_name: string; consent: boolean;
  attendance_id: string | null; checked_in_at: string | null; checked_out_at: string | null;
  release_locked: boolean;
  collectors: { id: string; full_name: string; kind: Collector["kind"]; relationship: string; phone: string;
                photo_path: string | null; valid_to: string | null }[];
  /** Family collectors who can't collect right now (expired/upcoming pass, suspended, awaiting CSL). */
  unavailable?: { id: string; full_name: string; kind: Collector["kind"]; relationship: string;
                  reason: "expired" | "not_started" | "suspended" | "pending";
                  valid_from: string | null; valid_to: string | null }[];
}
export const isStaffRole = (r?: Role | null) => !!r && r !== "parent";
export const isCslRole = (r?: Role | null) => r === "csl" || r === "deputy_csl";
/** CSL powers: CSL, deputy, or an admin who also holds the CSL post. */
export const actsAsCsl = (p?: Pick<AppUser, "role" | "holds_csl"> | null) =>
  isCslRole(p?.role) || (p?.role === "admin" && !!p?.holds_csl);
/** Title shown to people: an admin holding the CSL post is shown as CSL. */
export const displayRole = (p?: Pick<AppUser, "role" | "holds_csl"> | null): Role | undefined =>
  p?.role === "admin" && p?.holds_csl ? "csl" : p?.role;
