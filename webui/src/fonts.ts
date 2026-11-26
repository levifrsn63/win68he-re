// Font candidates (all OFL, bundled). Pick with ?fonts; the choice is remembered.
export const FONTS = [
  { id: "mona", label: "Mona Sans", family: "'Mona Sans Variable'" },
  { id: "instrument", label: "Instrument Sans", family: "'Instrument Sans Variable'" },
  { id: "schibsted", label: "Schibsted Grotesk", family: "'Schibsted Grotesk Variable'" },
  { id: "hanken", label: "Hanken Grotesk", family: "'Hanken Grotesk Variable'" },
  { id: "onest", label: "Onest", family: "'Onest Variable'" },
  { id: "manrope", label: "Manrope", family: "'Manrope Variable'" },
  { id: "bricolage", label: "Bricolage (current)", family: "'Bricolage Grotesque Variable'" },
];

export function currentFont(): string {
  return localStorage.getItem("font") ?? "mona";
}

export function applyFont(id = currentFont()) {
  const f = FONTS.find((x) => x.id === id) ?? FONTS[0];
  document.documentElement.style.setProperty("--font", f.family);
  localStorage.setItem("font", f.id);
}
