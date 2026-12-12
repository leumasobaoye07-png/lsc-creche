/** Visible features staff tick for a collector with no photo on file. One per group. */
export const FEATURE_GROUPS: { key: string; label: string; options: string[] }[] = [
  { key: "sex", label: "Man or woman", options: ["Man", "Woman"] },
  { key: "age", label: "Age", options: ["Young adult", "Middle-aged", "Elderly"] },
  { key: "height", label: "Height", options: ["Short", "Average height", "Tall"] },
  { key: "build", label: "Build", options: ["Slim", "Medium build", "Heavy build"] },
  { key: "skin", label: "Complexion", options: ["Fair", "Brown", "Dark"] },
  { key: "extra", label: "Anything else (optional)", options: ["Glasses", "Beard", "Head tie", "Cap or hat", "Braids", "Bald"] },
];
export const MIN_FEATURES = 3;

export function describe(features: string[] | null | undefined): string {
  return (features ?? []).map((f, i) => (i === 0 ? f : f.toLowerCase())).join(", ");
}
